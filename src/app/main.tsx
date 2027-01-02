import { shortcut, trashLabel } from '../app/platform';
import { useLayoutEffect, useEffect, useMemo, useRef, useState } from 'react';

import Monaco from '@monaco-editor/react';
import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import { getCurrentWindow } from '@tauri-apps/api/window';
import type { editor as Editor } from 'monaco-editor';

import { compileRoot, detectMain } from '../../local/tex-root.mjs';
import {
    compilationPlan,
    prepareCompilation,
    projectRoots,
    projectCompiler,
    rememberCompiler,
    type CompilerChoice,
} from '../studio/compilation';
import { preloadMonaco } from '../lib/monaco-init';
import { FindBar } from '../studio/FindBar';
import { editText, type TextEdit } from '../studio/find';
import { CheckCircle, FileText, FloppyDisk, Settings } from '../studio/Icons';
import { LatexBar, views, type Layout } from '../studio/LatexBar';
import { FormActions, FormRow, MacSheet, SettingsCard } from '../studio/MacSheet';
import { MediaPreview } from '../studio/MediaPreview';
import { Visual } from '../studio/Visual';
import { PreviewName } from '../studio/PreviewControls';
import { makeProof, Proofs, type Proof } from '../studio/proof';
import { useSourceNavigation } from '../studio/sourceNavigation';
import {
    FileVersions,
    useDiskChanges,
    type DiskVersion,
    type VersionChoice,
} from './FileVersions';
import { IconButton } from '../studio/MacControls';
import { ProjectStrip } from './ProjectStrip';
import { newTab, recoverTabs, restoreTabs, type Session, type Tab } from './tabs';
import { Home } from './Home';
import { EditorSettings, fontFamily, readFont, type EditorFont } from './EditorSettings';
import { install, updates } from './updates';

import '../studio/studio.css';
import '../studio/mac.css';
import '../studio/controls.css';

import { version as appVersion } from '../../package.json';
import { Splitter } from '../components/layout/splitter';
import { latexOptions } from '../lib/monaco/latexOptions';
import { bindEditorPinch } from '../lib/monaco/editorPinch';
import { installLatexAutocomplete } from '../lib/monaco/latexAutocomplete';
import { countWords } from '../studio/document';
import { Picker } from '../studio/Picker';
import { fileChanges, mergeDiskTree, repairReferences, type DiskTree } from './fileChanges';
import { forgetFileView, readFileView, remapFolders, revealFile, useFileTree } from './fileView';
import { flushPositions, followEditor, importPdfPosition, movePositions, pdfKey } from './positions';
import { Navigation, sidebarWidth } from './Navigation';

import '@fontsource-variable/geist-mono';
import '../studio/sourceDetails.css';
import './yeet.css';

type Files = Record<string, string>;
export type Project = {
    // Keep new folders selectable until the user adds a file or reopens the project.
    createdFolders?: string[];
    media?: string[];
    inputs?: string[];
    project?: boolean;
    files: Files;
    path?: string;
    tab?: string;
    folder?: string;
};
const chooseRoot = (p: Project) =>
    Object.keys(p.files).some((n) => /\.tex$/i.test(n))
        ? detectMain(p.files, p.folder || '')
        : Object.keys(p.files)[0] ?? '';
// Job IDs are ordered across all workspaces, including overlapping folders.
let lastJob = Date.now();
type Run = { id: number; root: string; files: Files; superseded: boolean; started: boolean };
type SaveResult = boolean | Project;
type FileActions = { save: (as: boolean) => Promise<SaveResult>; pdf: Proof | null };
const appearances = ['light', 'dark', 'system'] as const;
type Closing = 'tab' | 'quit' | 'restart';

function sessionState(list: Tab[], selected: string | null) {
    const selectedPath = list.find((t) => t.id === selected)?.project.tab;
    const paths = list.flatMap((t) => t.project.tab ? [t.project.tab] : []);
    return {
        tabs: paths,
        selected: selectedPath ?? (selected ? paths[0] : null) ?? null,
    };
}

