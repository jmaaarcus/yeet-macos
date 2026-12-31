import { useState } from 'react';

import { countWords } from '../studio/document';
import { LocalTree } from '../studio/FolderTree';
import { CaretRight } from '../studio/Icons';
import { useOutline } from '../studio/Outline';
import { ProjectTabs } from '../studio/ProjectTabs';

type Props = {
    folders: string[];
    media: string[];
    preview: string;
    create?: ((path: string, folder: boolean) => void) | undefined;
    files: Record<string, string>;
    active: string;
    root: string;
    name: string;
    choose: (name: string, pos?: number) => void;
};
export function Navigation({
    files,
    active,
    root,
    name,
    choose,
    folders,
    media,
    preview,
    create,
}: Props) {
    const [tab, set] = useState<'Files' | 'Outline'>('Files');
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
                role="tabpanel"
                aria-labelledby={'project-tab-' + tab}
            >
                <div className="files-panel" hidden={tab !== 'Files'}>
                    <LocalTree
                        doc={{ files, active, folders }}
                        media={media}
                        preview={preview}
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
