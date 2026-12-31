import type { PDFPageProxy } from 'pdfjs-dist';

// PDF object numbers and subset prefixes are local to each compile. Compare
// the drawing commands, the glyphs they draw and their resolved resources.
const pageKeys = new WeakMap<PDFPageProxy, Promise<string | null>>();
const resources = new WeakMap<object, Promise<string>>();

async function digest(bytes: Uint8Array) {
    const fingerprint = await crypto.subtle.digest('SHA-256', bytes as Uint8Array<ArrayBuffer>);
    return Array.from(new Uint8Array(fingerprint), (n) => n.toString(16).padStart(2, '0')).join('');
}

type Resource = {
    name?: string;
    type?: string;
    data?: Uint8Array | Uint8ClampedArray;
    bitmap?: ImageBitmap;
    width?: number;
    height?: number;
    kind?: number;
    isType3Font?: boolean;
    fontMatrix?: number[];
    bold?: boolean;
    italic?: boolean;
    vertical?: boolean;
    ascent?: number;
    descent?: number;
};

async function describe(resource: Resource) {
    if (resource.name && !resource.isType3Font) {
        // XeTeX rebuilds the document-wide font subset when a new character
        // appears anywhere. Keep font identity and metrics here; the drawing
        // commands below include the glyphs, advances and positions used here.
        const { name, type, fontMatrix, bold, italic, vertical, ascent, descent } = resource;
        return JSON.stringify([
            name.replace(/^[A-Z]{6}\+/, ''),
            type,
            fontMatrix,
            bold,
            italic,
            vertical,
            ascent,
            descent,
        ]);
    }
    if (!resource.width || !resource.height) throw Error('Unknown drawing resource');
    let data = resource.data;
    if (!data && resource.bitmap && resource.width * resource.height <= 4_000_000) {
        const canvas = document.createElement('canvas');
        canvas.width = resource.width;
        canvas.height = resource.height;
        const ctx = canvas.getContext('2d')!;
        ctx.drawImage(resource.bitmap, 0, 0);
        data = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
        canvas.width = canvas.height = 0;
    }
    if (!data) throw Error('Unresolved image');
    return [
        resource.width,
        resource.height,
        resource.kind,
        await digest(new Uint8Array(data.buffer, data.byteOffset, data.byteLength)),
    ].join(':');
}

async function identify(page: PDFPageProxy, dependency: number) {
    const ops = await page.getOperatorList();
    const keys = new Map<string, string>();
    for (let i = 0; i < ops.fnArray.length; i++) {
        if (ops.fnArray[i] !== dependency) continue;
        for (const id of ops.argsArray[i]) {
            if (keys.has(id)) continue;
            const objects = id.startsWith('g_') ? page.commonObjs : page.objs;
            // WebKit can finish binding a font just after the operator list arrives.
            const value: Resource = objects.has(id)
                ? objects.get(id)
                : await new Promise<Resource>((resolve, reject) => {
                      const timer = setTimeout(
                          () => reject(Error('Pending drawing resource')),
                          1000,
                      );
                      objects.get(id, (resource: Resource) => {
                          clearTimeout(timer);
                          resolve(resource);
                      });
                  });
            let key = resources.get(value);
            if (!key) {
                key = describe(value);
                resources.set(value, key);
            }
            keys.set(id, await key);
        }
    }
    const fingerprint = JSON.stringify(
        [page.view, page.rotate, page.userUnit, ops.fnArray, ops.argsArray],
        function (name, v) {
            // The private-use character assigned by PDF.js is subset-specific.
            if (name === 'fontChar' && this.unicode) return undefined;
            if (typeof v === 'string') return keys.get(v) ?? v;
            if (typeof ImageBitmap !== 'undefined' && v instanceof ImageBitmap)
                throw Error('Inline bitmap');
            return v;
        },
    );
    return digest(new TextEncoder().encode(fingerprint));
}

// If a drawing cannot be compared safely, render it once for the next
// version. This never prevents reuse while scrolling the same PDF.
export function pageKey(page: PDFPageProxy, dependency: number) {
    let key = pageKeys.get(page);
    if (!key) {
        key = identify(page, dependency).catch(() => null);
        pageKeys.set(page, key);
    }
    return key;
}
