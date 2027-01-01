import React from 'react';
import {
    act,
    cleanup,
    fireEvent,
    render,
    screen,
    waitFor,
    within,
} from '@testing-library/react';
import { beforeEach, afterEach, it, expect, vi } from 'vitest';
import config from '../../src-tauri/tauri.conf.json';
import { Yeet } from './main';
import { recoverTabs } from './tabs';

const invoke = vi.hoisted(() => vi.fn());
const destroy = vi.hoisted(() => vi.fn());
let requestClose: () => void;
vi.mock('@tauri-apps/api/core', () => ({ invoke }));
let menu: (event: { payload: string }) => void;
vi.mock('@tauri-apps/api/event', () => ({
    listen: async (event: string, callback: typeof menu) => {
        if (event === 'yeet-menu') menu = callback;
        return () => {};
    },
}));
vi.mock('@tauri-apps/api/window', () => ({
    getCurrentWindow: () => ({
        destroy,
        onCloseRequested: async (callback: (e: { preventDefault: () => void }) => void) => {
            requestClose = () => callback({ preventDefault: vi.fn() });
            return () => {};
        },
    }),
}));
vi.mock('./updates', () => ({ install: async () => {}, updates: vi.fn() }));
vi.mock('../lib/monaco-init', () => ({ preloadMonaco: async () => {} }));
vi.mock('@monaco-editor/react', () => ({
    default: (p: { value: string; onChange: (v: string) => void }) => (
        <textarea
            aria-label="Source"
            value={p.value}
            onChange={(e) => p.onChange(e.target.value)}
        />
    ),
}));
vi.mock('../studio/Visual', () => ({ Visual: () => null }));
vi.mock('../studio/MediaPreview', () => ({ MediaPreview: () => null }));

function project(name: string) {
    const path = '/books/' + name;
    return {
        tab: path,
        path,
        folder: name,
        project: true,
        files: { 'main.tex': name, 'part.tex': name + ' part' },
    };
}

beforeEach(() => {
    vi.stubGlobal('React', React);
    vi.stubGlobal('matchMedia', () => ({ matches: false }));
    invoke.mockReset();
    destroy.mockReset();
    invoke.mockImplementation(async (cmd: string, args?: { kind?: string }) => {
        if (cmd === 'recent_projects')
            return ['Alpha', 'Beta'].map((title) => ({
                title,
                stamp: 1,
                id: '/books/' + title,
            }));
        if (cmd === 'open_project' && args?.kind?.startsWith('recent:'))
            return project(args.kind.split('/').at(-1)!);
        if (cmd === 'save_project') return true;
        if (cmd === 'editor_fonts') return [];
        if (cmd === 'tex_distributions') return { options: [], selected: null, tools: [] };
        return null;
    });
});
afterEach(() => {
    cleanup();
    localStorage.clear();
    vi.unstubAllGlobals();
});
const source = () => screen.getByLabelText('Source') as HTMLTextAreaElement;
const edit = (value: string) => fireEvent.change(source(), { target: { value } });
const toolbar = () => screen.getByTitle('Back to Home');
const strip = () => within(screen.getByRole('tablist', { name: 'Open projects' }));
const clickTab = (name: string) => fireEvent.click(strip().getByRole('tab', { name }));
async function openRecent(name: string) {
    await waitFor(() =>
        expect(screen.getByText(name, { selector: 'b' }).closest('button')?.disabled).toBe(
            false,
        ),
    );
    fireEvent.click(screen.getByText(name, { selector: 'b' }));
    await screen.findByLabelText('Source');
}

it('uses the system title bar and keeps the Home controls next to Projects', async () => {
    const win = config.app.windows[0]!;
    expect(win.title).toBe('Yeet');
    for (const key of ['titleBarStyle', 'hiddenTitle', 'trafficLightPosition', 'decorations'])
        expect(win).not.toHaveProperty(key);
    const { container } = render(<Yeet />);
    const heading = (await screen.findByRole('heading', { name: 'Projects' })).parentElement!;
    expect(within(heading).queryByLabelText('Appearance')).toBeNull();
    expect(within(heading).getByLabelText('Settings')).toBeTruthy();
    expect(container.querySelector('.window-bar, [data-tauri-drag-region]')).toBeNull();
});

