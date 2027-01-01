import type { editor as Editor, IPosition } from 'monaco-editor';
import type { Project } from './main';

// A new tab gets a new Monaco URI. Positions instead belong to the actual
// file, whether opened on its own, in a project or via its compiled source.
function location(directory: string, name: string) {
    return (directory.replace(/\/$/, '') + '/' + name).normalize();
}

const editorKey = (directory: string, name: string) =>
    'yeet:editor:' + location(directory, name);

export function pdfKey(directory: string, file: string) {
    return 'yeet:pdf:' + location(directory, file.replace(/\.(tex|pdf)$/i, '.pdf'));
}

// A tab can be reopened before the last scroll has reached disk.
const offsets = new Map<string, string>();
let offsetTimer: number | undefined;
function flushOffsets() {
    window.clearTimeout(offsetTimer);
    offsetTimer = undefined;
    for (const [key, value] of offsets) storePosition(key, value);
    offsets.clear();
}

export function queueOffset(key: string, value: string) {
    offsets.set(key, value);
    if (offsetTimer === undefined) offsetTimer = window.setTimeout(flushOffsets, 150);
}

export function readPosition(key: string) {
    try {
        return offsets.get(key) ?? localStorage.getItem(key);
    } catch {
        return null;
    }
}

export function storePosition(key: string, value: string) {
    try {
        localStorage.setItem(key, value);
    } catch { /* Reading preferences must never prevent editing or saving. */ }
}

// Import offsets from the previous separate compiled and manual PDF views.
export function importPdfPosition(directory: string, file: string) {
    if (!/\.(tex|pdf)$/i.test(file)) return;
    const key = pdfKey(directory, file);
    if (readPosition(key + ':zoom') !== null || readPosition(key + ':offset') !== null) return;
    const compiled = 'yeet:' + directory + ':' + file.replace(/\.pdf$/i, '.tex');
    const manual = 'yeet:preview:' + directory + ':' + file.replace(/\.tex$/i, '.pdf');
    const legacy = /\.pdf$/i.test(file) ? [manual, compiled] : [compiled, manual];
    const old = legacy.find(k => readPosition(k + ':offset') !== null)
        ?? legacy.find(k => readPosition(k + ':zoom') !== null);
    if (!old) return;
    for (const suffix of [':offset', ':page', ':zoom']) {
        const value = readPosition(old + suffix);
        if (value !== null) storePosition(key + suffix, value);
    }
}

// Read all original keys before moving any, including simultaneous Finder moves.
export function movePositions(before: Project, next: Project, move: (path: string) => string) {
    if (!before.path || !next.path) return;
    flushOffsets();
    const changes = new Map<string, string>();
    const from = before.path, to = next.path;
    function track(name: string, pdf: boolean) {
        const dest = move(name);
        if (from === to && name === dest) return;
        const key = pdf ? pdfKey : editorKey;
        for (const suffix of pdf ? [':offset', ':page', ':zoom'] : ['']) {
            const a = key(from, name) + suffix;
            const b = dest && key(to, dest) + suffix;
            if (a !== b) changes.set(a, b);
        }
    }
    const media = new Set(before.media ?? []);
    for (const name of Object.keys(before.files)) {
        track(name, false);
        // A preview of unsaved source may not exist on disk yet. An actual
        // PDF follows its own path if only its sibling .tex was renamed.
        if (/\.tex$/i.test(name) && !media.has(name.replace(/\.tex$/i, '.pdf')))
            track(name, true);
    }
    for (const name of media) if (/\.pdf$/i.test(name)) track(name, true);
    const writes = new Map<string, string>();
    for (const [a, b] of changes) {
        const value = readPosition(a);
        if (value === null) continue;
        if (b) writes.set(b, value);
        try { localStorage.removeItem(a); } catch { /* optional storage */ }
    }
    for (const [key, value] of writes) storePosition(key, value);
}

function validPoint(p?: IPosition) {
    return !!p && Number.isSafeInteger(p.lineNumber) && p.lineNumber > 0 &&
        Number.isSafeInteger(p.column) && p.column > 0;
}

function restore(editor: Editor.IStandaloneCodeEditor, key: string) {
    const saved = readPosition(key);
    if (!saved) return;
    try {
        const { cursorState, viewState } = JSON.parse(saved) as Editor.ICodeEditorViewState;
        if (!Array.isArray(cursorState) || !cursorState.length ||
            !cursorState.every(s => validPoint(s.position) && validPoint(s.selectionStart)) ||
            !validPoint(viewState?.firstPosition) || !Number.isFinite(viewState.firstPositionDeltaTop) ||
            !Number.isFinite(viewState.scrollLeft)) return;
        // Monaco validates positions against the current text. firstPosition
        // tracks a wrapped line even when the window width has changed.
        editor.restoreViewState({ cursorState, viewState, contributionsState: {} });
    } catch { /* Ignore invalid state from a previous version. */ }
}

const checkpoints = new Set<() => void>();
export function flushPositions() {
    flushOffsets();
    for (const save of checkpoints) save();
}

export function followEditor(
    editor: Editor.IStandaloneCodeEditor,
    prefix: string,
    directory: () => string | undefined,
) {
    let key = '';
    let timer: number | undefined;
    function save() {
        window.clearTimeout(timer);
        if (!key || !editor.getModel()) return;
        const state = editor.saveViewState();
        if (state) storePosition(key, JSON.stringify({
            cursorState: state.cursorState,
            viewState: state.viewState,
        }));
    }
    function later() {
        window.clearTimeout(timer);
        if (key) timer = window.setTimeout(save, 120);
    }
    function detach() {
        save();
        key = '';
    }
    function attach() {
        const path = editor.getModel()?.uri.path;
        const dir = directory();
        if (!dir || !path?.startsWith(prefix)) return;
        const next = editorKey(dir, path.slice(prefix.length));
        restore(editor, next);
        key = next;
    }
    attach();
    checkpoints.add(save);
    const subscriptions = [
        editor.onWillChangeModel(detach),
        editor.onDidChangeModel(attach),
        editor.onDidChangeCursorSelection(later),
        editor.onDidScrollChange(later),
    ];
    return {
        moving(next: Project, file: string) {
            detach();
            if (next.path && file) key = editorKey(next.path, file);
        },
        dispose() {
            detach();
            checkpoints.delete(save);
            for (const subscription of subscriptions) subscription.dispose();
        },
    };
}
