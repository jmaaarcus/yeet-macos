import { afterEach, expect, it, vi } from 'vitest';
import type { editor as Editor } from 'monaco-editor';
import { flushPositions, followEditor, importPdfPosition, movePositions, pdfKey, queueOffset, readPosition } from './positions';
import { fileChanges } from './fileChanges';

function state(line: number, first: number) {
    return {
        cursorState: [{ selectionStart: { lineNumber: line, column: 4 },
            position: { lineNumber: line, column: 10 }, inSelectionMode: true }],
        viewState: { firstPosition: { lineNumber: first, column: 21 }, firstPositionDeltaTop: -9, scrollLeft: 30 },
        contributionsState: {},
    };
}

function model(directory: string, first = 'main.tex', prefix = '/yeet/tab/') {
    let file = first;
    let view = state(1, 1);
    function signal() {
        const handlers = new Set<() => void>();
        return {
            on: (fn: () => void) => { handlers.add(fn); return { dispose: () => handlers.delete(fn) }; },
            fire: () => handlers.forEach(fn => fn()),
        };
    }
    const will = signal(), did = signal(), cursor = signal(), scroll = signal();
    const editor = {
        getModel: () => ({uri:{path:prefix + file}}),
        saveViewState: () => ({ ...view, contributionsState: { search: 'should not be stored' } }),
        restoreViewState: (value: typeof view) => { view = value; },
        onWillChangeModel: will.on, onDidChangeModel: did.on,
        onDidChangeCursorSelection: cursor.on, onDidScrollChange: scroll.on,
    } as unknown as Editor.IStandaloneCodeEditor;
    const controller = followEditor(editor, prefix, () => directory);
    return {
        ...controller,
        current: () => view,
        edit(line: number, top: number) { view = state(line, top); cursor.fire(); scroll.fire(); },
        open(name: string) { will.fire(); file = name; view = state(1, 1); did.fire(); },
    };
}

afterEach(() => {
    flushPositions();
    localStorage.clear();
});

it('restores each source including an offscreen caret after rapid file switches, tab remount and quit', () => {
    const a = model('/project');
    a.edit(205, 44);
    a.open('part/chapter.tex');
    expect(a.current()).toEqual(state(1, 1));
    a.edit(320, 300);
    a.open('main.tex');
    expect(a.current()).toEqual(state(205, 44));
    a.dispose();
    const other = model('/other');
    expect(other.current()).toEqual(state(1, 1));
    other.dispose();
    const resumed = model('/project', 'part/chapter.tex', '/yeet/reopened/');
    expect(resumed.current()).toEqual(state(320, 300));
    resumed.edit(407, 391);
    flushPositions();
    expect(JSON.stringify(localStorage)).not.toContain('should not be stored');
    const restart = model('/project', 'part/chapter.tex', '/yeet/restarted/');
    expect(restart.current()).toEqual(state(407, 391));
    restart.dispose();
    resumed.dispose();
});

it('keeps cursor and PDF anchors on folder moves and forgets removed sources', () => {
    const doc = { path:'/book', files: { 'old/đề.tex':'' }, media:['old/đề.pdf'] };
    const a = model('/book', 'old/đề.tex');
    a.edit(50, 16);
    const change = fileChanges(['old'], 'new');
    const moved = change.project(doc);
    const old = pdfKey('/book', 'old/đề.pdf');
    queueOffset(old + ':offset', '5.42');
    localStorage.setItem(old + ':zoom', '170');
    a.moving(moved, 'new/đề.tex');
    movePositions(doc, moved, change.path);
    a.open('new/đề.tex');
    expect(a.current()).toEqual(state(50,16));
    const pdf = pdfKey('/book', 'new/đề.tex'.normalize('NFD'));
    expect(readPosition(pdf + ':offset')).toBe('5.42');
    expect(readPosition(pdf + ':zoom')).toBe('170');
    expect(readPosition(old + ':zoom')).toBeNull();
    a.dispose();
    const remove = fileChanges(['new']);
    movePositions(moved, remove.project(moved), remove.path);
    const recreated = model('/book', 'new/đề.tex');
    expect(recreated.current()).toEqual(state(1,1));
    recreated.dispose();
    expect(readPosition(pdf + ':offset')).toBeNull();
});

