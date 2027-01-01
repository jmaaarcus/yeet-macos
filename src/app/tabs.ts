import type { Project } from './main';

export type Tab = {
    id: string;
    project: Project;
    recovery: string;
    title: string;
    dirty: boolean;
    building: boolean;
};

export function newTab(project: Project, recovered?: string): Tab {
    const id = crypto.randomUUID();
    return {
        id,
        project,
        recovery: recovered ?? 'yeet:recovery:' + id,
        title:
            (project.project && project.folder) ||
            Object.keys(project.files)[0] ||
            'Untitled',
        dirty: !!recovered,
        building: false,
    };
}

// A crash can leave several drafts named main.tex. Keep independent snapshots
// and restore them without granting write access to a path from local storage.
export function recoverTabs(): Tab[] {
    const result: Tab[] = [];
    for (let i = 0; i < localStorage.length; i++) {
        const key = localStorage.key(i)!;
        if (key !== 'yeet:recovery' && !key.startsWith('yeet:recovery:')) continue;
        try {
            const { files, title } = JSON.parse(localStorage.getItem(key)!);
            if (
                !files ||
                !Object.keys(files).length ||
                !Object.values(files).every((v) => typeof v === 'string')
            )
                continue;
            const tab = newTab({ files }, key);
            if (typeof title === 'string' && title) tab.title = title;
            result.push(tab);
        } catch {
            // Do not remove an unreadable recovery entry or hide other drafts.
        }
    }
    return result;
}

export type Session = {
    projects: Project[];
    selected: string | null;
    skipped: number;
};

export function restoreTabs(recovered: Tab[], session: Session | null, pending: Project | null) {
    const tabs = (session?.projects ?? []).map((project) => newTab(project));
    // A recovered draft has no disk permissions. Keep it separate even when
    // another open project has the same title or main file.
    tabs.push(...recovered);
    let selected = recovered[0]?.id ??
        tabs.find((tab) => tab.project.tab === session?.selected)?.id ?? null;
    if (pending) {
        const existing = tabs.find((t) => t.project.tab === pending.tab);
        const tab = existing ?? newTab(pending);
        if (!existing) tabs.push(tab);
        selected = tab.id;
    }
    return { tabs, selected };
}
