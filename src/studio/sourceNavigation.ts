import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import type { editor as Editor } from 'monaco-editor';

import type { PDFDocumentProxy } from 'pdfjs-dist';

import type { PdfBox, PdfSpot } from '../components/editor/pdf-view';
import type { Fields, Span } from './document';
import {
    pdfPosition,
    pdfQuery,
    overlap,
    words,
    printedRows,
    type TextClick,
} from './pdfPosition';
import type { Proof } from './proof';
import { mapTexPosition } from './texPosition';
import { linkedFiles } from '../../local/tex-root.mjs';

export type SourceHit = { file: string; line: number; generated?: boolean };
type Fragment = { text: string; offset: number };

// pdf.js returns text runs with a baseline and width in PDF coordinates.
// Use only the clicked page. Equations and outlined glyphs may have no text.
async function textAt(pdf: PDFDocumentProxy, number: number, x: number, y: number) {
    let best: Fragment | null = null;
    let distance = Infinity;
    for (const item of await printedRows(pdf, number)) {
        const { left, base } = item;
        const dx = x - left;
        if (dx < -2 || dx > item.width + 2 || y < base - item.height || y > base + 3) continue;
        const d = Math.abs(y - base + item.height * 0.35);
        if (d >= distance) continue;
        distance = d;
        best = { text: item.str, offset: Math.round((item.str.length * dx) / item.width) };
    }
    return best;
}

// A whole paragraph can share one SyncTeX line. Match a few words around
// the pointer, keeping offsets in the original (possibly accented) TeX.
function fragmentMatcher(fragment: Fragment) {
    const printed = words(fragment.text);
    const at = printed.findIndex((w) => w.end >= fragment.offset);
    const center = at < 0 ? printed.length - 1 : at;
    return (line: string, phraseOnly = false) => {
        if (center < 0 || !line.normalize('NFKC').toLowerCase().includes(printed[center]!.value))
            return -1;
        const tokens = words(line.replace(/\\[a-zA-Z@]+/g, (s) => ' '.repeat(s.length)));
        let best = phraseOnly ? 1 : 0;
        let offset = -1;
        for (let i = 0; i < tokens.length; i++) {
            const score = overlap(printed, center, tokens, i);
            if (score > best) {
                best = score;
                offset = tokens[i]!.at;
            } else if (score === best) offset = -1;
        }
        return offset;
    };
}

