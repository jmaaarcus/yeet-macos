import { useEffect, useState } from 'react';

import { invoke } from '@tauri-apps/api/core';

import { NewProject } from '../studio/NewProject';
import { ProjectsView, type RecentProject } from '../studio/ProjectsView';
import type { Project } from './main';
import mark from './mark.svg';

function clearDestination(destination: string) {
    void invoke('clear_destination', { destination }).catch(() => {});
}
type Props = {
    dark: boolean;
    theme: (dark: boolean) => void;
    settings: () => void;
    busy: boolean;
    working: (busy: boolean) => void;
    open: (kind: string) => void;
    load: (project: Project) => void;
    creating: boolean;
    create: (creating: boolean) => void;
    fail: (message: string) => void;
};
export function Home({
    dark,
    theme,
    settings,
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
    const [problem, warn] = useState('');
    useEffect(() => {
        let active = true;
        void invoke<RecentProject[]>('recent_projects')
            .then((rows) => {
                if (active) projects(rows);
            })
            .catch((e) => {
                if (active) fail(String(e));
            })
            .finally(() => {
                if (active) list(false);
            });
        return () => {
            active = false;
        };
    }, [fail]);
    return (
        <>
            <ProjectsView
                mark={mark}
                appTitle="Yeet"
                dark={dark}
                theme={theme}
                settings={settings}
                busy={busy}
                create={() => create(true)}
                openFolder={() => open('folder')}
                openRecent={(id) => open('recent:' + id)}
                recent={recent}
                listing={listing}
            />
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
                            .then(load)
                            .catch((e) => warn(String(e)))
                            .finally(() => working(false));
                    }}
                />
            )}
        </>
    );
}
