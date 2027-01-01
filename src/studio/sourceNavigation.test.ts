import { act, renderHook } from '@testing-library/react';
import type { editor as Editor } from 'monaco-editor';
import type { PDFDocumentProxy } from 'pdfjs-dist';
import { expect, it, vi } from 'vitest';

import { makeProof } from './proof';
import { useSourceNavigation, type SourceHit } from './sourceNavigation';

const invoke = vi.hoisted(() => vi.fn());
vi.mock('@tauri-apps/api/core', () => ({ invoke }));

it('ignores late clicks from an old preview and disabled navigation for media', async () => {
    const files = { 'main.tex': 'First\nSecond' };
    const proof = makeProof('main.tex', files, btoa('%PDF-1.7'), 9);
    const jump = vi.fn(),
        message = vi.fn();
    const view = renderHook(
        (visible: boolean) =>
            useSourceNavigation(null, 'main.tex', files, visible ? proof : null, jump, message),
        { initialProps: true },
    );
    const pdf = {
        getPage: async () => {
            throw Error('No text layer');
        },
    } as unknown as PDFDocumentProxy;
    let resolve!: (hit: SourceHit) => void;
    invoke.mockImplementationOnce(
        () =>
            new Promise<SourceHit>((done) => {
                resolve = done;
            }),
    );
    let old!: Promise<void>;
    act(() => {
        old = view.result.current.onPoint!(1, 40, 110, pdf);
    });
    expect(invoke).toHaveBeenCalledWith('source_at', { id: 9, page: 1, x: 40, y: 110 });
    view.rerender(false);
    expect(view.result.current.onPoint).toBeUndefined();
    await act(async () => {
        resolve({ file: 'main.tex', line: 1 });
        await old;
    });
    expect(jump).not.toHaveBeenCalled();
    view.rerender(true);
    invoke.mockResolvedValueOnce({ file: 'main.tex', line: 2 });
    await act(async () => {
        await view.result.current.onPoint!(1, 40, 130, pdf);
    });
    expect(jump).toHaveBeenCalledWith({ file: 'main.tex', from: 6, to: 6 });
    view.unmount();
});

it('syncs a single editor click but leaves selection and modifier clicks alone', async () => {
    const files = { 'main.tex': 'First\nSecond' };
    const proof = makeProof('main.tex', files, btoa('%PDF-1.7'), 4);
    let down!: (e: unknown) => void, up!: (e: unknown) => void;
    const dispose = vi.fn();
    const editor = {
        onMouseDown: (f: typeof down) => {
            down = f;
            return { dispose };
        },
        onMouseUp: (f: typeof up) => {
            up = f;
            return { dispose };
        },
        getSelection: () => ({ isEmpty: () => true }),
    } as unknown as Editor.IStandaloneCodeEditor;
    const jump = vi.fn(),
        message = vi.fn();
    const view = renderHook(() =>
        useSourceNavigation(editor, 'main.tex', files, proof, jump, message),
    );
    view.result.current.mouseTargets.current = {
        CONTENT_TEXT: 6,
    } as typeof Editor.MouseTargetType;
    const event = { leftButton: true, posx: 10, posy: 12, browserEvent: { button: 0 } };
    const target = { type: 6, position: { lineNumber: 2, column: 2 } };
    act(() => {
        down({ event: { ...event, metaKey: true } });
        up({ event, target });
        down({ event });
        up({ event: { ...event, posx: 80 }, target });
    });
    expect(view.result.current.spot).toBeNull();
    act(() => {
        down({ event });
        up({ event, target });
    });
    expect(view.result.current.spot?.key).toBe(proof.key);
    invoke.mockResolvedValueOnce([{ page: 1, x: 15, left: 10, width: 20, height: 10, top: 100 }]);
    const pdf = {
        numPages: 1,
        getPage: async () => {
            throw Error('no text layer');
        },
    } as unknown as PDFDocumentProxy;
    expect((await view.result.current.spot?.locate(pdf))?.page).toBe(1);
    expect(invoke).toHaveBeenCalledWith('pdf_at', {
        id: 4,
        file: 'main.tex',
        line: 2,
        column: 2,
    });
    view.unmount();
    expect(dispose).toHaveBeenCalledTimes(2);
});

it('uses the new document map after a file switch and follows unsaved edits in both directions', async () => {
    const files = { 'a.tex': 'First', 'b.tex': 'First\nx+y=z\nEnd' };
    const edited = { ...files, 'b.tex': 'Intro\nFirst\nx+2y=z\nEnd' };
    const a = makeProof('a.tex', files, btoa('%PDF-A'), 20);
    const b = makeProof('b.tex', files, btoa('%PDF-B'), 21);
    let down!: (e: unknown) => void, up!: (e: unknown) => void;
    const editor = {
        onMouseDown: (f: typeof down) => { down = f; return { dispose: vi.fn() }; },
        onMouseUp: (f: typeof up) => { up = f; return { dispose: vi.fn() }; },
        getSelection: () => ({ isEmpty: () => true }),
    } as unknown as Editor.IStandaloneCodeEditor;
    const jump = vi.fn(), message = vi.fn();
    const view = renderHook((proof: typeof a) =>
        useSourceNavigation(editor, proof.root, edited, proof, jump, message),
        { initialProps: a });
    view.result.current.mouseTargets.current = { CONTENT_TEXT: 6 } as typeof Editor.MouseTargetType;
    const event = { leftButton: true, posx: 10, posy: 12, browserEvent: { button: 0 } };
    const click = (lineNumber: number, column: number) => act(() => {
        down({ event });
        up({ event, target: { type: 6, position: { lineNumber, column } } });
    });
    click(1, 1);
    expect(view.result.current.spot?.key).toBe(a.key);
    view.rerender(b);
    expect(view.result.current.spot).toBeNull();
    click(3, 4);
    expect(view.result.current.spot?.key).toBe(b.key);
    const pdf = {
        numPages: 2,
        getPage: async () => { throw Error('formula without a text layer'); },
    } as unknown as PDFDocumentProxy;
    invoke.mockResolvedValueOnce([{ page: 2, x: 5, top: 20, left: 0, width: 50, height: 10 }]);
    expect((await view.result.current.spot?.locate(pdf))?.page).toBe(2);
    expect(invoke).toHaveBeenLastCalledWith('pdf_at', { id: 21, file: 'b.tex', line: 2, column: 3 });
    invoke.mockResolvedValueOnce({ file: 'b.tex', line: 2 });
    await act(async () => { await view.result.current.onPoint!(2, 5, 20, pdf); });
    expect(jump).toHaveBeenCalledWith({ file: 'b.tex', from: 12, to: 12 });
    click(1, 1);
    expect(view.result.current.spot).toBeNull();
    expect(message).toHaveBeenLastCalledWith(expect.stringContaining('Compile'));
    view.unmount();
});
