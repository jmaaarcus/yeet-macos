// PdfView — the compiled preview rendered with pdf.js onto canvases, so the
// app knows exactly where every page is: a click maps to (page, x, y) in PDF
// points and SyncTeX turns that into a source line (click-to-source).
//
// - The manuscript pane fits each page to its live width. CSS scales existing
//   canvases during a drag, and PDF.js sharpens the visible pages afterwards.
// - Lazy: only pages near the viewport are rasterized.
// - Recompile: the new document's visible pages are rendered off-screen
//   first, then swapped in before paint — no white flash, scroll kept.
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';

import type { PDFDocumentProxy, RenderTask } from 'pdfjs-dist';
import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';

import { PdfPageCache, type PageImage } from './pdf-cache';
import { pageKey } from './pdf-page-key';

const GAP = 6; // spacing in the standalone and attachment viewers
const RERENDER_MS = 150;
const MAX_PIXELS = 16_000_000; // per canvas (WebKit's canvas memory cap)

let lib: Promise<typeof import('pdfjs-dist')> | null = null;
const pdfjs = () =>
    (lib ??= import('pdfjs-dist').then((m) => {
        m.GlobalWorkerOptions.workerSrc = workerUrl;
        return m;
    }));

export type PdfBox = {
    page: number;
    left: number;
    top: number;
    width: number;
    height: number;
    x: number;
};
export type PdfSpot = {
    key: string;
    locate: (pdf: PDFDocumentProxy) => Promise<PdfBox | null>;
};
type Size = { w: number; h: number };
type Doc = {
    key: string;
    pdf: PDFDocumentProxy;
    sizes: Size[];
    widest: number;
};

async function paint(
    pdf: PDFDocumentProxy,
    index: number,
    scale: number,
    tasks: Map<number, RenderTask>,
): Promise<HTMLCanvasElement> {
    const page = await pdf.getPage(index + 1);
    const base = page.getViewport({ scale: 1 });
    let px = scale * (window.devicePixelRatio || 1);
    const area = base.width * base.height * px * px;
    if (area > MAX_PIXELS) px *= Math.sqrt(MAX_PIXELS / area);
    const viewport = page.getViewport({ scale: px });
    const el = document.createElement('canvas');
    el.width = Math.ceil(viewport.width);
    el.height = Math.ceil(viewport.height);
    el.style.cssText = 'display:block;width:100%;height:100%';
    const ctx = el.getContext('2d');
    if (!ctx) throw new Error('canvas unavailable');
    tasks.get(index)?.cancel();
    const task = page.render({ canvas: el, canvasContext: ctx, viewport });
    tasks.set(index, task);
    try {
        await task.promise;
    } finally {
        if (tasks.get(index) === task) tasks.delete(index);
    }
    return el;
}

function fits(p: PageImage, scale: number) {
    return Math.abs(p.scale - scale) / scale < 0.01;
}

async function pageImage(
    doc: Doc,
    index: number,
    scale: number,
    previous: PageImage | undefined,
    tasks: Map<number, RenderTask>,
    current: () => boolean,
): Promise<PageImage | null> {
    if (previous?.key === doc.key && fits(previous, scale)) return previous;
    const page = await doc.pdf.getPage(index + 1);
    if (!current()) return null;
    const signature = pageKey(page, (await pdfjs()).OPS.dependency);
    if (previous && fits(previous, scale)) {
        const [before, after] = await Promise.all([previous.signature, signature]);
        if (!current()) return null;
        if (before && before === after) return previous;
    }
    if (!current()) return null;
    const el = await paint(doc.pdf, index, scale, tasks);
    if (!current()) {
        el.width = el.height = 0;
        return null;
    }
    return { el, scale, key: doc.key, signature };
}

