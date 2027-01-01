import { useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';

import { PdfView } from '../components/editor/pdf-view';
import { from64 } from './io';
import { Loading, Notice } from './MacControls';
import { PreviewControls } from './PreviewControls';
import { readPosition, storePosition } from '../app/positions';

const imageTypes: Record<string, string> = {
    svg: 'svg+xml',
    png: 'png',
    jpg: 'jpeg',
    jpeg: 'jpeg',
    webp: 'webp',
    gif: 'gif',
    bmp: 'bmp',
    avif: 'avif',
    tif: 'tiff',
    tiff: 'tiff',
};

type Props = {
    file: string;
    data: string | undefined;
    storage: string;
    dock: HTMLDivElement | null;
};

export function MediaPreview({ file, data, dock, storage }: Props) {
    const encoded = data;
    const [problem, warn] = useState('');
    const [zoom, setZoom] = useState(() =>
        Math.max(
            100,
            Math.min(
                400,
                Number(readPosition(storage + ':zoom')) || 100,
            ),
        ),
    );
    const [target, go] = useState(() => ({
        number: Math.max(1, Number(readPosition(storage + ':page')) || 1),
    }));
    const [page, position] = useState({ current: 1, count: 0 });
    useEffect(() => {
        if (page.count) storePosition(storage + ':page', String(page.current));
        storePosition(storage + ':zoom', String(zoom));
    }, [storage, zoom, page]);
    const isPDF = /\.pdf$/i.test(file);
    const mime = imageTypes[file.split('.').at(-1)!.toLowerCase()];
    const pdf = useMemo(
        () => (isPDF && encoded ? { bytes: from64(encoded), key: crypto.randomUUID() } : null),
        [isPDF, encoded],
    );
    const unavailable =
        'This image cannot be displayed. Try a PNG, JPEG or PDF.';
    return (
        <section className="media-preview" aria-label={'Preview ' + file}>
            {dock &&
                createPortal(
                    <div className="pdf-tools">
                        <PreviewControls
                            page={isPDF ? page : null}
                            go={(number) => go({ number })}
                            percent={zoom}
                            setPercent={setZoom}
                            max={400}
                        />
                    </div>,
                    dock,
                )}
            {problem && <Notice error>{problem}</Notice>}
            {encoded === undefined ? (
                !problem && <Loading>Opening file…</Loading>
            ) : pdf ? (
                <div className="pdfview">
                    <PdfView
                        source={pdf.bytes}
                        docKey={pdf.key}
                        zoom={zoom / 100}
                        onPage={position}
                        edgeToEdge
                        jumpPage={target}
                        readingKey={storage + ':offset'}
                    />
                </div>
            ) : !mime || !encoded ? (
                <Notice error>{unavailable}</Notice>
            ) : (
                <div className="image-scroll">
                    <img
                        alt={file}
                        style={{ width: zoom + '%', height: zoom + '%' }}
                        src={'data:image/' + mime + ';base64,' + encoded}
                        onError={() => warn(unavailable)}
                    />
                </div>
            )}
        </section>
    );
}
