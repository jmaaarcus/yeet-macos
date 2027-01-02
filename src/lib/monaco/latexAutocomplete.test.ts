import { afterAll, beforeAll, beforeEach, expect, it, vi } from 'vitest';
import type { editor } from 'monaco-editor';
import { installLatexAutocomplete } from './latexAutocomplete';
import { languageConfiguration } from './latex-language';
import { latexOptions } from './latexOptions';

const host = document.createElement('div');
let ed: editor.IStandaloneCodeEditor;
let model: editor.ITextModel;

// Use the same slim editor as Yeet, with only layout and canvas measurement
// stubbed for jsdom. Monaco itself controls input, ranges and undo history.
beforeAll(async () => {
    vi.stubGlobal('matchMedia', () => ({
        matches: false, addListener() {}, removeListener() {}, addEventListener() {}, removeEventListener() {},
    }));
    vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({
        measureText: () => ({ width: 8 }),
        fillRect() {}, clearRect() {}, getImageData: () => ({ data: [] }),
    } as unknown as CanvasRenderingContext2D);
    const api = await import('monaco-editor/esm/vs/editor/editor.api');
    api.languages.register({ id: 'latex' });
    api.languages.setLanguageConfiguration('latex', languageConfiguration);
    document.body.appendChild(host);
    model = api.editor.createModel('', 'latex', api.Uri.parse('file:///yeet/test.tex'));
    ed = api.editor.create(host, {
        ...latexOptions, model, automaticLayout: false, dimension: { width: 600, height: 500 },
    });
    installLatexAutocomplete(ed, api);
}, 30000);
beforeEach(() => {
    ed.setValue('');
    ed.focus();
});
afterAll(() => {
    ed?.dispose();
    model?.dispose();
    host.remove();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
});

function key(key: string, shiftKey = false) {
    return !host.querySelector('textarea')!.dispatchEvent(new KeyboardEvent('keydown', {
        key, shiftKey, bubbles: true, cancelable: true,
    }));
}
async function type(text: string) {
    for (const char of text) {
        if (!key(char, '{}*'.includes(char))) ed.trigger('keyboard', 'type', { text: char });
        await Promise.resolve();
    }
}
const selected = () => host.querySelector('.yeet-commands [aria-selected="true"]')?.textContent;
function withCursor() {
    const offset = model.getOffsetAt(ed.getPosition()!);
    return model.getValue().slice(0, offset) + '|' + model.getValue().slice(offset);
}