export function Yeet() {
    const [tabs, setTabs] = useState<Tab[]>([]);
    const [selected, select] = useState<string | null>(null);
    const [closing, request] = useState<Closing | null>(null);
    const [creating, create] = useState(false);
    const [busy, working] = useState(true);
    const [restoring, startup] = useState(true);
    const exitSelection = useRef<string | null>(null);
    const discarded = useRef(new Set<string>());
    const [settings, configure] = useState(false);
    const [font, setFont] = useState(readFont);
    const [progress, updateStatus] = useState('');
    const [ready, downloaded] = useState(false);
    const [issue, fail] = useState('');
    const [opened, started] = useState(false);
    const [appearance, chooseAppearance] = useState(() =>
        appearances.find((mode) => mode === localStorage.getItem('appearance')) ?? 'system',
    );
    const [system] = useState(() => matchMedia('(prefers-color-scheme: dark)'));
    const [systemDark, setSystemDark] = useState(system.matches);
    const dark = appearance === 'system' ? systemDark : appearance === 'dark';
    useEffect(() => {
        const sync = () => setSystemDark(system.matches);
        system.addEventListener?.('change', sync);
        sync();
        return () => system.removeEventListener?.('change', sync);
    }, [system]);
    const fileActions = useRef<FileActions | null>(null);
    const atHome = !restoring && selected === null;
    const building = tabs.some((t) => t.building);
    const blocked = busy || !!closing || creating || !!issue;
    // Keep a checkpoint even when macOS ends a session without a close event.
    // Exclude temporary focus changes during save/discard prompts.
    const checkpoint = useRef('');
    useLayoutEffect(() => {
        if (restoring || closing || busy) return;
        const session = sessionState(tabs, selected);
        const value = JSON.stringify(session);
        if (value === checkpoint.current) return;
        checkpoint.current = value;
        void invoke('save_session', session).catch(() => {
            if (checkpoint.current === value) checkpoint.current = '';
        });
    }, [restoring, closing, busy, tabs, selected]);

    function activate(id: string | null) {
        if (!blocked) select(id);
    }
    function load(project: Project) {
        const existing = project.tab && tabs.find((t) => t.project.tab === project.tab);
        if (existing) {
            select(existing.id);
        } else {
            const tab = newTab(project);
            setTabs((list) => [...list, tab]);
            select(tab.id);
        }
        create(false);
    }
    async function open(kind: string) {
        if (blocked || settings || document.querySelector('dialog[open]')) return;
        if (kind === 'new' || kind === 'home') {
            select(null);
            create(kind === 'new');
            return;
        }
        const recent =
            kind.startsWith('recent:') && tabs.find((t) => t.project.tab === kind.slice(7));
        if (recent) {
            select(recent.id);
            return;
        }
        working(true);
        try {
            const project = await invoke<Project | null>('open_project', { kind });
            if (project) load(project);
        } catch (e) {
            fail(String(e));
        } finally {
            working(false);
        }
    }
    function replace(tab: Tab, project: Project, recovered?: string) {
        const next = newTab(project, recovered);
        setTabs((list) => list.map((t) => (t.id === tab.id ? next : t)));
        select(next.id);
    }
    function remove(tab: Tab, key = tab.project.tab) {
        localStorage.removeItem(tab.recovery);
        if (key)
            void invoke('close_project', { tab: key }).catch((e) =>
                fail(String(e)),
            );
        const index = tabs.indexOf(tab);
        const remaining = tabs.filter((t) => t !== tab);
        setTabs(remaining);
        if (selected === tab.id)
            select((remaining[index] ?? remaining[index - 1])?.id ?? null);
    }
    function close(id: string) {
        if (blocked || document.querySelector('dialog[open]')) return;
        const tab = tabs.find((t) => t.id === id);
        if (!tab) return;
        if (tab.building) {
            select(id);
            fail('Stop compilation before closing this project.');
            return;
        }
        if (!tab.dirty) {
            remove(tab);
            return;
        }
        select(id);
        request('tab');
    }
    async function finish(list: Tab[], restart: boolean) {
        flushPositions();
        const unsaved = list.filter((t) => t.dirty && !discarded.current.has(t.id));
        const dirty = unsaved.find((t) => t.id === selected) ?? unsaved[0];
        if (dirty) {
            select(dirty.id);
            request(restart ? 'restart' : 'quit');
            return;
        }
        working(true);
        try {
            // Save prompts can temporarily switch to a background tab. Snapshot
            // the original selection and keep all disk-backed tabs in order.
            await invoke('save_session', sessionState(list, exitSelection.current));
            for (const t of list)
                if (discarded.current.has(t.id)) localStorage.removeItem(t.recovery);
            await install(restart);
            if (!restart) await getCurrentWindow().destroy();
        } catch (e) {
            downloaded(false);
            fail(String(e));
        } finally {
            working(false);
        }
    }
    function quit(restart = false) {
        if (blocked || (document.querySelector('dialog[open]') && !settings)) return;
        configure(false);
        if (building) {
            fail('Stop compilation before quitting Yeet.');
            return;
        }
        exitSelection.current = selected;
        discarded.current.clear();
        void finish(tabs, restart);
    }
    function resolve(tab: Tab, answer: SaveResult | 'discard') {
        request(null);
        if (!answer) return;
        const savedAs = typeof answer === 'object' ? answer : null;
        if (closing === 'tab') {
            remove(tab, savedAs?.tab);
            return;
        }
        // Keep tabs mounted until *all* prompts succeed. Cancelling later
        // must not close earlier projects or erase their recovery copies.
        if (answer === 'discard') discarded.current.add(tab.id);
        const replacement = savedAs ? newTab(savedAs) : { ...tab, dirty: false };
        if (exitSelection.current === tab.id) exitSelection.current = replacement.id;
        const next = tabs.map((t) => t.id === tab.id ? replacement : t);
        if (savedAs) {
            setTabs(next);
            select(replacement.id);
        }
        void finish(next, closing === 'restart');
    }
    function menu(action: string) {
        if (blocked || (document.querySelector('dialog[open]') && !settings)) return;
        if (action === 'settings' || action === 'update') {
            configure(true);
            if (action === 'update') void updates(true, updateStatus, () => downloaded(true));
        } else if (!settings) {
            if (action === 'close') return selected ? close(selected) : quit();
            if (selected && (action === 'save' || action === 'saveAs'))
                void fileActions.current?.save(action === 'saveAs');
            if (selected && action === 'exportPdf') {
                const pdf = fileActions.current?.pdf;
                if (pdf)
                    void invoke('save_pdf', { name: pdf.file, bytes: pdf.bytes })
                        .catch((e) => fail(String(e)));
            }
            if (['new', 'file', 'folder'].includes(action)) void open(action);
        }
    }
    const [pendingOpen, queueOpen] = useState(false);
    useEffect(() => {
        if (pendingOpen && !blocked && !settings) {
            queueOpen(false);
            void open('pending');
        }
    }, [pendingOpen, blocked, settings]);
    const lifecycle = useRef({ quit, menu });
    useEffect(() => {
        lifecycle.current = { quit, menu };
    });
    useEffect(() => {
        let active = true;
        void preloadMonaco().then(() => {
            if (active) started(true);
        });
        const onClose = getCurrentWindow().onCloseRequested((e) => {
            e.preventDefault();
            void lifecycle.current.quit();
        });
        const onMenu = listen<string>('yeet-menu', (event) =>
            lifecycle.current.menu(event.payload),
        );
        const onOpen = listen('yeet-open', () => queueOpen(true));
        async function resume() {
            const session = await invoke<Session | null>('restore_session').catch((e) => {
                if (active) fail(String(e));
                return null;
            });
            if (!active) return;
            const pending = await invoke<Project | null>('open_project', { kind: 'pending' })
                .catch((e) => {
                    if (active) fail(String(e));
                    return null;
                });
            if (!active) return;
            const restored = restoreTabs(recoverTabs(), session, pending);
            setTabs(restored.tabs);
            select(restored.selected);
            if (session?.skipped)
                fail('Some projects could not be reopened. Check their location or permissions.');
            startup(false);
            working(false);
        }
        void resume();
        const check = () => void updates(false, updateStatus, () => downloaded(true));
        const timer = setTimeout(check, 4000);
        const repeat = setInterval(check, 86400000);
        return () => {
            active = false;
            clearTimeout(timer);
            clearInterval(repeat);
            void onClose.then((off) => off());
            void onOpen.then((off) => off());
            void onMenu.then((off) => off());
        };
    }, []);
    useLayoutEffect(() => {
        document.documentElement.dataset.theme = dark ? 'dark' : 'light';
    }, [dark]);
    useEffect(() => {
        localStorage.setItem('appearance', appearance);
    }, [appearance]);
    useEffect(() => {
        const key = (event: KeyboardEvent) => {
            if (
                blocked ||
                settings ||
                event.isComposing ||
                document.querySelector('dialog[open]')
            )
                return;
            if (event.ctrlKey && event.key === 'Tab' && tabs.length) {
                event.preventDefault();
                const pos = tabs.findIndex((t) => t.id === selected);
                const next =
                    pos < 0
                        ? 0
                        : (pos + (event.shiftKey ? -1 : 1) + tabs.length) % tabs.length;
                activate(tabs[next]!.id);
                return;
            }
            if (!event.metaKey && !event.ctrlKey) return;
            const action = event.key.toLowerCase();
            if (action === 'w' && selected) {
                event.preventDefault();
                close(selected);
                return;
            }
            if (action === 'o' || action === 'n') {
                event.preventDefault();
                void open(action === 'n' ? 'new' : event.shiftKey ? 'folder' : 'file');
            }
        };
        window.addEventListener('keydown', key, true);
        return () => window.removeEventListener('keydown', key, true);
    });
    return (
        <div className={'studio native yeet' + (atHome ? ' home' : '')}>
            <ProjectStrip
                items={tabs.map((t) => ({
                    id: t.id,
                    title: t.title,
                    dirty: t.dirty,
                    path: t.project.tab,
                }))}
                selected={selected}
                disabled={blocked}
                activate={activate}
                close={close}
            />
            {atHome && (
                <Home
                    tools={
                        <div className="push row">
                            <IconButton
                                label="Settings"
                                aria-haspopup="dialog"
                                onClick={() => configure(true)}
                            >
                                <Settings />
                            </IconButton>
                        </div>
                    }
                    busy={busy}
                    working={working}
                    canDelete={(path) => {
                        const match = tabs.find((t) => t.project.tab === path);
                        if (match?.dirty) return 'Save your changes before deleting this project.';
                        if (match?.building) return 'Stop compilation before deleting this project.';
                        return '';
                    }}
                    deleted={(path) => {
                        const match = tabs.find((t) => t.project.tab === path);
                        if (match) remove(match);
                    }}
                    open={open}
                    load={load}
                    creating={creating}
                    create={create}
                    fail={fail}
                />
            )}
            {tabs.map((tab) => (
                <Workspace
                    key={tab.id}
                    tab={tab}
                    visible={tab.id === selected}
                    dark={dark}
                    font={font}
                    opened={opened}
                    busy={busy}
                    working={working}
                    blocked={!!issue || creating || settings}
                    ready={ready}
                    fail={fail}
                    quit={quit}
                    confirm={tab.id === selected && !!closing}
                    resolve={(answer) => resolve(tab, answer)}
                    home={() => activate(null)}
                    reconcile={(project, drafts) => {
                        // A deleted dirty file becomes its own unsaved tab, with no
                        // authority to overwrite the path that disappeared.
                        const detached = drafts.map(([name, body]) => {
                            const files = { [name.split('/').pop()!]: body };
                            const draft = newTab({ files }, 'yeet:recovery:' + crypto.randomUUID());
                            try {
                                localStorage.setItem(draft.recovery, JSON.stringify({ title: draft.title, files }));
                            } catch {
                                fail('Draft recovery is full. Save the recovered file.');
                            }
                            return draft;
                        });
                        if (!project) {
                            void invoke('close_project', { tab: tab.project.tab }).catch(() => {});
                            localStorage.removeItem(tab.recovery);
                            select(detached[0]?.id ?? tabs.find((t) => t.id !== tab.id)?.id ?? null);
                        }
                        setTabs((list) => list.flatMap((t) => {
                            if (t.id !== tab.id) return [t];
                            if (!project) return detached;
                            const title = (project.project ? project.folder : Object.keys(project.files)[0]) ?? t.title;
                            return [{ ...t, title, project }, ...detached];
                        }));
                    }}
                    replace={(project, recovery) => replace(tab, project, recovery)}
                    fileActions={fileActions}
                    status={(dirty, building) =>
                        setTabs((list) =>
                            list.map((t) =>
                                t.id === tab.id ? { ...t, dirty, building } : t,
                            ),
                        )
                    }
                />
            ))}
            {settings && (
                <MacSheet title="Settings" size="settings" close={() => configure(false)}>
                    <div className="sheet-scroll">
                        <SettingsCard title="General">
                            <Picker
                                label="Appearance"
                                value={appearance}
                                options={appearances}
                                display={(mode) => mode[0]!.toUpperCase() + mode.slice(1)}
                                choose={chooseAppearance}
                                disabled={false}
                            />
                        </SettingsCard>
                        <EditorSettings font={font} change={setFont} />
                        <SettingsCard title="Software Update">
                            <FormRow label="Version">
                                <span>{appVersion}</span>
                            </FormRow>
                            <div className="form-row update-row">
                                <button
                                    className="settings-action"
                                    onClick={() =>
                                        ready
                                            ? void quit(true)
                                            : void updates(true, updateStatus, () =>
                                                  downloaded(true),
                                              )
                                    }
                                >
                                    {ready ? 'Install and Restart' : 'Check for Updates'}
                                </button>
                                {progress && <small className="update-progress" role="status">{progress}</small>}
                            </div>
                        </SettingsCard>
                    </div>
                </MacSheet>
            )}
            {issue && (
                <MacSheet title="Yeet" close={() => fail('')}>
                    <pre className="yeet-error">{issue}</pre>
                    <FormActions cancel={() => fail('')}>
                        <button className="primary" onClick={() => fail('')}>
                            OK
                        </button>
                    </FormActions>
                </MacSheet>
            )}
        </div>
    );
}

