import type * as Monaco from 'monaco-editor';
import { LatexPairs } from './latexPairs';
import { argumentStops } from './latexArguments';
import { CommandHints, environmentBreak } from './latexCompletions';

export function installLatexAutocomplete(
    ed: Monaco.editor.IStandaloneCodeEditor, api: typeof Monaco, project?: () => Record<string, string>,
) {
    const host = ed.getDomNode();
    if (!host) return;
    const hints = new CommandHints(project);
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
    let dismissed = false;
    let editing = false;
    let composingArgument = false;
    let tabAfterCommit = false;
    let pending: Monaco.editor.IModelContentChange | undefined;
    let paired: { line: number; column: number; end: number } | undefined;
    const widget: Monaco.editor.IContentWidget = {
        getId: () => 'yeet.latex.commands',
        getDomNode: () => menu,
        getPosition: () => position,
        suppressMouseDown: true,
    };
    ed.addContentWidget(widget);

    function cursor(marked = false) {
        // WebKit can refocus the textarea before Monaco updates its focus flag.
        const input = document.activeElement;
        if (!ed.hasTextFocus() && !(input instanceof HTMLTextAreaElement && host?.contains(input))) return;
        if ((!marked && ed.inComposition) || ed.getOption(api.editor.EditorOption.readOnly)) return;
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

    function edit(range: Monaco.IRange, text: string, line: number, column: number, joinTyping = false,
        extraDollar?: { line: number; column: number }) {
        hide();
        editing = true;
        try {
            if (!joinTyping) ed.pushUndoStop();
            const edits = [{ range, text }];
            if (extraDollar) {
                const { line: row, column: col } = extraDollar;
                edits.push({ range: new api.Range(row, col, row, col), text: '$' });
            }
            ed.executeEdits('yeet.latex', edits, [new api.Selection(line, column, line, column)]);
            ed.pushUndoStop();
            ed.revealPositionInCenterIfOutsideViewport({ lineNumber: line, column });
        } finally {
            editing = false;
        }
    }

    function completeCommand(name: string, suffix: string, model: Monaco.editor.ITextModel, line: number, column: number) {
        const after = model.getLineContent(line).slice(column - 1);
        let count = hints.arguments(name, after);
        const end = pairs.sizedCommand(model, line, column, name);
        let reuse = 0;
        if (count && after.startsWith('}')) {
            const available = pairs.spare(model, line, column, '{', count);
            if (available && /^}\s*{/.test(after)) count = 1;
            reuse = Math.min(available, count, after.match(/^}+/)![0].length);
        }
        const enterExisting = !count && after.startsWith('{') && hints.arguments(name, '') > 0;
        const target = column + suffix.length + (count || end || enterExisting ? 1 : 0);
        const insertion = end ? ' ' + end : '{}'.repeat(count);
        edit(new api.Range(line, column, line, column + reuse), suffix + insertion, line, target);
        if (count) stops.start(name, line, target, count, reuse);
        if (name === 'begin' && count) refresh();
    }

    function indentation(model: Monaco.editor.ITextModel) {
        const { insertSpaces, indentSize } = model.getOptions();
        return insertSpaces ? ' '.repeat(indentSize) : '\t';
    }

    type Cursor = NonNullable<ReturnType<typeof cursor>>;

    function withLine(model: Monaco.editor.ITextModel, line: number, text: string) {
        return {
            getLineContent: (n: number) => n === line ? text : model.getLineContent(n),
            getLineCount: () => model.getLineCount(),
        };
    }

    // Resolve the completed opener before editing, so one Undo restores the prefix.
    // A typed } leaves the caret beside the opener for options such as [ht].
    function finishEnvironment({ model, line, column }: Cursor, suffix: string, body: boolean, committed = false) {
        const text = model.getLineContent(line);
        let end = column + Number(text[column - 1] === '}');
        if (committed && text[end - 1] === '}' && pairs.spare(model, line, end, '{')) end++;
        const insertion = suffix + '}';
        const target = column + insertion.length;
        const completed = text.slice(0, column - 1) + insertion + text.slice(end - 1);
        const source = withLine(model, line, completed);
        const block = environmentBreak(source, line, target, indentation(model), model.getEOL());
        if (block?.from === target && (body || block.closer)) {
            edit(new api.Range(line, column, line, text.length + 1),
                insertion + (body ? block.insert : block.closer),
                body ? line + 1 : line, body ? block.cursor : target, committed);
        } else if (!committed || end > target) {
            edit(new api.Range(line, column, line, end), insertion, line, target, committed);
        }
    }

    function accept(i: number, hint = choice) {
        const here = cursor();
        const name = hint?.matches[i];
        if (!here || !hint || !name) return;
        const suffix = name.slice(hint.prefix.length);
        if (hint.kind === 'command') {
            completeCommand(name, suffix, here.model, here.line, here.column);
        } else {
            finishEnvironment(here, suffix, true);
        }
    }

    function move(lineNumber: number, column: number) {
        hide();
        ed.setPosition({ lineNumber, column });
        ed.revealPositionInCenterIfOutsideViewport({ lineNumber, column });
    }

    function openBlock({ model, line, column }: Cursor) {
        const block = environmentBreak(model, line, column, indentation(model), model.getEOL());
        if (!block) return false;
        edit(new api.Range(line, block.from, line, block.to), block.insert, line + 1, block.cursor);
        return true;
    }

    function completeTab() {
        const here = cursor();
        if (!here) return false;
        const { model, line, column } = here;
        const after = model.getLineContent(line).slice(column - 1);
        if (!dismissed) {
            // A refocus or cursor move may have closed the popup.
            const hint = choice ?? hints.at(model, line, column, true);
            if (hint) {
                if (hint.kind === 'arguments') completeCommand(hint.prefix, '', model, line, column);
                else accept(choice ? index : 0, hint);
                return true;
            }
            if (hints.inEnvironmentName(model, line, column)) {
                finishEnvironment(here, '', true);
                return true;
            }
            if (openBlock(here)) return true;
        }
        // Inner parentheses and math fences precede the next argument stop.
        const distance = pairs.tab(model, line, column);
        if (distance && !after.startsWith('}')) {
            move(line, column + distance);
            return true;
        }
        const command = !dismissed && hints.commandAt(model, line, column);
        if (command && after.startsWith('{') && hints.arguments(command, '')) {
            move(line, column + 1);
            return true;
        }
        if (stops.handle('Tab', false)) return true;
        if (distance === 1 && after.startsWith('}') && hints.firstOfTwo(model, line, column)) {
            const rest = after.slice(1);
            const argument = /^\s*\{/.exec(rest);
            const next = line < model.getLineCount() && /^\s*\{/.exec(model.getLineContent(line + 1));
            if (argument) move(line, column + 1 + argument[0].length);
            else if (!rest.trim() && next) move(line + 1, next[0].length + 1);
            else if (/^\s*(?:$|[}$)\]]|\\(?:right|[)\]]))/.test(rest))
                edit(new api.Range(line, column + 1, line, column + 1), '{}', line, column + 2);
            else move(line, column + 1);
            return true;
        }
        if (distance) move(line, column + distance);
        // An already complete control word must not acquire indentation.
        return !!distance || !!command;
    }

    function tab(event: KeyboardEvent | InputEvent) {
        if (!ed.inComposition && !event.isComposing) return completeTab();
        // WebKit can send Tab *before* committing the last letter. Only finish
        // a marked LaTeX prefix, never a candidate in ordinary IME text.
        const here = cursor(true);
        const input = event.target;
        if (!here || !(input instanceof HTMLTextAreaElement) || input !== document.activeElement) return false;
        const { model, line, column } = here;
        if (!hints.at(model, line, column, true) && !hints.inEnvironmentName(model, line, column) &&
            !hints.commandAt(model, line, column)) return false;
        if (!ed.inComposition) return completeTab();
        // Blur asks the native text input client to commit its marked range.
        // Editing it directly would let WebKit overwrite the completion.
        tabAfterCommit = true;
        input.blur();
        ed.focus();
        return true;
    }

    function beforeInput(event: InputEvent) {
        if (event.cancelable && !event.defaultPrevented &&
            event.inputType === 'insertText' && event.data === '\t' && tab(event)) {
            event.preventDefault();
            event.stopImmediatePropagation();
        }
    }

    // Handle the list before Monaco moves the caret or indents the line.
    function keydown(event: KeyboardEvent) {
        if (event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey ||
            !(event.target instanceof Node) || !host?.contains(event.target)) return;
        const key = event.code === 'Tab' || event.keyCode === 9 || event.key === '\t' ? 'Tab' :
            !event.key || event.key === 'Unidentified' || event.key === 'Process' ? event.code : event.key;
        if ((event.isComposing || event.keyCode === 229) && key !== 'Tab') return;
        const argumentKey = ['{', '}', '[', '*', 'Backspace'].includes(key);
        const delimiter = key.length === 1 && '$()[]{}|.<>/'.includes(key);
        if (!choice && !argumentKey && !delimiter && key !== 'Enter' && key !== 'Tab') return;
        if (key === 'Tab' && !event.shiftKey) {
            if (tab(event)) {
                event.preventDefault();
                event.stopImmediatePropagation();
            }
            return;
        }
        const here = cursor();
        if (!here) return;
        const step = key === 'ArrowDown' ? 1 : key === 'ArrowUp' ? -1 : 0;
        const { model, line, column } = here;
        const argument = argumentKey || key === 'Tab';
        if (choice && step && !event.shiftKey) {
            navigated = true;
            select(index + step);
        } else if (key === '}' && hints.inEnvironmentName(model, line, column)) {
            finishEnvironment(here, '', false);
        } else if (argument && stops.handle(key, key === 'Tab' && event.shiftKey)) {
            // The active argument already supplied this brace or Tab stop.
        } else if (key === 'Backspace' && paired && paired.line === here.line && paired.column === here.column) {
            edit(new api.Range(line, column - 1, line, paired.end), '', line, column - 1);
        } else if (delimiter) {
            // Typing an optional argument may just have removed a placeholder.
            const column = ed.getPosition()!.column;
            const action = pairs.key(model, line, column, key);
            if (!action) return;
            if (!action.text && !action.back) {
                move(line, column + action.move);
            } else {
                edit(new api.Range(line, column - (action.back ?? 0), line, column + (action.replace ?? 0)),
                    action.text, line, column + action.move, false, action.extraDollar);
                if (action.move === 1 && !action.back && !action.replace && action.text.length > 1)
                    paired = { line, column: column + 1, end: column + action.text.length };
            }
        } else if (event.shiftKey) return;
        else if (choice && key === 'Escape') {
            dismissed = true;
            hide();
        } else if (choice && key === 'Enter' && (!choice.exact || navigated)) accept(index);
        else if (key !== 'Enter' || !openBlock(here)) return;
        event.preventDefault();
        event.stopImmediatePropagation();
    }

    // Some input methods commit text directly. Reconstruct the line before
    // typing, including any plain closer inserted by Monaco, then apply the
    // same decision as keydown in the original undo group.
    function repairInput(change: Monaco.editor.IModelContentChange) {
        if (change.rangeLength || !/^(?:\[\]|\(\)|\{\}|\$\$|[$()[\]{}|.<>/])$/.test(change.text)) return;
        const here = cursor();
        if (!here) return;
        const { model, line, column } = here;
        const { startLineNumber, startColumn } = change.range;
        if (line !== startLineNumber || column !== startColumn + 1) return;
        const key = change.text[0]!;
        if (key === '}' && hints.inEnvironmentName(model, line, startColumn)) {
            finishEnvironment({ model, line, column: startColumn }, '', false, true);
            return true;
        }
        const text = model.getLineContent(line);
        const end = startColumn + change.text.length;
        const source = withLine(model, line, text.slice(0, startColumn - 1) + text.slice(end - 1));
        // A manually committed brace may be the one just supplied by a
        // command template. Consume the typed copy, leaving the stop intact.
        if ((key === '{' && composingArgument) ||
            (key === '}' && text[end - 1] === '}' && stops.atEnd())) {
            edit(new api.Range(line, startColumn, line, end), '', line, startColumn, true);
            if (key === '}') stops.handle('}', false);
            return true;
        }
        const action = pairs.key(source, line, startColumn, key);
        if (!action || (action.text === change.text && !action.back && !action.replace && !action.extraDollar)) return;
        edit(new api.Range(line, startColumn - (action.back ?? 0), line, end + (action.replace ?? 0)),
            action.text, line, startColumn + action.move, true, action.extraDollar);
        if (action.move === 1 && !action.back && !action.replace && action.text.length > 1)
            paired = { line, column, end: startColumn + action.text.length };
        return true;
    }

    function afterInput() {
        // Wait for the final caret and the committed text of a composition.
        if (ed.inComposition) return;
        const change = pending;
        pending = undefined;
        if (tabAfterCommit) {
            tabAfterCommit = false;
            completeTab();
        } else if (change && !repairInput(change)) {
            refresh(change.rangeLength === 0 && /^[a-zA-Z]$/.test(change.text));
        }
        composingArgument = false;
    }

    window.addEventListener('keydown', keydown, true);
    host.addEventListener('beforeinput', beforeInput, true);
    const subscriptions = [
        ed.onDidChangeModelContent(event => {
            paired = undefined;
            dismissed = false;
            hide();
            for (const change of event.changes) {
                hints.invalidate(change.range.startLineNumber);
                pairs.invalidate(change.range.startLineNumber,
                    !event.isFlush && change.range.startLineNumber === change.range.endLineNumber &&
                    !/[\r\n]/.test(change.text));
            }
            const previous = pending;
            pending = undefined;
            if (event.isFlush || event.isUndoing || event.isRedoing) return stops.reset();
            if (editing || event.changes.length !== 1) return;
            const change = event.changes[0]!;
            pending = change;
            if (previous && !previous.rangeLength && previous.range.startLineNumber === change.range.startLineNumber) {
                // WebKit replaces the marked text with the committed text.
                // Monaco can then add a plain closer as a third change.
                const offset = change.range.startColumn - previous.range.startColumn;
                if (ed.inComposition && !offset && change.rangeLength === previous.text.length) {
                    pending = { ...previous, text: change.text };
                } else if (offset === 1 && !change.rangeLength && change.text.length === 1 &&
                    ['[]', '()', '{}', '$$'].includes(previous.text + change.text)) {
                    pending = { ...previous, text: previous.text + change.text };
                }
            }
            queueMicrotask(afterInput);
        }),
        ed.onDidChangeCursorSelection(() => { paired = undefined; dismissed = false; hide(); stops.moved(); }),
        ed.onDidChangeModel(() => { tabAfterCommit = false; paired = undefined; dismissed = false; pending = undefined; hints.invalidate(1); pairs.invalidate(1); stops.reset(); hide(); }),
        ed.onDidBlurEditorText(() => { pending = undefined; hide(); }),
        ed.onDidPaste(() => { pending = undefined; hide(); }),
        ed.onDidCompositionStart(() => {
            composingArgument = stops.fresh();
            hide();
        }),
        ed.onDidCompositionEnd(() => queueMicrotask(afterInput)),
    ];
    ed.onDidDispose(() => {
        tabAfterCommit = false;
        pending = undefined;
        window.removeEventListener('keydown', keydown, true);
        host.removeEventListener('beforeinput', beforeInput, true);
        for (const sub of subscriptions) sub.dispose();
        ed.removeContentWidget(widget);
    });
}
