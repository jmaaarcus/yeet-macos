import React from 'react';

import {
    cleanup,
    fireEvent,
    render,
    screen,
    waitFor,
    within,
} from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { Home } from '../app/Home';
import { Navigation } from '../app/Navigation';
import { projectCompiler, rememberCompiler } from './compilation';
import { LatexBar } from './LatexBar';

const invoke = vi.hoisted(() => vi.fn());
vi.mock('@tauri-apps/api/core', () => ({ invoke }));
beforeEach(() => {
    vi.stubGlobal('React', React);
    invoke.mockReset();
});
afterEach(() => {
    cleanup();
    localStorage.clear();
    vi.unstubAllGlobals();
});
it('shares the Projects home and creates TeX from a topic template locally', async () => {
    rememberCompiler('/books/Lecture', 'lualatex');
    rememberCompiler('/books/Memo', 'pdflatex');
    const open = vi.fn(),
        load = vi.fn();
    invoke.mockImplementation(
        async (cmd: string) =>
            ({
                recent_projects: [
                    {
                        id: '/books/Memo',
                        title: 'Memo',
                        directory: '/books/Memo',
                        stamp: 1,
                    },
                ],
                pick_destination: '/books',
                create_project: { folder: 'Lecture', path: '/books/Lecture' },
            })[cmd],
    );
    function Start() {
        const [creating, create] = React.useState(false);
        return (
            <Home
                busy={false}
                working={vi.fn()}
                open={open}
                load={load}
                creating={creating}
                create={create}
                fail={vi.fn()}
            />
        );
    }
    render(<Start />);
    fireEvent.click(await screen.findByText('Memo'));
    expect(open).toHaveBeenCalledWith('recent:/books/Memo');
    fireEvent.click(screen.getByText('Open Folder'));
    expect(open).toHaveBeenCalledWith('folder');
    fireEvent.click(screen.getByText('New Project'));
    const sheet = within(screen.getByRole('dialog'));
    const name = sheet.getByLabelText('Name');
    expect(document.activeElement).toBe(name);
    fireEvent.change(name, { target: { value: 'Lecture' } });
    fireEvent.click(sheet.getByLabelText('Topic'));
    fireEvent.click(sheet.getByText('Maths'));
    expect(sheet.getByLabelText('Template').textContent).toBe('arXiv preprint');
    fireEvent.click(sheet.getByLabelText('Destination'));
    await sheet.findByText('/books');
    fireEvent.click(sheet.getByText('Create'));
    await waitFor(() =>
        expect(load).toHaveBeenCalledWith({ folder: 'Lecture', path: '/books/Lecture' }),
    );
    expect(projectCompiler('/books/Lecture')).toBe('auto');
    expect(projectCompiler('/books/Memo')).toBe('pdflatex');
    expect(invoke).toHaveBeenCalledWith('create_project', {
        name: 'Lecture',
        destination: '/books',
        files: {
            'main.tex': expect.stringContaining('\\documentclass'),
            'references.bib': '',
        },
    });
});
it('keeps Home on the toolbar and file creation in Files, next to Outline', () => {
    const home = vi.fn(),
        chooseCompiler = vi.fn(),
        compile = vi.fn(),
        create = vi.fn(),
        noop = vi.fn();
    render(
        <>
            <LatexBar
                canFormat
                compiling={false}
                compile={compile}
                stop={noop}
                home={home}
                sidebar
                toggleSidebar={noop}
                search={noop}
                format={noop}
                compileFile="main.tex"
                compiler="auto"
                automatic="xelatex"
                chooseCompiler={chooseCompiler}
                layout="Split"
                setLayout={noop}
            />
            <Navigation
                active="main.tex"
                files={{ 'main.tex': '\\section{Intro}' }}
                folders={[]}
                media={[]}
                name="Paper"
                preview=""
                root="main.tex"
                choose={noop}
                create={create}
            />
        </>,
    );
    const picker = screen.getByRole('button', { name: 'LaTeX compiler' });
    expect(picker.textContent).toBe('Auto · XeLaTeX');
    expect(picker.parentElement?.nextElementSibling).toBe(screen.getByLabelText('Compile'));
    fireEvent.click(picker);
    const choices = screen.getAllByRole('menuitemradio');
    expect(choices.map((c) => c.textContent)).toEqual([
        'Auto · XeLaTeX', 'pdfLaTeX', 'XeLaTeX', 'LuaLaTeX',
    ]);
    fireEvent.click(choices[1]!);
    expect(chooseCompiler).toHaveBeenCalledWith('pdflatex');
    expect(screen.queryByRole('menu')).toBeNull();
    expect(compile).not.toHaveBeenCalled();
    fireEvent.click(screen.getByTitle('Back to Home'));
    expect(home).toHaveBeenCalledOnce();
    expect(screen.getByLabelText('New file').closest('aside')).toBeTruthy();
    expect(screen.queryByLabelText('Assistant')).toBeNull();
    fireEvent.click(screen.getByRole('tab', { name: 'Outline' }));
    expect(screen.getByText('Intro')).toBeTruthy();
    fireEvent.click(screen.getByRole('tab', { name: 'Files' }));
    fireEvent.click(screen.getByLabelText('New file'));
    const dlg = screen.getByRole('dialog');
    fireEvent.change(within(dlg).getByLabelText('File'), {
        target: { value: 'Part 1' },
    });
    fireEvent.submit(dlg.querySelector('form')!);
    expect(create).toHaveBeenCalledWith('Part 1.tex', false);
});

