import { useEffect, useState } from 'react';

import { Sheet } from './Details';
import type { Manuscript } from './document';
import { Books, CaretRight, FileText, Folder, FolderOpen, Image, Plus } from './Icons';
import {binary} from '../../local/tex-root.mjs';
import { IconButton, Notice } from './MacControls';
import { FormActions, MacSheet } from './MacSheet';

type Props = {
    doc: Pick<Manuscript, 'files' | 'active' | 'folders'>;
    preview?: string;
    title: string;
    choose: (path: string) => void;
    create?: (path: string, folder: boolean) => void;
};
export function LocalTree({doc, title, choose, media=[], create, preview}:Props & {media?:string[]}) {
    const active = preview || doc.active;
    const [collapsed, toggle] = useState<Record<string, boolean>>({});
    const [selected, select] = useState(active);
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
    const base = selected.slice(0, selected.lastIndexOf('/') + 1);
    function expand(path: string) {
        toggle((prev) => {
            const next = { ...prev };
            for (const dir of Object.keys(next)) if (path.startsWith(dir)) next[dir] = false;
            return next;
        });
    }
    useEffect(() => {
        select(active);
        begin(null);
        expand(active);
    }, [active]);
    function pick(path: string) {
        select(path);
        begin(null);
    }
    function start(kind: 'file' | 'folder') {
        warn('');
        begin(kind);
    }
    function add(raw: string) {
        const folder = creating === 'folder';
        let name = raw.trim().normalize();
        if (!name) return;
        if (!folder) {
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
            /^(node_modules|Evidence)$/i.test(name) ||
            new TextEncoder().encode(name).length > 255
        ) {
            warn('Choose a shorter name without path separators.');
            return;
        }
        if (
            [...Object.keys(doc.files), ...[...directories].map((d) => d.slice(0, -1))].some(
                (p) => p.normalize().toLowerCase() === path.normalize().toLowerCase(),
            )
        ) {
            warn('That name is already in use.');
            return;
        }
        create?.(path, folder);
        pick(folder ? path + '/' : path);
        toggle((prev) => ({ ...prev, [base]: false, [path + '/']: false }));
    }
    function branch(prefix = '', depth = 0): React.ReactNode {
        const names = paths.filter((p) => p.startsWith(prefix));
        const files = names.filter((p) => !p.slice(prefix.length).includes('/'));
        const dirs = [...directories].filter(
            (d) =>
                d.startsWith(prefix) && d !== prefix && !d.slice(prefix.length, -1).includes('/'),
        );
        const indent = { paddingLeft: 10 + depth * 16 };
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
                                aria-pressed={selected === dir}
                                onClick={() => {
                                    pick(dir);
                                    toggle({ ...collapsed, [dir]: !closed });
                                }}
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
                                aria-current={name === doc.active ? 'page' : undefined}
                                data-preview={name===preview || undefined}
                                aria-pressed={selected === name}
                                onClick={() => {
                                    pick(name);
                                    choose(name);
                                }}
                            >
                                <Icon />
                                <span>{name.slice(prefix.length)}</span>
                                {selected!==name && (name===preview || name===doc.active) && <i className="open-indicator" title={name===preview?'In Visual':'In editor'}/>}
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
            <div className="filetree">{branch()}</div>
            {creating && (
                <Sheet>
                    <MacSheet
                        title={creating === 'file' ? 'New file' : 'New folder'}
                        close={() => begin(null)}
                    >
                        <form
                            key={creating}
                            className="tree-create"
                            onSubmit={(e) => {
                                e.preventDefault();
                                add(String(new FormData(e.currentTarget).get('name') || ''));
                            }}
                        >
                            <div className="row">
                                {creating === 'file' ? <FileText /> : <Folder />}
                                <input
                                    data-initial-focus
                                    spellCheck={false}
                                    aria-label={createLabel}
                                    name="name"
                                    placeholder={createLabel}
                                    onKeyDown={(e) => {
                                        if (e.key === 'Escape') {
                                            e.stopPropagation();
                                            begin(null);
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
                            <div className="folder-location">
                                {invalid ? <Notice error>{invalid}</Notice> : base || title}
                            </div>
                            <FormActions cancel={() => begin(null)}>
                                <button className="primary" type="submit">
                                    Create
                                </button>
                            </FormActions>
                        </form>
                    </MacSheet>
                </Sheet>
            )}
        </>
    );
}
