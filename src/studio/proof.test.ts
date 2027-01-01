import { afterEach, expect, it, vi } from 'vitest';

import { makeProof, Proofs } from './proof';
import { fromText, snapshotLine, sourcePosition } from './sourceNavigation';
import { mapTexPosition } from './texPosition';

const invoke = vi.hoisted(() => vi.fn());
vi.mock('@tauri-apps/api/core', () => ({ invoke }));
afterEach(() => invoke.mockReset());
const files = {
    'book.tex': '\\input{ch/part}',
    'ch/part.tex': 'Đây là một đoạn văn bản.\nVị trí cần tìm.',
    'other/part.tex': 'Vị trí cần tìm.',
};
const sample = btoa('%PDF-1.7');
const book = () => makeProof('book.tex', files, sample, 7);

it('opens the sibling first, then the parent, never a previous unrelated PDF', async () => {
    const previews = new Proofs('/book');
    const compiled = book();
    previews.remember(compiled);
    invoke.mockResolvedValueOnce([sample, 8]).mockResolvedValue(null);
    const part = await previews.open('ch/part.tex', 'book.tex', files, compiled);
    expect(part?.root).toBe('ch/part.tex');
    expect(part?.syncId).toBe(8);
    expect(invoke).toHaveBeenCalledWith('last_pdf', { tab: '/book', root: 'ch/part.tex' });
    expect(await previews.open('ch/part.tex', 'book.tex', files, part)).toBe(compiled);
    expect(await previews.open('other/part.tex', 'other/part.tex', files, compiled)).toBeNull();
    expect(await new Proofs().open('book.tex', 'book.tex', files, null)).toBeNull();
});

it('returns to the most recent compiled PDF instead of an outdated disk copy', async () => {
    const previews = new Proofs('/book');
    const previous = book();
    previews.remember(previous);
    const next = book();
    previews.remember(next);
    expect(await previews.open('book.tex', 'book.tex', files, null)).toBe(next);
    expect(invoke).not.toHaveBeenCalled();
});

it('reuses the right source after switching past the PDF cache and reloading SyncTeX', async () => {
    const previews = new Proofs('/book');
    const old = makeProof('book.tex', files, sample, 1, [], 'book-stamp');
    previews.remember(old);
    const live = { ...files, 'book.tex': '% unsaved\n' + files['book.tex'] };
    invoke.mockResolvedValueOnce([null, 8, 'book-stamp']);
    const restored = await previews.open('book.tex', 'book.tex', live, null);
    expect(restored?.syncId).toBe(8);
    expect(restored?.key).toBe(old.key);
    for (let i = 1; i <= 7; i++) {
        const file = 'part' + i + '.tex';
        previews.remember(makeProof(file, { [file]: 'other' }, sample, 8 + i, [], 'v' + i));
    }
    invoke.mockResolvedValueOnce([sample, 16, 'book-stamp']);
    const back = await previews.open('book.tex', 'book.tex', live, null);
    expect(back?.syncId).toBe(16);
    expect(back?.files).toBe(files);
    invoke.mockResolvedValueOnce([sample, 17, 'replacement']);
    const changed = await previews.open('book.tex', 'book.tex', live, back);
    expect(changed?.syncId).toBe(17);
    expect(changed?.files).toBe(live);
});

