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
it('filters environments, accepts pmatrix with Tab, then creates the block', async () => {
    await type('\\be');
    key('Tab');
    expect(withCursor()).toBe('\\begin{|}');
    expect(selected()).toBe('equation');
    await type('{pm');
    expect(selected()).toBe('pmatrix');
    key('Tab');
    expect(withCursor()).toBe('\\begin{pmatrix}|');
    key('Enter');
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
    expect(withCursor()).toBe('\\begin{equation*}|');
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
        expect(withCursor()).toBe('\\begin{equation*}|');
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
