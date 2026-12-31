import { scaffold, type ProjectType } from './projectTemplates';
import { latexText } from './prose';

type Heading = { level: number; text: string };
type Layout = {
    width?: number;
    height?: number;
    left?: number;
    right?: number;
    top?: number;
    bottom?: number;
    size?: number;
    spacing?: number;
    font?: string;
    columns: number;
    headings: Heading[];
};

export function fromLayout(layout: Layout, type: ProjectType) {
    const thesis = type === 'Thesis';
    const size = Math.max(10, Math.min(12, Math.round(layout.size || 11)));
    const columns = layout.columns === 2;
    const cls =
        '[' +
        size +
        'pt' +
        (columns ? ',twocolumn' : '') +
        ']{' +
        (thesis ? 'report' : 'article') +
        '}';
    const { width, height, font, spacing } = layout;
    const dimensions: string[] = [];
    if (width && height && Math.min(width, height) >= 220 && Math.max(width, height) <= 1800) {
        dimensions.push(
            'paperwidth=' + Math.round(width) + 'bp',
            'paperheight=' + Math.round(height) + 'bp',
        );
    }
    for (const edge of ['left', 'right', 'top', 'bottom'] as const) {
        const length = layout[edge];
        const axis = edge === 'left' || edge === 'right' ? width : height;
        if (axis && length && length >= 8 && length <= axis * 0.35)
            dimensions.push(edge + '=' + Math.round(length) + 'bp');
    }
    const packages = [
        '\\usepackage[' + (dimensions.join(',') || 'margin=1in') + ']{geometry}',
        '\\usepackage{amsmath,amssymb,graphicx}',
    ];
    if (font && /arial|helvetica|sans|calibri|aptos/i.test(font))
        packages.push('\\renewcommand{\\familydefault}{\\sfdefault}');
    else if (font && /times|romanps|termes/i.test(font))
        packages.push(
            '\\setmainfont{texgyretermes-regular.otf}[BoldFont=texgyretermes-bold.otf,ItalicFont=texgyretermes-italic.otf,BoldItalicFont=texgyretermes-bolditalic.otf]',
        );
    if (spacing && spacing > 1.05 && spacing <= 2.5)
        packages.push('\\usepackage{setspace}', '\\setstretch{' + spacing.toFixed(2) + '}');

    const levels = thesis
        ? ['chapter', 'section', 'subsection']
        : ['section', 'subsection', 'subsubsection'];
    const headings = layout.headings.slice(0, 100);
    const body = headings.length
        ? headings
              .map((h) => '\\' + levels[h.level - 1] + '{' + latexText(h.text) + '}\n\n')
              .join('\n')
        : type === 'Exercise'
          ? '\\begin{enumerate}\n\\item\n\\end{enumerate}'
          : '\\' + levels[0] + '{Introduction}\n';
    const summary = [
        size + ' pt',
        columns ? '2 columns' : '1 column',
        headings.length + (headings.length === 1 ? ' heading' : ' headings'),
    ].join(' · ');
    return {
        summary: summary + '. Estimated layout. Body text is omitted.',
        build: (name: string) => scaffold(name, { cls, packages: packages.join('\n'), body }),
    };
}

function xml(data: Uint8Array) {
    const source = new TextDecoder().decode(data);
    if (/<!DOCTYPE|<!ENTITY/i.test(source)) throw Error('Unsupported Word XML.');
    const doc = new DOMParser().parseFromString(source, 'application/xml');
    if (doc.getElementsByTagName('parsererror').length) throw Error('Invalid Word document.');
    return doc.documentElement;
}
const all = (node: Element, tag: string) => node.getElementsByTagNameNS('*', tag);
const first = (node: Element | undefined, tag: string) => (node ? all(node, tag)[0] : undefined);
function attr(node: Element | undefined, key = 'val') {
    return node?.getAttribute('w:' + key) ?? node?.getAttributeNS(node.namespaceURI, key) ?? '';
}
function heading(text: string, level: number) {
    const title = text.replace(/^\s*\d+(?:\.\d+)*[.)]?\s+/, '').trim();
    if (title && title.length <= 140 && level >= 1 && level <= 3) return { level, text: title };
    return undefined;
}

export function wordLayout(files: Record<string, Uint8Array>): Layout {
    const data = files['word/document.xml'];
    if (!data) throw Error('Choose a Word .docx document.');
    const root = xml(data);
    const body = first(root, 'body');
    if (!body) throw Error('No document body in this Word file.');
    const styles = files['word/styles.xml'] ? xml(files['word/styles.xml']) : undefined;
    const levels = new Map<string, number>();
    let normal: Element | undefined;
    if (styles)
        for (const style of all(styles, 'style')) {
            const id = attr(style, 'styleId');
            if (
                id === 'Normal' ||
                (attr(style, 'type') === 'paragraph' && attr(style, 'default') === '1')
            )
                normal = style;
            const outline = attr(first(style, 'outlineLvl'));
            const match = /^heading\s*([123])$/i.exec(attr(first(style, 'name')));
            if (outline || match)
                levels.set(id, outline ? Number(outline) + 1 : Number(match?.[1]));
        }
    const defaults = first(styles, 'docDefaults');
    const headings: Heading[] = [];
    let example: Element | undefined;
    for (const p of all(body, 'p')) {
        const style = attr(first(p, 'pStyle'));
        const outline = attr(first(p, 'outlineLvl'));
        const level = outline
            ? Number(outline) + 1
            : (levels.get(style) ?? Number(/^Heading\s*([123])$/i.exec(style)?.[1]));
        if (!level) {
            if ((!style || style === 'Normal') && first(p, 't')) example ??= p;
            continue;
        }
        const h = heading(Array.from(all(p, 't'), (node) => node.textContent).join(''), level);
        if (h) headings.push(h);
        if (headings.length >= 100) break;
    }
    const section = first(body, 'sectPr');
    const size = first(section, 'pgSz');
    const margins = first(section, 'pgMar');
    const property = (tag: string) =>
        first(example, tag) ?? first(normal, tag) ?? first(defaults, tag);
    const spacing = property('spacing');
    return {
        width: Number(attr(size, 'w')) / 20,
        height: Number(attr(size, 'h')) / 20,
        left: Number(attr(margins, 'left')) / 20,
        right: Number(attr(margins, 'right')) / 20,
        top: Number(attr(margins, 'top')) / 20,
        bottom: Number(attr(margins, 'bottom')) / 20,
        columns: Number(attr(first(section, 'cols'), 'num')) || 1,
        font: attr(property('rFonts'), 'ascii'),
        size: Number(attr(property('sz'))) / 2,
        spacing: ['', 'auto'].includes(attr(spacing, 'lineRule'))
            ? Number(attr(spacing, 'line')) / 240
            : 0,
        headings,
    };
}

