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
import { LatexBar } from './LatexBar';

const invoke = vi.hoisted(() => vi.fn());
vi.mock('@tauri-apps/api/core', () => ({ invoke }));
beforeEach(() => {
    vi.stubGlobal('React', React);
    invoke.mockReset();
});
afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
});
it('shares the Projects home and creates TeX from a topic template locally', async () => {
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
                create_project: { folder: 'Lecture' },
            })[cmd],
    );
    function Start() {
        const [creating, create] = React.useState(false);
        return (
            <Home
                dark={false}
                theme={vi.fn()}
                settings={vi.fn()}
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
        expect(load).toHaveBeenCalledWith({ folder: 'Lecture' }),
    );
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
        create = vi.fn(),
        noop = vi.fn();
    render(
        <>
            <LatexBar
                title="Paper"
                canFormat
                compiling={false}
                compile={noop}
                stop={noop}
                home={home}
                sidebar
                toggleSidebar={noop}
                search={noop}
                format={noop}
                compileFile="main.tex"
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
