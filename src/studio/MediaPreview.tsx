import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';

import { PdfView } from '../components/editor/pdf-view';
import { usePreviewPan } from '../components/editor/preview-pan';
import { previewPercent, usePreviewPinch } from '../components/editor/preview-pinch';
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
        previewPercent(Number(readPosition(storage + ':zoom'))),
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
    const imageScroll = useRef<HTMLDivElement>(null);
    const zoomed = !!mime && !!encoded && zoom > 100;
    const pan = usePreviewPan(imageScroll, zoomed ? 'zoomed' : null);
    const applyPinch = usePreviewPinch(imageScroll, zoom, mime && encoded ? setZoom : undefined);
    useLayoutEffect(() => { applyPinch(); }, [applyPinch, zoom]);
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
                        onZoomPercent={setZoom}
                        onPage={position}
                        edgeToEdge
                        jumpPage={target}
                        readingKey={storage + ':offset'}
                    />
                </div>
            ) : !mime || !encoded ? (
                <Notice error>{unavailable}</Notice>
            ) : (
                <div className="image-scroll" ref={imageScroll} data-zoomed={zoomed || undefined} {...pan}>
                    <img
                        alt={file}
                        draggable={zoomed ? false : undefined}
                        style={{
                            width: zoom + '%',
                            height: zoom + '%',
                            marginInline: 'auto',
                            position: 'relative',
                            top: Math.max(0, (100 - zoom) / 2) + '%',
                            padding: `calc(var(--gutter) * ${zoom / 100})`,
                        }}
                        src={'data:image/' + mime + ';base64,' + encoded}
                        onError={() => warn(unavailable)}
                    />
                </div>
            )}
        </section>
    );
}
