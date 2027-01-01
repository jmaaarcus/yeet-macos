import { relocateTeX, type PathEdit } from '../studio/relocateTeX';
import type { Project } from './main';

export type ChangeItems = (paths: string[], to?: string) => Promise<void>;

export function itemPaths(selection: string[]) {
    const names = new Set(selection.map((p) => p.replace(/\/$/, '')));
    return [...names].filter((name) => {
        if (!name) return false;
        for (let slash = name.indexOf('/'); slash >= 0; slash = name.indexOf('/', slash + 1))
            if (names.has(name.slice(0, slash))) return false;
        return true;
    });
}

// Use the same path transform for the tab, saved baselines, previews and recovery.
export function fileChanges(paths: string[], to?: string) {
    const names = new Set(paths);
    function path(name: string) {
        let prefix = name;
        while (prefix) {
            if (names.has(prefix)) return to ? to + name.slice(prefix.length) : '';
            if (!prefix.includes('/')) break;
            prefix = prefix.slice(0, prefix.lastIndexOf('/'));
        }
        return name;
    }
    function files(before: Project['files']) {
        return Object.fromEntries(
            Object.entries(before).map(([p, text]) => [path(p), text] as const).filter(([p]) => p),
        );
    }
    function project(doc: Project): Project {
        return {
            ...doc,
            files: files(doc.files),
            media: doc.media?.map(path).filter(Boolean) ?? [],
            ...(doc.inputs ? { inputs: doc.inputs.map(path).filter(Boolean) } : {}),
            createdFolders: doc.createdFolders?.map(path).filter(Boolean) ?? [],
        };
    }
    return { path, files, project };
}

export type DiskTree = {
    tab: string;
    path: string;
    folder: string;
    paths: Record<string, string>;
    added: Project['files'];
    media: string[];
    inputs?: string[];
    refreshed: string[];
};

// Disk updates contain an exact mapping for each changed path. Never treat
// a name as a prefix (a folder "a" and a file "ab.tex" can coexist).
export function mergeDiskTree(doc: Project, baseline: Project['files'], tree: DiskTree) {
    const path = (name: string) => Object.hasOwn(tree.paths, name) ? tree.paths[name]! : name;
    const drafts = Object.entries(doc.files).filter(([key, value]) =>
        !path(key) && baseline[key] !== value);
    function merge(files: Project['files']) {
        const result = { ...tree.added };
        for (const [key, value] of Object.entries(files)) {
            const name = path(key);
            if (name) result[name] = value;
        }
        return result;
    }
    const next: Project = {
        ...doc, tab: tree.tab, path: tree.path, folder: tree.folder,
        files: merge(doc.files), media: tree.media, inputs: tree.inputs ?? [],
        createdFolders: doc.createdFolders?.map(path).filter(Boolean) ?? [],
    };
    return { next, baseline: merge(baseline), path, drafts };
}

// Compute editor changes and disk changes from their own pre-move snapshots.
// A rename may save a rewritten path, but must never save an unrelated draft.
export async function repairReferences(
    before: Project,
    baseline: Project['files'],
    next: Project,
    saved: Project['files'],
    path: (name: string) => string,
    persist: (changes: Record<string, [string, string]>) => Promise<string[]>,
) {
    const patches = new Map<string, PathEdit[]>();
    const editor = relocateTeX(before, path, patches);
    const dirty = Object.keys(before.files).some((name) => before.files[name] !== baseline[name]);
    const disk = dirty ? relocateTeX({ ...before, files: baseline }, path) : editor;
    Object.assign(next.files, editor);
    const changes: Record<string, [string, string]> = {};
    for (const [name, text] of Object.entries(disk)) {
        if (Object.hasOwn(saved, name)) changes[name] = [saved[name]!, text];
    }
    const names = Object.keys(changes);
    const failed = names.length ? await persist(changes).catch(() => names) : [];
    for (const name of names) if (!failed.includes(name)) saved[name] = disk[name]!;
    return { failed, patches };
}