it('places tools below the tabs and saves the selected project, including after Home', async () => {
    const { container } = render(<Yeet />);
    await openRecent('Alpha');
    expect(container.querySelector('.yeet > .project-strip:first-child + .projectbar')).toBeTruthy();
    expect(container.querySelector('.projectbar')!.textContent).not.toContain('Alpha');
    edit('unsaved first');
    fireEvent.click(toolbar());
    await openRecent('Beta');
    expect(strip().getAllByRole('tab')).toHaveLength(2);
    expect(source().value).toBe('Beta');
    edit('unsaved second');
    clickTab('Alpha');
    expect(source().value).toBe('unsaved first');
    expect(
        recoverTabs()
            .map((t) => t.project.files['main.tex'])
            .sort(),
    ).toEqual(['unsaved first', 'unsaved second']);
    fireEvent.click(screen.getByTitle('Save (⌘S)'));
    await screen.findByText('Saved');
    expect(invoke).toHaveBeenCalledWith('save_project', {
        tab: '/books/Alpha',
        asName: null,
        files: { 'main.tex': 'unsaved first', 'part.tex': 'Alpha part' },
    });
    expect(recoverTabs().map((t) => t.title)).toEqual(['Beta']);
    fireEvent.click(toolbar());
    await openRecent('Beta');
    expect(strip().getAllByRole('tab')).toHaveLength(2);
    expect(source().value).toBe('unsaved second');
    expect(container.querySelector('.window-bar, [data-tauri-drag-region]')).toBeNull();
    fireEvent.keyDown(window, { ctrlKey: true, key: 'Tab' });
    expect(source().value).toBe('unsaved first');
    fireEvent.click(screen.getByLabelText('Close Beta'));
    expect(screen.getByRole('dialog').textContent).toContain('Beta');
    fireEvent.click(screen.getByText('Cancel'));
    expect(source().value).toBe('unsaved second');
    fireEvent.click(screen.getByLabelText('Close Beta'));
    fireEvent.click(screen.getByText('Don’t Save'));
    expect(source().value).toBe('unsaved first');
    expect(invoke).toHaveBeenCalledWith('close_project', { tab: '/books/Beta' });
    fireEvent.click(screen.getByLabelText('Close Alpha'));
    expect(screen.getByText('Projects')).toBeTruthy();
    expect(screen.queryByRole('tablist', { name: 'Open projects' })).toBeNull();
});

it('checks every draft on quit and leaves a restored draft intact on Cancel', async () => {
    localStorage.setItem(
        'yeet:recovery',
        JSON.stringify({ files: { 'before.tex': 'before' } }),
    );
    render(<Yeet />);
    await screen.findByLabelText('Source');
    fireEvent.click(toolbar());
    await openRecent('Beta');
    edit('beta draft');
    act(() => requestClose());
    fireEvent.click(screen.getByText('Save'));
    await screen.findByText('before.tex', { selector: 'strong' });
    expect(destroy).not.toHaveBeenCalled();
    fireEvent.click(screen.getByText('Cancel'));
    expect(source().value).toBe('before');
    expect(recoverTabs()).toHaveLength(1);
    act(() => requestClose());
    fireEvent.click(screen.getByText('Don’t Save'));
    await waitFor(() => expect(destroy).toHaveBeenCalledOnce());
});

it('rechecks inactive projects on return without passing background changes to the active tab', async () => {
    render(<Yeet />);
    await openRecent('Alpha');
    edit('unsaved first');
    fireEvent.click(toolbar());
    await openRecent('Beta');
    invoke.mockImplementation(async (cmd: string, { tab }: { tab?: string } = {}) =>
        cmd === 'disk_change' && tab === '/books/Alpha'
            ? { file: 'main.tex', disk: 'new disk' }
            : null,
    );
    clickTab('Alpha');
    const sheet = await screen.findByRole('dialog');
    expect(sheet.textContent).toContain('unsaved first');
    expect(sheet.textContent).toContain('new disk');
    invoke.mockResolvedValue(null);
    fireEvent.click(screen.getByText('Use Disk'));
    await waitFor(() => expect(source().value).toBe('new disk'));
    clickTab('Beta');
    expect(source().value).toBe('Beta');
    expect(invoke).toHaveBeenCalledWith('review_version', {
        tab: '/books/Alpha',
        file: 'main.tex',
        disk: 'new disk',
        defer: false,
    });
});

