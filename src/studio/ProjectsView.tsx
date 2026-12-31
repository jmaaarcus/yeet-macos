import { ArrowRight, FolderOpen, Moon, Plus, Settings, Sun } from './Icons';
import { EmptyState, IconButton, Loading } from './MacControls';
import { FormRows } from './MacSheet';

export type RecentProject = {
    id: string;
    title: string;
    stamp: number;
    directory?: string | undefined;
};
type Props = {
    mark: string;
    appTitle?: string;
    dark: boolean;
    theme: (dark: boolean) => void;
    settings: () => void;
    busy: boolean;
    create: () => void;
    openFolder: () => void;
    openRecent: (id: string) => void;
    listing: boolean;
    recent: RecentProject[];
};
export function ProjectsView({
    mark,
    appTitle,
    dark,
    theme,
    settings,
    busy,
    create,
    openFolder,
    openRecent,
    listing,
    recent,
}: Props) {
    return (
        <>
            <header data-tauri-drag-region="">
                <span />
                {appTitle && <strong>{appTitle}</strong>}
                <div className="push row">
                    <IconButton
                        label="Appearance"
                        aria-pressed={dark}
                        onClick={() => theme(!dark)}
                    >
                        {dark ? <Sun /> : <Moon />}
                    </IconButton>
                    <IconButton
                        label="Settings"
                        aria-haspopup="dialog"
                        onClick={settings}
                    >
                        <Settings />
                    </IconButton>
                </div>
            </header>
            <main className="scroll">
                <section className="home-content">
                    <div className="home-heading">
                        <img src={mark} alt="" />
                        <h1 className="display-title">Projects</h1>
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
                                <button
                                    disabled={busy}
                                    className="project"
                                    key={r.id}
                                    onClick={() => openRecent(r.id)}
                                >
                                    <FolderOpen weight="duotone" />
                                    <span
                                        className="recent-name"
                                        title={r.directory}
                                    >
                                        <b>{r.title}</b>
                                        <small>{r.directory || 'Draft'}</small>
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
                                    <ArrowRight />
                                </button>
                            ))}
                        </FormRows>
                    )}
                </section>
            </main>
        </>
    );
}
