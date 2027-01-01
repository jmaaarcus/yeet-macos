import { useLayoutEffect, useRef, useState } from 'react';
import type { ChangeItems } from './fileChanges';
import type { FileTreeState } from './fileView';

import { countWords } from '../studio/document';
import { LocalTree } from '../studio/FolderTree';
import { CaretRight } from '../studio/Icons';
import { useOutline } from '../studio/Outline';
import { ProjectTabs } from '../studio/ProjectTabs';

export function sidebarWidth(windowWidth: number, requested: number) {
    return Math.min(windowWidth * 0.36, Math.max(windowWidth * 0.15, requested));
}

type Props = {
    tree?: FileTreeState;
    dirtyFiles?: ReadonlySet<string>;
    folders: string[];
    media: string[];
    preview: string;
    changeItems?: ChangeItems | undefined;
    create?: ((path: string, folder: boolean) => void) | undefined;
    files: Record<string, string>;
    active: string;
    root: string;
    name: string;
    choose: (name: string, pos?: number) => void;
};
export function Navigation({
    tree,
    dirtyFiles,
    files,
    active,
    root,
    name,
    choose,
    folders,
    media,
    preview,
    create,
    changeItems,
}: Props) {
    const [tab, set] = useState<'Files' | 'Outline'>('Files');
    const panel = useRef<HTMLDivElement>(null);
    useLayoutEffect(() => {
        if (panel.current) panel.current.scrollTop = tab === 'Files' ? tree?.scroll.current ?? 0 : 0;
    }, [tab, tree?.scroll]);
    const { visible, collapsed, setCollapsed } = useOutline({ files, root });
    function toggle(id: string) {
        const copy = new Set(collapsed);
        if (!copy.delete(id)) copy.add(id);
        setCollapsed(copy);
    }
    return (
        <aside className="sidebar">
            <ProjectTabs selected={tab} choose={set} />
            <div
                className="scroll"
                id="project-panel"
                ref={panel}
                onScroll={(event) => {
                    if (tab === 'Files') tree?.scrolled(event.currentTarget.scrollTop);
                }}
                role="tabpanel"
                aria-labelledby={'project-tab-' + tab}
            >
                <div className="files-panel" hidden={tab !== 'Files'}>
                    <LocalTree
                        state={tree}
                        dirtyFiles={dirtyFiles}
                        doc={{ files, active, folders }}
                        media={media}
                        preview={preview}
                        changeItems={changeItems}
                        {...(create ? { create } : {})}
                        title={name}
                        choose={choose}
                    />
                </div>
                <div className="outline" hidden={tab !== 'Outline'}>
                    {visible.map(({ section: s, parent, depth }) => (
                        <div
                            className="section"
                            key={s.key}
                            style={{ paddingLeft: depth * 12 }}
                        >
                            {parent ? (
                                <button
                                    className="outline-toggle"
                                    aria-label={s.name}
                                    aria-expanded={!collapsed.has(s.key)}
                                    onClick={() => toggle(s.key)}
                                >
                                    <CaretRight />
                                </button>
                            ) : (
                                <span className="outline-spacer" />
                            )}
                            <button
                                className="toc"
                                title={s.name}
                                onClick={() => choose(s.file, s.from)}
                            >
                                <span>{s.name}</span>
                                <small>
                                    {countWords(
                                        files[s.file]!.slice(s.to, s.end),
                                    )}
                                </small>
                            </button>
                        </div>
                    ))}
                    {!visible.length && <p>Section headings appear here.</p>}
                </div>
            </div>
        </aside>
    );
}