it('preserves the selected tab before a background save prompt and restores the same order', async () => {
    const first = render(<Yeet />);
    await openRecent('Alpha');
    edit('edited Alpha');
    fireEvent.click(toolbar());
    await openRecent('Beta');
    act(() => requestClose());
    expect(screen.getByRole('dialog').textContent).toContain('Alpha');
    fireEvent.click(screen.getByText('Save'));
    await waitFor(() => expect(destroy).toHaveBeenCalledOnce());
    expect(invoke).toHaveBeenCalledWith('save_session', {
        tabs: ['/books/Alpha', '/books/Beta'],
        selected: '/books/Beta',
    });
    first.unmount();
    invoke.mockResolvedValueOnce({
        projects: [project('Alpha'), project('Beta')],
        selected: '/books/Beta',
        skipped: 0,
    });
    render(<Yeet />);
    await screen.findByLabelText('Source');
    expect(strip().getAllByRole('tab').map((t) => t.textContent)).toEqual(['Alpha', 'Beta']);
    expect(source().value).toBe('Beta');
    fireEvent.click(screen.getByLabelText('Close Alpha'));
    fireEvent.click(toolbar());
    act(() => requestClose());
    await waitFor(() => expect(destroy).toHaveBeenCalledTimes(2));
    expect(invoke).toHaveBeenCalledWith('save_session', { tabs: ['/books/Beta'], selected: null });
});

it('restores Home and gives a file opened from Finder priority without adding duplicates', async () => {
    const session = { projects: [project('Beta'), project('Alpha')], selected: null };
    invoke.mockResolvedValueOnce(session);
    const first = render(<Yeet />);
    await screen.findByText('Projects');
    expect(screen.queryByRole('tablist', { name: 'Open projects' })).toBeNull();
    await openRecent('Alpha');
    expect(strip().getAllByRole('tab').map((tab) => tab.textContent)).toEqual(['Beta', 'Alpha']);
    first.unmount();
    invoke.mockResolvedValueOnce(session).mockResolvedValueOnce(project('Beta'));
    render(<Yeet />);
    await screen.findByLabelText('Source');
    expect(strip().getAllByRole('tab').map((t) => t.textContent)).toEqual(['Beta', 'Alpha']);
    expect(source().value).toBe('Beta');
});

it('keeps a discarded edit out of recovery but reopens its project and saves a recovered file on quit', async () => {
    localStorage.setItem('yeet:recovery', JSON.stringify({ files: { 'draft.tex': 'recovered' } }));
    render(<Yeet />);
    await screen.findByLabelText('Source');
    fireEvent.click(toolbar());
    await openRecent('Alpha');
    edit('discard');
    act(() => requestClose());
    fireEvent.click(screen.getByText('Don’t Save'));
    await screen.findByText('draft.tex', { selector: 'strong' });
    const file = { tab: '/books/draft.tex', path: '/books', files: { 'draft.tex': 'recovered' } };
    invoke.mockResolvedValueOnce(file);
    fireEvent.click(screen.getByText('Save'));
    await waitFor(() => expect(destroy).toHaveBeenCalledOnce());
    expect(invoke).toHaveBeenCalledWith('save_session', {
        tabs: ['/books/draft.tex', '/books/Alpha'],
        selected: '/books/Alpha',
    });
    expect(recoverTabs()).toEqual([]);
});

it('checkpoints actual tab changes and keeps the selection stable during quit prompts', async () => {
    render(<Yeet />);
    await openRecent('Alpha');
    edit('modified');
    fireEvent.click(toolbar());
    await openRecent('Beta');
    const last = () => invoke.mock.calls.filter(([cmd]) => cmd === 'save_session').at(-1)?.[1];
    expect(last()).toEqual({ tabs: ['/books/Alpha', '/books/Beta'], selected: '/books/Beta' });
    act(() => requestClose());
    expect(screen.getByRole('dialog').textContent).toContain('Alpha');
    expect(last().selected).toBe('/books/Beta');
    fireEvent.click(screen.getByText('Cancel'));
    expect(last().selected).toBe('/books/Alpha');
    clickTab('Beta');
    expect(last().selected).toBe('/books/Beta');
    fireEvent.click(toolbar());
    expect(last().selected).toBeNull();
});