it('places the caret in the numerator and follows edits with Tab and Shift+Tab', async () => {
    await type('\\dfrac');
    expect(withCursor()).toBe('\\dfrac{|}{}');
    await type('12');
    key('Tab');
    expect(withCursor()).toBe('\\dfrac{12}{|}');
    await type('3');
    key('Tab', true);
    expect(withCursor()).toBe('\\dfrac{12|}{3}');
    key('Tab');
    key('Tab');
    expect(withCursor()).toBe('\\dfrac{12}{3}|');
});
it('expands a suggestion in one edit and supports nested commands', async () => {
    await type('\\df');
    expect(selected()).toBe('\\dfrac');
    key('Tab');
    expect(withCursor()).toBe('\\dfrac{|}{}');
    await model.undo();
    expect(withCursor()).toBe('\\df|');
    await type('r');
    key('Enter');
    await type('\\sqrt');
    expect(withCursor()).toBe('\\dfrac{\\sqrt{|}}{}');
    await type('x');
    key('Tab');
    key('Tab');
    expect(withCursor()).toBe('\\dfrac{\\sqrt{x}}{|}');
});
it('distinguishes text from textbf and leaves previously filled arguments intact', async () => {
    await type('\\text');
    expect(selected()).toBe('\\text');
    key('Tab');
    expect(withCursor()).toBe('\\text{|}');
    ed.setValue('');
    await type('\\textbf');
    expect(withCursor()).toBe('\\textbf{|}');
    ed.setValue('{x}{y}');
    await type('\\dfrac');
    expect(withCursor()).toBe('\\dfrac|{x}{y}');
});
it('allows manual braces and optional arguments without extra pairs', async () => {
    await type('\\frac{a}{b}');
    expect(withCursor()).toBe('\\frac{a}{b}|');
    await type(' \\sqrt[3]{x}');
    expect(withCursor()).toBe('\\frac{a}{b} \\sqrt[3]{x}|');
    ed.setValue('');
    await type('\\section*{Title}');
    expect(withCursor()).toBe('\\section*{Title}|');
    ed.setValue('');
    await type('\\dfrac');
    key('Backspace');
    expect(withCursor()).toBe('\\dfrac|');
});
it('filters environments and opens the pmatrix block with Tab', async () => {
    await type('\\be');
    key('Tab');
    expect(withCursor()).toBe('\\begin{|}');
    expect(selected()).toBe('equation');
    await type('{pm');
    expect(selected()).toBe('pmatrix');
    key('Tab');
    expect(withCursor()).toBe('\\begin{pmatrix}\n    |\n\\end{pmatrix}');
});
it('opens a selected starred environment with Return and undoes it in one step', async () => {
    await type('\\begin{eq');
    key('ArrowDown');
    expect(selected()).toBe('equation*');
    key('Enter');
    expect(withCursor()).toBe('\\begin{equation*}\n    |\n\\end{equation*}');
    await model.undo();
    expect(withCursor()).toBe('\\begin{eq|}');
});
it('keeps an existing end when accepting a partial environment with Return', async () => {
    ed.setValue('\n\\end{pmatrix}');
    await type('\\begin{pm');
    key('Enter');
    expect(withCursor()).toBe('\\begin{pmatrix}\n    |\n\\end{pmatrix}');
});
it('retains manually typed names, existing ends and escaped or pasted commands', async () => {
    ed.setValue('\n\\end{equation}');
    await type('\\begin{equation}');
    key('Enter');
    expect(withCursor()).toBe('\\begin{equation}\n    |\n\\end{equation}');
    ed.setValue('');
    await type('\\begin{myenv}');
    key('Enter');
    expect(withCursor()).toBe('\\begin{myenv}\n    |\n\\end{myenv}');
    ed.setValue('');
    ed.trigger('keyboard', 'paste', { text: '\\frac', pasteOnNewLine: false });
    await Promise.resolve();
    expect(withCursor()).toBe('\\frac|');
    await type(' % \\dfrac');
    expect(withCursor()).toBe('\\frac % \\dfrac|');
    expect(selected()).toBeUndefined();
});

it('arrows move the highlight without editing the source and Tab inserts the selected command', async () => {
    await type('\\ma');
    const initial = withCursor();
    expect(selected()).toBe('\\mathbb');
    expect(key('ArrowDown')).toBe(true);
    expect(selected()).toBe('\\mathcal');
    expect(withCursor()).toBe(initial);
    key('ArrowDown');
    key('ArrowUp');
    expect(selected()).toBe('\\mathcal');
    expect(key('Tab')).toBe(true);
    expect(withCursor()).toBe('\\mathcal{|}');
    expect(selected()).toBeUndefined();
    key('Tab');
    expect(withCursor()).toBe('\\mathcal{}|');
});

it('accepts a WebKit navigation key by physical code and loops through environments', async () => {
    await type('\\begin{eq');
    function byCode(code: string) {
        return !host.querySelector('textarea')!.dispatchEvent(new KeyboardEvent('keydown', {
            code, key: 'Unidentified', bubbles: true, cancelable: true,
        }));
    }
    expect(byCode('ArrowUp')).toBe(true);
    expect(selected()).toBe('equation*');
    expect(byCode('ArrowDown')).toBe(true);
    expect(selected()).toBe('equation');
    byCode('ArrowDown');
    expect(byCode('Tab')).toBe(true);
    expect(withCursor()).toBe('\\begin{equation*}\n    |\n\\end{equation*}');
});

it('keeps the keyboard choice when scrolling the list beneath a stationary pointer', async () => {
    await type('\\ma');
    const row = host.querySelectorAll('.yeet-commands [role=option]')[2]!;
    const hover = () => row.dispatchEvent(new MouseEvent('mousemove', {clientX:20, clientY:56, bubbles:true}));
    hover();
    expect(selected()).toBe('\\mathbf');
    key('ArrowUp');
    hover();
    expect(selected()).toBe('\\mathcal');
    key('Tab');
    expect(withCursor()).toBe('\\mathcal{|}');
});

