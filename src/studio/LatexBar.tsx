import { shortcut } from '../app/platform';
import type { ReactNode } from 'react';

import {
    compilerChoices,
    compilerNames,
    type CompilerChoice,
    type Engine,
} from './compilation';
import { Picker } from './Picker';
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
    canFormat: boolean;
    canCompile?: boolean;
    compiling: boolean;
    compile: (all: boolean, clean: boolean) => void;
    stop: (all: boolean) => void;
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
    compiler: CompilerChoice;
    automatic: Engine;
    chooseCompiler: (choice: CompilerChoice) => void;
    layout: Layout;
    setLayout: (layout: Layout) => void;
    children?: ReactNode;
};
export function LatexBar(p: Props) {
    return (
        <header className="projectbar">
            <div className="project-actions">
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
                    title={shortcut('Find and replace (⌘F)')}
                    aria-pressed={!!p.finding}
                    onClick={p.search}
                >
                    <MagnifyingGlass />
                </button>
                <i />
                <button title={shortcut('Undo (⌘Z)')} disabled={!p.undo} onClick={p.undo}>
                    <UndoArrow />
                </button>
                <button title={shortcut('Redo (⇧⌘Z)')} disabled={!p.redo} onClick={p.redo}>
                    <RedoArrow />
                </button>
            </div>
            <div className="project-tools">
                {!p.writing && (
                    <button
                        title={shortcut('Format LaTeX (⇧⌥F)')}
                        aria-label="Format LaTeX"
                        disabled={!p.canFormat}
                        onClick={p.format}
                    >
                        <FormatCode />
                    </button>
                )}
                <div className="engine-picker">
                    <Picker
                        composer
                        label="LaTeX compiler"
                        options={compilerChoices}
                        value={p.compiler}
                        display={(value) =>
                            value === 'auto'
                                ? 'Auto · ' + compilerNames[p.automatic]
                                : compilerNames[value as Engine]
                        }
                        choose={p.chooseCompiler}
                        disabled={p.compiling || p.canCompile === false}
                    />
                </div>
                <button
                    className="compile-action"
                    disabled={!p.compiling && p.canCompile === false}
                    aria-label={p.compiling ? 'Stop compilation' : 'Compile'}
                    title={
                        p.compiling
                            ? 'Stop compilation · Shift-click to stop all'
                            : shortcut(`Compile (⌘Enter) · ${p.compileFile}\nCompile all (⇧⌘Enter)\nClean build (⌥⌘Enter)`)
                    }
                    onClick={e => p.compiling ? p.stop(e.shiftKey) : p.compile(e.shiftKey, e.altKey)}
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
