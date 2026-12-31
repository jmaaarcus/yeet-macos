// Keep the last few canvases ready to display. Older pages use lossless PNG
// blobs so a long Retina manuscript doesn't retain hundreds of MB of canvases.
const HOT_BYTES = 80 * 1024 * 1024;
const COLD_BYTES = 64 * 1024 * 1024;
export type PageImage = {
    el: HTMLCanvasElement | HTMLImageElement;
    scale: number;
    key: string;
    signature: Promise<string | null>;
    blob?: Blob;
};

export class PdfPageCache {
    private pages = new Map<number, PageImage>();
    private compressing = false;
    constructor(
        private visible: Set<number>,
        private hot = HOT_BYTES,
        private cold = COLD_BYTES,
    ) {}

    get(index: number) {
        return this.pages.get(index);
    }

    touch(index: number) {
        const p = this.pages.get(index);
        if (!p) return;
        this.pages.delete(index);
        this.pages.set(index, p);
    }

    put(index: number, p: PageImage) {
        if (this.pages.get(index) !== p) this.remove(index);
        this.pages.set(index, p);
        this.touch(index);
    }

    private remove(index: number) {
        const page = this.pages.get(index);
        if (!page) return;
        this.pages.delete(index);
        page.el.remove();
        if (page.el instanceof HTMLImageElement) URL.revokeObjectURL(page.el.src);
        else page.el.width = page.el.height = 0;
    }

    truncate(count: number) {
        for (const i of this.pages.keys()) if (i >= count) this.remove(i);
    }

    trim() {
        if (this.compressing) return;
        let hot = 0,
            cold = 0;
        for (const { el, blob } of this.pages.values()) {
            if (blob) cold += blob.size;
            else hot += el.width * el.height * 4;
        }
        for (const [i, page] of this.pages) {
            if (this.visible.has(i)) continue;
            if (page.blob) {
                if (cold > this.cold) {
                    cold -= page.blob.size;
                    this.remove(i);
                }
                continue;
            }
            const canvas = page.el;
            if (hot <= this.hot || !(canvas instanceof HTMLCanvasElement)) continue;
            this.compressing = true;
            const finish = (blob: Blob | null) => {
                this.compressing = false;
                if (this.pages.get(i) === page && !this.visible.has(i)) {
                    if (!blob) this.remove(i);
                    else {
                        const image = new Image();
                        image.style.cssText = canvas.style.cssText;
                        image.decoding = 'async';
                        image.loading = 'lazy';
                        image.src = URL.createObjectURL(blob);
                        page.el = image;
                        page.blob = blob;
                        canvas.replaceWith(image);
                        canvas.width = canvas.height = 0;
                    }
                }
                this.trim();
            };
            try {
                canvas.toBlob(finish, 'image/png');
            } catch {
                finish(null);
            }
            break;
        }
    }
}
