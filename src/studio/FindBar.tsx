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
        if (start.query) search(start.query);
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
        const edits = targets.map(({ range }) => ({ range: range!, text: sub }));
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
            role="search"
            aria-label="Find in file"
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
                    title={expanded ? 'Hide replace' : 'Show replace (⌥⌘F)'}
                    onClick={() => expand(!expanded)}
                >
                    <CaretRight />
                </button>
                <div className="search-field">
                    <input
                        ref={input}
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
                        <small role="status" className={!hits.length ? 'danger' : ''}>
                            {hits.length
                                ? current +
                                  1 +
                                  ' / ' +
                                  (hits.length > 100000 ? '100k+' : hits.length)
                                : 'No matches'}
                        </small>
                    )}
                    <details className="find-options">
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
                <button disabled={!active} title="Previous (⇧Enter)" onClick={() => next(-1)}>
                    <ArrowUp />
                </button>
                <button disabled={!active} title="Next (Enter)" onClick={() => next(1)}>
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
