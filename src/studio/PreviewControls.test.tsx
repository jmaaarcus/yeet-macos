import React from 'react';

import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { FindBar } from './FindBar';
import { MediaPreview } from './MediaPreview';
import { Visual } from './Visual';

vi.mock('../components/editor/pdf-view', () => ({
    PdfView: ({
        onPage,
        readingKey,
        jumpPage,
    }: {
        onPage: (page: { current: number; count: number }) => void;
        readingKey: string;
        jumpPage: { number: number };
    }) => (
        <button
            onClick={() => onPage({ current: 1, count: 45 })}
            data-offset={readingKey}
            data-target={jumpPage.number}
        >
            Load pages
        </button>
    ),
}));

let dock: HTMLDivElement;
beforeEach(() => {
    vi.stubGlobal('React', React);
    dock = document.createElement('div');
    document.body.appendChild(dock);
});
afterEach(() => {
    cleanup();
    dock.remove();
    localStorage.clear();
    vi.unstubAllGlobals();
});
it('keeps standalone PDF controls in the footer and restores zoom only for that file', () => {
    const close = vi.fn();
    const preview = (
        <MediaPreview
            file="a.pdf"
            data="JVBERg=="
            storage="a"
            dock={dock}
            close={close}
        />
    );
    const tree = render(preview);
    const pages = screen.getByText('Load pages');
    expect(pages.getAttribute('data-offset')).toBe('a:offset');
    fireEvent.click(pages);
    const number = screen.getByLabelText('Page number');
    expect(dock.contains(number)).toBe(true);
    for (const n of ['46', '2.5', '0']) {
        fireEvent.change(number, { target: { value: n } });
        fireEvent.blur(number);
        expect(pages.getAttribute('data-target')).toBe('1');
    }
    fireEvent.change(number, { target: { value: '11' } });
    fireEvent.blur(number);
    expect(pages.getAttribute('data-target')).toBe('11');
    fireEvent.click(screen.getByLabelText('Zoom in'));
    expect(localStorage.getItem('a:zoom')).toBe('110');
    fireEvent.click(screen.getByLabelText('Close preview'));
    expect(close).toHaveBeenCalledOnce();
    tree.unmount();
    expect(dock.childElementCount).toBe(0);
    const photo = render(
        <MediaPreview file="b.png" data="AA==" storage="b" dock={dock} />,
    );
    expect(screen.queryByLabelText('Page number')).toBeNull();
    expect(dock.contains(screen.getByText('100%'))).toBe(true);
    fireEvent.click(screen.getByLabelText('Zoom in'));
    expect(screen.getByText('125%')).toBeTruthy();
    photo.unmount();
    render(preview);
    expect(dock.contains(screen.getByText('110%'))).toBe(true);
});
it('uses the same footer navigation for the compilation result', () => {
    const save = vi.fn();
    render(
        <Visual
            dock={dock}
            preview={{ output: 'main.pdf', key: 'result', warnings: [] }}
            bytes={new Uint8Array([1])}
            doc={{ files: { 'main.tex': '' }, root: 'main.tex' }}
            building={false}
            failure=""
            jump={vi.fn()}
            onPoint={undefined}
            spot={undefined}
            close={null}
            reveal={null}
            savePDF={save}
        />,
    );
    fireEvent.click(screen.getByText('Load pages'));
    expect(dock.contains(screen.getByLabelText('Page number'))).toBe(true);
    fireEvent.click(screen.getByLabelText('Zoom in'));
    expect(dock.contains(screen.getByText('110%'))).toBe(true);
    expect(save).not.toHaveBeenCalled();
    fireEvent.click(screen.getByLabelText('Save PDF · main.pdf'));
    expect(save).toHaveBeenCalledOnce();
});
it('dismisses Find options before closing the search panel without replacing content', () => {
    const close = vi.fn(),
        replace = vi.fn();
    render(
        <FindBar
            editor={null}
            plain={{ select: vi.fn(), replace }}
            text="one One"
            start={{ query: 'one', replace: false }}
            close={close}
        />,
    );
    const options = screen.getByLabelText('Find options');
    fireEvent.click(options);
    expect(options.closest('details')?.open).toBe(true);
    fireEvent.keyDown(options, { key: 'Escape' });
    expect(options.closest('details')?.open).toBe(false);
    expect(close).not.toHaveBeenCalled();
    const input = screen.getByRole('textbox');
    expect(document.activeElement).toBe(input);
    fireEvent.keyDown(input, { key: 'Escape' });
    expect(close).toHaveBeenCalledOnce();
    expect(replace).not.toHaveBeenCalled();
});
it('bounds Find when the editor shrinks and remembers the dragged position on reopen', () => {
    let redraw = () => {};
    vi.stubGlobal(
        'ResizeObserver',
        class {
            constructor(notify: () => void) {
                redraw = notify;
            }
            observe() {}
            disconnect() {}
        },
    );
    let width = 900;
    const canvas = document.createElement('div');
    Object.defineProperties(canvas, {
        clientWidth: { get: () => width },
        clientHeight: { value: 600 },
    });
    const find = (
        <FindBar
            editor={null}
            text=""
            close={vi.fn()}
            start={{ query: '', replace: false }}
        />
    );
    const mount = () => {
        const tree = render(find);
        const panel = screen.getByRole('search');
        Object.defineProperties(panel, {
            offsetParent: { value: canvas },
            offsetWidth: { get: () => Math.min(438, width - 16) },
            offsetHeight: { value: 50 },
            setPointerCapture: { value: vi.fn() },
            hasPointerCapture: { value: () => true },
        });
        redraw();
        return { tree, panel };
    };
    const { tree, panel } = mount();
    expect(panel.style.left).toBe('454px');
    fireEvent.pointerDown(panel, {
        pointerId: 1,
        button: 0,
        clientX: 4,
        clientY: 4,
    });
    fireEvent.pointerMove(panel, { pointerId: 1, clientX: 235, clientY: 910 });
    fireEvent.lostPointerCapture(panel, { pointerId: 1 });
    expect(panel.style.left).toBe('231px');
    expect(panel.style.top).toBe('542px');
    expect(panel.dataset.flip).toBe('true');
    width = 300;
    redraw();
    expect(panel.style.left).toBe('8px');
    tree.unmount();
    width = 900;
    const reopened = mount().panel;
    expect(reopened.style.left).toBe('231px');
    expect(reopened.style.top).toBe('542px');
});
