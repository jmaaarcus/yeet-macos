import { windows, displayPath } from '../app/platform';
import type { ReactNode } from 'react';
import { FolderOpen, Plus, Trash } from './Icons';
import { EmptyState, Loading } from './MacControls';
import { FormRows } from './MacSheet';

export type RecentProject = {
    id: string;
    title: string;
    stamp: number;
    identity?: string;
    directory?: string | undefined;
};
type Props = {
    tools?: ReactNode;
    mark: string;
    busy: boolean;
    create: () => void;
    openFolder: () => void;
    openRecent: (id: string) => void;
    manage: (project: RecentProject) => void;
    listing: boolean;
    recent: RecentProject[];
};
export function ProjectsView({
    tools,
    mark,
    busy,
    create,
    openFolder,
    openRecent,
    manage,
    listing,
    recent,
}: Props) {
    return (
        <>
            <main className="scroll">
                <section className="home-content">
                    <div className="home-heading">
                        <img src={mark} alt="" />
                        <h1 className="display-title">Projects</h1>
                        {tools}
                    </div>
                    <div className="row home-actions">
                        <button
                            className="primary"
                            disabled={busy}
                            onClick={create}
                        >
                            <Plus /> New Project
                        </button>
                        <button disabled={busy} onClick={openFolder}>
                            <FolderOpen />
                            Open Folder
                        </button>
                    </div>
                    <h4>Recent projects</h4>
                    {listing ? (
                        <Loading>Loading projects…</Loading>
                    ) : !recent.length ? (
                        <EmptyState>
                            Start a project or open an existing folder.
                        </EmptyState>
                    ) : null}
                    {!!recent.length && (
                        <FormRows>
                            {recent.map((r) => (
                                <div key={r.id} className="recent-project">
                                    <button
                                        disabled={busy}
                                        className="project"
                                        onClick={() => openRecent(r.id)}
                                        onKeyDown={(e) => {
                                            if ((e.metaKey || (windows && e.ctrlKey)) && ['Backspace', 'Delete'].includes(e.key)) {
                                                e.preventDefault();
                                                manage(r);
                                            }
                                        }}
                                    >
                                        <FolderOpen weight="duotone" />
                                        <span
                                            className="recent-name"
                                            title={r.directory && displayPath(r.directory)}
                                        >
                                            <b>{r.title}</b>
                                            <small>{r.directory ? displayPath(r.directory) : 'Draft'}</small>
                                        </span>
                                        <small>
                                            {new Date(r.stamp).toLocaleString(
                                                undefined,
                                                {
                                                    dateStyle: 'medium',
                                                    timeStyle: 'short',
                                                },
                                            )}
                                        </small>
                                    </button>
                                    <button
                                        className="delete-project"
                                        title="Delete project…"
                                        aria-label={'Delete project ' + r.title}
                                        aria-haspopup="dialog"
                                        disabled={busy}
                                        onClick={() => manage(r)}
                                    >
                                        <Trash />
                                    </button>
                                </div>
                            ))}
                        </FormRows>
                    )}
                </section>
            </main>
        </>
    );
}
