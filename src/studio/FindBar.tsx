import { shortcut } from '../app/platform';
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';

import type { editor as Monaco } from 'monaco-editor';

import { ArrowDown, ArrowUp, CaretRight, More, X } from './Icons';

type MonacoRange = import('monaco-editor').Range;
type Props = {
    editor: Monaco.IStandaloneCodeEditor | null;
    plain?: {
        select: (a: number, b: number) => void;
        replace: (ranges: { a: number; b: number }[], s: string) => void;
    };
    text: string;
    start: { query: string; replace: boolean };
    close: () => void;
};
export function FindBar({ editor, text, start, close, plain }: Props) {
    const [query, search] = useState(start.query);
    const [sub, setSub] = useState('');
    const [expanded, expand] = useState(start.replace);
    const [exact, toggle] = useState(false);
    const [offset, move] = useState(0);
    const input = useRef<HTMLInputElement>(null);
    const panel = useRef<HTMLDivElement>(null);
    const options = useRef<HTMLDetailsElement>(null);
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
        el.dataset.flip = String(canvas.clientHeight - (8 + h * point.y) < 102);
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
    useEffect(() => {
        function dismissOptions(event: Event) {
            const popup = options.current;
            if (
                popup?.open &&
                event.target instanceof Node &&
                !popup.contains(event.target)
            )
                popup.open = false;
        }
        document.addEventListener('pointerdown', dismissOptions, true);
        document.addEventListener('focusin', dismissOptions, true);
        return () => {
            document.removeEventListener('pointerdown', dismissOptions, true);
            document.removeEventListener('focusin', dismissOptions, true);
        };
    }, []);
    const model = editor?.getModel();
    const hits = useMemo(() => {
        if (!query) return [];
        if (model && !model.isDisposed() && model.getValue() === text)
            return model
                .findMatches(query, false, false, exact, null, false, 100001)
                .map(({ range }) => ({
                    a: model.getOffsetAt(range.getStartPosition()),
                    b: model.getOffsetAt(range.getEndPosition()),
                    range,
                }));
        if (!plain) return [];
        const result: { a: number; b: number; range?: MonacoRange }[] = [];
        const matcher = new RegExp(
            query.replace(/[.*+?^$()|[\]\\]/g, '\\$&'),
            exact ? 'gu' : 'giu',
        );
        for (const m of text.matchAll(matcher)) {
            result.push({ a: m.index, b: m.index + m[0].length });
            if (result.length > 100000) break;
        }
        return result;
    }, [model, text, query, exact, plain]);
    const index = hits.findIndex((h) => h.a >= offset);
    const current = index < 0 ? 0 : index;
    const active = hits[current];
    useLayoutEffect(() => {
        if (start.query) {
            search(start.query);
            move(0);
        }
        if (start.replace) expand(true);
        input.current?.focus();
        input.current?.select();
    }, [start]);
    useEffect(() => {
        if (!active) return;
        if (plain) {
            plain.select(active.a, active.b);
            return;
        }
        if (!editor || !active.range) return;
        const marks = editor.createDecorationsCollection(
            hits.slice(0, 2000).map(({ range }) => ({
                range: range!,
                options: { className: 'match-other' },
            })),
        );
        const selected = editor.createDecorationsCollection([
            { range: active.range, options: { className: 'match-current' } },
        ]);
        editor.setSelection(active.range);
        editor.revealRangeInCenterIfOutsideViewport(active.range);
        return () => {
            marks.clear();
            selected.clear();
        };
    }, [editor, active, hits, plain]);
    function next(direction: number) {
        const hit = hits[(current + direction + hits.length) % hits.length];
        if (hit) move(hit.a);
    }
    function replace(all = false) {
        if (!active) return;
        const targets = all ? hits : [active];
        const after = all ? 0 : active.a + sub.length;
        if (plain) {
            plain.replace(targets, sub);
            move(after);
            return;
        }
        if (!model || !editor || model.getValue() !== text) return;
        const edits = targets.map(({ range }) => ({
            range: range!,
            text: sub,
        }));
        editor.pushUndoStop();
        editor.executeEdits('yeet.replace', edits);
        editor.pushUndoStop();
        move(after);
    }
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
                        'button,input,details,.search-field',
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
            aria-label="Find in file"
            onKeyDown={(e) => {
                if (e.nativeEvent.isComposing) return;
                if (e.key === 'Escape') {
                    e.preventDefault();
                    e.stopPropagation();
                    if (options.current?.open) {
                        options.current.open = false;
                        input.current?.focus();
                        return;
                    }
                    dismiss();
                }
                if (
                    e.key === 'Enter' &&
                    e.target instanceof HTMLInputElement &&
                    e.target.type === 'text' &&
                    !e.nativeEvent.isComposing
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
                    onClick={() => {
                        if (options.current) options.current.open = false;
                        expand(!expanded);
                    }}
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
                        placeholder="Find in file"
                        aria-label="Find in file"
                        onChange={(e) => {
                            search(e.target.value);
                            move(0);
                        }}
                    />
                    {query && (
                        <small
                            role="status"
                            className={!hits.length ? 'danger' : ''}
                        >
                            {hits.length
                                ? current +
                                  1 +
                                  ' / ' +
                                  (hits.length > 100000 ? '100k+' : hits.length)
                                : 'No matches'}
                        </small>
                    )}
                    <details
                        className="find-options"
                        ref={options}
                        data-exact={exact}
                    >
                        <summary title="Find options" aria-label="Find options">
                            <More />
                        </summary>
                        <label>
                            <input
                                type="checkbox"
                                checked={exact}
                                onChange={() => {
                                    toggle(!exact);
                                    move(0);
                                }}
                            />
                            Match case
                        </label>
                    </details>
                </div>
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
                    <button disabled={!active} onClick={() => replace()}>
                        Replace
                    </button>
                    <button
                        disabled={!active || hits.length > 100000}
                        onClick={() => replace(true)}
                    >
                        Replace all
                    </button>
                </div>
            )}
        </div>
    );
}