export function sourcePosition(
    snapshot: { files: Fields },
    live: { files: Fields },
    hit: SourceHit,
    fragment: Fragment | null,
): Span | null {
    const { file } = hit;
    if (!Object.hasOwn(snapshot.files, file) || !Object.hasOwn(live.files, file)) return null;
    const before = snapshot.files[file]!;
    const text = live.files[file]!;
    const original = before.split('\n');
    let index = hit.line - 1;
    if (index < 0 || index >= original.length) return null;
    const match = fragment && fragmentMatcher(fragment);
    if (match && /\\maketitle\b/.test(original[index]!)) {
        const declaration = original.findIndex(
            (l) => /^\s*\\(?:title|author|date)\s*\{/.test(l) && match(l) >= 0,
        );
        if (declaration >= 0) index = declaration;
    }
    // TeX often reports the surrounding environment's begin/end rather
    // than the text in it. Only adjust to a nearby row on a phrase match.
    if (match && !hit.generated && match(original[index]!, true) === -1) {
        const nearby = [-1, 1, -2, 2, -3, 3]
            .map((d) => index + d)
            .filter((i) => original[i] && match(original[i]!, true) >= 0);
        if (nearby.length === 1) index = nearby[0]!;
    }
    const line = original[index]!;
    let column = -1;
    if (hit.generated || /\\(?:tableofcontents|listoftables|listoffigures)\b/.test(line))
        column = line.search(
            /\\(?:tableofcontents|listoftables|listoffigures|bibliography|printbibliography)\b/,
        );
    else if (match) column = match(line);
    if (column === -1) column = Math.max(0, line.search(/\S/));
    const mapped = mapTexPosition(before, text, { line: index + 1, column: column + 1 });
    if (!mapped) return null;
    const lines = before === text ? original : text.split('\n');
    const from = lines.slice(0, mapped.line - 1)
        .reduce((offset, l) => offset + l.length + 1, mapped.column - 1);
    return { file, from, to: from };
}

// Only search the sources owned by this PDF. An unrelated TeX document
// with a similar sentence must never be opened by an inverse search.
export function fromText(proof: Proof, fragment: Fragment): SourceHit | null {
    if ((fragment.text.match(/[\p{L}\p{N}]+/gu)?.length ?? 0) < 2) return null;
    const match = fragmentMatcher(fragment);
    const pending = [proof.root],
        seen = new Set<string>();
    let found: SourceHit | null = null;
    while (pending.length) {
        const file = pending.pop()!;
        if (seen.has(file)) continue;
        seen.add(file);
        const rows = proof.files[file]!.split('\n');
        for (let i = 0; i < rows.length; i++) {
            if (match(rows[i]!, true) === -1) continue;
            if (found) return null;
            found = { file, line: i + 1 };
        }
        pending.push(...linkedFiles(proof.files, proof.root, file));
    }
    return found;
}

export function snapshotLine(before: string, live: string, line: number) {
    return mapTexPosition(live, before, { line, column: 1 })?.line ?? null;
}

export function useSourceNavigation(
    editor: Editor.IStandaloneCodeEditor | null,
    active: string,
    files: Fields,
    proof: Proof | null,
    jump: (s: Span) => void,
    message: (text: string) => void,
) {
    const sequence = useRef(0);
    const mouseTargets = useRef<typeof Editor.MouseTargetType | null>(null);
    const [spot, setSpot] = useState<PdfSpot | null>(null);
    useLayoutEffect(() => {
        setSpot(null);
        return () => {
            sequence.current++;
        };
    }, [proof, active, files]);

    useEffect(() => {
        if (!editor || !proof || !/\.tex$/i.test(active)) return;
        const preview = proof;
        let start: { x: number; y: number } | null = null;
        function locate(point: TextClick) {
            const query = pdfQuery({ files, active, root: preview.root }, point);
            const token = ++sequence.current;
            const current = () => sequence.current === token;
            if (!query) return;
            message('');
            const { file } = query;
            const before = preview.files[file];
            if (before === undefined) {
                message('No PDF match. Compile to refresh positions.');
                return;
            }
            const live = files[file]!;
            const mapped = mapTexPosition(live, before, query);
            if (!mapped) {
                setSpot(null);
                message('This line has no PDF position yet. Compile to refresh positions.');
                return;
            }
            const column = mapped.column;
            // SyncTeX and PDF text both refer to the successful build.
            const text = live !== before && query.text === live.split('\n')[query.line - 1]
                ? before.split('\n')[mapped.line - 1]!
                : query.text;
            setSpot({
                key: preview.key,
                async locate(pdf) {
                    const boxes =
                        preview.syncId
                            ? await invoke<PdfBox[] | null>('pdf_at', {
                                  id: preview.syncId,
                                  file,
                                  line: mapped.line,
                                  column,
                              }).catch(() => null)
                            : null;
                    const box = await pdfPosition(pdf, boxes ?? [], text, column, current);
                    if (!current()) return null;
                    if (!box) message('No PDF match. Compile to refresh positions.');
                    return box;
                },
            });
        }
        const down = editor.onMouseDown(({ event }) => {
            start =
                event.leftButton &&
                !event.ctrlKey &&
                !event.metaKey &&
                !event.shiftKey &&
                !event.altKey
                    ? { x: event.posx, y: event.posy }
                    : null;
        });
        const up = editor.onMouseUp(({ event, target }) => {
            const p = start;
            start = null;
            const targets = mouseTargets.current;
            if (
                !p ||
                event.detail > 1 ||
                event.browserEvent.button !== 0 ||
                Math.hypot(event.posx - p.x, event.posy - p.y) > 4 ||
                !editor.getSelection()?.isEmpty() ||
                !target.position ||
                !targets
            )
                return;
            if (
                target.type !== targets.CONTENT_TEXT &&
                !(target.type === targets.CONTENT_EMPTY && !target.detail.isAfterLines)
            )
                return;
            locate({ line: target.position.lineNumber, column: target.position.column });
        });
        return () => {
            down.dispose();
            up.dispose();
        };
    }, [active, editor, files, proof, message]);

    const onPoint = !proof
        ? undefined
        : async (page: number, x: number, y: number, pdf: PDFDocumentProxy) => {
              setSpot(null);
              const token = ++sequence.current;
              const [mapped, fragment] = await Promise.all([
                  proof.syncId
                      ? invoke<SourceHit | null>('source_at', {
                            id: proof.syncId,
                            page,
                            x,
                            y,
                        }).catch(() => null)
                      : null,
                  textAt(pdf, page, x, y).catch(() => null),
              ]);
              if (token !== sequence.current) return;
              message('');
              let position = mapped && sourcePosition(proof, { files }, mapped, fragment);
              if (!position && fragment) {
                  const hit = fromText(proof, fragment);
                  if (hit) position = sourcePosition(proof, { files }, hit, fragment);
              }
              if (position) jump(position);
              else message('No source match. Compile to refresh positions.');
          };
    return { spot, onPoint, mouseTargets };
}
