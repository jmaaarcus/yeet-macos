import { afterEach, expect, it, vi } from 'vitest';

import { makeProof, Proofs } from './proof';
import { fromText, snapshotLine, sourcePosition } from './sourceNavigation';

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
    expect(invoke).toHaveBeenCalledWith('last_pdf', {tab:'/book', root:'book.tex', known:'rev1'});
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
