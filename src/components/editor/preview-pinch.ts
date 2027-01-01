import { useCallback, useLayoutEffect, useRef, type RefObject } from 'react';
import { pageAt } from './pdf-reading';
import { bindPinch } from './pinch';

export const minPreviewPercent = 10;
export const maxPreviewPercent = 400;

export function previewPercent(value: number) {
    return Math.min(maxPreviewPercent, Math.max(minPreviewPercent, Math.round(value || 100)));
}

export function fitPagePercent(width: number, height: number, page: { w: number; h: number }) {
    if (!width || !height || !page.w || !page.h) return 100;
    return previewPercent(Math.max(1, Math.floor(100 * Math.min(1, height * page.w / (width * page.h)))));
}

/** Keep the exact point on the image or PDF page beneath the cursor.
 * A page-relative anchor also works late in a PDF with mixed page sizes. */
export function usePreviewPinch(
    viewport: RefObject<HTMLDivElement | null>,
    percent: number,
    setPercent: ((next: number) => void) | undefined,
    pages?: RefObject<(HTMLDivElement | null)[]>,
) {
    const current = useRef(percent);
    const pending = useRef<(() => void) | null>(null);
    useLayoutEffect(() => {
        current.current = percent;
    }, [percent]);
    useLayoutEffect(() => {
        const el = viewport.current;
        if (!el || !setPercent) return;
        const unbind = bindPinch(el, minPreviewPercent, maxPreviewPercent, () => current.current, (next, x, y) => {
            const item = pages
                ? pages.current[pageAt(pages.current, y)]
                : el.firstElementChild;
            if (!item) return;
            const rect = item.getBoundingClientRect();
            if (!rect.width || !rect.height) return;
            const u = (x - rect.left) / rect.width;
            const v = (y - rect.top) / rect.height;
            pending.current = () => {
                const scaled = item.getBoundingClientRect();
                el.scrollLeft += scaled.left + u * scaled.width - x;
                el.scrollTop += scaled.top + v * scaled.height - y;
            };
            setPercent(next);
        });
        return () => {
            unbind();
            pending.current = null;
        };
    }, [viewport, pages, setPercent]);

    // Consume once, after layout but before the usual reading-position logic.
    return useCallback(() => {
        const adjust = pending.current;
        pending.current = null;
        adjust?.();
        return !!adjust;
    }, []);
}
