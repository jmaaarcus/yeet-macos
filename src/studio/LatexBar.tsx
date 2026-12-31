import type { ReactNode } from 'react';

import {
    ArrowLeft,
    Columns,
    Files,
    FormatCode,
    MagnifyingGlass,
    Play,
    RedoArrow,
    SidebarSimple,
    SquareHalf,
    Stop,
    UndoArrow,
} from './Icons';

export const views = ['Editor', 'Split', 'Visual'] as const;
export type Layout = (typeof views)[number];
type Props = {
    title: string;
    canFormat: boolean;
    canCompile?: boolean;
    compiling: boolean;
    compile: () => void;
    stop: () => void;
    writing?: boolean | undefined;
    undo?: (() => void) | undefined;
    redo?: (() => void) | undefined;
    search: () => void;
    finding?: boolean;
    format: () => void;
    home: () => void;
    sidebar: boolean;
    toggleSidebar: () => void;
    showingProject?: boolean;
    toggleProject?: () => void;
    compileFile: string;
    layout: Layout;
    setLayout: (layout: Layout) => void;
    children?: ReactNode;
};
export function LatexBar(p: Props) {
    return (
        <header className="projectbar" data-tauri-drag-region="">
            <div className="project-actions" data-tauri-drag-region="">
                <button title="Back to Home" onClick={p.home}>
                    <ArrowLeft />
                </button>
                <button
                    title="Toggle left menu"
                    aria-pressed={p.sidebar}
                    onClick={p.toggleSidebar}
                >
                    <SidebarSimple />
                </button>
                {p.toggleProject && (
                    <button
                        title="Files and Outline"
                        aria-label="Files and Outline"
                        aria-pressed={p.showingProject}
                        onClick={p.toggleProject}
                    >
                        <Files />
                    </button>
                )}
                <button
                    title="Find and replace (⌘F)"
                    aria-pressed={!!p.finding}
                    onClick={p.search}
                >
                    <MagnifyingGlass />
                </button>
                <i />
                <button title="Undo (⌘Z)" disabled={!p.undo} onClick={p.undo}>
                    <UndoArrow />
                </button>
                <button title="Redo (⇧⌘Z)" disabled={!p.redo} onClick={p.redo}>
                    <RedoArrow />
                </button>
            </div>
            <span
                className="workspace-title truncate"
                data-tauri-drag-region=""
                title={p.title}
            >
                {p.title}
            </span>
            <div className="project-tools" data-tauri-drag-region="">
                {!p.writing && (
                    <button
                        title="Format LaTeX (⇧⌥F)"
                        aria-label="Format LaTeX"
                        disabled={!p.canFormat}
                        onClick={p.format}
                    >
                        <FormatCode />
                    </button>
                )}
                <button
                    className="compile-action"
                    disabled={!p.compiling && p.canCompile === false}
                    aria-label={p.compiling ? 'Stop compilation' : 'Compile'}
                    title={
                        p.compiling
                            ? 'Stop compilation'
                            : 'Compile (⌘Enter) · ' + p.compileFile
                    }
                    onClick={p.compiling ? p.stop : p.compile}
                >
                    {p.compiling ? (
                        <Stop weight="fill" />
                    ) : (
                        <Play weight="fill" />
                    )}
                </button>
                <i />
                {views.map((view) => (
                    <button
                        key={view}
                        title={view === 'Split' ? 'Split' : view + ' only'}
                        aria-label={view}
                        aria-pressed={p.layout === view}
                        onClick={() => p.setLayout(view)}
                    >
                        {view === 'Split' ? (
                            <Columns />
                        ) : (
                            <SquareHalf
                                weight="duotone"
                                style={{
                                    transform:
                                        view === 'Visual'
                                            ? 'rotate(180deg)'
                                            : '',
                                }}
                            />
                        )}
                    </button>
                ))}
                {p.children && (
                    <>
                        <i />
                        {p.children}
                    </>
                )}
            </div>
        </header>
    );
}
