import { expect, it } from 'vitest';
import { readOffset, readingAt, restoreReading } from './pdf-reading';

function viewer(heights: number[], width: number) {
    const el = {
        clientHeight: 300, clientWidth: 400, scrollWidth: width,
        scrollLeft: 0, scrollTop: 0, getBoundingClientRect: () => ({ top: 90 }),
    } as HTMLElement;
    const pages = heights.map((height, index) => ({
        getBoundingClientRect() {
            const top = 90 + heights.slice(0,index).reduce((a,b) => a+b, 0) - el.scrollTop;
            return { top, bottom: top + height, height };
        },
    } as HTMLDivElement));
    return { el, pages };
}

it('keeps the exact position within a mixed-size PDF at another scale and horizontal pan', () => {
    const v = viewer([700, 800, 500], 800);
    v.el.scrollTop = 900;
    v.el.scrollLeft = 120;
    const point = readingAt(v.el, v.pages);
    expect(point).toEqual({ page:2, fraction:0.25, horizontal:0.3 });
    const resumed = viewer([1600, 1200, 650], 1400);
    restoreReading(resumed.el, resumed.pages, readOffset(JSON.stringify(point))!, 1400);
    expect(resumed.el.scrollTop).toBe(1900);
    expect(resumed.el.scrollLeft).toBe(300);
    expect(readingAt(resumed.el, resumed.pages)).toEqual(point);
});

it('respects page boundaries, old offsets and a shorter replacement PDF', () => {
    const {el, pages} = viewer([600, 800], 400);
    restoreReading(el, pages, readOffset('1.5')!, 400);
    expect(readingAt(el, pages)?.page).toBe(2);
    restoreReading(el, pages, {page:22, fraction:0.3, horizontal:0.8}, 400);
    expect(el.scrollTop).toBe(840);
    expect(readOffset('broken')).toBeNull();
    expect(readOffset('{"page":1,"fraction":-4,"horizontal":2}')).toEqual({page:1, fraction:0,horizontal:1});
    expect(readingAt(el, [])).toBeNull();
});