it('shows the PDF name next to the word count and exports only from File', async () => {
    const original = invoke.getMockImplementation()!;
    invoke.mockImplementation(async (cmd, args) =>
        cmd === 'last_pdf' ? ['JVBERg==', null] : original(cmd, args),
    );
    render(<Yeet />);
    await openRecent('Alpha');
    const label = await screen.findByTitle('main.pdf');
    expect(label.closest('button')).toBeNull();
    expect(label.parentElement?.previousElementSibling?.className).toBe('word-total');
    expect(screen.queryByLabelText(/Save PDF/)).toBeNull();
    expect(invoke).toHaveBeenCalledWith('enable_pdf_export', { enabled: true });
    fireEvent.click(label);
    expect(invoke).not.toHaveBeenCalledWith('save_pdf', expect.anything());
    act(() => menu({ payload: 'exportPdf' }));
    expect(invoke).toHaveBeenCalledWith('save_pdf', { name: 'main.pdf', bytes: 'JVBERg==' });
    fireEvent.click(toolbar());
    expect(invoke).toHaveBeenCalledWith('enable_pdf_export', { enabled: false });
});

function book(name: string) {
    return {
        ...project(name),
        files: {
            'main.tex': name, 'sections/sub/one.tex': name + ' chapter',
            'sections/sub/two.tex': name + ' second', 'notes/a.tex': name + ' notes',
        },
        media: ['figures/sample.pdf', 'figures/plot.png'],
    };
}
function reopenBooks() {
    const original = invoke.getMockImplementation()!;
    invoke.mockImplementation(async (cmd, args) =>
        cmd === 'read_media' ? 'JVBERg==' : original(cmd, args));
    invoke.mockResolvedValueOnce({
        projects: [book('Alpha'), book('Beta')], selected: '/books/Alpha', skipped: 0,
    });
    return render(<Yeet />);
}
const row = (path: string) => document.querySelector<HTMLButtonElement>(
    '.filetree button[title="' + path + '"]',
)!;
const expanded = (path: string) => row(path)?.getAttribute('aria-expanded');

it('remembers the file, closed parents, open image folders and Files scroll independently per project', async () => {
    const first = reopenBooks();
    await screen.findByLabelText('Source');
    fireEvent.click(row('sections/sub/one.tex'));
    fireEvent.click(row('sections/sub/'));
    fireEvent.click(row('sections/'));
    fireEvent.click(row('figures/'));
    const panel = document.querySelector('#project-panel')!;
    panel.scrollTop = 90;
    fireEvent.scroll(panel);
    clickTab('Beta');
    expect(expanded('sections/')).toBe('true');
    expect(expanded('figures/')).toBe('false');
    fireEvent.click(row('sections/sub/two.tex'));
    fireEvent.click(row('notes/'));
    clickTab('Alpha');
    expect(source().value).toBe('Alpha chapter');
    expect(expanded('sections/')).toBe('false');
    expect(expanded('figures/')).toBe('true');
    expect(document.querySelector('#project-panel')?.scrollTop).toBe(90);
    fireEvent.click(screen.getByTitle('Toggle left menu'));
    expect(document.querySelector('#project-panel')).toBeNull();
    fireEvent.click(screen.getByTitle('Toggle left menu'));
    expect(expanded('sections/')).toBe('false');
    expect(expanded('figures/')).toBe('true');
    expect(document.querySelector('#project-panel')?.scrollTop).toBe(90);
    fireEvent.click(toolbar());
    expect(screen.queryByRole('tablist', { name: 'Open projects' })).toBeNull();
    await openRecent('Alpha');
    expect(expanded('sections/')).toBe('false');
    first.unmount();
    reopenBooks();
    await screen.findByLabelText('Source');
    expect(source().value).toBe('Alpha chapter');
    expect(expanded('sections/')).toBe('false');
    expect(expanded('figures/')).toBe('true');
    fireEvent.click(row('sections/'));
    expect(expanded('sections/sub/')).toBe('false');
    clickTab('Beta');
    expect(source().value).toBe('Beta second');
    expect(expanded('notes/')).toBe('false');
    expect(expanded('figures/')).toBe('false');
});