it('handles menu keys before an outer editor keybinding, while leaving ordinary arrows alone', async () => {
    const capture = vi.fn((event: KeyboardEvent) => event.preventDefault());
    const area = host.querySelector('textarea')!;
    await type('\\begin{eq');
    document.addEventListener('keydown', capture, true);
    try {
        key('ArrowDown');
        key('Tab');
        expect(capture).not.toHaveBeenCalled();
        expect(withCursor()).toBe('\\begin{equation*}\n    |\n\\end{equation*}');
        area.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles:true, cancelable:true }));
        expect(capture).toHaveBeenCalledOnce();
    } finally {
        document.removeEventListener('keydown', capture, true);
    }
});

function startAt(text: string) {
    const offset = text.indexOf('¦');
    ed.setValue(text.replace('¦', ''));
    ed.setPosition(model.getPositionAt(offset));
}

it.each([
    ['\\command¦}', '{', '\\command{|}'],
    ['\\command¦x}', '{', '\\command{|x}'],
    ['\\command¦\n{x}\n}', '{', '\\command{|\n{x}\n}'],
    ['\\foo{\\command¦}', '{', '\\foo{\\command{|}}'],
    ['\\foo{\n\\command¦}\n}', '{', '\\foo{\n\\command{|}\n}'],
    ['\\command¦ % }', '{', '\\command{|} % }'],
    ['\\command¦\\}', '{', '\\command{|}\\}'],
    ['{x¦}', '}', '{x}|'],
    ['¦]', '[', '[|]'],
    ['¦y)', '(', '(|y)'],
    ['[a¦]', ']', '[a]|'],
    ['$a¦', '$', '$a$|'],
    ['$a¦$', '$', '$a$|'],
    ['¦x$', '$', '$|x$'],
    ['¦', '$x$', '$x$|'],
    ['¦', '$$x$$', '$$x$$|'],
    ['$$x¦', '$$', '$$x$$|'],
    ['$$\nx¦', '$$', '$$\nx$$|'],
    ['\\$5 ¦', '$', '\\$5 $|$'],
    ['\\¦', '$', '\\$|'],
    ['% ¦', '$', '% $|'],
    ['\\verb|¦|', '{', '\\verb|{||'],
    ['\\begin{verbatim}\n¦\n\\end{verbatim}', '$', '\\begin{verbatim}\n$|\n\\end{verbatim}'],
    ['¦}', '\\sqrt', '\\sqrt{|}'],
    ['¦}', '\\dfrac', '\\dfrac{|}{}'],
    ['¦}}', '\\dfrac', '\\dfrac{|}{}'],
    ['{¦}', '\\dfrac', '{\\dfrac{|}{}}'],
    ['¦}{b}', '\\dfrac', '\\dfrac{|}{b}'],
])('reuses only an available delimiter in %s when typing %s', async (before, keys, result) => {
    startAt(before);
    await type(keys);
    expect(withCursor()).toBe(result);
});

it.each([
    ['¦', '\\left(', '\\left(|\\right)'],
    ['¦', '\\left(x)', '\\left(x\\right)|'],
    ['¦', '\\left(x\\right)', '\\left(x\\right)|'],
    ['¦', '\\left[', '\\left[|\\right]'],
    ['¦', '\\left\\{', '\\left\\{|\\right\\}'],
    ['¦', '\\left|', '\\left||\\right|'],
    ['¦', '\\left\\langle', '\\left\\langle |\\right\\rangle'],
    ['¦', '\\leftarrow', '\\leftarrow|'],
    ['¦', '\\(x\\)', '\\(x\\)|'],
    ['¦', '\\[', '\\[|\\]'],
    ['\\left¦\\right)', '(', '\\left(|\\right)'],
    ['\\left¦)', '(', '\\left(|\\right)'],
    ['\\left¦x\n\\right]', '(', '\\left(|x\n\\right]'],
    ['\\left(\\left¦\\right)', '(', '\\left(\\left(|\\right)\\right)'],
    ['\\left¦ % \\right)', '(', '\\left(|\\right) % \\right)'],
    ['\\right¦', ')', '\\right)|'],
])('pairs LaTeX delimiters in %s when typing %s', async (before, keys, result) => {
    startAt(before);
    await type(keys);
    expect(withCursor()).toBe(result);
});

