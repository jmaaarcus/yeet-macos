import { useLayoutEffect, useRef, useState, type Dispatch, type SetStateAction } from 'react';
import type { Project } from './main';

type Folders = Record<string, boolean>; // Directory names end with a slash. True means closed.
export type FileTreeState = {
    collapsed: Folders;
    toggle: Dispatch<SetStateAction<Folders>>;
    scroll: { current: number };
    scrolled: (top: number) => void;
};
const key = (path: string) => 'yeet:files:' + path.normalize();

export function forgetFileView(path: string) {
    try {
        localStorage.removeItem(key(path));
        localStorage.removeItem('active:' + path);
    } catch { /* Storage is optional. */ }
}

export function readFileView(doc: Project) {
    const result = { active: '', root: '', preview: '', collapsed: {} as Folders, scroll: 0 };
    // A standalone source and its containing project share doc.path.
    // Opening the source separately must not change the project's selection.
    if (!doc.project || !doc.path) return result;
    try {
        const saved = JSON.parse(localStorage.getItem(key(doc.path)) || '{}');
        const active = saved.active ?? localStorage.getItem('active:' + doc.path);
        if (typeof active === 'string' && Object.hasOwn(doc.files, active)) result.active = active;
        if (typeof saved.root === 'string' && Object.hasOwn(doc.files, saved.root)) result.root = saved.root;
        if (typeof saved.preview === 'string' && doc.media?.includes(saved.preview)) result.preview = saved.preview;
        if (Number.isFinite(saved.scroll) && saved.scroll > 0) result.scroll = saved.scroll;
        if (!saved.collapsed) return result;
        const paths = [
            ...Object.keys(doc.files),
            ...(doc.media ?? []),
            ...(doc.createdFolders ?? []).map(f => f + '/'),
        ];
        for (const path of paths) {
            for (let i = path.indexOf('/'); i >= 0; i = path.indexOf('/', i + 1)) {
                const dir = path.slice(0, i + 1);
                const value = saved.collapsed?.[dir];
                if (typeof value === 'boolean') result.collapsed[dir] = value;
            }
        }
    } catch { /* A stale preference must not prevent opening a project. */ }
    return result;
}

export function remapFolders(folders: Folders, path: (name: string) => string) {
    const next: Folders = {};
    for (const [dir, closed] of Object.entries(folders)) {
        const dest = path(dir.slice(0, -1));
        if (dest) next[dest + '/'] = closed;
    }
    return next;
}

export function revealFile(folders: Folders, file: string) {
    const parents = Object.keys(folders).filter(dir => folders[dir] && file.startsWith(dir));
    if (!parents.length) return folders;
    const next = { ...folders };
    for (const dir of parents) next[dir] = false;
    return next;
}

// Lives in Workspace, outside the sidebar that unmounts on every tab change.
export function useFileTree(
    initial: ReturnType<typeof readFileView>, path: string | undefined,
    active: string, root: string, preview: string,
): FileTreeState {
    const [collapsed, toggle] = useState(initial.collapsed);
    const scroll = useRef(initial.scroll);
    const pending = useRef<number | undefined>(undefined);
    function save() {
        if (!path) return;
        try {
            localStorage.setItem(key(path), JSON.stringify({
                active, root, preview, collapsed, scroll: scroll.current,
            }));
        } catch { /* Keep per-tab state even if storage is full. */ }
    }
    useLayoutEffect(() => {
        save();
        return () => window.clearTimeout(pending.current);
    }, [path, active, root, preview, collapsed]);
    function scrolled(top: number) {
        scroll.current = top;
        window.clearTimeout(pending.current);
        pending.current = window.setTimeout(save, 150);
    }
    return { collapsed, toggle, scroll, scrolled };
}
