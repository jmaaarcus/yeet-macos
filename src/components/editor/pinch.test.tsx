import React, { useLayoutEffect, useRef, useState } from 'react';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { editor } from 'monaco-editor';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { bindEditorPinch } from '../../lib/monaco/editorPinch';
import { MediaPreview } from '../../studio/MediaPreview';
import { fitPagePercent, usePreviewPinch } from './preview-pinch';

let frame: (() => void) | undefined;
beforeEach(() => {
    vi.stubGlobal('React', React);
    vi.stubGlobal('requestAnimationFrame', (fn: () => void) => {
        frame = fn;
        return 1;
    });
    vi.stubGlobal('cancelAnimationFrame', () => { frame = undefined; });
});
afterEach(() => {
    cleanup();
    frame = undefined;
    localStorage.clear();
    vi.unstubAllGlobals();
});

function pinch(el: HTMLElement, delta: number) {
    fireEvent(el, new CustomEvent('yeet-pinch', {
        bubbles: true, detail: { x: 240, y: 160, delta },
    }));
}
function paint() {
    const run = frame!;
    frame = undefined;
    act(() => { run(); });
}

it('zooms the image around the pointer, respects fit and footer changes, and ignores scrolling', () => {
    const { unmount } = render(
        <MediaPreview file="a.png" data="AA==" storage="a" dock={document.body as HTMLDivElement} />,
    );
    const img = screen.getByAltText('a.png');
    const scroll = img.parentElement!;
    img.getBoundingClientRect = () => {
        const scale = parseInt(img.style.width) / 100;
        return { left: 40 - scroll.scrollLeft, top: 60 - scroll.scrollTop,
            width: 400 * scale, height: 300 * scale } as DOMRect;
    };
    expect(fireEvent.wheel(img, { deltaY: 30 })).toBe(true);
    expect(frame).toBeUndefined();
    pinch(img, 0.5);
    paint();
    expect(screen.getByText('150%')).toBeTruthy();
    expect([scroll.scrollLeft, scroll.scrollTop]).toEqual([100, 50]);
    fireEvent.click(screen.getByLabelText('Zoom in'));
    pinch(img, 0.2);
    paint();
    expect(localStorage.getItem('a:zoom')).toBe('210');
    pinch(img, 2);
    paint();
    expect(screen.getByText('400%')).toBeTruthy();
    expect(fireEvent.wheel(img, { ctrlKey: true, deltaY: 200, clientX: 240, clientY: 160 })).toBe(false);
    paint();
    expect(screen.getByText('54%')).toBeTruthy();
    pinch(img, -0.95);
    paint();
    expect(screen.getByText('10%')).toBeTruthy();
    expect((screen.getByLabelText('Zoom out') as HTMLButtonElement).disabled).toBe(true);
    pinch(img, 0.1);
    unmount();
    expect(frame).toBeUndefined();
});

it('fits a portrait page to the available height and a landscape page to width', () => {
    expect(fitPagePercent(650, 655, { w: 595, h: 842 })).toBe(71);
    expect(fitPagePercent(650, 655, { w: 842, h: 595 })).toBe(100);
    expect(fitPagePercent(1280, 500, { w: 595, h: 842 })).toBe(27);
});

it('holds the pointer on the second page of a mixed-size PDF across batched samples', () => {
    function Preview() {
        const [zoom, set] = useState(100);
        const scroll = useRef<HTMLDivElement>(null);
        const pages = useRef<(HTMLDivElement | null)[]>([]);
        const adjust = usePreviewPinch(scroll, zoom, set, pages);
        useLayoutEffect(() => { adjust(); }, [zoom, adjust]);
        return <div ref={scroll} data-testid="viewport" data-percent={zoom}>
            {[0, 1].map(i => <div key={i} ref={el => { pages.current[i] = el; }} />)}
        </div>;
    }
    render(<Preview />);
    const scroll = screen.getByTestId('viewport');
    scroll.scrollTop = 700;
    for (const [i, page] of Array.from(scroll.children).entries()) {
        page.getBoundingClientRect = () => {
            const scale = Number(scroll.dataset.percent) / 100;
            const top = 60 + 720 * i * scale - scroll.scrollTop;
            const height = (i ? 320 : 720) * scale;
            return { top, bottom: top + height, height, width: 400 * scale,
                left: 40 - scroll.scrollLeft } as DOMRect;
        };
    }
    pinch(scroll, 0.25);
    pinch(scroll, 0.2);
    paint();
    expect(scroll.dataset.percent).toBe('150');
    expect([scroll.scrollLeft, scroll.scrollTop]).toEqual([100, 1100]);
    pinch(scroll, -1 / 3);
    paint();
    expect([scroll.scrollLeft, scroll.scrollTop]).toEqual([0, 700]);
    pinch(scroll, -0.5);
    paint();
    expect(scroll.dataset.percent).toBe('50');
    expect(scroll.scrollTop).toBe(300);
});

it('accumulates small movements in the editor and follows the pointed line across rewrapping', () => {
    const node = document.createElement('div');
    let fontSize = 14;
    const setScrollTop = vi.fn(), remember = vi.fn();
    const detach = bindEditorPinch({
        getDomNode: () => node,
        getRawOptions: () => ({ fontSize }),
        getTargetAtClientPoint: () => ({ position: { lineNumber: 8, column: 2 } }),
        getTopForPosition: () => fontSize * 12,
        getScrollTop: () => 150,
        setScrollTop,
        updateOptions: (o: { fontSize: number }) => { fontSize = o.fontSize; },
    } as unknown as editor.IStandaloneCodeEditor, remember);
    for (let i = 0; i < 4; i++) {
        pinch(node, 0.01);
        paint();
    }
    expect(remember).toHaveBeenCalledWith(15);
    expect(setScrollTop).toHaveBeenCalledWith(162);
    detach?.();
    pinch(node, 0.5);
    expect(frame).toBeUndefined();
});
