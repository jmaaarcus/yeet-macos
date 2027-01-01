import { shortcut } from '../app/platform';
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';

import type { editor as Monaco } from 'monaco-editor';

import { ArrowDown, ArrowUp, CaretRight, InfinityIcon, X } from './Icons';

import { findMatches, maxHits, replacements, type TextEdit } from './find';

type Props = {
    editor: Monaco.IStandaloneCodeEditor | null;
    files: Record<string, string>;
    file: string;
    open: (file: string) => void;
    apply: (patches: Map<string, TextEdit[]>) => void;
    disabled?: boolean;
    start: { query: string; replace: boolean };
    close: () => void;
};

function range(model: Monaco.ITextModel, hit: { start: number; end: number }) {
    const a = model.getPositionAt(hit.start), b = model.getPositionAt(hit.end);
    return { startLineNumber: a.lineNumber, startColumn: a.column, endLineNumber: b.lineNumber, endColumn: b.column };
}

export function FindBar({ editor, files, file, open, apply, start, close, disabled }: Props) {
    const [query, search] = useState(start.query);
    const [sub, setSub] = useState('');
    const [expanded, expand] = useState(start.replace);
    const [exact, toggle] = useState(false);
    const [regex, setRegex] = useState(false);
    const [project, setProject] = useState(false);
    const [cursor, move] = useState({ file, offset: 0 });
    const input = useRef<HTMLInputElement>(null);
    const panel = useRef<HTMLDivElement>(null);
    // The editor can shrink independently of the window when a sidebar opens.
    // Store the position in the remaining space, so the bar stays reachable.
    const placement = useRef<{ x: number; y: number } | null>(null);
    const drag = useRef<{ x: number; y: number } | null>(null);
    const place = (left?: number, top?: number) => {
        const el = panel.current;
        const canvas = el?.offsetParent;
        if (!el || !canvas) return;
        const w = Math.max(0, canvas.clientWidth - el.offsetWidth - 16);
        const h = Math.max(0, canvas.clientHeight - el.offsetHeight - 16);
        const prev = placement.current ?? { x: 1, y: 0 };
        if (left !== undefined && top !== undefined) {
            placement.current = {
                x: w ? Math.min(1, Math.max(0, (left - 8) / w)) : prev.x,
                y: h ? Math.min(1, Math.max(0, (top - 8) / h)) : prev.y,
            };
        }
        const point = placement.current ?? prev;
        el.style.left = 8 + Math.round(w * point.x) + 'px';
        el.style.top = 8 + Math.round(h * point.y) + 'px';
        el.style.right = 'auto';
    };
    useLayoutEffect(() => {
        const el = panel.current;
        if (!el) return;
        try {
            const point = JSON.parse(
                localStorage.getItem('findPlacement') || 'null',
            );
            if (
                point &&
                [point.x, point.y].every(
                    (n) => Number.isFinite(n) && n >= 0 && n <= 1,
                )
            )
                placement.current = point;
        } catch {
            /* Keep the default top corner. */
        }
        place();
        if (typeof ResizeObserver === 'undefined') return;
        const observer = new ResizeObserver(() => place());
        observer.observe(el);
        if (el.offsetParent) observer.observe(el.offsetParent);
        return () => observer.disconnect();
    }, []);
    const text = files[file] ?? '';
    // Switching the editor to another project hit keeps the same search results.
    const scope = useMemo(() => project ? files : { [file]: text }, [project, files, file, text]);
    const { hits, invalid } = useMemo(
        () => findMatches(scope, query, exact, regex),
        [scope, query, exact, regex],
    );
    const index = hits.findIndex(h => h.file === cursor.file && h.start >= cursor.offset);
    let current = Math.max(0, index);
    if (index < 0 && project && hits.length) {
        const order = Object.keys(files);
        const remaining = new Set(order.slice(order.indexOf(cursor.file) + 1));
        current = Math.max(0, hits.findIndex(h => remaining.has(h.file)));
    }
    const active = hits[current];
    useLayoutEffect(() => {
        if (start.query) {
            search(start.query);
            move({ file, offset: 0 });
        }
        if (start.replace) expand(true);
        input.current?.focus();
        input.current?.select();
    }, [start]);
    useEffect(() => {
        if (!active || active.file === file || disabled) return;
        open(active.file);
    }, [active, file, open, disabled]);
    useEffect(() => {
        if (!editor || !active || active.file !== file) return;
        let clear: (() => void) | undefined;
        function highlight() {
            clear?.();
            const model = editor?.getModel();
            if (!editor || !active || !model || model.isDisposed() || model.getValue() !== text) return;
            const selected = range(model, active);
            const local = hits.filter(h => h.file === file).slice(0, 2000);
            const marks = editor.createDecorationsCollection([
                ...local.map(h => ({ range: range(model, h), options: { className: 'match-other' } })),
                { range: selected, options: { className: 'match-current' } },
            ]);
            editor.setSelection(selected);
            editor.revealRangeInCenterIfOutsideViewport(selected);
            clear = () => marks.clear();
        }
        highlight();
        const binding = editor.onDidChangeModel(highlight);
        return () => {
            binding.dispose();
            clear?.();
        };
    }, [editor, active, hits, file, text]);
    function next(direction: number) {
        const hit = hits[(current + direction + hits.length) % hits.length];
        if (hit) move({ file: hit.file, offset: hit.start });
    }
    function replace(all = false) {
        if (!active || disabled || (all && hits.length > maxHits)) return;
        const edits = replacements(all ? hits : [active], sub);
        apply(edits);
        const offset = all ? 0 : active.start + edits.get(active.file)![0]!.value.length
            + Number(active.start === active.end);
        move({ file: active.file, offset });
    }
    const modes = [
        { label: 'Match case', icon: 'Aa', pressed: exact, set: toggle },
        { label: 'Use regular expression', icon: '*.', pressed: regex, set: setRegex },
        { label: 'Find and replace in project', icon: <InfinityIcon />, pressed: project, set: setProject },
    ];
    const dismiss = () => {
        close();
        editor?.focus();
    };
    return (
        <div
            className="search-panel"
            ref={panel}
            onPointerDown={(event) => {
                if (
                    event.button !== 0 ||
                    (event.target as Element).closest(
                        'button,input,.search-field',
                    )
                )
                    return;
                const el = event.currentTarget;
                const box = el.getBoundingClientRect();
                drag.current = {
                    x: event.clientX - box.left,
                    y: event.clientY - box.top,
                };
                el.setPointerCapture(event.pointerId);
                event.preventDefault();
            }}
            onPointerMove={(event) => {
                const d = drag.current;
                const el = event.currentTarget;
                const bounds = el.offsetParent?.getBoundingClientRect();
                if (!d || !bounds || !el.hasPointerCapture(event.pointerId))
                    return;
                place(
                    event.clientX - bounds.left - d.x,
                    event.clientY - bounds.top - d.y,
                );
            }}
            onLostPointerCapture={() => {
                if (drag.current && placement.current) {
                    try {
                        localStorage.setItem(
                            'findPlacement',
                            JSON.stringify(placement.current),
                        );
                    } catch {
                        /* Position remains valid in memory. */
                    }
                }
                drag.current = null;
            }}
            role="search"
            aria-label="Find and replace"
            onKeyDown={(e) => {
                if (e.nativeEvent.isComposing) return;
                if (e.key === 'Escape') {
                    e.preventDefault();
                    e.stopPropagation();
                    dismiss();
                }
                if (
                    e.key === 'Enter' &&
                    e.target instanceof HTMLInputElement &&
                    e.target.type === 'text'
                ) {
                    e.preventDefault();
                    e.stopPropagation();
                    if (e.target === input.current) next(e.shiftKey ? -1 : 1);
                    else replace();
                }
            }}
        >
            <div className="search-line">
                <button
                    aria-expanded={expanded}
                    title={expanded ? 'Hide replace' : shortcut('Show replace (⌥⌘F)')}
                    onClick={() => expand(!expanded)}
                >
                    <CaretRight />
                </button>
                <div className="search-field">
                    <input
                        ref={input}
                        type="text"
                        autoComplete="off"
                        value={query}
                        spellCheck={false}
                        placeholder="Find"
                        aria-label="Find"
                        onChange={(e) => {
                            search(e.target.value);
                            move({ file, offset: 0 });
                        }}
                    />
                    {query && (
                        <small
                            role="status"
                            className={!hits.length ? 'danger' : ''}
                        >
                            {invalid ? 'Invalid regex' : hits.length
                                ? (current + 1) + ' / ' + (hits.length > maxHits ? '100k+' : hits.length)
                                : 'No matches'}
                        </small>
                    )}
                </div>
                <div className="find-nav">
                    {modes.map(({ label, icon, pressed, set }) => (
                        <button
                            key={label}
                            title={label}
                            aria-label={label}
                            aria-pressed={pressed}
                            onMouseDown={e => e.preventDefault()}
                            onClick={() => {
                                set(!pressed);
                                move({ file, offset: 0 });
                            }}
                        >{icon}</button>
                    ))}
                    <button
                        disabled={!active}
                        title={shortcut('Previous (⇧Enter)')}
                        onClick={() => next(-1)}
                    >
                        <ArrowUp />
                    </button>
                    <button
                        disabled={!active}
                        title="Next (Enter)"
                        onClick={() => next(1)}
                    >
                        <ArrowDown />
                    </button>
                    <button title="Close search (Esc)" onClick={dismiss}>
                        <X />
                    </button>
                </div>
            </div>
            {expanded && (
                <div className="search-line replace-line">
                    <div className="search-field">
                        <input
                            type="text"
                            autoComplete="off"
                            value={sub}
                            spellCheck={false}
                            placeholder="Replace with"
                            aria-label="Replace with"
                            onChange={(e) => setSub(e.target.value)}
                        />
                    </div>
                    <div className="replace-actions">
                        <button disabled={!active || disabled} onClick={() => replace()}>
                            Replace
                        </button>
                        <button
                            disabled={!active || disabled || hits.length > maxHits}
                            title={hits.length > maxHits ? 'Narrow the search to 100,000 matches or fewer' : undefined}
                            onClick={() => replace(true)}
                        >
                            Replace all
                        </button>
                    </div>
                </div>
            )}
            {project && active && (
                <div className="find-file" title={active.file}>{active.file}</div>
            )}
        </div>
    );
}
