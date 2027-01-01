import type * as Monaco from 'monaco-editor';
import { LatexPairs } from './latexPairs';
import { argumentStops } from './latexArguments';
import { argumentCount, CommandHints, environmentBreak } from './latexCompletions';

export function installLatexAutocomplete(ed: Monaco.editor.IStandaloneCodeEditor, api: typeof Monaco) {
    const host = ed.getDomNode();
    if (!host) return;
    const hints = new CommandHints();
    const pairs = new LatexPairs();
    const stops = argumentStops(ed, api);
    const menu = document.createElement('div');
    menu.className = 'yeet-commands';
    menu.setAttribute('role', 'listbox');
    menu.setAttribute('aria-label', 'LaTeX commands');
    const placement = api.editor.ContentWidgetPositionPreference;
    let position: Monaco.editor.IContentWidgetPosition | null = null;
    let choice: Exclude<ReturnType<typeof hints.at>, { kind: 'arguments' }>;
    let index = 0;
    let navigated = false;
    let pointer: { x: number; y: number } | undefined;
    let editing = false;
    let pending = false;
    let paired: { line: number; column: number; end: number } | undefined;
    const widget: Monaco.editor.IContentWidget = {
        getId: () => 'yeet.latex.commands',
        getDomNode: () => menu,
        getPosition: () => position,
        suppressMouseDown: true,
    };
    ed.addContentWidget(widget);

    function cursor() {
        if (ed.inComposition || !ed.hasTextFocus() || ed.getOption(api.editor.EditorOption.readOnly)) return;
        const model = ed.getModel();
        const selections = ed.getSelections();
        const sel = selections?.[0];
        if (!model || !/\.(tex|sty|cls|def|clo|cbx|bbx)$/i.test(model.uri.path)) return;
        if (selections?.length !== 1 || !sel?.isEmpty()) return;
        return { model, line: sel.positionLineNumber, column: sel.positionColumn };
    }

    function hide() {
        if (!choice) return;
        choice = undefined;
        pointer = undefined;
        position = null;
        menu.replaceChildren();
        ed.layoutContentWidget(widget);
    }

    function select(i: number) {
        const rows = menu.children;
        rows[index]?.setAttribute('aria-selected', 'false');
        index = (i + rows.length) % rows.length;
        const row = rows[index] as HTMLElement;
        row.setAttribute('aria-selected', 'true');
        if (row.offsetTop < menu.scrollTop) menu.scrollTop = row.offsetTop;
        else if (row.offsetTop + row.offsetHeight > menu.scrollTop + menu.clientHeight)
            menu.scrollTop = row.offsetTop + row.offsetHeight - menu.clientHeight;
    }

    function refresh(typed = false) {
        const here = cursor();
        if (!here) return;
        const { model, line, column } = here;
        if (typed) {
            const name = model.getLineContent(line).slice(0, column - 1).match(/\\left\s*\\([a-zA-Z]+)$/)?.[1];
            if (name && pairs.sizedCommand(model, line, column, name)) {
                completeCommand(name, '', model, line, column);
                return;
            }
        }
        const hint = hints.at(model, line, column, typed);
        if (hint?.kind === 'arguments') {
            completeCommand(hint.prefix, '', model, line, column);
            return;
        }
        choice = hint;
        if (!choice) return;
        const { prefix, matches } = choice;
        const environment = choice.kind === 'environment';
        menu.setAttribute('aria-label', environment ? 'LaTeX environments' : 'LaTeX commands');
        position = {
            position: { lineNumber: line, column: column - prefix.length - (environment ? 0 : 1) },
            preference: [placement.BELOW, placement.ABOVE],
        };
        navigated = false;
        menu.replaceChildren(...matches.map((name, i) => {
            const row = document.createElement('div');
            row.setAttribute('role', 'option');
            row.textContent = environment ? name : '\\' + name;
            row.onmousemove = event => {
                // WebKit can dispatch mousemove when a row scrolls under
                // the pointer. Do not undo the user's keyboard selection.
                if (pointer?.x === event.clientX && pointer.y === event.clientY) return;
                pointer = { x: event.clientX, y: event.clientY };
                select(i);
            };
            row.onmousedown = event => {
                event.preventDefault();
                if (event.button === 0) accept(i);
            };
            return row;
        }));
        menu.scrollTop = 0;
        select(0);
        ed.layoutContentWidget(widget);
    }

    function edit(range: Monaco.IRange, text: string, line: number, column: number) {
        hide();
        editing = true;
        try {
            ed.pushUndoStop();
            ed.executeEdits('yeet.latex', [{ range, text }], [new api.Selection(line, column, line, column)]);
            ed.pushUndoStop();
            ed.revealPositionInCenterIfOutsideViewport({ lineNumber: line, column });
        } finally {
            editing = false;
        }
    }

    function completeCommand(name: string, suffix: string, model: Monaco.editor.ITextModel, line: number, column: number) {
        const after = model.getLineContent(line).slice(column - 1);
        let count = argumentCount(name, after);
        const end = pairs.sizedCommand(model, line, column, name);
        let reuse = 0;
        if (count && after.startsWith('}')) {
            const available = pairs.spare(model, line, column, '{', count);
            if (available && /^}\s*{/.test(after)) count = 1;
            reuse = Math.min(available, count, after.match(/^}+/)![0].length);
        }
        const target = column + suffix.length + (count || end ? 1 : 0);
        const insertion = end ? ' ' + end : '{}'.repeat(count);
        edit(new api.Range(line, column, line, column + reuse), suffix + insertion, line, target);
        if (count) stops.start(name, line, target, count, reuse);
        if (name === 'begin' && count) refresh();
    }

    function indentation(model: Monaco.editor.ITextModel) {
        const { insertSpaces, indentSize } = model.getOptions();
        return insertSpaces ? ' '.repeat(indentSize) : '\t';
    }

    function accept(i: number, enter = false) {
        const here = cursor();
        const name = choice?.matches[i];
        if (!here || !choice || !name) return;
        const { model, line, column } = here;
        const suffix = name.slice(choice.prefix.length);
        if (choice.kind === 'command') {
            completeCommand(name, suffix, model, line, column);
            return;
        }
        const text = model.getLineContent(line);
        const end = column + (text[column - 1] === '}' ? 1 : 0);
        const insertion = suffix + '}';
        const target = column + insertion.length;
        if (enter) {
            // Evaluate the completed name before editing so one Undo restores
            // both the typed prefix and any existing closing tag.
            const completed = text.slice(0, column - 1) + insertion + text.slice(end - 1);
            const source = {
                getLineContent: (n: number) => n === line ? completed : model.getLineContent(n),
                getLineCount: () => model.getLineCount(),
            };
            const block = environmentBreak(source, line, target, indentation(model), model.getEOL());
            if (block && block.from === target) {
                edit(new api.Range(line, column, line, text.length + 1), insertion + block.insert, line + 1, block.cursor);
                return;
            }
        }
        edit(new api.Range(line, column, line, end), insertion, line, target);
    }

    // Handle the list before Monaco moves the caret or indents the line.
    // A cursor change closes the widget, so waiting for bubbling is too late.
    function menuKey(event: KeyboardEvent) {
        if (!choice || event.defaultPrevented || event.isComposing || ed.inComposition ||
            event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
        const key = event.key && event.key !== 'Unidentified' && event.key !== 'Process'
            ? event.key : event.code;
        const step = key === 'ArrowDown' ? 1 : key === 'ArrowUp' ? -1 : 0;
        if (!step && key !== 'Tab') return;
        if (!(event.target instanceof Node) || !host?.contains(event.target) || !cursor()) return;
        event.preventDefault();
        event.stopImmediatePropagation();
        if (step) {
            navigated = true;
            select(index + step);
        } else {
            accept(index);
        }
    }

    // Leave IME confirmation, project shortcuts and normal typing alone.
    function keydown(event: KeyboardEvent) {
        if (event.defaultPrevented || event.isComposing || event.keyCode === 229 ||
            event.altKey || event.ctrlKey || event.metaKey) return;
        const key = event.code === 'Tab' ? 'Tab' : event.key;
        const argumentKey = ['{', '}', '[', '*', 'Backspace'].includes(key);
        const delimiter = key.length === 1 && '$()[]{}|.<>/'.includes(key);
        if (!choice && !argumentKey && !delimiter && key !== 'Enter' && key !== 'Tab') return;
        const here = cursor();
        if (!here) return;
        const argument = argumentKey || (key === 'Tab' && (!choice || event.shiftKey));
        if (argument && stops.handle(key, key === 'Tab' && event.shiftKey)) {
            // The active argument already supplied this brace or Tab stop.
        } else if (key === 'Backspace' && paired && paired.line === here.line && paired.column === here.column) {
            const { line, column } = here;
            edit(new api.Range(line, column - 1, line, paired.end), '', line, column - 1);
        } else if (delimiter) {
            const { model, line } = here;
            // Typing an optional argument may just have removed a placeholder.
            const column = ed.getPosition()!.column;
            const action = pairs.key(model, line, column, key);
            if (!action) return;
            if (!action.text && !action.back) {
                hide();
                ed.setPosition({ lineNumber: line, column: column + action.move });
            } else {
                edit(new api.Range(line, column - (action.back ?? 0), line, column + (action.replace ?? 0)),
                    action.text, line, column + action.move);
                if (action.move === 1 && !action.back && !action.replace && action.text.length > 1)
                    paired = { line, column: column + 1, end: column + action.text.length };
            }
        } else if (event.shiftKey) return;
        else if (choice && key === 'Escape') hide();
        else if (choice && key === 'Enter' && (!choice.exact || navigated)) accept(index, true);
        else if (key === 'Enter') {
            const { model, line, column } = here;
            const change = environmentBreak(model, line, column, indentation(model), model.getEOL());
            if (!change) return;
            edit(new api.Range(line, change.from, line, change.to), change.insert, line + 1, change.cursor);
        } else return;
        event.preventDefault();
        event.stopPropagation();
    }

    window.addEventListener('keydown', menuKey, true);
    host.addEventListener('keydown', keydown, true);
    const subscriptions = [
        ed.onDidChangeModelContent(event => {
            paired = undefined;
            hide();
            for (const change of event.changes) {
                hints.invalidate(change.range.startLineNumber);
                pairs.invalidate(change.range.startLineNumber,
                    !event.isFlush && change.range.startLineNumber === change.range.endLineNumber &&
                    !/[\r\n]/.test(change.text));
            }
            pending = false;
            if (event.isFlush || event.isUndoing || event.isRedoing) return stops.reset();
            if (editing || event.changes.length !== 1) return;
            const change = event.changes[0]!;
            const typed = change.rangeLength === 0 && /^[a-zA-Z]$/.test(change.text);
            // Monaco publishes content changes and the final cursor separately.
            pending = true;
            queueMicrotask(() => {
                if (!pending) return;
                pending = false;
                refresh(typed);
            });
        }),
        ed.onDidChangeCursorSelection(() => { paired = undefined; hide(); stops.moved(); }),
        ed.onDidChangeModel(() => { paired = undefined; pending = false; hints.invalidate(1); pairs.invalidate(1); stops.reset(); hide(); }),
        ed.onDidBlurEditorText(hide),
        ed.onDidPaste(() => { pending = false; hide(); }),
        ed.onDidCompositionStart(hide),
    ];
    ed.onDidDispose(() => {
        pending = false;
        window.removeEventListener('keydown', menuKey, true);
        host.removeEventListener('keydown', keydown, true);
        for (const sub of subscriptions) sub.dispose();
        ed.removeContentWidget(widget);
    });
}
