import { displayPath, trashLabel } from '../app/platform';
import { type ReactNode, useEffect, useRef, useState } from 'react';

import { invoke } from '@tauri-apps/api/core';

import { MacSheet, FormActions } from '../studio/MacSheet';
import { Notice } from '../studio/MacControls';
import { NewProject } from '../studio/NewProject';
import { rememberCompiler } from '../studio/compilation';
import { ProjectsView, type RecentProject } from '../studio/ProjectsView';
import type { Project } from './main';
import { forgetFileView } from './fileView';
import mark from './mark.svg';

function clearDestination(destination: string) {
    void invoke('clear_destination', { destination }).catch(() => {});
}
type Props = {
    tools?: ReactNode;
    canDelete?: (path: string) => string;
    deleted?: (path: string) => void;
    busy: boolean;
    working: (busy: boolean) => void;
    open: (kind: string) => void;
    load: (project: Project) => void;
    creating: boolean;
    create: (creating: boolean) => void;
    fail: (message: string) => void;
};
export function Home({
    tools,
    canDelete,
    deleted,
    busy,
    working,
    open,
    load,
    creating,
    create,
    fail,
}: Props) {
    const [recent, projects] = useState<RecentProject[]>([]);
    const [listing, list] = useState(true);
    const generation = useRef(0);
    const [target, manage] = useState<RecentProject | null>(null);
    const [error, report] = useState('');
    const reason = target && (canDelete?.(target.id) ||
        (!target.identity ? 'Reopen the project to confirm its folder before moving it to ' + trashLabel + '.' : ''));
    async function remove(trash: boolean) {
        if (!target || busy || (trash && reason)) return;
        generation.current++;
        working(true);
        try {
            const rows = await invoke<RecentProject[]>('delete_project', {
                id: target.id, identity: target.identity ?? null, trash,
            });
            projects(rows);
            if (trash) {
                deleted?.(target.id);
                forgetFileView(target.id);
                rememberCompiler(target.id, 'auto');
            }
            manage(null);
        } catch (e) {
            report(String(e));
        } finally {
            working(false);
        }
    }
    const [problem, warn] = useState('');
    useEffect(() => {
        let loading = false;
        async function refresh(initial = false) {
            if (loading || (!initial && (document.hidden || document.querySelector('dialog[open]')))) return;
            loading = true;
            const request = ++generation.current;
            try {
                const rows = await invoke<RecentProject[]>('recent_projects');
                if (request === generation.current) projects(rows);
            } catch (e) {
                if (initial && request === generation.current) fail(String(e));
            } finally {
                loading = false;
                if (request === generation.current) list(false);
            }
        }
        const sync = () => void refresh();
        void refresh(true);
        const timer = window.setInterval(sync, 4000);
        window.addEventListener('focus', sync);
        document.addEventListener('visibilitychange', sync);
        return () => {
            generation.current++;
            window.clearInterval(timer);
            window.removeEventListener('focus', sync);
            document.removeEventListener('visibilitychange', sync);
        };
    }, [fail]);
    return (
        <>
            <ProjectsView
                tools={tools}
                mark={mark}
                busy={busy}
                create={() => create(true)}
                openFolder={() => open('folder')}
                openRecent={(id) => open('recent:' + id)}
                recent={recent}
                listing={listing}
                manage={(item) => {
                    report('');
                    manage(item);
                }}
            />
            {target && (
                <MacSheet title="Delete project?" busy={busy} close={() => manage(null)}>
                    <div className="tree-delete">
                        <p><strong>{target.title}</strong></p>
                        <p>{displayPath(target.directory || target.id)}</p>
                        <p>Remove from Recents keeps your files. Move to {trashLabel} closes the project and moves the entire folder, including files hidden in Yeet.</p>
                        {reason && <Notice error>{reason}</Notice>}
                        {error && <Notice error>{error}</Notice>}
                    </div>
                    <FormActions
                        cancel={() => manage(null)}
                        busy={busy}
                        leading={<button disabled={busy} onClick={() => void remove(false)}>Remove from Recents</button>}
                    >
                        <button className="destructive" disabled={busy || !!reason || !target.identity} onClick={() => void remove(true)}>
                            Move to {trashLabel}
                        </button>
                    </FormActions>
                </MacSheet>
            )}
            {creating && (
                <NewProject
                    desktop
                    busy={busy}
                    close={() => {
                        create(false);
                        warn('');
                    }}
                    problem={problem}
                    clearProblem={() => warn('')}
                    pickDestination={() =>
                        invoke<string | null>('pick_destination')
                    }
                    clearDestination={clearDestination}
                    create={(doc, destination) => {
                        working(true);
                        void invoke<Project>('create_project', {
                            name: doc.title,
                            files: doc.files,
                            destination,
                        })
                            .then((project) => {
                                // A new folder can reuse a former project's path.
                                if (project.path) forgetFileView(project.path);
                                rememberCompiler(project.path, 'auto');
                                load(project);
                            })
                            .catch((e) => warn(String(e)))
                            .finally(() => working(false));
                    }}
                />
            )}
        </>
    );
}
