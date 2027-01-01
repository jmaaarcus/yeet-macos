import React from 'react';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { MediaPreview } from '../../studio/MediaPreview';
import { PdfView } from './pdf-view';

vi.mock('pdfjs-dist', () => ({
    GlobalWorkerOptions: {},
    OPS: {},
    getDocument: () => ({
        promise: Promise.resolve({
            numPages: 1,
            loadingTask: { destroy() {} },
            getPage: async () => ({
                getViewport: () => ({ width: 400, height: 600 }),
                render: () => ({ promise: Promise.resolve() }),
            }),
        }),
    }),
}));

beforeEach(() => {
    vi.stubGlobal('React', React);
    vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} });
    vi.stubGlobal('IntersectionObserver', class { observe() {} disconnect() {} });
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({} as CanvasRenderingContext2D);
});
afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    localStorage.clear();
});

function drag(target: HTMLElement, scroll: HTMLElement) {
    const pointer = { pointerType: 'mouse', pointerId: 1, button: 0, buttons: 1 };
    scroll.setPointerCapture = vi.fn();
    fireEvent.pointerDown(target, { ...pointer, clientX: 120, clientY: 110 });
    fireEvent.pointerMove(target, { ...pointer, buttons: 0, clientX: 90, clientY: 65 });
    expect([scroll.scrollLeft, scroll.scrollTop]).toEqual([30, 45]);
    // At the left edge a reversal should move immediately, even mid-drag.
    fireEvent.pointerMove(target, { ...pointer, clientX: 150, clientY: 50 });
    scroll.scrollLeft = 0; // jsdom has no layout to clamp the offset
    fireEvent.pointerMove(target, { ...pointer, clientX: 140, clientY: 60 });
    expect([scroll.scrollLeft, scroll.scrollTop]).toEqual([10, 50]);
    fireEvent.pointerUp(target, { ...pointer, buttons: 0, clientX: 140, clientY: 60 });
    fireEvent.click(target, { clientX: 140, clientY: 60 });
    fireEvent.pointerMove(target, { ...pointer, buttons: 0, clientX: 90, clientY: 10 });
    expect([scroll.scrollLeft, scroll.scrollTop]).toEqual([10, 50]);
}

it('pans zoomed images freely and leaves fit-width scrolling and modified gestures alone', () => {
    render(<MediaPreview file="a.png" data="AA==" storage="a" dock={document.body as HTMLDivElement} />);
    const image = screen.getByAltText('a.png');
    const scroll = image.parentElement!;
    const swipe = { deltaX: 18, deltaY: 6 };
    expect(fireEvent.wheel(image, swipe)).toBe(true);
    fireEvent.click(screen.getByLabelText('Zoom in'));
    expect(fireEvent.wheel(image, { deltaY: 2 })).toBe(false);
    for (let i = 0; i < 4; i++)
        fireEvent.wheel(image, { deltaX: 0.25, deltaY: 2 });
    expect([scroll.scrollLeft, scroll.scrollTop]).toEqual([1, 10]);
    fireEvent.wheel(image, { deltaX: -1, deltaY: -10 });
    expect(fireEvent.wheel(image, swipe)).toBe(false);
    expect([scroll.scrollLeft, scroll.scrollTop]).toEqual([18, 6]);
    expect(fireEvent.wheel(image, { ...swipe, shiftKey: true })).toBe(true);
    expect(fireEvent.wheel(image, { deltaX: -18, deltaY: -6 })).toBe(false);
    expect((image as HTMLImageElement).draggable).toBe(false);
    drag(image, scroll);
    fireEvent.click(screen.getByTitle('Fit preview'));
    expect(fireEvent.wheel(image, swipe)).toBe(true);
});

it('changes both axes in a PDF without jumping to source until the next click', async () => {
    const onPoint = vi.fn();
    const { container } = render(
        <PdfView source={new Uint8Array()} docKey="test" zoom={1.47} edgeToEdge onPoint={onPoint} />,
    );
    const scroll = container.firstElementChild as HTMLElement;
    const page = await waitFor(() => {
        const el = container.querySelector<HTMLElement>('[data-page]');
        if (!el) throw Error('Waiting for PDF');
        return el;
    });
    page.getBoundingClientRect = () => new DOMRect(0, 0, 588, 882);
    drag(page, scroll);
    expect(onPoint).not.toHaveBeenCalled();
    fireEvent.wheel(page, { deltaX: 2, deltaY: -12 });
    expect([scroll.scrollLeft, scroll.scrollTop]).toEqual([12, 38]);
    fireEvent.pointerDown(page, { button: 0, clientX: 147, clientY: 441 });
    fireEvent.pointerUp(page, { button: 0, clientX: 147, clientY: 441 });
    fireEvent.click(page, { clientX: 147, clientY: 441 });
    expect(onPoint).toHaveBeenCalledWith(1, 100, 300, expect.anything());
});
