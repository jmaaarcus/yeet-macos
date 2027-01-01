import { windows, trashLabel } from '../app/platform';
import { useEffect, useRef, useState, type MouseEvent } from 'react';
import { itemPaths, type ChangeItems } from '../app/fileChanges';
import { revealFile, type FileTreeState } from '../app/fileView';

import { Picker } from './Picker';
import { Sheet } from './Details';
import type { Manuscript } from './document';
import { Books, CaretRight, FileText, Folder, FolderOpen, Image, Plus } from './Icons';
import {binary} from '../../local/tex-root.mjs';
import { IconButton, Notice } from './MacControls';
import { FormActions, MacSheet } from './MacSheet';

type Props = {
    state?: FileTreeState | undefined;
    dirtyFiles?: ReadonlySet<string> | undefined;
    doc: Pick<Manuscript, 'files' | 'active' | 'folders'>;
    preview?: string;
    title: string;
    choose: (path: string) => void;
    changeItems?: ChangeItems | undefined;
    create?: (path: string, folder: boolean) => void;
};
export function LocalTree({doc, title, choose, media=[], create, preview, changeItems, state, dirtyFiles}:Props & {media?:string[]}) {
    const active = preview || doc.active;
    const [local, setLocal] = useState<Record<string, boolean>>({});
    const collapsed = state?.collapsed ?? local;
    const toggle = state?.toggle ?? setLocal;
    const [selection, select] = useState([active]);
    const selected = selection.at(-1) ?? '';
    const anchor = useRef(active);
    const tree = useRef<HTMLDivElement>(null);
    const [rename, renaming] = useState('');
    const [destination, moveTo] = useState('');
    const [deleting, removing] = useState<string[]>([]);
    const [pending, wait] = useState(false);
    const folderItem = rename.endsWith('/');
    const oldPath = rename.replace(/\/$/, '');
    const filename = oldPath.split('/').pop()!;
    const ext = folderItem || !filename.includes('.') ? '' : filename.slice(filename.lastIndexOf('.'));
    const [creating, begin] = useState<'file' | 'folder' | null>(null);
    const createLabel = creating === 'file' ? 'File' : 'Folder';
    const [invalid, warn] = useState('');
    const paths = [...new Set([...Object.keys(doc.files), ...media])].filter(
        (p) => !/^Evidence\//i.test(p),
    );
    const directories = new Set<string>();
    for (const path of [...paths, ...(doc.folders || []).map((f) => f + '/')]) {
        let prefix = '';
        for (const segment of path.split('/').slice(0, -1)) {
            prefix += segment + '/';
            directories.add(prefix);
        }
    }
    const exists = (item: string) => directories.has(item) || paths.includes(item);
    // Finder can remove the selected folder while another source remains open.
    const location = rename ? oldPath : exists(selected) ? selected : '';
    const original = location.slice(0, location.lastIndexOf('/') + 1);
    const base = rename ? destination : original;
    const destinations = rename ? ['', ...[...directories].filter((d) =>
        !folderItem || !d.startsWith(rename)).sort((a,b) => a.localeCompare(b))] : [];
    useEffect(() => {
        if (!rename && !deleting.length && !(selection.length > 1 && tree.current?.contains(document.activeElement)))
            pick(active);
    }, [active]);
    function pick(path: string) {
        anchor.current = path;
        select([path]);
        begin(null);
    }
    function click(e: MouseEvent<HTMLButtonElement>, path: string, closed?: boolean) {
        e.currentTarget.focus({ preventScroll: true });
        if (e.shiftKey || e.metaKey || e.ctrlKey) {
            const rows = Array.from(tree.current!.querySelectorAll<HTMLButtonElement>('button.filename'), (b) => b.title);
            const a = rows.indexOf(anchor.current);
            if (e.shiftKey && a !== -1) {
                const b = rows.indexOf(path);
                const range = rows.slice(Math.min(a, b), Math.max(a, b) + 1);
                if (a > b) range.reverse();
                select(e.metaKey || e.ctrlKey ? [...new Set([...selection, ...range])] : range);
            } else {
                anchor.current = path;
                select(selection.includes(path) ? selection.filter((p) => p !== path) : [...selection.filter(Boolean), path]);
            }
            return;
        }
        if (e.detail > 1 && changeItems) return;
        pick(path);
        if (closed !== undefined) toggle({ ...collapsed, [path]: !closed });
        else choose(path);
    }
    function startRename(e: MouseEvent<HTMLButtonElement>, path: string, closed?: boolean) {
        if (!changeItems || e.shiftKey || e.metaKey || e.ctrlKey) return;
        if (closed !== undefined && e.detail === 2) toggle({ ...collapsed, [path]: !closed });
        pick(path);
        warn('');
        const item = path.replace(/\/$/, '');
        moveTo(item.slice(0, item.lastIndexOf('/') + 1));
        renaming(path);
    }
    function dismiss() {
        begin(null);
        renaming('');
        removing([]);
        warn('');
    }
    async function submit(paths: string[], to?: string) {
        if (pending || !changeItems) return;
        wait(true);
        try {
            await changeItems(paths, to);
            if (to) toggle((before) => revealFile(before, to));
            pick(to ? to + (folderItem ? '/' : '') : '');
            dismiss();
        } catch (e) {
            warn(String(e));
        } finally {
            wait(false);
        }
    }
    function start(kind: 'file' | 'folder') {
        warn('');
        begin(kind);
    }
    function add(raw: string) {
        const folder = creating === 'folder';
        let name = raw.trim().normalize();
        if (!name) return;
        if (rename) {
            if (ext && !name.endsWith(ext)) name += ext;
        } else if (!folder) {
            name = name.replace(/(?:\.tex)+$/i, '').trim();
            if (!name || name.includes('.')) {
                warn('Enter a file name without an extension.');
                return;
            }
            name += '.tex';
        }
        const path = base + name;
        if (
            !/^[\p{L}\p{M}\p{N}_][\p{L}\p{M}\p{N} ._()-]*$/u.test(name) ||
            path.length >= 370 ||
            /^(node_modules|Evidence|target)$/i.test(name) ||
            new TextEncoder().encode(name).length > 255
        ) {
            warn('Choose a shorter name without path separators.');
            return;
        }
        if (
            [...paths, ...[...directories].map((d) => d.slice(0, -1))].some(
                (p) => p !== oldPath && p.normalize().toLowerCase() === path.normalize().toLowerCase(),
            )
        ) {
            warn('That name is already in use.');
            return;
        }
        if (rename) {
            if (oldPath === path) dismiss();
            else void submit([oldPath], path);
            return;
        }
        create?.(path, folder);
        pick(folder ? path + '/' : path);
        if (base) toggle((prev) => revealFile(prev, path));
    }
    function branch(prefix = '', depth = 0): React.ReactNode {
        const names = paths.filter((p) => p.startsWith(prefix));
        const files = names.filter((p) => !p.slice(prefix.length).includes('/'));
        const dirs = [...directories].filter(
            (d) =>
                d.startsWith(prefix) && d !== prefix && !d.slice(prefix.length, -1).includes('/'),
        );
        // Leave room for the disclosure arrow, icon, a truncated label and the count.
        const indent = { paddingLeft: 'min(' + (10 + depth * 16) + 'px, max(0px, 100% - 104px))' };
        return (
            <>
                {dirs.sort().map((dir) => {
                    const children = names.filter((p) => p.startsWith(dir));
                    const closed =
                        collapsed[dir] ??
                        (children.length > 0 &&
                            children.every(binary) &&
                            !selected.startsWith(dir));
                    const Icon = closed ? Folder : FolderOpen;
                    return (
                        <div key={dir}>
                            <button
                                className="filename directory"
                                style={indent}
                                title={dir}
                                aria-expanded={!closed}
                                aria-pressed={selection.includes(dir)}
                                onClick={(e) => click(e, dir, closed)}
                                onDoubleClick={(e) => startRename(e, dir, closed)}
                            >
                                <CaretRight className="chevron" />
                                <Icon weight="duotone" />
                                <span>{dir.slice(prefix.length, -1)}</span>
                                <small>{children.length}</small>
                            </button>
                            {!closed && branch(dir, depth + 1)}
                        </div>
                    );
                })}
                {files
                    .sort((a, b) => a.localeCompare(b))
                    .map((name) => {
                        const dirty = dirtyFiles?.has(name);
                        const Icon =
                            binary(name) && !/\.pdf$/i.test(name)
                                ? Image
                                : name.endsWith('.bib')
                                  ? Books
                                  : FileText;
                        return (
                            <button
                                key={name}
                                className="filename"
                                style={indent}
                                title={name}
                                aria-description={dirty ? 'Unsaved changes' : undefined}
                                aria-current={name === doc.active ? 'page' : undefined}
                                data-preview={name===preview || undefined}
                                aria-pressed={selection.includes(name)}
                                onClick={(e) => click(e, name)}
                                onDoubleClick={(e) => startRename(e, name)}
                            >
                                <Icon />
                                <span>{name.slice(prefix.length)}</span>
                                {dirty && <i className="open-indicator" aria-hidden="true" />}
                            </button>
                        );
                    })}
            </>
        );
    }
    return (
        <>
            <div className="folder-head">
                <button title={title} aria-pressed={selected === ''} onClick={() => pick('')}>
                    <FolderOpen weight="duotone" />
                    <span>{title}</span>
                </button>
                {create && (
                    <>
                        <IconButton label="New file" onClick={() => start('file')}>
                            <Plus />
                        </IconButton>
                        <IconButton label="New folder" onClick={() => start('folder')}>
                            <Folder />
                        </IconButton>
                    </>
                )}
            </div>
            <div className="filetree" ref={tree} onKeyDown={(e) => {
                if (!changeItems || !(e.metaKey || (windows && e.ctrlKey)) || !['Backspace', 'Delete'].includes(e.key)) return;
                e.preventDefault();
                e.stopPropagation();
                if (e.repeat) return;
                const paths = itemPaths(selection.filter(exists));
                if (paths.length) {
                    warn('');
                    removing(paths);
                }
            }}>{branch()}</div>
            {deleting.length > 0 && (
                <Sheet>
                    <MacSheet title={'Move to ' + trashLabel + '?'} size="prompt" close={dismiss} busy={pending}>
                        <div className="tree-delete">
                            <p>{deleting.length === 1 ? deleting[0] : deleting.length + ' selected items'}</p>
                            {deleting.some((name) => directories.has(name + '/')) && (
                                <p>All contents of selected folders will move to {trashLabel}, including files hidden in Yeet.</p>
                            )}
                            {invalid && <Notice error>{invalid}</Notice>}
                        </div>
                        <FormActions cancel={dismiss} busy={pending}>
                            <button className="destructive" disabled={pending} onClick={() => void submit(deleting)}>
                                Move to {trashLabel}
                            </button>
                        </FormActions>
                    </MacSheet>
                </Sheet>
            )}
            {(creating || rename) && (
                <Sheet>
                    <MacSheet
                        title={rename ? (folderItem ? 'Rename folder' : 'Rename file') : creating === 'file' ? 'New file' : 'New folder'}
                        busy={pending}
                        close={dismiss}
                    >
                        <form
                            key={creating || rename}
                            className="tree-create"
                            onSubmit={(e) => {
                                e.preventDefault();
                                add(String(new FormData(e.currentTarget).get('name') || ''));
                            }}
                        >
                            <div className="row">
                                {(rename ? !folderItem : creating === 'file') ? <FileText /> : <Folder />}
                                <input
                                    data-initial-focus
                                    spellCheck={false}
                                    aria-label={rename ? 'Name' : createLabel}
                                    defaultValue={filename}
                                    disabled={pending}
                                    onFocus={(e) => {
                                        if (rename) e.currentTarget.setSelectionRange(0, filename.length - ext.length);
                                    }}
                                    name="name"
                                    placeholder={createLabel}
                                    onKeyDown={(e) => {
                                        if (e.key === 'Escape') {
                                            e.stopPropagation();
                                            dismiss();
                                        }
                                        if (e.key === 'Enter' && e.nativeEvent.isComposing)
                                            e.preventDefault();
                                    }}
                                    onChange={(e) => {
                                        if (
                                            creating === 'file' &&
                                            /(?:\.tex)+$/i.test(e.currentTarget.value)
                                        )
                                            e.currentTarget.value = e.currentTarget.value.replace(
                                                /(?:\.tex)+$/i,
                                                '',
                                            );
                                        warn('');
                                    }}
                                    required
                                />
                            </div>
                            {rename && destinations.length > 1 && (
                                <Picker
                                    label="Folder"
                                    value={destination}
                                    options={destinations}
                                    display={(folder) => folder ? folder.slice(0, -1) : title}
                                    choose={(folder) => { moveTo(folder); warn(''); }}
                                    disabled={pending}
                                />
                            )}
                            {(invalid || !rename || destinations.length === 1) && (
                                <div className="folder-location">
                                    {invalid ? <Notice error>{invalid}</Notice> : base || title}
                                </div>
                            )}
                            <FormActions cancel={dismiss} busy={pending}>
                                <button className="primary" type="submit" disabled={pending}>
                                    {rename ? (destination === original ? 'Rename' : 'Move') : 'Create'}
                                </button>
                            </FormActions>
                        </form>
                    </MacSheet>
                </Sheet>
            )}
        </>
    );
}
