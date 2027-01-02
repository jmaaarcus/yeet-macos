import type * as Monaco from 'monaco-editor';

// Monaco keeps these invisible ranges attached to each argument as text is
// edited, including when a nested fraction changes the outer argument's size.
export function argumentStops(ed: Monaco.editor.IStandaloneCodeEditor, api: typeof Monaco) {
    const stack: Monaco.editor.IEditorDecorationsCollection[] = [];
    let fresh = '';
    let preserved = '';

    function start(name: string, line: number, first: number, count: number, reuse = 0) {
        preserved = '}'.repeat(reuse);
        fresh = name;
        stack.push(ed.createDecorationsCollection(Array.from({ length: count }, (_, i) => ({
            range: new api.Range(line, first + 2 * i, line, first + 2 * i),
            options: {
                description: 'yeet-latex-argument',
                stickiness: api.editor.TrackedRangeStickiness.AlwaysGrowsWhenTypingAtEdges,
            },
        }))));
    }

    function reset() {
        fresh = '';
        while (stack.length) stack.pop()!.clear();
    }

    function moved() {
        if (!stack.length) return;
        fresh = '';
        const cursor = ed.getPosition();
        while (stack.length) {
            if (cursor && stack.at(-1)!.getRanges().some(r => r.containsPosition(cursor))) return;
            stack.pop()!.clear();
        }
    }

    function handle(key: string, backwards: boolean) {
        const stops = stack.at(-1);
        if (!stops) return false;
        const cursor = ed.getPosition();
        const model = ed.getModel();
        if (!cursor || !model) return false;
        const fields = stops.getRanges();
        const i = fields.findIndex(r => r.containsPosition(cursor));
        const field = fields[i];
        if (!field || fields.some(r =>
            model.getLineContent(r.startLineNumber)[r.startColumn - 2] !== '{' ||
            model.getLineContent(r.endLineNumber)[r.endColumn - 1] !== '}'
        )) {
            reset();
            return false;
        }

        // A user still typing the conventional \frac{a}{b} should get the
        // same result as someone using Tab to move through the two fields.
        if (fresh && key === '{') {
            fresh = '';
            return true;
        }
        const optional = key === '[' && /^(sqrt|cfrac|includegraphics|usepackage|documentclass|cite.*|footnote|caption|.*section|chapter)$/.test(fresh);
        const starred = key === '*' && /^(operatorname|includegraphics|chapter|.*section|.*paragraph|caption)$/.test(fresh);
        if (fresh && i === 0 && (optional || starred || key === 'Backspace') && fields.every(r => r.isEmpty())) {
            // Give control back to normal typing for \sqrt[3]{x}, \section*{...},
            // or a user explicitly removing the just-inserted argument template.
            const from = cursor.delta(0, -1);
            const to = fields.at(-1)!.getEndPosition().delta(0, 1);
            stack.pop()!.clear();
            fresh = '';
            ed.executeEdits('yeet.latex', [{ range: api.Range.fromPositions(from, to), text: preserved }]);
            if (preserved) ed.setPosition(from);
            return key === 'Backspace';
        }
        if (key !== 'Tab' && !(key === '}' && cursor.equals(field.getEndPosition()))) return false;
        if (backwards && i === 0) return false;
        const next = fields[i + (backwards ? -1 : 1)];
        const target = next ? next.getEndPosition() : field.getEndPosition().delta(0, 1);
        ed.setPosition(target);
        ed.revealPositionInCenterIfOutsideViewport(target);
        if (next?.isEmpty() && !backwards) {
            fresh = 'argument';
            preserved = '';
        }
        return true;
    }

    function atEnd() {
        const position = ed.getPosition();
        return !!position && !!stack.at(-1)?.getRanges().some(r => position.equals(r.getEndPosition()));
    }

    return { start, moved, handle, reset, atEnd, fresh: () => !!fresh };
}
