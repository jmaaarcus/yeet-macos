import { useEffect, useMemo, useRef, useState } from 'react';

import Monaco from '@monaco-editor/react';
import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import { getCurrentWindow } from '@tauri-apps/api/window';
import type { editor as Editor } from 'monaco-editor';
import { createRoot } from 'react-dom/client';

import {
    compileRoot,
    detectEngine,
    detectMain,
} from '../../local/tex-root.mjs';
import { preloadMonaco } from '../lib/monaco-init';
import { FindBar } from '../studio/FindBar';
import { CheckCircle, FileText, FloppyDisk, Moon, Sun } from '../studio/Icons';
import { LatexBar, views, type Layout } from '../studio/LatexBar';
import { FormActions, MacSheet } from '../studio/MacSheet';
import { MediaPreview } from '../studio/MediaPreview';
import { Visual } from '../studio/Visual';
import { Home } from './Home';
import { install, updates } from './updates';

import '../studio/studio.css';
import '../studio/mac.css';
import '../studio/controls.css';

import { version as appVersion } from '../../package.json';
import { Splitter } from '../components/layout/splitter';
import { latexOptions } from '../lib/monaco/latexOptions';
import { countWords } from '../studio/document';
import { FormRow, SettingsCard } from '../studio/MacSheet';
import { Navigation } from './Navigation';

import '@fontsource-variable/geist-mono';
import '../studio/sourceDetails.css';
import './yeet.css';

type Files = Record<string, string>;
export type Project = {
    // Keep new folders selectable until the user adds a file or reopens the project.
    createdFolders?: string[];
    media?: string[];
    project?: boolean;
    files: Files;
    path?: string;
    folder?: string;
};
const blank = (): Project => ({ files: { 'Untitled.tex': '' } });
const recovery = 'yeet:recovery';
function recovered(): Project {
    try {
        const cached = JSON.parse(localStorage.getItem(recovery) || 'null');
        if (cached?.files && Object.keys(cached.files).length)
            return { files: cached.files };
    } catch {
        /* Preserve an unreadable snapshot. */
    }
    return blank();
}
const chooseRoot = (p: Project) =>
    Object.keys(p.files).some((n) => /\.tex$/i.test(n))
        ? detectMain(p.files, p.folder || '')
        : Object.keys(p.files)[0]!;
