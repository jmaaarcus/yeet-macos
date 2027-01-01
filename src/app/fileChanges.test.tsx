import React from 'react';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { fileChanges, itemPaths, mergeDiskTree, repairReferences } from './fileChanges';
import { Navigation, sidebarWidth } from './Navigation';

vi.mock('@tauri-apps/api/core', () => ({ invoke: vi.fn() }));
beforeEach(() => vi.stubGlobal('React', React));
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

function setup() {
    const choose = vi.fn();
    const changeItems = vi.fn().mockResolvedValue(undefined);
    render(<Navigation files={{ 'a.tex': '', 'b.tex': '', 'c.tex': '', 'sub/d.tex': '' }}
        folders={[]} active="a.tex" name="Paper" preview="" root="a.tex" media={['c.pdf']}
        choose={choose} create={vi.fn()} changeItems={changeItems} />);
    return { choose, changeItems };
}
it('ranges follow visible order, Cmd toggles and Cmd-Delete is scoped to Files', async () => {
    const { choose, changeItems } = setup();
    const file = (name: string) => screen.getByTitle(name);
    fireEvent.click(file('a.tex'));
    fireEvent.click(file('c.tex'), { shiftKey: true });
    expect(file('b.tex').getAttribute('aria-pressed')).toBe('true');
    expect(file('c.pdf').getAttribute('aria-pressed')).toBe('true');
    fireEvent.click(file('b.tex'), { metaKey: true });
    expect(file('b.tex').getAttribute('aria-pressed')).toBe('false');
    expect(document.activeElement).toBe(file('b.tex'));
    expect(choose).toHaveBeenCalledTimes(1);
    fireEvent.keyDown(document.body, { key: 'Backspace', metaKey: true });
    expect(screen.queryByRole('dialog')).toBeNull();
    fireEvent.keyDown(file('b.tex'), { key: 'Backspace', metaKey: true });
    fireEvent.click(screen.getByText('Cancel'));
    expect(changeItems).not.toHaveBeenCalled();
    fireEvent.keyDown(file('b.tex'), { key: 'Delete', metaKey: true });
    fireEvent.click(screen.getByText('Move to Trash'));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(changeItems).toHaveBeenCalledWith(['a.tex', 'c.pdf', 'c.tex'], undefined);
});
it.each([
    ['sub/d.tex', 'đề A', 'sub/đề A.tex'],
    ['sub/', 'tập một', 'tập một'],
    ['c.pdf', 'hình part 1', 'hình part 1.pdf'],
])('renames %s on double click and keeps case and extension', async (from, name, to) => {
    const { changeItems } = setup();
    const row = screen.getByTitle(from);
    fireEvent.click(row, { detail: 1 });
    fireEvent.click(row, { detail: 2 });
    fireEvent.doubleClick(row, { detail: 2 });
    const field = screen.getByLabelText('Name') as HTMLInputElement;
    expect(document.activeElement).toBe(field);
    expect(field.value.slice(field.selectionStart!, field.selectionEnd!)).toBe(from === 'sub/' ? 'sub' : from.split('/').pop()!.split('.')[0]);
    fireEvent.change(field, { target: { value: name } });
    fireEvent.click(screen.getByText('Rename'));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(changeItems).toHaveBeenCalledWith([from.replace(/\/$/, '')], to);
});
it('keeps unrelated drafts, remaps media, collapses parent selections and honors path boundaries', () => {
    const doc = { files: { 'a/one.tex': 'draft', 'ab/one.tex': 'other' },
        media: ['a/pic.png'], createdFolders: ['a/b'] };
    const items = itemPaths(['a/one.tex','a/','a/b/', 'a/pic.png']);
    expect(items).toEqual(['a']);
    const move = fileChanges(items,'x');
    expect(move.project(doc)).toEqual({files:{'x/one.tex':'draft', 'ab/one.tex':'other'},
        media:['x/pic.png'], createdFolders:['x/b']});
    expect(fileChanges(items).project(doc).files).toEqual({'ab/one.tex':'other'});
});