it.each([
    ['\\left(x¦', ')', '\\left(x\\right)|'],
    ['\\left(x¦', '>', '\\left(x>|'],
    ['\\left(x¦)', ')', '\\left(x\\right)|'],
    ['\\left\\{x¦', '}', '\\left\\{x\\right\\}|'],
    ['\\left\\{x¦\\right\\}', '\\}', '\\left\\{x\\right\\}|'],
    ['\\left(x¦\n\\right)', ')', '\\left(x)|\n\\right)'],
    ['\\left¦a+(b))', '(', '\\left(|a+(b)\\right)'],
    ['(\\left¦)', '(', '(\\left(|\\right))'],
    ['(\\left(x¦\\right))', ')', '(\\left(x\\right)|)'],
    ['\\left( (x¦\\right)', ')', '\\left( (x)|\\right)'],
    ['\\left\\lan¦\\right\\rangle', 'gle', '\\left\\langle|\\right\\rangle'],
])('repairs incomplete fences in %s without consuming outer delimiters', async (before, keys, expected) => {
    startAt(before);
    await type(keys);
    expect(withCursor()).toBe(expected);
});

it('keeps existing closers when the inserted command arguments are dismissed', async () => {
    startAt('¦}');
    await type('\\dfrac');
    key('Backspace');
    expect(withCursor()).toBe('\\dfrac|}');
});

it('backs out of a newly generated pair without removing a pre-existing closer', async () => {
    await type('$');
    expect(key('Backspace')).toBe(true);
    expect(withCursor()).toBe('|');
    await type('\\left(');
    expect(key('Backspace')).toBe(true);
    expect(withCursor()).toBe('\\left|');
    startAt('\\command¦}');
    await type('{');
    key('Backspace');
    expect(model.getValue().endsWith('}')).toBe(true);
});

it('recomputes pairing after an earlier line changes and after undo', async () => {
    startAt('{\n\\command¦}');
    await type('{');
    expect(withCursor()).toBe('{\n\\command{|}}');
    await model.undo();
    expect(withCursor()).toBe('{\n\\command|}');
    ed.executeEdits('test', [{range: {startLineNumber: 1, endLineNumber: 1, startColumn: 1, endColumn: 2}, text: ''}]);
    await type('{');
    expect(withCursor()).toBe('\n\\command{|}');
});

it('can complete a prefix at the caret after the suggestion menu closes on movement', async () => {
    startAt('\\fra¦');
    expect(selected()).toBeUndefined();
    expect(key('Tab')).toBe(true);
    expect(withCursor()).toBe('\\frac{|}{}');
    await type('\\ma');
    key('Escape');
    expect(key('Tab')).toBe(true);
    expect(withCursor()).toBe('\\frac{\\ma}{|}');
});

it('accepts a physical Tab while Monaco is resynchronizing focus', async () => {
    await type('\\ma');
    key('ArrowDown');
    const focus = vi.spyOn(ed, 'hasTextFocus').mockReturnValue(false);
    try {
        const input = host.querySelector('textarea')!;
        const event = new KeyboardEvent('keydown', {
            key: '\t', code: 'Tab', bubbles: true, cancelable: true,
        });
        input.dispatchEvent(event);
        expect(event.defaultPrevented).toBe(true);
        expect(withCursor()).toBe('\\mathcal{|}');
    } finally {
        focus.mockRestore();
    }
});

it.each(['equation*', 'pmatrix', 'proof', 'custom-2'])('pairs the complete name %s on Tab', async name => {
    await type('\\begin{' + name);
    key('Tab');
    expect(withCursor()).toBe('\\begin{' + name + '}\n    |\n\\end{' + name + '}');
});

it('adds the end on a typed brace and allows options before pressing Return', async () => {
    await type('  \\begin{figure}');
    expect(withCursor()).toBe('  \\begin{figure}|\n  \\end{figure}');
    await type('[ht]');
    key('Enter');
    expect(withCursor()).toBe('  \\begin{figure}[ht]\n      |\n  \\end{figure}');
});

it('pairs custom environments on a typed brace with or without a placeholder', async () => {
    startAt('  \\begin{my-env¦');
    key('}', true);
    expect(withCursor()).toBe('  \\begin{my-env}|\n  \\end{my-env}');
    await model.undo();
    expect(withCursor()).toBe('  \\begin{my-env|');
    startAt('\\begin{enumerate}\n    \\begin{enumerate¦}\n\\end{enumerate}');
    key('}', true);
    expect(withCursor()).toBe('\\begin{enumerate}\n    \\begin{enumerate}|\n    \\end{enumerate}\n\\end{enumerate}');
});