it('restores a manual preview alongside the last source without forcing its folder open', async () => {
    const first = reopenBooks();
    await screen.findByLabelText('Source');
    fireEvent.click(row('sections/sub/two.tex'));
    fireEvent.click(row('figures/'));
    fireEvent.click(row('figures/sample.pdf'));
    await screen.findByLabelText('Close preview');
    fireEvent.click(row('figures/'));
    fireEvent.keyDown(window, { ctrlKey: true, key: 'Tab' });
    expect(source().value).toBe('Beta');
    fireEvent.keyDown(window, { ctrlKey: true, shiftKey: true, key: 'Tab' });
    expect(source().value).toBe('Alpha second');
    expect(expanded('figures/')).toBe('false');
    first.unmount();
    invoke.mockClear();
    const second = reopenBooks();
    await screen.findByLabelText('Close preview');
    expect(invoke).toHaveBeenCalledWith('read_media', { tab:'/books/Alpha', path:'figures/sample.pdf' });
    expect(source().value).toBe('Alpha second');
    expect(expanded('figures/')).toBe('false');
    fireEvent.click(screen.getByLabelText('Close preview'));
    second.unmount();
    reopenBooks();
    await screen.findByLabelText('Source');
    expect(screen.queryByLabelText('Close preview')).toBeNull();
    expect(source().value).toBe('Alpha second');
});

it('follows a closed folder and its open source after a Finder move on another tab', async () => {
    const first = reopenBooks();
    await screen.findByLabelText('Source');
    fireEvent.click(row('sections/sub/one.tex'));
    fireEvent.click(row('sections/sub/'));
    clickTab('Beta');
    let changed = true;
    const original = invoke.getMockImplementation()!;
    const alpha = book('Alpha');
    const moved = {
        'sections/sub': 'chapters',
        'sections/sub/one.tex': 'chapters/one.tex',
        'sections/sub/two.tex': 'chapters/two.tex',
    };
    invoke.mockImplementation(async (cmd, args) => {
        if (cmd === 'disk_change' && args.tab === alpha.tab && changed) {
            changed = false;
            return { tree: true };
        }
        if (cmd === 'sync_tree') return {
            ...alpha, paths: moved, added: {}, refreshed: [],
        };
        return original(cmd, args);
    });
    clickTab('Alpha');
    await waitFor(() => expect(expanded('chapters/')).toBe('false'));
    expect(source().value).toBe('Alpha chapter');
    expect(screen.getByTitle('chapters/one.tex').className).toBe('file-info');
    first.unmount();
    const files = Object.fromEntries(Object.entries(alpha.files).map(([k,v]) =>
        [k.replace('sections/sub/','chapters/'), v]));
    invoke.mockResolvedValueOnce({ projects: [{ ...alpha, files }], selected: alpha.tab, skipped: 0 });
    render(<Yeet />);
    await screen.findByLabelText('Source');
    expect(source().value).toBe('Alpha chapter');
    expect(expanded('chapters/')).toBe('false');
});

it('respects the old last file preference and ignores files removed while closed', async () => {
    localStorage.setItem('active:/books/Alpha', 'sections/sub/two.tex');
    const first = reopenBooks();
    await screen.findByLabelText('Source');
    expect(source().value).toBe('Alpha second');
    fireEvent.click(row('figures/'));
    fireEvent.click(row('figures/plot.png'));
    await screen.findByLabelText('Close preview');
    first.unmount();
    invoke.mockClear();
    invoke.mockResolvedValueOnce({ projects: [project('Alpha')], selected: '/books/Alpha', skipped: 0 });
    render(<Yeet />);
    await screen.findByLabelText('Source');
    expect(source().value).toBe('Alpha');
    expect(screen.queryByLabelText('Close preview')).toBeNull();
    expect(invoke.mock.calls.some(([cmd]) => cmd === 'read_media')).toBe(false);
});

it('marks each unsaved file independently, including hidden rows and the project tab', async () => {
    reopenBooks();
    await screen.findByLabelText('Source');
    const pending = (name: string) => !!row(name).querySelector('.open-indicator');
    const tab = () => strip().getByRole('tab', { name: 'Alpha' }).querySelector('.open-indicator');
    edit('changed main');
    expect(pending('main.tex')).toBe(true);
    expect(tab()).toBeTruthy();
    fireEvent.click(row('sections/sub/one.tex'));
    expect(pending('main.tex')).toBe(true);
    expect(pending('sections/sub/one.tex')).toBe(false);
    edit('changed chapter');
    clickTab('Beta');
    expect(pending('main.tex')).toBe(false);
    clickTab('Alpha');
    expect(pending('sections/sub/one.tex')).toBe(true);
    edit('Alpha chapter');
    expect(pending('sections/sub/one.tex')).toBe(false);
    expect(tab()).toBeTruthy();
    fireEvent.click(screen.getByTitle('Save (⌘S)'));
    await screen.findByText('Saved');
    expect(pending('main.tex')).toBe(false);
    expect(tab()).toBeNull();
});

