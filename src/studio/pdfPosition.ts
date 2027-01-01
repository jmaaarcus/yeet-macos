import type { PDFDocumentProxy } from 'pdfjs-dist';

import { linkedFiles } from '../../local/tex-root.mjs';
import type { PdfBox } from '../components/editor/pdf-view';
import type { Manuscript } from './document';

export type TextClick = { line: number; column: number };

// Resolve a wrapper's \input to the first real source line. Otherwise SyncTeX
// can associate the command with the page break at the end of the last file.
export function pdfQuery(doc: Pick<Manuscript, 'active' | 'files' | 'root'>, point: TextClick) {
    let file = doc.active;
    let { line, column } = point;
    let text = doc.files[file]!.split('\n')[line - 1] || '';
    if (!text.trim() || /^\s*%/.test(text)) return null;
    if (/^\s*\\(?:input|include|subfile|(?:sub)?(?:import|inputfrom|includefrom))\b/.test(text)) {
        const [child] = linkedFiles({ ...doc.files, [file]: text }, doc.root, file);
        if (child && child !== file) {
            const rows = doc.files[child]!.split('\n');
            const first = rows.findIndex((row) => !/^\s*(?:%|$)/.test(row));
            if (first < 0) return null;
            file = child;
            text = rows[first]!;
            line = first + 1;
            column = 1;
        }
    }
    if (/^\s*\\(?:maketitle|title|author|date)\b/.test(text)) {
        const main = doc.files[doc.root]!.split('\n');
        const title = main.findIndex((l) => /^\s*\\maketitle\b/.test(l));
        if (title >= 0) {
            file = doc.root;
            line = title + 1;
            if (/^\s*\\maketitle\b/.test(text))
                text = main.find((l) => /^\s*\\title\b/.test(l)) || text;
        }
    }
    return { file, line, column, text };
}

export function words(text: string) {
    return [...text.matchAll(/[\p{L}\p{M}\p{N}]+/gu)].map((m) => ({
        value: m[0].normalize('NFKC').toLowerCase(),
        at: m.index!,
        end: m.index! + m[0].length,
    }));
}

// PDF.js often splits a single sentence wherever TeX changes fonts, e.g.
// at a number written in math mode. Keep adjacent runs on the same baseline.
export async function printedRows(pdf: PDFDocumentProxy, number: number) {
    const page = await pdf.getPage(number);
    const view = page.getViewport({ scale: 1 });
    const rows: { str: string; left: number; base: number; width: number; height: number }[] = [];
    for (const item of (await page.getTextContent()).items) {
        if (!('str' in item) || !item.str.trim() || item.width <= 0) continue;
        const [left, base] = view.convertToViewportPoint(item.transform[4], item.transform[5]);
        if (left === undefined || base === undefined) continue;
        const prev = rows.at(-1);
        const gap = prev ? left - prev.left - prev.width : Infinity;
        if (prev && gap >= -1 && gap < 12 && Math.abs(base - prev.base) < 1.5) {
            prev.str += (gap > 1 ? ' ' : '') + item.str;
            prev.width = left - prev.left + item.width;
            prev.height = Math.max(prev.height, item.height);
        } else rows.push({ left, base, str: item.str, width: item.width, height: item.height });
    }
    return rows;
}

type Tokens = ReturnType<typeof words>;
export function overlap(a: Tokens, i: number, b: Tokens, k: number) {
    if (a[i]?.value !== b[k]?.value) return 0;
    let score = 1;
    for (const step of [-1, 1]) {
        for (let d = 1; d <= 5; d++) {
            const next = b[k + d * step];
            if (!next || next.value !== a[i + d * step]?.value) break;
            score++;
        }
    }
    return score;
}

// SyncTeX often ignores the column, even for a paragraph spanning two pages.
// Use the words around the click to rank only the runs inside its line boxes.
export async function pdfPosition(
    pdf: PDFDocumentProxy,
    boxes: PdfBox[],
    text: string,
    column: number,
    current: () => boolean = () => true,
): Promise<PdfBox | null> {
    const candidates = boxes.filter((b) => b.page > 0 && b.page <= pdf.numPages);
    // Existing PDFs may not have a SyncTeX sidecar. In that case accept
    // only a text match backed by neighbouring words, never a guessed page.
    const textOnly = boxes.length === 0;
    if (!textOnly && !candidates.length) return null;
    const heading =
        /^\s*\\(?:(?:chapter|part|section|subsection|subsubsection)\b|begin\{thebibliography\})/.test(
            text,
        );
    const lastPage = Math.max(...candidates.map((b) => b.page));
    const fallback = textOnly
        ? null
        : heading
          ? (candidates.find((b) => b.page === lastPage && b.top >= 0 && b.top < 250) ??
            candidates[0]!)
          : candidates[0]!;
    const source = words(text.replace(/\\[a-zA-Z@]+/g, (s) => ' '.repeat(s.length)));
    if (!source.length) return fallback;
    const i = source.findIndex((w) => w.end >= column - 1);
    const center = i < 0 ? source.length - 1 : i;
    let best = fallback;
    let topScore = 0;
    const pages = textOnly
        ? Array.from({ length: pdf.numPages }, (_, i) => i + 1)
        : [...new Set(candidates.map((b) => b.page))].slice(0, 8);
    if (textOnly && source.length < 3) return null;
    for (const number of pages) {
        if (!current()) return null;
        const nearby = candidates.filter((b) => b.page === number);
        for (const item of await printedRows(pdf, number).catch(() => [])) {
            const { left, base } = item;
            const y = base - item.height * 0.35;
            const box = nearby.find(
                (b) =>
                    y >= b.top - 2 &&
                    y <= b.top + b.height + 2 &&
                    left + item.width >= b.left &&
                    left <= b.left + b.width,
            );
            if (!box && !textOnly) continue;
            const printed = words(item.str);
            for (let k = 0; k < printed.length; k++) {
                const score = overlap(source, center, printed, k);
                if (score <= topScore || (textOnly && score < 3)) continue;
                topScore = score;
                const at = printed[k]!;
                const x = left + (item.width * (at.at + at.end)) / (2 * item.str.length);
                best = {
                    page: number,
                    left,
                    top: base - item.height * 0.9,
                    width: item.width,
                    height: Math.max(8, item.height * 1.15),
                    x,
                };
            }
        }
        if (textOnly && topScore >= 4) break;
    }
    return best;
}