it.each([
    ['\\', '[', '\\[|\\]'],
    ['\\left', '[', '\\left[|\\right]'],
    ['\\', '(', '\\(|\\)'],
    ['\\left', '(', '\\left(|\\right)'],
    ['\\left\\', '{', '\\left\\{|\\right\\}'],
])('pairs %s%s even when text input bypasses keydown', async (prefix, symbol, expected) => {
    startAt(prefix + '¦');
    ed.trigger('keyboard', 'type', { text: symbol });
    await Promise.resolve();
    expect(withCursor()).toBe(expected);
    await model.undo();
    expect(withCursor()).toBe(prefix + '|');
});

it('does not reinterpret pasted brackets or intercept Tab in plain text and comments', async () => {
    startAt('\\left¦');
    ed.trigger('keyboard', 'paste', { text: '[', pasteOnNewLine: false });
    await Promise.resolve();
    expect(withCursor()).toBe('\\left[|');
    for (const line of ['  ', 'hello', '% \\fra', '\\begin{verbatim}\n\\fra']) {
        startAt(line + '¦');
        expect(key('Tab')).toBe(false);
    }
});

it.each([
    ['\\¦]', '[', '\\[|\\]'],
    ['\\¦)', '(', '\\(|\\)'],
    ['[\\¦]', '[', '[\\[|\\]]'],
    ['\\left¦]', '[', '\\left[|\\right]'],
    ['\\left[\\¦\\right]', '[', '\\left[\\[|\\]\\right]'],
    ['\\left[\\left¦\\right]', '[', '\\left[\\left[|\\right]\\right]'],
    ['\\begin{a}¦\n\\end{a}', 'Tab', '\\begin{a}\n    |\n\\end{a}'],
    ['\\begin{a}¦', 'Tab', '\\begin{a}\n    |\n\\end{a}'],
])('handles a pre-existing closing delimiter or opener at %s', (before, keyName, expected) => {
    startAt(before);
    expect(key(keyName)).toBe(true);
    expect(withCursor()).toBe(expected);
});

it.each([
    ['\\', '[', '\\[|\\]'],
    ['\\left', '[', '\\left[|\\right]'],
    ['\\left', '(', '\\left(|\\right)'],
    ['\\left\\', '{', '\\left\\{|\\right\\}'],
])('waits for the input method to commit %s%s before pairing', async (prefix, symbol, expected) => {
    startAt(prefix + '¦');
    ed.trigger('keyboard', 'compositionStart', {});
    ed.trigger('keyboard', 'type', { text: symbol });
    await Promise.resolve();
    expect(withCursor()).not.toBe(expected);
    ed.trigger('keyboard', 'compositionType', {
        text: symbol, replacePrevCharCnt: 1, replaceNextCharCnt: 0, positionDelta: 0,
    });
    ed.trigger('keyboard', 'compositionEnd', {});
    await Promise.resolve();
    expect(withCursor()).toBe(expected);
});

it.each(['type','composition'])('recognizes a directly committed closing brace through %s', async method => {
    await type('\\begin{proof');
    if (method === 'composition') ed.trigger('keyboard', 'compositionStart', {});
    ed.trigger('keyboard', 'type', { text: '}' });
    if (method === 'composition') {
        ed.trigger('keyboard', 'compositionType', {
            text: '}', replacePrevCharCnt: 1, replaceNextCharCnt: 0, positionDelta: 0,
        });
        ed.trigger('keyboard', 'compositionEnd', {});
    }
    await Promise.resolve();
    expect(withCursor()).toBe('\\begin{proof}|\n\\end{proof}');
});

it.each([
    ['\\overr¦', '\\overrightarrow{|}'],
    ['\\wideh¦', '\\widehat{|}'],
    ['\\leftrighta¦', '\\leftrightarrow|'],
    ['\\approxe¦', '\\approxeq|'],
    ['\\alpha¦', '\\alpha|'],
    ['\\frac¦{}{}', '\\frac{|}{}'],
    ['\\frac{a¦}{}', '\\frac{a}{|}'],
    ['\\frac{a}{b¦}', '\\frac{a}{b}|'],
    ['$\\alpha¦$', '$\\alpha$|'],
    ['$$x¦$$', '$$x$$|'],
    ['\\left[x¦\\right]', '\\left[x\\right]|'],
    ['\\[x¦\\]', '\\[x\\]|'],
    ['\\sqrt{x¦}', '\\sqrt{x}|'],
    ['\\sqrt{(x¦)}', '\\sqrt{(x)|}'],
    ['\\begin{itemize}\n  \\it¦\n\\end{itemize}', '\\begin{itemize}\n  \\item|\n\\end{itemize}'],
])('Tab completes or advances at %s without indenting', (before, expected) => {
    startAt(before);
    expect(key('Tab')).toBe(true);
    expect(withCursor()).toBe(expected);
});