function concurrentBooks(first = project('Alpha')) {
    const original = invoke.getMockImplementation()!;
    const builds: { tab: string; root: string; jobId: number; finish: (label: string) => void }[] = [];
    invoke.mockImplementation(async (cmd, args) => {
        if (cmd === 'compile') {
            return new Promise((resolve) => builds.push({
                ...args, finish: (label: string) => resolve([btoa(label), [], null, args.root.replace('.tex','.pdf'), null, null]),
            }));
        }
        if (cmd === 'last_pdf') return [btoa('old ' + args.root), null];
        return original(cmd, args);
    });
    invoke.mockResolvedValueOnce({
        projects: [first, project('Beta')], selected: '/books/Alpha', skipped: 0,
    });
    render(<Yeet />);
    return builds;
}
const run = () => fireEvent.keyDown(window, { key: 'Enter', metaKey: true });
function assertPreview(label: string) {
    act(() => menu({ payload: 'exportPdf' }));
    expect(invoke.mock.calls.filter(([cmd]) => cmd === 'save_pdf').at(-1)?.[1].bytes).toBe(btoa(label));
}
it('runs independent files and tabs in parallel and routes Stop only to the visible root', async () => {
    const builds = concurrentBooks();
    await screen.findByLabelText('Source');
    run();
    run();
    expect(builds).toHaveLength(1);
    expect(screen.getByLabelText('Stop compilation')).toBeTruthy();
    fireEvent.click(row('part.tex'));
    fireEvent.click(screen.getByLabelText('Compile'));
    clickTab('Beta');
    fireEvent.click(screen.getByLabelText('Compile'));
    expect(builds.map(({ tab, root }) => [tab, root])).toEqual([
        ['/books/Alpha','main.tex'], ['/books/Alpha','part.tex'], ['/books/Beta','main.tex'],
    ]);
    expect(new Set(builds.map(b => b.jobId)).size).toBe(3);
    expect(invoke.mock.calls.filter(([cmd]) => cmd === 'stop_compile')).toHaveLength(0);
    clickTab('Alpha');
    fireEvent.click(screen.getByLabelText('Stop compilation'));
    expect(invoke.mock.calls.filter(([cmd]) => cmd === 'stop_compile')).toEqual([
        ['stop_compile', { jobId: builds[1]!.jobId }],
    ]);
    await act(async () => builds[2]!.finish('Beta result'));
    await act(async () => builds[1]!.finish('part result'));
    expect(screen.getByLabelText('Compile')).toBeTruthy();
    await act(async () => builds[0]!.finish('main result'));
    assertPreview('part result');
    clickTab('Beta');
    assertPreview('Beta result');
    clickTab('Alpha');
    await act(async () => fireEvent.click(row('main.tex')));
    assertPreview('main result');
});
it('refreshes the reopened source when compilation finishes after returning to it', async () => {
    const builds = concurrentBooks();
    await screen.findByLabelText('Source');
    run();
    await act(async () => fireEvent.click(row('part.tex')));
    await act(async () => fireEvent.click(row('main.tex')));
    assertPreview('old main.tex');
    await act(async () => builds[0]!.finish('newest'));
    assertPreview('newest');
    await act(async () => fireEvent.click(row('main.tex')));
    assertPreview('newest');
});
it('discards superseded results even if the older snapshot finishes last', async () => {
    const builds = concurrentBooks();
    await screen.findByLabelText('Source');
    run();
    edit('revision 2');
    run();
    expect(builds).toHaveLength(2);
    await act(async () => builds[1]!.finish('revision 2'));
    await act(async () => builds[0]!.finish('revision 1'));
    assertPreview('revision 2');
    await act(async () => fireEvent.click(row('part.tex')));
    await act(async () => fireEvent.click(row('main.tex')));
    assertPreview('revision 2');
});