it('shares a single PDF position between Files and Compile, including a previous saved offset', () => {
    const key = pdfKey('/book', 'notes/a.pdf');
    expect(key).toEqual(pdfKey('/book/notes', 'a.tex'));
    expect(key).not.toEqual(pdfKey('/book', 'a.tex'));
    localStorage.setItem('yeet:preview:/book:notes/a.pdf:offset', '4.1');
    localStorage.setItem('yeet:preview:/book:notes/a.pdf:zoom', '160');
    importPdfPosition('/book', 'notes/a.tex');
    expect(readPosition(key + ':offset')).toBe('4.1');
    expect(readPosition(key + ':zoom')).toBe('160');
    queueOffset(key + ':offset', '5.76');
    importPdfPosition('/book', 'notes/a.pdf');
    expect(readPosition(key + ':offset')).toBe('5.76');
    flushPositions();
    expect(localStorage.getItem(key + ':offset')).toBe('5.76');
});

it('restores real Monaco view states after a model change and a fresh instance, clamping shorter files', async () => {
    vi.stubGlobal('matchMedia', () => ({
        matches: false, addListener() {}, removeListener() {}, addEventListener() {}, removeEventListener() {},
    }));
    vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({
        measureText: () => ({ width: 8 }),
        fillRect() {}, clearRect() {}, getImageData: () => ({ data: [] }),
    } as unknown as CanvasRenderingContext2D);
    const api = await import('monaco-editor/esm/vs/editor/editor.api');
    const { latexOptions } = await import('../lib/monaco/latexOptions');
    const host = document.createElement('div');
    document.body.appendChild(host);
    const text = 'A sample sentence.\n'.repeat(340);
    const create = (name: string, body = text) => api.editor.createModel(body, 'plaintext', api.Uri.file('/yeet/' + name));
    const a = create('a/chapter.tex'), b = create('a/other.tex'), restart = create('b/chapter.tex');
    const short = create('c/chapter.tex', 'X\nend');
    function open(prefix: string, model: Editor.ITextModel) {
        const ed = api.editor.create(host, {
            ...latexOptions, model, automaticLayout: false, dimension: { width: 630, height: 340 },
        });
        const tracker = followEditor(ed, prefix, () => '/my book');
        return { ed, close() { tracker.dispose(); ed.dispose(); } };
    }
    let tab = open('/yeet/a/', a);
    try {
        const caret = { lineNumber: 207, column: 10 };
        tab.ed.setPosition(caret);
        tab.ed.setScrollTop(1023);
        const scroll = tab.ed.getScrollTop();
        expect(scroll).toBeGreaterThan(0);
        tab.ed.setModel(b);
        tab.ed.setPosition({ lineNumber: 65, column: 3 });
        tab.ed.setScrollTop(258);
        tab.ed.setModel(a);
        expect(tab.ed.getPosition()).toMatchObject(caret);
        expect(tab.ed.getScrollTop()).toBe(scroll);
        tab.close();
        tab = open('/yeet/b/', restart);
        expect(tab.ed.getPosition()).toMatchObject(caret);
        expect(tab.ed.getScrollTop()).toBe(scroll);
        tab.close();
        tab = open('/yeet/c/', short);
        expect(tab.ed.getPosition()).toMatchObject({lineNumber: 2, column: 4});
        expect(tab.ed.getScrollTop()).toBe(0);
    } finally {
        tab.close();
        for (const model of [a, b, restart, short]) model.dispose();
        host.remove();
        vi.restoreAllMocks();
        vi.unstubAllGlobals();
    }
}, 30000);