export function PdfView({
    source,
    docKey,
    zoom,
    edgeToEdge = false,
    onPoint,
    pageNumber,
    onPage,
    jumpPage,
    readingKey,
    spot,
}: {
    /** the PDF bytes (copied for pdf.js; the caller keeps its own), or a
     * URL to fetch them from (opened files, saved sibling PDFs) */
    source: Uint8Array | string;
    /** identity of `source`: a new key loads a new document */
    docKey: string;
    /** factor of the fit width (1 = fit) */
    zoom: number;
    /** Fill the pane with each page, including documents with mixed page sizes. */
    edgeToEdge?: boolean;
    /** a click on a page: 1-based page, PDF points from its top-left */
    pageNumber?: number;
    onPage?: (page: { current: number; count: number }) => void;
    jumpPage?: { number: number };
    readingKey?: string;
    spot?: PdfSpot | null | undefined;
    onPoint?: ((page: number, x: number, y: number, pdf: PDFDocumentProxy) => void) | undefined;
}) {
    const scrollRef = useRef<HTMLDivElement>(null);
    const hosts = useRef<(HTMLDivElement | null)[]>([]);
    const tasks = useRef(new Map<number, RenderTask>());
    const visible = useRef(new Set<number>([0]));
    const [cache] = useState(() => new PdfPageCache(visible.current));
    const [doc, setDoc] = useState<Doc | null>(null);
    const docRef = useRef<Doc | null>(null);
    const retired = useRef<PDFDocumentProxy | null>(null);
    const [width, setWidth] = useState(0);
    const [error, setError] = useState<string | null>(null);
    const [mark, setMark] = useState<{
        page: number;
        x: number;
        y: number;
        n: number;
    } | null>(null);

    const factor = edgeToEdge ? Math.max(1, zoom) : zoom;
    useLayoutEffect(() => {
        const el = scrollRef.current;
        if (!el) return;
        const measure = () => {
            const next = el.clientWidth;
            if (next) setWidth(next);
        };
        measure();
        const ro = new ResizeObserver(measure);
        ro.observe(el);
        return () => ro.disconnect();
    }, []);
    const scaleFor = useCallback(
        (d: Doc, index: number) => {
            const base = edgeToEdge ? d.sizes[index]!.w : d.widest;
            return (width ? width / base : 0.1) * factor;
        },
        [edgeToEdge, width, factor],
    );
    const fitRef = useRef(scaleFor);
    fitRef.current = scaleFor;
    useLayoutEffect(() => {
        const el = scrollRef.current;
        if (edgeToEdge && el) el.scrollLeft = Math.max(0, (el.scrollWidth - el.clientWidth) / 2);
    }, [edgeToEdge, width, factor]);

    // load a new document; pre-render what is on screen, then swap
    useEffect(() => {
        let alive = true;
        let loading: PDFDocumentProxy | null = null;
        void (async () => {
            try {
                const m = await pdfjs();
                let bytes: Uint8Array;
                if (typeof source === 'string') {
                    const res = await fetch(source);
                    if (!res.ok) throw new Error(`HTTP ${res.status}`);
                    bytes = new Uint8Array(await res.arrayBuffer());
                } else bytes = source.slice();
                if (!alive) return;
                const pdf = await m.getDocument({
                    data: bytes,
                }).promise;
                loading = pdf;
                if (!alive) return void pdf.loadingTask.destroy();
                const sizes = await Promise.all(
                    Array.from({ length: pdf.numPages }, async (_, i) => {
                        const v = (await pdf.getPage(i + 1)).getViewport({
                            scale: 1,
                        });
                        return { w: v.width, h: v.height };
                    }),
                );
                if (!alive) return void pdf.loadingTask.destroy();
                const next = {
                    key: docKey,
                    pdf,
                    sizes,
                    widest: Math.max(1, ...sizes.map((s) => s.w)),
                };
                const fresh = new Map<number, PageImage>();
                const swapTasks = new Map<number, RenderTask>();
                for (const i of [...visible.current]) {
                    if (i >= sizes.length) continue;
                    const s = fitRef.current(next, i);
                    const previous = cache.get(i);
                    const image = await pageImage(next, i, s, previous, swapTasks, () => alive);
                    if (!alive) return void pdf.loadingTask.destroy();
                    if (image) fresh.set(i, image);
                }
                for (const t of tasks.current.values()) t.cancel();
                tasks.current.clear();
                retired.current = docRef.current?.pdf ?? null;
                cache.truncate(sizes.length);
                for (const [i, image] of fresh) {
                    // A previous bitmap may have been evicted while preparing another page.
                    if (image.key !== docKey && cache.get(i) !== image) continue;
                    image.key = docKey;
                    cache.put(i, image);
                }
                docRef.current = next;
                loading = null;
                setError(null);
                setDoc(docRef.current);
            } catch (e) {
                void loading?.loadingTask.destroy();
                if (alive) setError(String((e as Error).message ?? e));
            }
        })();
        return () => {
            alive = false;
        };
        // docKey identifies the PDF bytes. Resizing never reloads the document.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [docKey]);

    // after the swap commits: mount the pre-rendered canvases, free the old doc
    useLayoutEffect(() => {
        hosts.current.length = doc?.sizes.length ?? 0;
        if (doc) {
            for (const i of visible.current) if (i >= doc.sizes.length) visible.current.delete(i);
        }
        hosts.current.forEach((h, i) => {
            // Offscreen pages from an older build are checked lazily on return.
            const entry = cache.get(i);
            const el = entry && entry.key === doc?.key ? entry.el : null;
            if (h && h.firstChild !== el) h.replaceChildren(...(el ? [el] : []));
        });
        void retired.current?.loadingTask.destroy();
        retired.current = null;
        cache.trim();
    }, [doc, cache]);

    const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
    const generation = useRef(0);
    useEffect(
        () => () => {
            generation.current++;
            if (timer.current) clearTimeout(timer.current);
            for (const task of tasks.current.values()) task.cancel();
            cache.truncate(0);
            void docRef.current?.pdf.loadingTask.destroy();
        },
        [cache],
    );

    // Avoid starting duplicate renders when the intersection observer fires
    // while an earlier request is still validating a page.
    const pending = useRef(new Map<number, { doc: Doc; scale: number }>());
    const refresh = useCallback(
        (delay = RERENDER_MS) => {
            if (timer.current) clearTimeout(timer.current);
            timer.current = setTimeout(async () => {
                const d = docRef.current;
                if (!d) return;
                const getScale = fitRef.current;
                const generationAtStart = generation.current;
                for (const i of [...visible.current]) {
                    if (
                        docRef.current !== d ||
                        fitRef.current !== getScale ||
                        generationAtStart !== generation.current
                    )
                        return;
                    if (i >= d.sizes.length || !visible.current.has(i)) continue;
                    const s = getScale(d, i);
                    const p = cache.get(i);
                    if (p?.key === d.key && fits(p, s)) continue;
                    const job = pending.current.get(i);
                    if (job?.doc === d && job.scale === s) continue;
                    const request = { doc: d, scale: s };
                    pending.current.set(i, request);
                    const current = () =>
                        docRef.current === d &&
                        fitRef.current === getScale &&
                        generation.current === generationAtStart &&
                        visible.current.has(i) &&
                        pending.current.get(i) === request;
                    try {
                        const image = await pageImage(d, i, s, p, tasks.current, current);
                        if (!image || !current()) continue;
                        image.key = d.key;
                        cache.put(i, image);
                        hosts.current[i]?.replaceChildren(image.el);
                        cache.trim();
                    } catch {
                        // A superseded render can be cancelled by the next one.
                    } finally {
                        if (pending.current.get(i) === request) pending.current.delete(i);
                    }
                }
            }, delay);
        },
        [cache],
    );
    useEffect(() => {
        refresh();
    }, [scaleFor, refresh]);

    useLayoutEffect(() => {
        if (doc && pageNumber) {
            const target = hosts.current[pageNumber - 1];
            if (target) target.scrollIntoView({ block: 'start', inline: 'nearest' });
        }
    }, [doc, pageNumber]);

    const readyForJump = !!doc;
    useLayoutEffect(() => {
        if (readyForJump && jumpPage)
            hosts.current[jumpPage.number - 1]?.scrollIntoView({
                block: 'start',
                inline: 'nearest',
            });
    }, [jumpPage, readyForJump]);
    // A gapless stack scales linearly with its width. Remember the top of the
    // viewport before the browser clamps scrollTop to a shorter document.
    const readingOffset = useRef<number | null>(null);
    const pageWidth = width * factor;
    useLayoutEffect(() => {
        const el = scrollRef.current;
        if (!el || !edgeToEdge || !pageWidth || !readyForJump) return;
        if (readingOffset.current === null) {
            const saved = readingKey && localStorage.getItem(readingKey);
            readingOffset.current =
                saved && Number.isFinite(Number(saved))
                    ? Math.max(0, Number(saved))
                    : el.scrollTop / pageWidth;
        }
        el.scrollTop = readingOffset.current * pageWidth;
        const remember = () => {
            if (el.clientWidth !== width || (readingKey && !el.clientHeight)) return;
            readingOffset.current = el.scrollTop / pageWidth;
            if (readingKey) localStorage.setItem(readingKey, String(readingOffset.current));
        };
        el.addEventListener('scroll', remember, { passive: true });
        return () => el.removeEventListener('scroll', remember);
    }, [edgeToEdge, pageWidth, width, readyForJump, readingKey]);

    useLayoutEffect(() => {
        const el = scrollRef.current;
        if (!el || !doc || !onPage) return;
        let last = -1;
        const update = () => {
            const at = el.getBoundingClientRect().top + Math.min(160, el.clientHeight / 3);
            let lo = 0,
                hi = doc.sizes.length - 1;
            while (lo < hi) {
                const mid = (lo + hi) >> 1;
                const host = hosts.current[mid];
                if (host && host.getBoundingClientRect().bottom < at) lo = mid + 1;
                else hi = mid;
            }
            if (lo !== last) onPage({ current: lo + 1, count: doc.sizes.length });
            last = lo;
        };
        update();
        el.addEventListener('scroll', update, { passive: true });
        return () => el.removeEventListener('scroll', update);
    }, [doc, onPage, pageWidth]);

    // which pages are near the viewport
    useEffect(() => {
        const root = scrollRef.current;
        if (!root || !doc) return;
        const io = new IntersectionObserver(
            (entries) => {
                for (const e of entries) {
                    const i = Number((e.target as HTMLElement).dataset.page);
                    if (e.isIntersecting) {
                        visible.current.add(i);
                        cache.touch(i);
                    } else {
                        visible.current.delete(i);
                        pending.current.delete(i);
                        tasks.current.get(i)?.cancel();
                    }
                }
                cache.trim();
                refresh(0);
            },
            { root, rootMargin: '600px 0px' },
        );
        hosts.current.forEach((h) => h && io.observe(h));
        return () => io.disconnect();
    }, [doc, refresh, cache]);

    // Only scroll the preview. In particular, never focus the canvas or
    // synthesize a click that would navigate back to the editor.
    const [highlight, setHighlight] = useState<PdfBox | null>(null);
    useEffect(() => {
        setHighlight(null);
        if (!spot || !doc || spot.key !== doc.key) return;
        let cancelled = false;
        let timeout: ReturnType<typeof setTimeout> | undefined;
        void spot
            .locate(doc.pdf)
            .then((box) => {
                const root = scrollRef.current;
                if (cancelled || !root || !box) return;
                const host = hosts.current[box.page - 1];
                const size = doc.sizes[box.page - 1];
                if (!host || !size) return;
                const page = host.getBoundingClientRect();
                const viewport = root.getBoundingClientRect();
                if (!page.width || !page.height || !viewport.height) return;
                const y = ((box.top + box.height / 2) * page.height) / size.h;
                const x = page.left - viewport.left + (box.x * page.width) / size.w;
                // Keep the destination page in the viewport at chapter/page edges.
                // Otherwise a heading can leave the preceding page in the page counter.
                const within = Math.max(
                    0,
                    Math.min(y - viewport.height * 0.42, page.height - viewport.height),
                );
                const top = page.top - viewport.top + within;
                const left = x < 18 || x > viewport.width - 18 ? x - viewport.width / 2 : 0;
                const animate =
                    Math.abs(top) < viewport.height * 1.5 &&
                    !window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
                root.scrollTo({
                    top: Math.max(0, root.scrollTop + top),
                    left: Math.max(0, root.scrollLeft + left),
                    behavior: animate ? 'smooth' : 'instant',
                });
                setHighlight(box);
                timeout = setTimeout(() => setHighlight(null), 1650);
            })
            .catch(() => {
                // Navigation is optional: a replaced map must not disrupt typing.
            });
        return () => {
            cancelled = true;
            clearTimeout(timeout);
        };
    }, [doc, spot]);

    // click → page point (a drag or a text selection is not a click)
    const down = useRef<{
        x: number;
        y: number;
        left: number;
        top: number;
        dragged: boolean;
    } | null>(null);
    const onClick = (e: React.MouseEvent) => {
        const start = down.current;
        if (
            start?.dragged ||
            !onPoint ||
            !doc ||
            doc.key !== docKey ||
            e.button !== 0 ||
            (start && Math.hypot(e.clientX - start.x, e.clientY - start.y) > 4)
        )
            return;
        const host = (e.target as HTMLElement).closest<HTMLElement>('[data-page]');
        if (!host) return;
        const page = Number(host.dataset.page);
        const r = host.getBoundingClientRect();
        const size = doc.sizes[page];
        if (!size || !r.width || !r.height) return;
        const x = ((e.clientX - r.left) * size.w) / r.width;
        const y = ((e.clientY - r.top) * size.h) / r.height;
        setMark({ page, x, y, n: (mark?.n ?? 0) + 1 });
        onPoint(page + 1, x, y, doc.pdf);
    };
    useEffect(() => {
        if (!mark) return;
        const t = setTimeout(() => setMark(null), 700);
        return () => clearTimeout(t);
    }, [mark]);

    return (
        <div
            ref={scrollRef}
            className="h-full w-full overflow-auto bg-muted/40"
            onPointerDown={(e) => {
                down.current = {
                    x: e.clientX,
                    y: e.clientY,
                    left: e.currentTarget.scrollLeft,
                    top: e.currentTarget.scrollTop,
                    dragged: false,
                };
            }}
            onPointerMove={(e) => {
                const start = down.current;
                if (!edgeToEdge || !start || e.buttons !== 1 || e.pointerType === 'touch') return;
                const dx = e.clientX - start.x,
                    dy = e.clientY - start.y;
                if (!start.dragged && Math.hypot(dx, dy) <= 4) return;
                start.dragged = true;
                const el = e.currentTarget;
                if (!el.hasPointerCapture(e.pointerId)) el.setPointerCapture(e.pointerId);
                el.style.cursor = 'grabbing';
                el.scrollLeft = start.left - dx;
                el.scrollTop = start.top - dy;
            }}
            onPointerUp={(e) => {
                e.currentTarget.style.cursor = '';
            }}
            onPointerCancel={(e) => {
                down.current = null;
                e.currentTarget.style.cursor = '';
            }}
            onClick={onClick}
        >
            {error && <p className="p-3 text-xs text-destructive">PDF preview failed: {error}</p>}
            <div
                className="flex flex-col items-center"
                style={edgeToEdge ? { width: factor * 100 + '%' } : { gap: GAP }}
            >
                {doc?.sizes.map((s, i) => (
                    <div
                        key={i}
                        className="relative shrink-0 bg-white"
                        style={{
                            ...(edgeToEdge
                                ? {
                                      width: '100%',
                                      aspectRatio: s.w + ' / ' + s.h,
                                  }
                                : {
                                      width: s.w * scaleFor(doc, i),
                                      height: s.h * scaleFor(doc, i),
                                  }),
                            cursor: onPoint ? 'pointer' : undefined,
                        }}
                        title={onPoint ? 'Click to jump to the source' : undefined}
                    >
                        <div
                            ref={(el) => {
                                hosts.current[i] = el;
                            }}
                            data-page={i}
                            className="absolute inset-0"
                        />
                        {highlight?.page === i + 1 && (
                            <span
                                aria-hidden
                                className="pdf-highlight"
                                style={{
                                    left: (100 * highlight.left) / s.w + '%',
                                    top: (100 * highlight.top) / s.h + '%',
                                    width: (100 * highlight.width) / s.w + '%',
                                    height: (100 * highlight.height) / s.h + '%',
                                }}
                            />
                        )}
                        {mark?.page === i && (
                            <span
                                key={mark.n}
                                aria-hidden
                                className="source-pulse pointer-events-none absolute size-5 -translate-x-1/2 -translate-y-1/2 animate-ping rounded-full bg-sky-500/50"
                                style={{
                                    left: (100 * mark.x) / s.w + '%',
                                    top: (100 * mark.y) / s.h + '%',
                                }}
                            />
                        )}
                    </div>
                ))}
            </div>
        </div>
    );
}