it('takes Tab delivered directly by WebKit without a keyboard event', async () => {
    await type('\\ma');
    key('ArrowDown');
    const event = new InputEvent('beforeinput', {
        data: '\t', inputType: 'insertText', cancelable: true, bubbles: true,
    });
    host.querySelector('textarea')!.dispatchEvent(event);
    expect(event.defaultPrevented).toBe(true);
    expect(withCursor()).toBe('\\mathcal{|}');
});

it('honors selected commands on a legacy Tab and ignores modified Tab', async () => {
    await type('\\ma');
    key('ArrowDown');
    const area = host.querySelector('textarea')!;
    area.dispatchEvent(new KeyboardEvent('keydown', {key: 'Tab', ctrlKey: true, cancelable: true, bubbles: true}));
    expect(withCursor()).toBe('\\ma|');
    area.dispatchEvent(new KeyboardEvent('keydown', {key: 'Unidentified', keyCode: 9, cancelable: true, bubbles: true}));
    expect(withCursor()).toBe('\\mathcal{|}');
});

it.each([
    ['¦x$$', '$$', '$$|x$$'],
    ['¦\nx\n$$', '$$', '$$|\nx\n$$'],
    ['¦x\nand y$', '$', '$|x\nand y$'],
    ['¦\n\ntext $', '$', '$|$\n\ntext $'],
    ['$$x¦', '$', '$$x$|$'],
    ['$$x¦$', '$', '$$x$|$'],
    ['$$x$¦', '$', '$$x$$|'],
    ['$$x¦$$', '$$', '$$x$$|'],
    ['$$x$$ ¦', '$', '$$x$$ $|$'],
    ['$$x$$\n¦', '$', '$$x$$\n$|$'],
    ['¦', '$$$$ $x$', '$$$$ $x$|'],
    ['¦$x$', '$', '$|$$x$'],
    ['¦x$ and $y$', '$', '$|x$ and $y$'],
    ['¦x$ % $$', '$', '$|x$ % $$'],
    ['¦x\\$', '$', '$|$x\\$'],
    ['\\[x¦', ']', '\\[x\\]|'],
    ['\\(x¦)', ')', '\\(x\\)|'],
    ['\\[a[b¦\\]', ']', '\\[a[b]|\\]'],
    ['\\left[a[b¦\\right]', ']', '\\left[a[b]|\\right]'],
    ['\\{\\left\\¦\\}', '{', '\\{\\left\\{|\\right\\}\\}'],
    ['\\left[x¦\\right]', ']', '\\left[x\\right]|'],
    ['\\left(\\left(x¦\\right)', ')', '\\left(\\left(x\\right)|\\right)'],
    ['\\left(x¦\\right)', ')', '\\left(x\\right)|'],
    ['\\[\\[x¦\\]', ']', '\\[\\[x\\]|\\]'],
])('balances the math around %s while typing %s', async (before, keys, expected) => {
    startAt(before);
    await type(keys);
    expect(withCursor()).toBe(expected);
});

async function commit(symbol: string) {
    ed.trigger('keyboard', 'compositionStart', {});
    ed.trigger('keyboard', 'type', { text: symbol });
    await Promise.resolve();
    ed.trigger('keyboard', 'compositionType', {
        text: symbol, replacePrevCharCnt: 1, replaceNextCharCnt: 0, positionDelta: 0,
    });
    ed.trigger('keyboard', 'compositionEnd', {});
    await Promise.resolve();
}