it('keeps nested sources, previews and a new folder, then rebuilds from visible paths on reopen', () => {
    const project = {
        active: 'main.tex',
        root: 'main.tex',
        name: 'Notes',
        files: { 'main.tex': '', 'book/parts/a.tex': '', 'bib/refs.bib': '' },
        media: ['photos/graphs/line.png', 'prints/output.pdf'],
        preview: '',
        choose: vi.fn(),
        create: vi.fn(),
    };
    const tree = render(<Navigation {...project} folders={['Drafts']} />);
    expect(screen.getByTitle('Drafts/')).toBeTruthy();
    expect(screen.getByTitle('main.tex').getAttribute('aria-current')).toBe(
        'page',
    );
    fireEvent.click(screen.getByTitle('book/'));
    expect(screen.getByTitle('main.tex').getAttribute('aria-current')).toBe(
        'page',
    );
    tree.rerender(<Navigation key="reopened" {...project} folders={[]} />);
    expect(screen.queryByTitle('Drafts/')).toBeNull();
    expect(screen.getByTitle('book/parts/a.tex')).toBeTruthy();
    expect(screen.getByTitle('bib/refs.bib')).toBeTruthy();
    fireEvent.click(screen.getByTitle('photos/'));
    fireEvent.click(screen.getByTitle('photos/graphs/'));
    expect(screen.getByTitle('photos/graphs/line.png')).toBeTruthy();
    fireEvent.click(screen.getByTitle('prints/'));
    expect(screen.getByTitle('prints/output.pdf')).toBeTruthy();
    expect(
        tree.container.querySelectorAll('.filetree .directory small'),
    ).toHaveLength(6);
    expect(screen.queryByText('0')).toBeNull();
});

it.each(['Remove from Recents', 'Move to Trash'])('only removes a project after confirming %s', async (action) => {
    const deleted = vi.fn();
    invoke.mockResolvedValueOnce([{id:'/books/essay', title:'essay', directory:'/books/essay', identity:'abc'}])
        .mockResolvedValueOnce([]);
    render(<Home busy={false} working={vi.fn()} open={vi.fn()} load={vi.fn()} creating={false}
        create={vi.fn()} fail={vi.fn()} deleted={deleted} />);
    const manage = await screen.findByLabelText('Delete project essay');
    fireEvent.click(manage);
    fireEvent.click(screen.getByText('Cancel'));
    expect(invoke).toHaveBeenCalledTimes(1);
    fireEvent.click(manage);
    fireEvent.click(screen.getByText(action));
    await waitFor(() => expect(screen.queryByLabelText('Delete project essay')).toBeNull());
    expect(invoke).toHaveBeenCalledWith('delete_project', {
        id:'/books/essay',identity:'abc',trash:action==='Move to Trash',
    });
    expect(deleted).toHaveBeenCalledTimes(action==='Move to Trash' ? 1 : 0);
});
it('blocks trash for an open project with unsaved changes', async () => {
    invoke.mockResolvedValueOnce([{ id:'/draft', title:'draft', identity:'a1' }]);
    render(<Home busy={false} working={vi.fn()} open={vi.fn()} load={vi.fn()} creating={false}
        create={vi.fn()} fail={vi.fn()} canDelete={()=>'Save changes first.'} />);
    fireEvent.click(await screen.findByLabelText('Delete project draft'));
    expect(screen.getByText('Save changes first.')).toBeTruthy();
    expect((screen.getByText('Move to Trash') as HTMLButtonElement).disabled).toBe(true);
    expect(invoke).toHaveBeenCalledTimes(1);
});

it('refreshes Recents on return from Finder without invoking Trash or closing another project', async () => {
    const deleted = vi.fn();
    const stay = {id:'/books/book', title:'Book', directory:'/books/book', identity:'valid'};
    const gone = {id:'/books/draft', title:'Draft', directory:'/books/draft', identity:'original'};
    invoke.mockResolvedValueOnce([stay,gone]).mockResolvedValue([stay]);
    render(<Home busy={false} working={vi.fn()} open={vi.fn()} load={vi.fn()} creating={false}
        create={vi.fn()} fail={vi.fn()} deleted={deleted} />);
    await screen.findByLabelText('Delete project Draft');
    fireEvent.focus(window);
    await waitFor(() => expect(screen.queryByLabelText('Delete project Draft')).toBeNull());
    expect(screen.getByLabelText('Delete project Book')).toBeTruthy();
    expect(deleted).not.toHaveBeenCalled();
    expect(invoke.mock.calls.every(([cmd]) => cmd === 'recent_projects')).toBe(true);
});