type WorkspaceProps = {
    font: EditorFont;
    tab: Tab;
    visible: boolean;
    dark: boolean;
    busy: boolean;
    opened: boolean;
    ready: boolean;
    blocked: boolean;
    confirm: boolean;
    working: (busy: boolean) => void;
    fail: (reason: string) => void;
    quit: (restart: boolean) => void;
    resolve: (answer: SaveResult | 'discard') => void;
    home: () => void;
    reconcile: (project: Project | null, drafts: [string, string][]) => void;
    replace: (project: Project, recovered?: string) => void;
    status: (dirty: boolean, building: boolean) => void;
    fileActions: React.RefObject<FileActions | null>;
};
function Workspace({
    tab,
    font,
    visible,
    dark,
    busy,
    working,
    opened,
    ready,
    blocked,
    confirm,
    fail,
    quit,
    resolve,
    home,
    reconcile,
    replace,
    status,
    fileActions,
}: WorkspaceProps) {
    const { recovery, id: projectSession } = tab;
    const [dock, setDock] = useState<HTMLDivElement | null>(null);
    const [failures, setFailures] = useState<Record<string, string>>({});
    function report(file: string, reason: string) {
        setFailures((previous) => {
            if (!reason && !previous[file]) return previous;
            const next = { ...previous };
            if (reason) next[file] = reason;
            else delete next[file];
            return next;
        });
    }
    const [doc, setDoc] = useState(tab.project);
    const [initial] = useState(() => readFileView(doc));
    const [active, select] = useState(() => initial.active || chooseRoot(doc));
    const [media, view] = useState<{ name: string; data: string | null } | null>(() =>
        initial.preview ? { name: initial.preview, data: null } : null);
    const [sidebar, show] = useState(!!doc.project || Object.keys(doc.files).length > 1);
    const jobs = useRef<Run[]>([]);
    const [runs, setRuns] = useState<Run[]>([]);
    const building = runs.length > 0;
    const [notice, message] = useState(''),
        [find, search] = useState<{ query: string; replace: boolean } | null>(null);
    const [proof, pdf] = useState<Proof | null>(null);
    const proofs = useRef(new Proofs(doc.tab));
    const [layout, display] = useState<Layout>(
        () => initial.preview ? 'Split' :
            views.find((v) => v === localStorage.getItem('layout') && v !== 'Visual') ||
            'Split',
    );
    function setLayout(value: Layout) {
        localStorage.setItem('layout', value);
        display(value);
    }
    const [width, resize] = useState(window.innerWidth);
    const [sideWidth, sidebarSize] = useState(
        Number(localStorage.getItem('sidebarWidth')) || 0,
    );
    const [split, divide] = useState(Number(localStorage.getItem('splitRatio')) || 0.5);
    const selection = useRef<{ file: string; pos: number } | null>(null);
    const preview = layout !== 'Editor';
    const [dirtyFiles, mark] = useState(() => new Set(tab.dirty ? Object.keys(tab.project.files) : []));
    const dirty = dirtyFiles.size > 0;
    const updatingModels = useRef(false);
    const monaco = useRef<typeof import('monaco-editor').editor | null>(null);
    useLayoutEffect(() => {
        if (dirty !== tab.dirty || building !== tab.building) status(dirty, building);
    }, [dirty, building, tab.dirty, tab.building, status]);
    useEffect(
        () => () => {
            for (const model of monaco.current?.getModels() ?? []) {
                if (model.uri.path.startsWith('/yeet/' + projectSession + '/'))
                    model.dispose();
            }
        },
        [projectSession],
    );
    const [editor, setEditor] = useState<Editor.IStandaloneCodeEditor | null>(null);
    const [fontSize, setFontSize] = useState(font.size);
    useLayoutEffect(() => setFontSize(font.size), [font.size]);
    useLayoutEffect(() => {
        return editor && visible ? bindEditorPinch(editor, setFontSize) : undefined;
    }, [editor, visible]);
    const [history, historyState] = useState({ undo: false, redo: false });
    const [currentRoot, rememberRoot] = useState(initial.root);
    const [compiler, setCompiler] = useState<CompilerChoice>(() => projectCompiler(doc.path));
    const previewRequest = useRef(0);
    // Track the requested destination immediately, even while read_media or
    // last_pdf is still pending. A -> B -> A should accept A's running build.
    const previewTarget = useRef({ root: '', media: initial.preview });
    useEffect(() => {
        if (!editor) return;
        function update() {
            const model = editor?.getModel();
            historyState({
                undo: !!model?.canUndo(),
                redo: !!model?.canRedo(),
            });
        }
        update();
        const content = editor.onDidChangeModelContent(update);
        const model = editor.onDidChangeModel(update);
        return () => {
            content.dispose();
            model.dispose();
        };
    }, [editor]);
    const baseline = useRef<Files>(dirty ? {} : doc.files);
    const current = useRef(doc);
    const positions = useRef<ReturnType<typeof followEditor> | null>(null);
    useLayoutEffect(() => {
        if (!visible || !editor) return;
        const controller = followEditor(editor, '/yeet/' + projectSession + '/', () => current.current.path);
        positions.current = controller;
        window.addEventListener('pagehide', flushPositions);
        return () => {
            window.removeEventListener('pagehide', flushPositions);
            controller.dispose();
            positions.current = null;
        };
    }, [editor, projectSession, visible]);
    useLayoutEffect(() => {
        if (!visible) {
            if (editor) setEditor(null);
            return;
        }
        fileActions.current = { save, pdf: media ? null : proof };
        return () => {
            fileActions.current = null;
        };
    });
    const canExport = visible && !!proof && !media;
    useEffect(() => {
        if (!canExport) return;
        const enable = (enabled: boolean) =>
            void invoke('enable_pdf_export', { enabled }).catch((e) => fail(String(e)));
        enable(true);
        return () => enable(false);
    }, [canExport, fail]);
    const [version, review] = useState<DiskVersion | null>(null);
    const retryTreeAfter = useRef(0);
    useDiskChanges(
        doc.tab,
        !visible || busy || building || confirm || blocked || !!version,
        review,
        refreshTree,
    );
    const root = useMemo(
        () =>
            compileRoot(
                doc.files,
                active,
                currentRoot && Object.hasOwn(doc.files, currentRoot)
                    ? currentRoot
                    : chooseRoot(doc),
                doc.folder || '',
            ),
        [active, doc, currentRoot],
    );
    const compiling = runs.some((run) => run.root === root);
    const failure = media ? '' : failures[root] ?? '';
    const text = doc.files[active] ?? '';
    const fileTree = useFileTree(initial, doc.project ? doc.path : undefined, active, root, media?.name ?? '');
    const plan = useMemo(
        () => compilationPlan(doc.files, root, compiler),
        [doc.files, root, compiler],
    );

    const words = useMemo(() => countWords(text), [text]);
    const side = sidebar ? sidebarWidth(width, sideWidth || 296) : 0;
    const contentWidth = width - (sidebar ? side + 5 : 0);
    const screenColumns = (sidebar ? side + 'px 5px ' : '') + 'minmax(0,1fr)';
    const title = doc.project ? doc.folder : active.split('/').pop();
    const { spot, onPoint, mouseTargets } = useSourceNavigation(
        editor,
        active,
        doc.files,
        !visible || media || !preview ? null : proof,
        ({ file, from }) => choose(file, from, true),
        message,
    );

    function choose(name: string, pos?: number, fromPdf = false, fromFind = false) {
        const request = ++previewRequest.current;
        if (doc.media?.includes(name)) {
            previewTarget.current = { root: '', media: name };
            void invoke<string>('read_media', { tab: doc.tab, path: name })
                .then((data) => {
                    if (request === previewRequest.current) {
                        if (doc.path) importPdfPosition(doc.path, name);
                        view({ name, data });
                        display((mode) => (mode === 'Editor' ? 'Split' : mode));
                    }
                })
                .catch((e) => {
                    if (request === previewRequest.current) fail(String(e));
                });
            return;
        }
        if (!Object.hasOwn(doc.files, name)) return;
        fileTree.toggle((before) => revealFile(before, name));
        const nextRoot = compileRoot(doc.files, name, root, doc.folder || '');
        rememberRoot(nextRoot);
        previewTarget.current = { root: nextRoot, media: fromPdf ? media?.name ?? '' : '' };
        if (!fromPdf && doc.path && /\.tex$/i.test(name)) {
            showMatchingPDF(doc, name, nextRoot, request, proof);
        }
        select(name);
        if (!fromFind) search(null);
        if (layout === 'Visual') setLayout('Split');
        selection.current = pos === undefined ? null : { file: name, pos };
        requestAnimationFrame(() => {
            if (request === previewRequest.current) {
                revealSource();
                if (!fromFind && !document.activeElement?.closest('.filetree, dialog')) editor?.focus();
            }
        });
    }
    function revealSource() {
        const model = editor?.getModel();
        const target = selection.current;
        if (
            !editor ||
            !model ||
            !target ||
            model.uri.path !== '/yeet/' + projectSession + '/' + target.file
        )
            return;
        const position = model.getPositionAt(target.pos);
        selection.current = null;
        editor.setPosition(position);
        editor.revealPositionInCenter(position);
    }
    useEffect(() => {
        if (!editor) return;
        const next = editor.onDidChangeModel(() => {
            // An explicit Outline or SyncTeX jump takes precedence over the saved view.
            if (selection.current) requestAnimationFrame(revealSource);
        });
        return () => next.dispose();
    }, [editor, projectSession]);
    useEffect(() => {
        const update = () => resize(window.innerWidth);
        window.addEventListener('resize', update);
        return () => window.removeEventListener('resize', update);
    }, []);
    useEffect(() => {
        localStorage.setItem('sidebarWidth', String(sideWidth));
        localStorage.setItem('splitRatio', String(split));
    }, [sideWidth, split]);

    function showMatchingPDF(
        project: Project,
        name: string,
        parent: string,
        request: number,
        prior: Proof | null,
        keepPreview = false,
    ) {
        previewTarget.current = { root: parent, media: keepPreview ? media?.name ?? '' : '' };
        if (!keepPreview) view(null);
        if (prior && prior.root !== name && prior.root !== parent) pdf(null);
        void proofs.current.open(name, parent, project.files, prior).then((match) => {
            if (request !== previewRequest.current) return;
            if (match && project.path) importPdfPosition(project.path, match.root);
            pdf(match);
            if (match) display((mode) => (mode === 'Editor' ? 'Split' : mode));
        });
    }
    function change(value: string) {
        updateDraft({
            ...current.current,
            files: { ...current.current.files, [active]: value },
        });
    }
    function updateDraft(d: Project) {
        current.current = d;
        setDoc(d);
        const changed = Object.entries(d.files).filter(([key, body]) => baseline.current[key] !== body);
        mark(new Set(changed.map(([key]) => key)));
        message('');
        try {
            if (changed.length)
                localStorage.setItem(
                    recovery,
                    JSON.stringify({
                        title: tab.title,
                        files: Object.fromEntries(changed),
                    }),
                );
            else localStorage.removeItem(recovery);
        } catch {
            message('Draft recovery is full. Save your file.');
        }
    }
    async function chooseVersion(choice: VersionChoice) {
        if (!version || busy || !doc.path) return;
        const { file, disk } = version;
        working(true);
        try {
            const newer = await invoke<DiskVersion | null>('review_version', {
                tab: doc.tab,
                file,
                disk,
                defer: choice === 'cancel',
            });
            if (newer) {
                // The external editor saved again while the dialog was open.
                review(
                    newer.disk === baseline.current[file]
                        ? null
                        : { ...newer, revised: true },
                );
                return;
            }
            review(null);
            if (choice === 'cancel') return;
            baseline.current = { ...baseline.current, [file]: disk };
            const project = current.current;
            updateDraft(
                choice === 'disk'
                    ? { ...project, files: { ...project.files, [file]: disk } }
                    : project,
            );
        } catch (e) {
            review(null);
            fail(String(e));
        } finally {
            working(false);
        }
    }
    useEffect(() => {
        // Both editors independently saved the same text. There is no choice
        // to present, but the recovery snapshot and saved indicator must agree.
        if (version && !busy && doc.files[version.file] === version.disk)
            void chooseVersion('yeet');
    }, [version, busy, doc.files]);
    useEffect(() => {
        if (doc.tab && /\.tex$/i.test(root))
            showMatchingPDF(doc, active, root, ++previewRequest.current, null, true);
        return () => {
            previewRequest.current++;
        };
    }, [projectSession]);
    // A second tab may have compiled this same source while it was hidden.
    // Revalidate saved previews without reloading a matching SyncTeX map.
    const previouslyVisible = useRef(visible);
    useEffect(() => {
        const returning = visible && !previouslyVisible.current;
        previouslyVisible.current = visible;
        if (!returning || media || !proof?.stamp || !doc.tab || compiling) return;
        const request = ++previewRequest.current;
        void proofs.current.open(active, root, doc.files, proof).then((match) => {
            if (request === previewRequest.current) pdf(match);
        });
    }, [visible, media, active, root, doc, proof, compiling]);
    // Load a restored PDF/image only when its tab is first shown. A late
    // response must never replace a newer preview or the compiled document.
    useEffect(() => {
        if (!visible || !doc.tab || media?.data !== null) return;
        const { name } = media;
        if (doc.path) importPdfPosition(doc.path, name);
        let cancelled = false;
        void invoke<string>('read_media', { tab: doc.tab, path: name })
            .then((data) => {
                if (!cancelled) view((current) => current === media ? { name, data } : current);
            })
            .catch(() => {
                if (!cancelled) view((current) => current === media ? null : current);
            });
        return () => { cancelled = true; };
    }, [visible, doc.tab, media]);
    async function save(as = false): Promise<SaveResult> {
        if (busy || building || version) return false;
        if (
            (!doc.path || as) &&
            Object.keys(doc.files).some(
                (n) => n !== active && doc.files[n] !== baseline.current[n],
            )
        ) {
            if (doc.path) {
                fail('Save the other edited files before using Save As.');
                return false;
            }
        }
        working(true);
        try {
            const snapshot = current.current;
            const create = as || !doc.path;
            const result = await invoke<Project | DiskVersion | true | null>('save_project', {
                tab: snapshot.tab,
                files: snapshot.files,
                asName: create ? active : null,
            });
            if (!result) return false;
            if (result !== true && 'disk' in result) {
                review(result);
                return false;
            }
            if (current.current !== snapshot) {
                message('New edits are still unsaved.');
                return false;
            }
            if (result !== true) {
                const remaining = Object.fromEntries(
                    Object.entries(snapshot.files).filter(
                        ([name]) =>
                            name !== active &&
                            baseline.current[name] !== snapshot.files[name],
                    ),
                );
                if (Object.keys(remaining).length) {
                    const next = { files: remaining };
                    await invoke('close_project', { tab: result.tab });
                    localStorage.setItem(recovery, JSON.stringify(next));
                    replace(next, recovery);
                    return false;
                }
                localStorage.removeItem(recovery);
                if (confirm) return result;
                replace(result);
            } else {
                baseline.current = snapshot.files;
                mark(new Set());
                localStorage.removeItem(recovery);
                message('Saved');
            }
            return true;
        } catch (e) {
            fail(String(e));
            return false;
        } finally {
            working(false);
        }
    }
    async function createItem(path: string, folder: boolean) {
        if (busy || building) return;
        working(true);
        try {
            await invoke('create_item', { tab: doc.tab, path, folder });
            const before = current.current;
            const next = folder
                ? {
                      ...before,
                      createdFolders: [...(before.createdFolders || []), path],
                  }
                : { ...before, files: { ...before.files, [path]: '' } };
            current.current = next;
            setDoc(next);
            if (!folder) {
                baseline.current = { ...baseline.current, [path]: '' };
                select(path);
                const parent = compileRoot(next.files, path, root, next.folder || '');
                rememberRoot(parent);
                if (/\.tex$/i.test(path))
                    showMatchingPDF(next, path, parent, ++previewRequest.current, proof);
                search(null);
                if (layout === 'Visual') setLayout('Split');
                requestAnimationFrame(() => editor?.focus());
            }
        } catch (e) {
            fail(String(e));
        } finally {
            working(false);
        }
    }
    function applyPaths(next: Project, path: (key: string) => string, reset: boolean, refreshed: string[] = []) {
        const name = path(active) || chooseRoot(next);
        const parent = compileRoot(next.files, name, path(root) || chooseRoot(next), next.folder ?? '');
        if (reset) {
            positions.current?.moving(next, path(active));
            movePositions(current.current, next, path);
        }
        updateDraft(next);
        select(name);
        if (reset) fileTree.toggle((before) => remapFolders(before, path));
        rememberRoot(parent);
        if (name !== active) {
            selection.current = null;
            search(null);
            if (!name) {
                setEditor(null);
                historyState({ undo: false, redo: false });
            }
        }
        // A recreated path must not inherit a previous file's undo history.
        const prefix = '/yeet/' + projectSession + '/';
        const stale = (monaco.current?.getModels() ?? []).filter((model) => {
            if (!model.uri.path.startsWith(prefix)) return false;
            const key = model.uri.path.slice(prefix.length);
            return path(key) !== key;
        });
        requestAnimationFrame(() => {
            for (const model of stale)
                if (!model.isDisposed() && !model.isAttachedToEditor()) model.dispose();
        });
        const mediaName = media && path(media.name);
        const outputChanged = refreshed.some((file) =>
            file === name.replace(/\.tex$/i, '.pdf') || file === parent.replace(/\.tex$/i, '.pdf'));
        if (reset) {
            proofs.current = new Proofs(next.tab);
            setFailures({});
        }
        const output = proof?.root.replace(/\.tex$/i, '.pdf') ?? '';
        const invalid = proof && (path(proof.root) !== proof.root || path(output) !== output);
        if (invalid || !name) pdf(null);
        if (media && mediaName) {
            previewTarget.current = { root: parent, media: mediaName };
            view({ ...media, name: mediaName });
            if (media.data !== null && refreshed.includes(mediaName)) {
                const request = ++previewRequest.current;
                void invoke<string>('read_media', { tab: next.tab, path: mediaName })
                    .then((data) => {
                        if (request === previewRequest.current) view({ name: mediaName, data });
                    }).catch(() => {
                        if (request === previewRequest.current) view(null);
                    });
            }
        } else if (media || invalid || outputChanged || name !== active || root !== parent) {
            // An unrelated tree refresh must not cancel a pending TeX → PDF switch.
            showMatchingPDF(next, name, parent, ++previewRequest.current, invalid ? null : proof);
        }
    }
    // Apply a single undo step to each existing model, including files in
    // the background. Commit all file contents together to the draft below.
    function patchModels(files: Files, patches: Map<string, TextEdit[]>, path?: (file: string) => string) {
        updatingModels.current = true;
        try {
            const prefix = '/yeet/' + projectSession + '/';
            for (const model of monaco.current?.getModels() ?? []) {
                if (!model.uri.path.startsWith(prefix)) continue;
                const file = model.uri.path.slice(prefix.length);
                const edits = patches.get(file);
                if (!edits || (path && path(file) !== file) || model.getValue() !== files[file]) continue;
                model.pushStackElement();
                model.pushEditOperations(null, edits.map(({start, end, value}) => {
                    const from = model.getPositionAt(start), to = model.getPositionAt(end);
                    return {
                        range: {
                            startLineNumber: from.lineNumber, startColumn: from.column,
                            endLineNumber: to.lineNumber, endColumn: to.column,
                        },
                        text: value,
                    };
                }), () => null);
                model.pushStackElement();
            }
        } finally {
            updatingModels.current = false;
        }
    }
    function replaceMatches(patches: Map<string, TextEdit[]>) {
        if (busy || version || current.current.files !== doc.files) return;
        const files = { ...doc.files };
        for (const [name, edits] of patches) files[name] = editText(files[name]!, edits);
        patchModels(doc.files, patches);
        updateDraft({ ...current.current, files });
    }
    async function repair(next: Project, saved: Files, path: (name: string) => string) {
        const before = current.current;
        try {
            const { failed, patches } = await repairReferences(
                before, baseline.current, next, saved, path,
                (changes) => invoke<string[]>('save_references', { tab: next.tab, changes }),
            );
            patchModels(before.files, patches, path);
            return failed.length ? 'Check unsaved references in ' + failed.join(', ') : '';
        } catch (e) {
            // The move is already committed. Always apply the new file tree,
            // even if a reference could not be parsed or a model was closed.
            return 'Check the LaTeX paths after moving files. ' + String(e);
        }
    }
    async function refreshTree() {
        if (!doc.tab || busy || building || version || Date.now() < retryTreeAfter.current) return;
        working(true);
        try {
            const tree = await invoke<DiskTree | { missing: true }>('sync_tree', { tab: doc.tab });
            const before = current.current;
            if ('missing' in tree) {
                const drafts = Object.entries(before.files).filter(([k, v]) => baseline.current[k] !== v);
                reconcile(null, drafts);
                return;
            }
            const { next, baseline: saved, path, drafts } = mergeDiskTree(before, baseline.current, tree);
            const moved = tree.tab !== before.tab;
            const changed = moved || Object.keys(tree.paths).length > 0 || Object.keys(tree.added).length > 0;
            const warning = before.project && Object.values(tree.paths).some(Boolean)
                ? await repair(next, saved, path) : '';
            if (moved || drafts.length) reconcile(next, drafts);
            if (moved) {
                rememberCompiler(next.path, compiler);
                if (before.project && before.path && before.path.normalize() !== next.path?.normalize())
                    forgetFileView(before.path);
            }
            baseline.current = saved;
            if (changed || tree.refreshed.length || next.media?.length !== before.media?.length || next.inputs?.length !== before.inputs?.length) {
                applyPaths(next, path, changed, tree.refreshed);
                if (drafts.length) message('Unsaved changes kept in separate tabs.');
                if (warning) message(warning);
            }
        } catch (e) {
            retryTreeAfter.current = Date.now() + 10000;
            message('Files could not refresh. ' + String(e));
        } finally {
            working(false);
        }
    }
    async function changeItems(paths: string[], to?: string) {
        if (busy || building || version) throw new Error('Finish the current action first.');
        const requested = fileChanges(paths, to);
        if (!to && Object.entries(current.current.files).some(([key, value]) =>
            !requested.path(key) && baseline.current[key] !== value))
            throw new Error('Save your changes before moving these items to ' + trashLabel + '.');
        working(true);
        try {
            const { changed, problem } = await invoke<{ changed: string[]; problem?: string }>(
                'change_items', { tab: doc.tab, paths, to: to ?? null },
            );
            if (!changed.length) throw new Error(problem || 'No files changed.');
            const changes = fileChanges(changed, to);
            const next = changes.project(current.current);
            const saved = changes.files(baseline.current);
            const warning = to ? await repair(next, saved, changes.path) : '';
            baseline.current = saved;
            applyPaths(next, changes.path, true);
            if (warning) message(warning);
            if (problem) fail(problem);
        } finally {
            working(false);
        }
    }
    async function stopCompilation(all = false) {
        const pending = jobs.current.filter(job => all || job.root === root);
        for (const job of pending) if (!job.started) job.superseded = true;
        const targets = pending.filter(job => job.started);
        jobs.current = jobs.current.filter(job => job.started || !job.superseded);
        setRuns(jobs.current);
        try {
            await Promise.all(targets.map((job) => invoke('stop_compile', { jobId: job.id })));
        } catch (e) {
            message(String(e));
        }
    }

    async function compile(all = false, clean = false) {
        if (!root || busy || !/\.tex$/i.test(root)) return;
        const roots = all ? projectRoots(doc.files, root) : [root];
        const queue: Run[] = [];
        for (const name of roots) {
            const prior = jobs.current.find(run => run.root === name && !run.superseded);
            if (prior?.files === doc.files && !clean) continue;
            if (prior) prior.superseded = true;
            queue.push({ id: ++lastJob, root: name, files: doc.files, superseded: false, started: false });
        }
        if (!queue.length) return;
        jobs.current = [...jobs.current, ...queue];
        setRuns(jobs.current);
        previewTarget.current = { root, media: '' };
        ++previewRequest.current;
        message('');
        // Only send full project snapshots for active workers. Queued entries
        // share this invocation's immutable draft and can be stopped individually.
        const worker = async () => {
            for (let job = queue.shift(); job; job = queue.shift()) {
                if (!job.superseded) await compileOne(job, clean);
                else {
                    jobs.current = jobs.current.filter(run => run !== job);
                    setRuns(jobs.current);
                }
            }
        };
        const limit = Math.min(4, Math.max(2, Math.floor((navigator.hardwareConcurrency || 4) / 2)));
        await Promise.all(Array.from({ length: Math.min(limit, queue.length) }, worker));
    }

    async function compileOne(job: Run, clean: boolean) {
        const { root: targetRoot } = job;
        job.started = true;
        report(targetRoot, '');
        try {
            const [bytes, warnings, syncId, saved, problem, stamp] = await invoke<
                [string, string[], number | null, string | null, string | null, string | null]
            >('compile', {
                ...prepareCompilation(job.files, targetRoot, targetRoot === root
                    ? plan : compilationPlan(job.files, targetRoot, compiler)),
                clean,
                jobId: job.id,
                dirty,
                tab: doc.tab,
            });
            if (job.superseded) return;
            if (problem && targetRoot !== previewTarget.current.root) message(targetRoot + ' · ' + problem);
            const latest = current.current;
            if (saved && latest.project && !latest.media?.includes(saved)) {
                current.current = { ...latest, media: [...(latest.media ?? []), saved] };
                setDoc(current.current);
            }
            const result = makeProof(targetRoot, job.files, bytes, syncId, warnings, stamp);
            proofs.current.remember(result, targetRoot === root ? active : targetRoot);
            const target = previewTarget.current;
            if (target.media) {
                // An explicit PDF selection keeps the editor on its own file.
                if (saved === target.media) {
                    ++previewRequest.current;
                    view({ name: saved, data: bytes });
                }
                return;
            }
            if (target.root !== targetRoot) return;
            ++previewRequest.current;
            if (problem) message(problem);
            view(null);
            if (doc.path) importPdfPosition(doc.path, targetRoot);
            pdf(result);
            display((mode) => (mode === 'Editor' ? 'Split' : mode));
        } catch (e) {
            const target = previewTarget.current;
            if (job.superseded || String(e).includes('superseded')) return;
            const stopped = String(e).includes('stopped');
            if (!stopped) {
                report(targetRoot, String(e));
                if (target.root !== targetRoot) message('Compilation failed · ' + targetRoot);
            }
            if (target.media || target.root !== targetRoot) return;
            if (stopped) message('Compilation stopped.');
            else {
                view(null);
                display((v) => (v === 'Editor' ? 'Split' : v));
            }
        } finally {
            jobs.current = jobs.current.filter((run) => run !== job);
            setRuns(jobs.current);
        }
    }
    async function format() {
        if (layout === 'Visual') setLayout('Split');
        const instance = editor;
        if (!instance) return;
        try {
            const result = await invoke<string>('format_tex', { source: text });
            const model = instance.getModel();
            if (
                model &&
                model.getValue() === text &&
                editor === instance &&
                result !== text
            ) {
                instance.pushUndoStop();
                instance.executeEdits('format', [
                    { range: model.getFullModelRange(), text: result },
                ]);
                instance.pushUndoStop();
            }
        } catch (e) {
            fail(String(e));
        }
    }
    function findText(replace = false) {
        if (layout === 'Visual') setLayout('Split');
        const ed = editor;
        const selection = ed?.getSelection();
        search({
            query: selection ? ed?.getModel()?.getValueInRange(selection) || '' : '',
            replace,
        });
    }
    useEffect(() => {
        if (!visible) return;
        const key = (e: KeyboardEvent) => {
            if (
                busy ||
                blocked ||
                confirm ||
                e.isComposing ||
                document.querySelector('dialog[open]')
            )
                return;

            if (e.metaKey || e.ctrlKey) {
                const act: Record<string, () => unknown> = {
                    s: () => save(e.shiftKey),
                    enter: () => compile(e.shiftKey, e.altKey),
                    f: () => findText(e.altKey),
                };
                // Option-F can produce "ƒ" in the Mac web view.
                const fn = act[e.altKey && e.code === 'KeyF' ? 'f' : e.key.toLowerCase()];
                if (fn) {
                    e.preventDefault();
                    e.stopPropagation();
                    void fn();
                }
            } else if (e.altKey && e.shiftKey && e.code === 'KeyF') {
                e.preventDefault();
                void format();
            }
        };
        window.addEventListener('keydown', key, true);
        return () => window.removeEventListener('keydown', key, true);
    });

    if (!visible) return null;
    const previewName = preview && (media?.name ?? proof?.file);
    return (
        <>
            <LatexBar
                home={home}
                sidebar={sidebar}
                toggleSidebar={() => show(!sidebar)}
                finding={!!find && layout !== 'Visual'}
                search={() => {
                    if (find && layout !== 'Visual') {
                        search(null);
                        editor?.focus();
                    } else findText();
                }}
                undo={history.undo ? () => editor?.trigger('tool', 'undo', null) : undefined}
                redo={history.redo ? () => editor?.trigger('tool', 'redo', null) : undefined}
                canFormat={!!editor && !busy && /\.tex$/i.test(active)}
                format={() => void format()}
                compiling={compiling}
                canCompile={!busy && /\.tex$/i.test(root)}
                compileFile={root}
                compiler={compiler}
                automatic={plan.automatic}
                chooseCompiler={(choice) => {
                    rememberCompiler(doc.path, choice);
                    setCompiler(choice);
                }}
                compile={compile}
                stop={stopCompilation}
                layout={layout}
                setLayout={setLayout}
            />
            <main className="yeet-work work" style={{ gridTemplateColumns: screenColumns }}>
                {sidebar && (
                    <>
                        <Navigation
                            key={projectSession}
                            tree={fileTree}
                            dirtyFiles={dirtyFiles}
                            name={title || 'Files'}
                            files={doc.files}
                            active={active}
                            root={root}
                            choose={choose}
                            folders={doc.createdFolders || []}
                            media={doc.media || []}
                            preview={preview ? media?.name || '' : ''}
                            create={doc.project ? createItem : undefined}
                            changeItems={doc.project ? changeItems : undefined}
                        />
                        <Splitter
                            label="Sidebar"
                            onActive={() => {}}
                            onDrag={(x) => sidebarSize(sidebarWidth(width, x))}
                            onReset={() => sidebarSize(0)}
                        />
                    </>
                )}
                <div
                    className="panes"
                    data-layout={layout}
                    style={
                        {
                            '--editor-width': split * 100 + '%',
                            '--pdf-min': '220px',
                        } as React.CSSProperties
                    }
                >
                    <section className="manuscript">
                        <div className="yeet-code monaco-host">
                            {find && (
                                <FindBar
                                    editor={editor}
                                    files={doc.files}
                                    file={active}
                                    open={name => choose(name, undefined, false, true)}
                                    apply={replaceMatches}
                                    disabled={busy || !!version}
                                    start={find}
                                    close={() => search(null)}
                                />
                            )}
                            {!active && <p className="no-source">Use New file in Files to add a LaTeX document.</p>}
                            {opened && !!active && (
                                <Monaco
                                    key={projectSession}
                                    keepCurrentModel
                                    saveViewState={false}
                                    path={'file:///yeet/' + projectSession + '/' + active}
                                    language="latex"
                                    value={text}
                                    theme={dark ? 'latex-dark' : 'latex-light'}
                                    onMount={(ed, api) => {
                                        mouseTargets.current = api.editor.MouseTargetType;
                                        monaco.current = api.editor;
                                        installLatexAutocomplete(ed, api, () => current.current.files);
                                        setEditor(ed);
                                        ed.focus();
                                    }}
                                    onChange={(value) => {
                                        if (!updatingModels.current && value !== undefined && value !== text)
                                            change(value);
                                    }}
                                    options={{
                                        ...latexOptions,
                                        fontFamily: fontFamily(font.name),
                                        fontSize,
                                        readOnly: busy,
                                        ariaLabel: 'LaTeX editor',
                                    }}
                                />
                            )}
                        </div>
                    </section>
                    {layout === 'Split' && (
                        <Splitter
                            label="Editor / Visual"
                            onActive={() => {}}
                            onDrag={(x) =>
                                divide(
                                    Math.max(
                                        0.28,
                                        Math.min(0.72, 1 - (width - x) / contentWidth),
                                    ),
                                )
                            }
                            onReset={() => divide(0.5)}
                        />
                    )}
                    <Visual
                        key={projectSession + ':' + (media ? 'media' : proof?.root ?? '')}
                        dock={preview && !media ? dock : null}
                        storage={proof && !media ? pdfKey(doc.path ?? projectSession, proof.root) : ''}
                        doc={{ files: doc.files, root }}
                        preview={media ? null : proof}
                        building={compiling}
                        failure={failure}
                        jump={({ file, from }) => choose(file, from)}
                        onPoint={onPoint}
                        spot={spot}
                    >
                        {media && media.data !== null ? (
                            <MediaPreview
                                key={media.name}
                                dock={preview ? dock : null}
                                storage={/\.pdf$/i.test(media.name)
                                    ? pdfKey(doc.path ?? projectSession, media.name)
                                    : 'yeet:preview:' + doc.path + ':' + media.name}
                                file={media.name}
                                data={media.data}
                            />
                        ) : null}
                    </Visual>
                </div>
            </main>
            <footer>
                <button
                    disabled={building || busy}
                    onClick={() => void save()}
                    title={shortcut('Save (⌘S)')}
                >
                    {dirty ? <FloppyDisk /> : <CheckCircle />}
                    {dirty ? 'Unsaved' : doc.path ? 'Saved' : 'New file'}
                </button>
                <button className="file-info" title={active} onClick={() => show(true)}>
                    <FileText />
                    <span className="truncate">{active}</span>
                </button>
                <span className="word-total">
                    {words.toLocaleString()} {words === 1 ? 'word' : 'words'}
                </span>
                {previewName && (
                    <PreviewName file={previewName} close={media ? () =>
                        showMatchingPDF(doc, active, root, ++previewRequest.current, proof)
                    : null} />
                )}
                <span className="spacer" />
                {runs.length > 1 || (building && !compiling) ? (
                    <button title="Stop all compilations" onClick={() => void stopCompilation(true)}>
                        Compiling {runs.length} · Stop all
                    </button>
                ) : compiling ? (
                    <span role="status">Compiling…</span>
                ) : (
                    notice &&
                    notice !== 'Saved' && (
                        <span role="status" className="truncate">
                            {notice}
                        </span>
                    )
                )}
                {ready && (
                    <button className="update-ready" onClick={() => void quit(true)}>
                        Install and Restart
                    </button>
                )}
                <div
                    ref={setDock}
                    hidden={!previewName}
                    className="visual-dock"
                />
            </footer>
            {version && doc.files[version.file] !== version.disk && (
                <FileVersions
                    version={version}
                    local={doc.files[version.file]!}
                    busy={busy}
                    choose={(choice) => void chooseVersion(choice)}
                />
            )}
            {confirm && (
                <MacSheet
                    title="Save your changes?"
                    close={() => resolve(false)}
                    busy={busy}
                    size="prompt"
                >
                    <p>
                        Save your edits to <strong>{tab.title}</strong> before closing?
                    </p>
                    <FormActions
                        cancel={() => resolve(false)}
                        leading={
                            <button disabled={busy} onClick={() => resolve('discard')}>
                                Don’t Save
                            </button>
                        }
                    >
                        <button
                            disabled={busy}
                            className="primary"
                            onClick={() => void save().then(resolve)}
                        >
                            Save
                        </button>
                    </FormActions>
                </MacSheet>
            )}
        </>
    );
}