type Line = {
    page: number;
    x: number;
    y: number;
    width: number;
    size: number;
    text: string;
    font: string;
};
function common<T>(lines: Line[], key: (l: Line) => T) {
    const weights = new Map<T, number>();
    for (const line of lines) {
        const id = key(line);
        weights.set(id, (weights.get(id) || 0) + line.text.length);
    }
    return [...weights].sort((a, b) => b[1] - a[1])[0]?.[0];
}
export function inferPDF(width: number, height: number, lines: Line[]): Layout {
    if (!lines.length) throw Error('No text layer found. Choose a searchable PDF or a Word file.');
    // Cover pages and empty templates can have more heading text than prose.
    const base = lines.filter((l) => l.size >= 8 && l.size <= 14 && l.text.length >= 20);
    const size =
        common(
            base.length ? base : lines.filter((l) => l.size >= 9 && l.size <= 13),
            (l) => l.size,
        ) || 11;
    const body = lines.filter((l) => l.size === size && l.text.length > 10);
    const font = common(body, (l) => l.font) || '';
    const narrow = body.filter((l) => l.width > width * 0.2 && l.width < width * 0.48);
    const rightSide = narrow.filter((l) => l.x >= width * 0.49);
    const columns =
        rightSide.length >= 4 &&
        narrow.length - rightSide.length >= 4 &&
        narrow.length > body.length * 0.55
            ? 2
            : 1;
    const left = body.reduce((x, l) => Math.min(x, l.x), width);
    const right = body.reduce((x, l) => Math.min(x, width - l.x - l.width), width);
    const headings: Heading[] = [];
    const seen = new Set<string>();
    for (const l of lines) {
        const number = /^(\d+(?:\.\d+){0,2})[.)]?\s+\p{L}/u.exec(l.text)?.[1];
        if (
            l.y < 0.05 * height ||
            l.y > 0.95 * height ||
            l.size > size * 1.75 ||
            (!number && l.size <= size * 1.08) ||
            (l.page === 1 && l.y < height * 0.2 && !number) ||
            (l.size <= size && l.font === font && !number?.includes('.')) ||
            /[.;,]$/.test(l.text)
        )
            continue;
        const h = heading(l.text, number?.split('.').length ?? 1);
        if (h && !seen.has(h.text)) {
            headings.push(h);
            seen.add(h.text);
        }
    }
    return { width, height, columns, left, right, size, font, headings };
}

export async function pdfLayout(data: Uint8Array) {
    const [pdfjs, worker] = await Promise.all([
        import('pdfjs-dist'),
        import('pdfjs-dist/build/pdf.worker.min.mjs?url'),
    ]);
    pdfjs.GlobalWorkerOptions.workerSrc = worker.default;
    const task = pdfjs.getDocument({
        data,
        isEvalSupported: false,
        disableFontFace: true,
    });
    const lines: Line[] = [];
    let width = 0,
        height = 0;
    try {
        const pdf = await task.promise;
        for (let page = 1; page <= Math.min(12, pdf.numPages); page++) {
            const p = await pdf.getPage(page);
            const view = p.getViewport({ scale: 1 });
            width ||= view.width;
            height ||= view.height;
            const content = await p.getTextContent();
            for (const item of content.items) {
                if (!('str' in item) || !item.str.trim()) continue;
                const [x, y] = view.convertToViewportPoint(
                    item.transform[4],
                    item.transform[5],
                ) as [number, number];
                const size = Math.round(item.height);
                const last = lines.at(-1);
                if (
                    last &&
                    last.page === page &&
                    Math.abs(last.y - y) < 2 &&
                    x >= last.x &&
                    Math.abs(x - last.x - last.width) <
                        size * (/^\d+(?:\.\d+)*\.?$/.test(last.text) ? 1.6 : 0.9)
                ) {
                    last.text += (x - last.x - last.width > 1 ? ' ' : '') + item.str.trim();
                    last.width = x + item.width - last.x;
                } else {
                    lines.push({
                        page,
                        x,
                        y,
                        width: item.width,
                        size,
                        text: item.str.trim(),
                        font: content.styles[item.fontName]?.fontFamily || item.fontName,
                    });
                }
                if (lines.length > 50000) throw Error('Choose a shorter PDF sample.');
            }
            p.cleanup();
        }
        return inferPDF(width, height, lines);
    } finally {
        await task.destroy();
    }
}