it.each([
    ['\\[x¦\\]', ']', '\\[x\\]|'],
    ['\\left[x¦\\right]', ']', '\\left[x\\right]|'],
    ['\\left(x¦\\right)', ')', '\\left(x\\right)|'],
    ['\\left¦', '|', '\\left||\\right|'],
    ['\\¦', '$', '\\$|'],
    ['% ¦', '$', '% $|'],
    ['¦x$', '$', '$|x$'],
    ['¦', '$$x$$', '$$x$$|'],
    ['$$x¦', '$$', '$$x$$|'],
    ['$$x¦$$', '$$', '$$x$$|'],
    ['$x¦$', '$', '$x$|'],
    ['\\left¦]', '[', '\\left[|\\right]'],
    ['¦x)', '(', '(|x)'],
    ['¦x}', '{', '{|x}'],
])('uses the same rules for marked text at %s with %s', async (before, keys, expected) => {
    startAt(before);
    for (const c of keys) await commit(c);
    expect(withCursor()).toBe(expected);
});

it('completes a command when Tab arrives while the final letter is still marked', async () => {
    await type('\\fr');
    ed.trigger('keyboard', 'compositionStart', {});
    ed.trigger('keyboard', 'compositionType', {text: 'a', replacePrevCharCnt: 0, replaceNextCharCnt: 0, positionDelta: 0});
    await Promise.resolve();
    const area = host.querySelector('textarea')!;
    const tab = new KeyboardEvent('keydown', {
        key: 'Tab', code: 'Tab', keyCode: 9, isComposing: true, bubbles: true, cancelable: true,
    });
    area.dispatchEvent(tab);
    if (ed.inComposition) ed.trigger('keyboard', 'compositionEnd', {});
    await Promise.resolve();
    expect(tab.defaultPrevented).toBe(true);
    expect(withCursor()).toBe('\\frac{|}{}');
    expect(ed.hasTextFocus()).toBe(true);
});

it('leaves Tab to the input method during ordinary composition', async () => {
    await type('abc');
    ed.trigger('keyboard', 'compositionStart', {});
    const event = new KeyboardEvent('keydown', {
        key: 'Tab', code: 'Tab', isComposing: true, cancelable: true, bubbles: true,
    });
    host.querySelector('textarea')!.dispatchEvent(event);
    ed.trigger('keyboard', 'compositionEnd', {});
    await Promise.resolve();
    expect(event.defaultPrevented).toBe(false);
    expect(withCursor()).toBe('abc|');
});

it('reuses generated arguments and environments when braces arrive through the input method', async () => {
    await type('\\begin');
    await commit('{');
    expect(withCursor()).toBe('\\begin{|}');
    await type('eq');
    key('Tab');
    expect(withCursor()).toBe('\\begin{equation}\n    |\n\\end{equation}');
    ed.setValue('');
    await type('\\frac');
    for (const c of '{a}{b}') await commit(c);
    expect(withCursor()).toBe('\\frac{a}{b}|');
});

it('supplies both display math closers immediately after committing the second dollar', async () => {
    await commit('$');
    expect(withCursor()).toBe('$|$');
    await commit('$');
    expect(withCursor()).toBe('$$|$$');
    await commit('x');
    expect(withCursor()).toBe('$$x|$$');
    key('Tab');
    expect(withCursor()).toBe('$$x$$|');
});

it.each([
    ['¦x$', '$$', '$$|x$$'],
    ['¦\nx$', '$$', '$$|\nx$$'],
    ['¦x$ and $y$', '$$', '$$|x$$ and $y$'],
    ['¦x$$ and $y$', '$$', '$$|x$$ and $y$'],
    ['¦x\\$y$', '$$', '$$|x\\$y$$'],
    ['¦x$$ % $', '$$', '$$|x$$ % $'],
])('upgrades an existing closing dollar in place at %s', async (before, text, result) => {
    startAt(before);
    await type(text);
    expect(withCursor()).toBe(result);
});

it.each([
    ['\\frac{a¦}', '\\frac{a}{|}'],
    ['\\dfrac{a + \\sqrt{b}¦}$', '\\dfrac{a + \\sqrt{b}}{|}$'],
    ['\\frac{a¦} {b}', '\\frac{a} {|b}'],
    ['\\frac{a¦}\n{b}', '\\frac{a}\n{|b}'],
    ['\\frac{a}{b¦}', '\\frac{a}{b}|'],
    ['\\text{a¦}', '\\text{a}|'],
])('recognizes a second argument in existing source at %s', (before, result) => {
    startAt(before);
    expect(key('Tab')).toBe(true);
    expect(withCursor()).toBe(result);
});
