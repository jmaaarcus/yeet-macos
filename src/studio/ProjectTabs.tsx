const projectTabs = ['Files', 'Outline'] as const;
type ProjectTab = (typeof projectTabs)[number];
export type ProjectPanel = ProjectTab | 'History' | 'Search';

export function ProjectTabs({
    selected,
    choose,
}: {
    selected: ProjectPanel;
    choose: (tab: ProjectTab) => void;
}) {
    return (
        <header
            className="paneltitle project-tabs"
            role="tablist"
            aria-label="Project navigation"
        >
            {projectTabs.map((name) => (
                <button
                    key={name}
                    id={'project-tab-' + name}
                    role="tab"
                    aria-selected={selected === name}
                    aria-controls="project-panel"
                    tabIndex={
                        (selected === 'Outline' ? 'Outline' : 'Files') === name
                            ? 0
                            : -1
                    }
                    onClick={() => choose(name)}
                    onKeyDown={(event) => {
                        const next =
                            event.key === 'Home'
                                ? 'Files'
                                : event.key === 'End'
                                  ? 'Outline'
                                  : event.key === 'ArrowLeft' ||
                                      event.key === 'ArrowRight'
                                    ? name === 'Files'
                                        ? 'Outline'
                                        : 'Files'
                                    : null;
                        if (!next) return;
                        event.preventDefault();
                        choose(next);
                        document.getElementById('project-tab-' + next)?.focus();
                    }}
                >
                    {name}
                </button>
            ))}
        </header>
    );
}