function Yeet() {
    const [atHome, home] = useState(() => !localStorage.getItem(recovery));
    const [creating, create] = useState(false);
    const [dock, setDock] = useState<HTMLDivElement | null>(null);
    const [media, view] = useState<{ name: string; data: string } | null>(null);
    const [failure, report] = useState('');
    const [doc, setDoc] = useState(recovered),
        [active, select] = useState(() => chooseRoot(doc)),
        [sidebar, show] = useState(Object.keys(doc.files).length > 1);
    const [dark, theme] = useState(
        () =>
            localStorage.getItem('appearance') === 'dark' ||
            (!localStorage.getItem('appearance') &&
                matchMedia('(prefers-color-scheme:dark)').matches),
    );
    const [busy, working] = useState(false),
        [building, buildingNow] = useState(false),
        [notice, message] = useState(''),
        [find, search] = useState<{ query: string; replace: boolean } | null>(
            null,
        );
    const [proof, pdf] = useState<{
        data: Uint8Array;
        bytes: string;
        key: string;
        file: string;
    } | null>(null);
    const [layout, display] = useState<Layout>('Split');
    function setLayout(value: Layout) {
        localStorage.setItem('layout', value);
        display(value);
    }
    const [settings, configure] = useState(false);
    const [width, resize] = useState(window.innerWidth);
    const [sideWidth, sidebarSize] = useState(
        Number(localStorage.getItem('sidebarWidth')) || 0,
    );
    const [split, divide] = useState(
        Number(localStorage.getItem('splitRatio')) || 0.5,
    );
    const [progress, updateStatus] = useState('');
    const selection = useRef<{ file: string; pos: number } | null>(null);
    const preview = layout !== 'Editor';
    const [ready, downloaded] = useState(false);
    const [issue, fail] = useState('');
    const [projectSession, nextSession] = useState(0);
    const [dirty, mark] = useState(!!localStorage.getItem(recovery));
    const [editor, setEditor] = useState<Editor.IStandaloneCodeEditor | null>(
        null,
    );
    const [history, historyState] = useState({ undo: false, redo: false });
    const [currentRoot, rememberRoot] = useState('');
    const previewRequest = useRef(0);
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
    const sheet = useRef<(answer: boolean) => void>(null);
    const [confirm, ask] = useState(false);
    const [opened, started] = useState(false);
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
    const text = doc.files[active]!;

    const words = useMemo(() => countWords(text), [text]);
    const side = sidebar
        ? Math.min(width * 0.36, Math.max(220, sideWidth || 296))
        : 0;
    const contentWidth = width - (sidebar ? side + 5 : 0);
    const screenColumns = (sidebar ? side + 'px 5px ' : '') + 'minmax(0,1fr)';
    const title = doc.project ? doc.folder : active.split('/').pop();
    function choose(name: string, pos?: number) {
        const request = ++previewRequest.current;
        if (doc.media?.includes(name)) {
            void invoke<string>('read_media', { path: name })
                .then((data) => {
                    if (request === previewRequest.current) {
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
        rememberRoot(compileRoot(doc.files, name, root, doc.folder || ''));
        select(name);
        search(null);
        if (layout === 'Visual') setLayout('Split');
        if (doc.path) localStorage.setItem('active:' + doc.path, name);
        if (pos !== undefined) selection.current = { file: name, pos };
        requestAnimationFrame(() => {
            const ed = editor,
                model = ed?.getModel();
            if (
                ed &&
                model &&
                selection.current?.file === name &&
                model.getValue() === doc.files[name]
            ) {
                const position = model.getPositionAt(selection.current.pos);
                ed.setPosition(position);
                ed.revealPositionInCenter(position);
                selection.current = null;
            }
            ed?.focus();
        });
    }
    useEffect(() => {
        const update = () => resize(window.innerWidth);
        window.addEventListener('resize', update);
        return () => window.removeEventListener('resize', update);
    }, []);
    useEffect(() => {
        localStorage.setItem('sidebarWidth', String(sideWidth));
        localStorage.setItem('splitRatio', String(split));
    }, [sideWidth, split]);

    function makeProof(bytes: string, source: string, compiled = true) {
        ++previewRequest.current;
        view(null);
        report('');
        pdf({
            bytes,
            data: Uint8Array.from(atob(bytes), (c) => c.charCodeAt(0)),
            key: crypto.randomUUID(),
            file: source
                .split('/')
                .pop()!
                .replace(/\.tex$/i, '.pdf'),
        });
        if (compiled) display((mode) => (mode === 'Editor' ? 'Split' : mode));
    }
    function change(value: string) {
        const d = {
            ...current.current,
            files: { ...current.current.files, [active]: value },
        };
        current.current = d;
        setDoc(d);
        const changed = Object.keys(d.files).some(
            (k) => d.files[k] !== baseline.current[k],
        );
        mark(changed);
        message('');
        try {
            if (changed)
                localStorage.setItem(
                    recovery,
                    JSON.stringify({
                        files: Object.fromEntries(
                            Object.entries(d.files).filter(
                                ([key, body]) => baseline.current[key] !== body,
                            ),
                        ),
                    }),
                );
            else localStorage.removeItem(recovery);
        } catch {
            message('Draft recovery is full. Save your file.');
        }
    }
    function load(project: Project, goHome = false) {
        const request = ++previewRequest.current;
        home(goHome);
        create(false);
        configure(false);
        setEditor(null);
        view(null);
        report('');
        selection.current = null;
        current.current = project;
        baseline.current = project.files;
        setDoc(project);
        const prior = localStorage.getItem('active:' + project.path);
        const main = chooseRoot(project);
        const file =
            prior && Object.hasOwn(project.files, prior) ? prior : main;
        select(file);
        const initial = compileRoot(
            project.files,
            file,
            main,
            project.folder || '',
        );
        rememberRoot(initial);
        show(!!project.project || Object.keys(project.files).length > 1);
        mark(false);
        localStorage.removeItem(recovery);
        search(null);
        pdf(null);
        display(
            views.find(
                (v) => v === localStorage.getItem('layout') && v !== 'Visual',
            ) || 'Split',
        );
        if (!goHome && project.path && /\.tex$/i.test(initial)) {
            void invoke<string | null>('last_pdf', { root: initial })
                .then((bytes) => {
                    if (bytes && request === previewRequest.current)
                        makeProof(bytes, initial, false);
                })
                .catch(() => {});
        }
        message('');
        nextSession((x) => x + 1);
    }
    async function save(as = false) {
        if (busy || building) return false;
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
            const result = await invoke<Project | true | null>('save_project', {
                files: snapshot.files,
                asName: create ? active : null,
            });
            if (!result) return false;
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
                    load(next);
                    baseline.current = {};
                    mark(true);
                    localStorage.setItem(recovery, JSON.stringify(next));
                    message('Save the remaining recovered files.');
                    return false;
                }
                load(result);
            } else {
                baseline.current = snapshot.files;
                mark(false);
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
    async function canLeave() {
        if (busy || building || sheet.current) return false;
        if (!dirty) return true;
        return new Promise<boolean>((resolve) => {
            sheet.current = resolve;
            ask(true);
        });
    }
    function resolve(answer: boolean) {
        const fn = sheet.current;
        sheet.current = null;
        ask(false);
        fn?.(answer);
    }
    async function createItem(path: string, folder: boolean) {
        if (busy || building) return;
        working(true);
        try {
            await invoke('create_item', { path, folder });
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
                rememberRoot(
                    compileRoot(next.files, path, root, next.folder || ''),
                );
                search(null);
                if (layout === 'Visual') setLayout('Split');
                localStorage.setItem('active:' + doc.path, path);
                requestAnimationFrame(() => editor?.focus());
            }
        } catch (e) {
            fail(String(e));
        } finally {
            working(false);
        }
    }
    async function open(kind: string) {
        if (!(await canLeave())) return;
        if (kind === 'new' || kind === 'home') {
            if (!atHome) load(blank(), true);
            create(kind === 'new');
            return;
        }
        working(true);
        try {
            const next = await invoke<Project | null>('open_project', { kind });
            if (next) load(next);
        } catch (e) {
            fail(String(e));
        } finally {
            working(false);
        }
    }
    async function quit(restart = false) {
        if (!(await canLeave())) return;
        working(true);
        try {
            await install(restart);
            localStorage.removeItem(recovery);
            if (!restart) await getCurrentWindow().destroy();
        } catch (e) {
            downloaded(false);
            fail(String(e));
        } finally {
            working(false);
        }
    }
    async function compile() {
        if (building) {
            await invoke('stop_compile');
            return;
        }
        if (!root || busy || !/\.tex$/i.test(root)) return;
        ++previewRequest.current;
        report('');
        buildingNow(true);
        message('');
        try {
            const bytes = await invoke<string>('compile', {
                root,
                files: doc.files,
                engine: detectEngine({
                    files: doc.files,
                    root,
                    engine: 'xelatex',
                }),
                mounted: !!doc.path,
            });
            makeProof(bytes, root);
        } catch (e) {
            if (String(e).includes('stopped')) message('Compilation stopped.');
            else {
                report(String(e));
                view(null);
                display((v) => (v === 'Editor' ? 'Split' : v));
            }
        } finally {
            buildingNow(false);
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
            query: selection
                ? ed?.getModel()?.getValueInRange(selection) || ''
                : '',
            replace,
        });
    }
    function menu(action: string) {
        if (
            confirm ||
            busy ||
            issue ||
            creating ||
            (document.querySelector('dialog[open]') && !settings)
        )
            return;
        if (action === 'settings' || action === 'update') {
            configure(true);
            if (action === 'update')
                void updates(true, updateStatus, () => downloaded(true));
        } else if (!settings) {
            if (!atHome && (action === 'save' || action === 'saveAs'))
                void save(action === 'saveAs');
            if (['new', 'file', 'folder'].includes(action)) void open(action);
        }
    }
    const lifecycle = useRef({ quit, open, menu });
    useEffect(() => {
        lifecycle.current = { quit, open, menu };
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
        const onOpen = listen(
            'yeet-open',
            () => void lifecycle.current.open('pending'),
        );
        if (!localStorage.getItem(recovery))
            void lifecycle.current.open('pending');
        const check = () =>
            void updates(false, message, () => downloaded(true));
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
    useEffect(() => {
        document.documentElement.dataset.theme = dark ? 'dark' : 'light';
        localStorage.setItem('appearance', dark ? 'dark' : 'light');
    }, [dark]);
    useEffect(() => {
        const key = (e: KeyboardEvent) => {
            if (
                busy ||
                issue ||
                confirm ||
                settings ||
                creating ||
                e.isComposing ||
                document.querySelector('dialog[open]')
            )
                return;
            if (atHome && !['n', 'o'].includes(e.key.toLowerCase())) return;
            if (e.metaKey || e.ctrlKey) {
                const act: Record<string, () => unknown> = {
                    s: () => save(e.shiftKey),
                    o: () => open(e.shiftKey ? 'folder' : 'file'),
                    n: () => open('new'),
                    enter: compile,
                    f: () => findText(e.altKey),
                };
                const fn = act[e.key.toLowerCase()];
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

    return (
        <div className={'studio native yeet' + (atHome ? ' home' : '')}>
            {atHome ? (
                <Home
                    dark={dark}
                    theme={theme}
                    busy={busy}
                    working={working}
                    settings={() => configure(true)}
                    open={open}
                    load={load}
                    creating={creating}
                    create={create}
                    fail={fail}
                />
            ) : (
                <>
                    <LatexBar
                        title={title || active}
                        home={() => void open('home')}
                        sidebar={sidebar}
                        toggleSidebar={() => show(!sidebar)}
                        finding={!!find && layout !== 'Visual'}
                        search={() => {
                            if (find && layout !== 'Visual') {
                                search(null);
                                editor?.focus();
                            } else findText();
                        }}
                        undo={
                            history.undo
                                ? () => editor?.trigger('tool', 'undo', null)
                                : undefined
                        }
                        redo={
                            history.redo
                                ? () => editor?.trigger('tool', 'redo', null)
                                : undefined
                        }
                        canFormat={!!editor && !busy && /\.tex$/i.test(active)}
                        format={() => void format()}
                        compiling={building}
                        canCompile={!busy && /\.tex$/i.test(root)}
                        compileFile={root}
                        compile={() => void compile()}
                        stop={() => void compile()}
                        layout={layout}
                        setLayout={setLayout}
                    />
                    <main
                        className="yeet-work work"
                        style={{ gridTemplateColumns: screenColumns }}
                    >
                        {sidebar && (
                            <>
                                <Navigation
                                    key={projectSession}
                                    name={title || 'Files'}
                                    files={doc.files}
                                    active={active}
                                    root={root}
                                    choose={choose}
                                    folders={doc.createdFolders || []}
                                    media={doc.media || []}
                                    preview={preview ? media?.name || '' : ''}
                                    create={
                                        doc.project ? createItem : undefined
                                    }
                                />
                                <Splitter
                                    label="Sidebar"
                                    onActive={() => {}}
                                    onDrag={(x) =>
                                        sidebarSize(
                                            Math.min(
                                                width * 0.36,
                                                Math.max(220, x),
                                            ),
                                        )
                                    }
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
                                            text={text}
                                            start={find}
                                            close={() => search(null)}
                                        />
                                    )}
                                    {opened && (
                                        <Monaco
                                            key={projectSession}
                                            path={
                                                'file:///yeet/' +
                                                projectSession +
                                                '/' +
                                                active
                                            }
                                            language="latex"
                                            value={text}
                                            theme={
                                                dark
                                                    ? 'latex-dark'
                                                    : 'latex-light'
                                            }
                                            onMount={(ed) => {
                                                setEditor(ed);
                                                ed.focus();
                                            }}
                                            onChange={(value) => {
                                                if (
                                                    value !== undefined &&
                                                    value !== text
                                                )
                                                    change(value);
                                            }}
                                            options={{
                                                ...latexOptions,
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
                                                Math.min(
                                                    0.72,
                                                    1 -
                                                        (width - x) /
                                                            contentWidth,
                                                ),
                                            ),
                                        )
                                    }
                                    onReset={() => divide(0.5)}
                                />
                            )}
                            <Visual
                                key={projectSession + ':' + root}
                                dock={preview && !media ? dock : null}
                                storage={'yeet:' + doc.path + ':' + root}
                                doc={{ files: doc.files, root }}
                                preview={
                                    proof
                                        ? {
                                              key: proof.key,
                                              output: proof.file,
                                              warnings: [],
                                          }
                                        : null
                                }
                                bytes={proof?.data || null}
                                building={building}
                                failure={failure}
                                jump={({ file, from }) => choose(file, from)}
                                onPoint={undefined}
                                spot={undefined}
                                reveal={null}
                                close={null}
                                {...(proof
                                    ? {
                                          savePDF: () =>
                                              void invoke('save_pdf', {
                                                  name: proof.file,
                                                  bytes: proof.bytes,
                                              }).catch((e) => fail(String(e))),
                                      }
                                    : {})}
                            >
                                {media ? (
                                    <MediaPreview
                                        key={media.name}
                                        dock={preview ? dock : null}
                                        storage={
                                            'yeet:preview:' +
                                            doc.path +
                                            ':' +
                                            media.name
                                        }
                                        file={media.name}
                                        data={media.data}
                                        close={() => view(null)}
                                    />
                                ) : null}
                            </Visual>
                        </div>
                    </main>
                    <footer>
                        <button
                            disabled={building || busy}
                            onClick={() => void save()}
                            title="Save (⌘S)"
                        >
                            {dirty ? <FloppyDisk /> : <CheckCircle />}
                            {dirty
                                ? 'Unsaved'
                                : doc.path
                                  ? 'Saved'
                                  : 'New file'}
                        </button>
                        <button
                            className="file-info"
                            title={active}
                            onClick={() => show(true)}
                        >
                            <FileText />
                            <span className="truncate">{active}</span>
                        </button>
                        <span className="word-total">
                            {words.toLocaleString()}{' '}
                            {words === 1 ? 'word' : 'words'}
                        </span>
                        <span className="spacer" />
                        {building ? (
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
                            <button
                                className="update-ready"
                                onClick={() => void quit(true)}
                            >
                                Install and Restart
                            </button>
                        )}
                        <div
                            ref={setDock}
                            hidden={!preview || (!media && !proof)}
                            className="visual-dock"
                        />
                    </footer>
                </>
            )}
            {settings && (
                <MacSheet
                    title="Settings"
                    size="settings"
                    close={() => configure(false)}
                >
                    <div className="sheet-scroll">
                        <SettingsCard title="General">
                            <FormRow label="Appearance">
                                <button
                                    className="detail-link"
                                    onClick={() => theme(!dark)}
                                >
                                    {dark ? <Moon /> : <Sun />}
                                    {dark ? 'Dark' : 'Light'}
                                </button>
                            </FormRow>
                        </SettingsCard>
                        <SettingsCard title="Software Update">
                            <FormRow label="Version">
                                <span>{appVersion}</span>
                            </FormRow>
                            <FormRow label="Yeet">
                                <button
                                    className="detail-link"
                                    onClick={() =>
                                        ready
                                            ? void quit(true)
                                            : void updates(
                                                  true,
                                                  updateStatus,
                                                  () => downloaded(true),
                                              )
                                    }
                                >
                                    {ready
                                        ? 'Install and Restart'
                                        : 'Check for Updates'}
                                </button>
                            </FormRow>
                        </SettingsCard>
                        <small className="update-progress" role="status">
                            {progress}
                        </small>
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
            {confirm && (
                <MacSheet
                    title="Save your changes?"
                    close={() => resolve(false)}
                    busy={busy}
                    size="prompt"
                >
                    <p>Save your edits before leaving this document.</p>
                    <FormActions
                        cancel={() => resolve(false)}
                        leading={
                            <button
                                disabled={busy}
                                onClick={() => resolve(true)}
                            >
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
        </div>
    );
}
createRoot(document.getElementById('root')!).render(<Yeet />);
