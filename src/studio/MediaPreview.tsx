import { useMemo, useState } from 'react';

import { PdfView } from '../components/editor/pdf-view';
import { Minus, Plus, X } from './Icons';
import { from64 } from './io';
import { IconButton, Loading, Notice } from './MacControls';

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
    close?: () => void;
};

export function MediaPreview({ file, data, close }: Props) {
    const encoded = data;
    const [problem, warn] = useState('');
    const [zoom, setZoom] = useState(100);
    const [page, position] = useState({ current: 1, count: 0 });
    const isPDF = /\.pdf$/i.test(file);
    const mime = imageTypes[file.split('.').at(-1)!.toLowerCase()];
    const bytes = useMemo(() => (isPDF && encoded ? from64(encoded) : null), [isPDF, encoded]);
    const unavailable = 'This image cannot be displayed. Try a PNG, JPEG or PDF.';
    return (
        <section className="media-preview" aria-label={'Preview ' + file}>
            <div className="paneltitle">
                <span className="truncate" title={file}>
                    {file.split('/').at(-1)}
                </span>
                <span className="spacer" />
                {page.count > 0 && (
                    <small>
                        {page.current} / {page.count}
                    </small>
                )}
                <IconButton
                    label="Zoom out"
                    disabled={zoom <= 100}
                    onClick={() => setZoom(zoom - 25)}
                >
                    <Minus />
                </IconButton>
                <button title="Fit preview" onClick={() => setZoom(100)}>
                    {zoom}%
                </button>
                <IconButton
                    label="Zoom in"
                    disabled={zoom >= 400}
                    onClick={() => setZoom(zoom + 25)}
                >
                    <Plus />
                </IconButton>
                {close && (
                    <IconButton label="Close preview" onClick={close}>
                        <X />
                    </IconButton>
                )}
            </div>
            {problem && <Notice error>{problem}</Notice>}
            {encoded === undefined ? (
                !problem && <Loading>Opening file…</Loading>
            ) : bytes ? (
                <div className="pdfview">
                    <PdfView source={bytes} docKey={file} zoom={zoom / 100} onPage={position} />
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