it.each([760, 800, 1024, 1440, 1728, 2560])('uses the same sidebar range during drag and resize at %i px', (width) => {
    expect(sidebarWidth(width, 0)).toBeCloseTo(width * 0.15);
    expect(sidebarWidth(width, width / 4)).toBe(width / 4);
    expect(sidebarWidth(width, width)).toBeCloseTo(width * 0.36);
});

it('follows Finder renames with unsaved changes and preserves deleted drafts separately', () => {
    const state = mergeDiskTree({
        files: { 'dir/test.tex': 'local', 'gone.tex':'unsaved', 'remove.tex':'ok', 'main.tex':'keep' },
        media: ['dir/p.png'], createdFolders: ['dir', 'empty'],
    }, {'dir/test.tex':'original', 'gone.tex':'before', 'remove.tex':'ok', 'main.tex':'keep'}, {
        tab:'/new', path:'/new', folder:'new',
        paths:{'dir':'renamed','dir/test.tex':'renamed/part.tex','dir/p.png':'renamed/p.png','gone.tex':'','remove.tex':'','empty':''},
        added:{'other.tex':'disk'}, media:['renamed/p.png','another.pdf'], refreshed:['another.pdf'],
    });
    expect(state.path('dir/test.tex')).toBe('renamed/part.tex');
    expect(state.drafts).toEqual([['gone.tex','unsaved']]);
    expect(state.next.files).toEqual({'renamed/part.tex': 'local', 'main.tex':'keep', 'other.tex':'disk'});
    expect(state.baseline).toEqual({...state.next.files, 'renamed/part.tex':'original'});
    expect(state.next.createdFolders).toEqual(['renamed']);
    expect(state.next.media).toEqual(['renamed/p.png','another.pdf']);
});

it('can move an item into an existing folder from the rename sheet', async () => {
    const { changeItems } = setup();
    fireEvent.doubleClick(screen.getByTitle('a.tex'));
    fireEvent.click(screen.getByLabelText('Folder'));
    fireEvent.click(screen.getByRole('menuitemradio', { name: 'sub' }));
    fireEvent.click(screen.getByText('Move'));
    await waitFor(() => expect(changeItems).toHaveBeenCalledWith(['a.tex'],'sub/a.tex'));
});

it('moves and renames a whole folder from Files and updates links in the main file and chapter', async () => {
    const files = {
        'main.tex': '\\input{parts/one}\n\\include{parts/second}',
        'parts/one.tex': '\\includegraphics[width=1cm]{parts/art/a}',
        'parts/second.tex': 'Second chapter.',
        'appendix/notes.tex': '',
    };
    const doc = { files, media: ['parts/art/a.pdf'], project: true };
    const persist = vi.fn().mockResolvedValue([]);
    render(<Navigation files={files} media={doc.media} folders={[]} active="main.tex"
        root="main.tex" name="Paper" preview="" choose={vi.fn()}
        changeItems={async (paths, to) => {
            const move = fileChanges(paths, to);
            await repairReferences(doc, files, move.project(doc), move.files(files), move.path, persist);
        }} />);
    fireEvent.doubleClick(screen.getByTitle('parts/'));
    fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'chương' } });
    fireEvent.click(screen.getByLabelText('Folder'));
    expect(screen.queryByRole('menuitemradio', { name: 'parts/art' })).toBeNull();
    fireEvent.click(screen.getByRole('menuitemradio', { name: 'appendix' }));
    fireEvent.click(screen.getByText('Move'));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(persist).toHaveBeenCalledWith({
        'main.tex': [files['main.tex'], '\\input{appendix/chương/one}\n\\include{appendix/chương/second}'],
        'appendix/chương/one.tex': [files['parts/one.tex'], '\\includegraphics[width=1cm]{appendix/chương/art/a}'],
    });
});