it('shows one Appearance menu inside Settings, follows macOS live and remembers explicit choices', async () => {
    const media = Object.assign(new EventTarget(), { matches: true });
    vi.stubGlobal('matchMedia', () => media);
    const first = render(<Yeet />);
    fireEvent.click(await screen.findByLabelText('Settings'));
    const sheet = within(screen.getByRole('dialog'));
    expect(sheet.queryByText('Yeet')).toBeNull();
    await sheet.findByRole('button', { name: 'Unavailable' });
    expect(sheet.queryByRole('status')).toBeNull();
    expect(sheet.getByText('Check for Updates').closest('.row-value')).toBeNull();
    const picker = () => sheet.getByRole('button', { name: 'Appearance' });
    expect(picker().textContent).toBe('System');
    const change = (matches: boolean) => act(() => {
        media.matches = matches;
        media.dispatchEvent(new Event('change'));
    });
    const theme = () => document.documentElement.dataset.theme;
    expect(theme()).toBe('dark');
    change(false);
    expect(theme()).toBe('light');
    fireEvent.click(picker());
    expect(sheet.getAllByRole('menuitemradio').map(b => b.textContent)).toEqual(['Light','Dark','System']);
    fireEvent.click(sheet.getByRole('menuitemradio', {name:'Dark'}));
    change(true);
    change(false);
    expect(theme()).toBe('dark');
    expect(localStorage.getItem('appearance')).toBe('dark');
    first.unmount();
    render(<Yeet />);
    fireEvent.click(await screen.findByLabelText('Settings'));
    expect(screen.getByRole('button',{name:'Appearance'}).textContent).toBe('Dark');
    fireEvent.click(screen.getByRole('button',{name:'Appearance'}));
    fireEvent.click(screen.getByRole('menuitemradio',{name:'System'}));
    expect(theme()).toBe('light');
    change(true);
    expect(theme()).toBe('dark');
    expect(localStorage.getItem('appearance')).toBe('system');
});

it('revalidates a disk-backed PDF when switching back from a second project', async () => {
    const original = invoke.getMockImplementation()!;
    let revision = 'first';
    invoke.mockImplementation(async (cmd, args) => cmd === 'last_pdf'
        ? [btoa(revision), null, revision] : original(cmd, args));
    reopenBooks();
    await screen.findByLabelText('Source');
    await screen.findByTitle('main.pdf');
    assertPreview('first');
    clickTab('Beta');
    revision = 'second';
    await act(async () => clickTab('Alpha'));
    expect(invoke).toHaveBeenCalledWith('last_pdf', { tab:'/books/Alpha', root:'main.tex', known:'first' });
    assertPreview('second');
});

it('compiles independent roots from one snapshot and skips included chapters', async () => {
    const first = project('Alpha');
    first.files['main.tex'] = String.raw`\documentclass{article}\begin{document}\input{chapter}\end{document}`;
    first.files['part.tex'] = String.raw`% !TEX program = lualatex
\documentclass{article}\begin{document}B\end{document}`;
    Object.assign(first.files, { 'chapter.tex': String.raw`\documentclass[main.tex]{subfiles}` });
    const builds = concurrentBooks(first);
    await screen.findByLabelText('Source');
    fireEvent.keyDown(window, { key: 'Enter', metaKey: true, shiftKey: true });
    expect(builds.map(job => job.root)).toEqual(['main.tex', 'part.tex']);
    expect(builds[1]).toMatchObject({ engine: 'lualatex' });
    expect(screen.getByTitle('Stop all compilations')).toBeTruthy();
    await act(async () => { builds[0]!.finish('main'); builds[1]!.finish('other'); });
    assertPreview('main');
    fireEvent.keyDown(window, { key: 'Enter', ctrlKey: true, altKey: true });
    expect(builds[2]).toMatchObject({ root: 'main.tex', clean: true });
    await act(async () => builds[2]!.finish('clean'));
    assertPreview('clean');
});

it('limits a large batch and cancels waiting roots before submitting them', async () => {
    const first = project('Alpha');
    for (let i = 0; i < 9; i++) Object.assign(first.files, {
        [i + '.tex']: String.raw`\documentclass{article}\begin{document}A\end{document}`,
    });
    first.files['main.tex'] = String.raw`\documentclass{article}\begin{document}Main\end{document}`;
    const builds = concurrentBooks(first);
    await screen.findByLabelText('Source');
    fireEvent.click(screen.getByLabelText('Compile'), { shiftKey: true });
    const active = builds.length;
    expect(active).toBeGreaterThan(1);
    expect(active).toBeLessThanOrEqual(4);
    fireEvent.click(screen.getByTitle('Stop all compilations'));
    expect(invoke.mock.calls.filter(([cmd]) => cmd === 'stop_compile')).toHaveLength(active);
    await act(async () => { for (const b of builds) b.finish('done'); });
    expect(builds).toHaveLength(active);
    expect(screen.queryByTitle('Stop all compilations')).toBeNull();
});
