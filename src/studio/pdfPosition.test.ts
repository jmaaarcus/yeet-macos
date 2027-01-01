import type { PDFDocumentProxy } from 'pdfjs-dist';
import { expect, it } from 'vitest';

import { fresh } from './document';
import { pdfPosition, pdfQuery } from './pdfPosition';

it('resolves the wrapper, the title declaration, and a nested import in the document snapshot', () => {
    const doc = fresh('Book');
    doc.files[doc.root] = '\\title{Book}\n\\maketitle\n\\tableofcontents\n\\input{chapters/body}';
    doc.files['chapters/body.tex'] = '% comment\n\n\\chapter{Text}';
    expect(pdfQuery(doc, { line: 1, column: 8 })).toMatchObject({
        file: doc.root,
        line: 2,
        text: '\\title{Book}',
    });
    expect(pdfQuery(doc, { line: 3, column: 3 })).toMatchObject({ file: doc.root, line: 3 });
    expect(pdfQuery(doc, { line: 4, column: 15 })).toMatchObject({
        file: 'chapters/body.tex',
        line: 3,
        column: 1,
    });
    doc.active = 'chapters/body.tex';
    expect(pdfQuery(doc, { line: 1, column: 3 })).toBeNull();
});

it('finds the clicked words on the second page of one long source line', async () => {
    const pdf = {
        numPages: 2,
        getPage: async (page: number) => ({
            getViewport: () => ({ convertToViewportPoint: () => [45, page === 1 ? 720 : 80] }),
            getTextContent: async () => ({
                items: [
                    {
                        str: page === 1 ? 'đoạn văn đầu' : 'đoạn văn cuối',
                        transform: [],
                        width: 120,
                        height: 12,
                    },
                ],
            }),
        }),
    } as unknown as PDFDocumentProxy;
    const a = { page: 1, left: 40, top: 710, width: 300, height: 12, x: 60 };
    const b = { ...a, page: 2, top: 70 };
    const source = 'đoạn văn đầu và đoạn văn cuối';
    expect((await pdfPosition(pdf, [a, b], source, source.lastIndexOf('văn') + 1))?.page).toBe(2);
    expect((await pdfPosition(pdf, [a, b], source, 1))?.page).toBe(1);
    expect(await pdfPosition(pdf, [a, b], '\\begin{thebibliography}{99}', 1)).toBe(b);
    // PDFs imported without a map can match a phrase but not one ambiguous word.
    expect((await pdfPosition(pdf, [], source, 1))?.page).toBe(1);
    expect((await pdfPosition(pdf, [], source, source.length))?.page).toBe(2);
    expect(await pdfPosition(pdf, [], 'đoạn', 1)).toBeNull();
    expect(await pdfPosition(pdf, [], source, 1, () => false)).toBeNull();
});

it('finds text on disk even when a math font splits the PDF line', async () => {
    const pdf = {
        numPages: 1,
        getPage: async () => ({
            getViewport: () => ({ convertToViewportPoint: (x: number) => [x, 80] }),
            getTextContent: async () => ({
                items: ['Lớp có', '10', 'bạn thi vấn đáp'].map((str, i) => ({
                    str,
                    transform: [0, 0, 0, 0, 40 + i * 42, 0],
                    width: 40,
                    height: 10,
                })),
            }),
        }),
    } as unknown as PDFDocumentProxy;
    expect((await pdfPosition(pdf, [], 'Lớp có $10$ bạn thi vấn đáp', 1))?.page).toBe(1);
});
