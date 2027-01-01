// The top of the viewport can be in the middle of a page. Store a fraction
// of that page, rather than a document percentage or screen pixel count.
export type Reading = { page: number; fraction: number; horizontal: number };
type Pages = (HTMLDivElement | null)[];
const unit = (value: number) => Math.min(1, Math.max(0, value));

export function pageAt(pages: Pages, y: number) {
    let lo = 0, hi = pages.length - 1;
    while (lo < hi) {
        const mid = (lo + hi) >> 1;
        const host = pages[mid];
        if (host && host.getBoundingClientRect().bottom <= y) lo = mid + 1;
        else hi = mid;
    }
    return lo;
}

export function readingAt(el: HTMLElement, pages: Pages, horizontal = 0.5): Reading | null {
    if (!el.clientHeight || !el.clientWidth) return null;
    const y = el.getBoundingClientRect().top;
    const i = pageAt(pages, y);
    const rect = pages[i]?.getBoundingClientRect();
    if (!rect?.height) return null;
    const pan = el.scrollWidth - el.clientWidth;
    return {
        page: i + 1,
        fraction: unit((y - rect.top) / rect.height),
        horizontal: pan > 0 ? unit(el.scrollLeft / pan) : horizontal,
    };
}

export function readOffset(value: string | null): Reading | number | null {
    if (!value) return null;
    try {
        const saved = JSON.parse(value);
        // Older releases stored a vertical distance in multiples of page width.
        if (typeof saved === 'number' && Number.isFinite(saved)) return Math.max(0, saved);
        if (Number.isSafeInteger(saved.page) && saved.page >= 1 &&
            Number.isFinite(saved.fraction) && Number.isFinite(saved.horizontal)) {
            return { page: saved.page, fraction: unit(saved.fraction), horizontal: unit(saved.horizontal) };
        }
    } catch { /* Ignore invalid preferences. */ }
    return null;
}

export function restoreReading(el: HTMLElement, pages: Pages, saved: Reading | number, width: number) {
    if (!el.clientWidth || !el.clientHeight) return;
    const pan = Math.max(0, el.scrollWidth - el.clientWidth);
    el.scrollLeft = pan * (typeof saved === 'number' ? 0.5 : saved.horizontal);
    if (typeof saved === 'number') {
        el.scrollTop = saved * width;
        return;
    }
    const rect = pages[Math.min(saved.page, pages.length) - 1]?.getBoundingClientRect();
    if (rect?.height) {
        const top = el.scrollTop + rect.top - el.getBoundingClientRect().top;
        el.scrollTop = top + saved.fraction * rect.height;
    }
}
