import { useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';

import { PdfView } from '../components/editor/pdf-view';
import { X } from './Icons';
import { from64 } from './io';
import { IconButton, Loading, Notice } from './MacControls';
import { PreviewControls } from './PreviewControls';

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
    close?: () => void;
};

export function MediaPreview({ file, data, close, dock, storage }: Props) {
    const encoded = data;
    const [problem, warn] = useState('');
    const [zoom, setZoom] = useState(() =>
        Math.max(
            100,
            Math.min(
                400,
                Number(localStorage.getItem(storage + ':zoom')) || 100,
            ),
        ),
    );
    const [target, go] = useState<{ number: number }>({ number: 1 });
    useEffect(() => {
        localStorage.setItem(storage + ':zoom', String(zoom));
    }, [storage, zoom]);
    const [page, position] = useState({ current: 1, count: 0 });
    const isPDF = /\.pdf$/i.test(file);
    const mime = imageTypes[file.split('.').at(-1)!.toLowerCase()];
    const bytes = useMemo(
        () => (isPDF && encoded ? from64(encoded) : null),
        [isPDF, encoded],
    );
    const unavailable =
        'This image cannot be displayed. Try a PNG, JPEG or PDF.';
    return (
        <section className="media-preview" aria-label={'Preview ' + file}>
            {dock &&
                createPortal(
                    <div className="pdf-tools">
                        <div className="opened-file">
                            <span className="truncate" title={file}>
                                {file.split('/').at(-1)}
                            </span>
                            {close && (
                                <IconButton
                                    label="Close preview"
                                    onClick={close}
                                >
                                    <X />
                                </IconButton>
                            )}
                        </div>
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
            ) : bytes ? (
                <div className="pdfview">
                    <PdfView
                        source={bytes}
                        docKey={storage}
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