it('maps edited and split paragraphs, repeated TeX rows, and deletions in both directions', () => {
    const file = 'part.tex';
    const old = 'A\n\\begin{align}\na+b=c\n\\end{align}\nVị trí cần tìm.\n\\begin{align}\nx+y=z\n\\end{align}';
    const live = '% new\n' + old.replace('Vị trí cần', 'Vị trí mới\ncần').replace('x+y=z', 'x+y=2z');
    const expected = { line: 5, column: 'Vị trí cần tìm.'.indexOf('cần') + 1 };
    expect(mapTexPosition(live, old, { line: 7, column: 1 })).toEqual(expected);
    expect(mapTexPosition(old, live, expected)).toEqual({ line: 7, column: 1 });
    expect(snapshotLine(old, live, 8)).toBe(6);
    expect(snapshotLine(old, live, 9)).toBe(7);
    expect(snapshotLine(old, live, 1)).toBeNull();
    const result = sourcePosition({ files: { [file]: old } }, { files: { [file]: live } },
        { file, line: 5 }, { text: 'Vị trí cần tìm.', offset: 8 });
    expect(result?.from).toBe(live.indexOf('cần'));
    expect(sourcePosition({ files: { [file]: old } }, { files: { [file]: old.replace('a+b=c\n', '') } },
        { file, line: 3 }, null)).toBeNull();
});

it('tracks inserted lines in both directions and respects Vietnamese combining marks', () => {
    const file = 'ch/part.tex';
    const before = files[file].normalize('NFD');
    const live = 'Inserted line\n' + before;
    const fragment = { text: 'Vị trí cần tìm', offset: 8 };
    expect(snapshotLine(before, live, 3)).toBe(2);
    const point = sourcePosition(
        { files: { [file]: before } },
        { files: { [file]: live } },
        { file, line: 2 },
        fragment,
    );
    expect(point?.from).toBe(live.indexOf('cần'.normalize('NFD')));
    expect(
        sourcePosition(book(), { files: { [file]: 'unrelated' } }, { file, line: 2 }, fragment),
    ).toBeNull();
    expect(fromText(book(), fragment)).toEqual({ file, line: 2 });
    expect(fromText(book(), { text: 'tìm', offset: 1 })).toBeNull();
});

it('corrects hits on environment boundaries without changing editor offsets', () => {
    const file = 'bài tập.tex';
    const text = '\\begin{problem}\nLớp có $10$ bạn thi vấn đáp.\n\\end{problem}';
    const doc = { files: { [file]: text } };
    for (const line of [1, 3]) {
        const point = sourcePosition(
            doc,
            doc,
            { file, line },
            { text: 'Lớp có 10 bạn thi vấn đáp.', offset: 12 },
        );
        expect(point?.from).toBe(text.indexOf('bạn'));
    }
});

it('does not let a stale disk read overwrite a more recent compilation', async () => {
    const previews = new Proofs('/book');
    let finish!: (bytes: [string, number]) => void;
    invoke.mockReturnValueOnce(new Promise(resolve => { finish = resolve; }));
    const reading = previews.open('book.tex','book.tex',files,null);
    const newest = book();
    previews.remember(newest);
    finish([btoa('%PDF-old'), 1]);
    expect(await reading).toBe(newest);
});

it('checks the revision of a saved build and replaces a stale cached copy', async () => {
    const previews = new Proofs('/book');
    const cached = makeProof('book.tex', files, sample, 1, [], 'rev1');
    previews.remember(cached);
    invoke.mockResolvedValueOnce([null, null, 'rev1']);
    expect(await previews.open('book.tex','book.tex',files,null)).toBe(cached);
    expect(invoke).toHaveBeenCalledWith('last_pdf', {
        tab:'/book', root:'book.tex', known:'rev1', knownSyncId: 1,
    });
    const bytes = btoa('%PDF-revision-two');
    invoke.mockResolvedValueOnce([bytes, 2, 'rev2']);
    expect(await previews.open('book.tex','book.tex',files,null)).toMatchObject({ bytes, syncId: 2 });
    invoke.mockResolvedValueOnce(null);
    expect(await previews.open('book.tex','book.tex',files,null)).toBeNull();
});

it('returns to the output compiled from the chapter even if it has an old sibling PDF', async () => {
    const previews = new Proofs('/book');
    const compiled = book();
    previews.remember(compiled, 'ch/part.tex');
    invoke.mockResolvedValue([btoa('%PDF-stale'), null]);
    expect(await previews.open('ch/part.tex','book.tex',files,null)).toBe(compiled);
    expect(invoke).not.toHaveBeenCalled();
});
