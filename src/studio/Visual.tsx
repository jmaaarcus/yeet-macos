import { shortcut } from '../app/platform';
import {
    useEffect,
    useState,
    type ComponentProps,
    type ReactNode,
} from 'react';
import { createPortal } from 'react-dom';

import { PdfView } from '../components/editor/pdf-view';
import { DetailButton } from './Details';
import type { Manuscript, Span } from './document';
import { WarningCircle } from './Icons';
import { PreviewControls } from './PreviewControls';
import { readPosition, storePosition } from '../app/positions';
import type { Proof } from './proof';

type Props = {
    children?: ReactNode;
    storage?: string;
    dock: HTMLDivElement | null;
    preview: Pick<Proof, 'data' | 'key' | 'warnings'> | null;
    doc: Pick<Manuscript, 'root' | 'files'>;
    building: boolean;
    failure: string;
    jump: (s: Span) => void;
    onPoint: ComponentProps<typeof PdfView>['onPoint'];
    spot: ComponentProps<typeof PdfView>['spot'];
};
export function Visual({
    children,
    storage,
    dock,
    preview,
    doc,
    building,
    failure,
    jump,
    onPoint,
    spot,
}: Props) {
    const [percent, setPercent] = useState(() =>
        Math.max(
            100,
            Math.min(
                400,
                Number(storage && readPosition(storage + ':zoom')) ||
                    100,
            ),
        ),
    );
    const [page, position] = useState({ current: 1, count: 0 });
    const [target, go] = useState<{ number: number }>(() => ({
        number: Math.max(
            1,
            Number(storage && readPosition(storage + ':page')) || 1,
        ),
    }));
    useEffect(() => {
        if (!storage) return;
        if (page.count)
            storePosition(storage + ':page', String(page.current));
        storePosition(storage + ':zoom', String(percent));
    }, [page, percent, storage]);
    return (
        <section className="pdf-area" aria-label="Visual">
            {dock &&
                createPortal(
                    <div className="pdf-tools">
                        {preview && (
                            <PreviewControls
                                page={page}
                                go={(n) => go({ number: n })}
                                percent={percent}
                                setPercent={setPercent}
                                max={400}
                            />
                        )}
                    </div>,
                    dock,
                )}
            {building && (
                <div
                    className="building"
                    role="status"
                    aria-label="Compiling"
                />
            )}
            {failure && (
                <DetailButton
                    label="Compile failed"
                    key={failure}
                    large
                    className="compile-badge danger"
                    trigger={
                        <>
                            <WarningCircle /> Compile failed
                            {preview && !children
                                ? ' · Showing last build'
                                : ''}
                            <span>{failure.split('\n')[0]}</span>
                        </>
                    }
                >
                    <pre>{failure}</pre>
                    {Array.from(
                        failure.matchAll(/(?:^|\n)([^:\n]+\.tex):(\d+):/g),
                    )
                        .slice(0, 3)
                        .map((m, i) => {
                            const raw = m[1]!.replace(/^\.\//, '');
                            const path =
                                doc.root.slice(
                                    0,
                                    doc.root.lastIndexOf('/') + 1,
                                ) + raw;
                            const file = Object.hasOwn(doc.files, path)
                                ? path
                                : Object.hasOwn(doc.files, raw)
                                  ? raw
                                  : doc.root;
                            const line = Number(m[2]);
                            const from = doc.files[file]!.split('\n')
                                .slice(0, line - 1)
                                .reduce((s, t) => s + t.length + 1, 0);
                            return (
                                <button
                                    key={i}
                                    data-return
                                    onClick={() =>
                                        jump({ file, from, to: from })
                                    }
                                >
                                    Go to {file} · {line}
                                </button>
                            );
                        })}
                </DetailButton>
            )}
            {!children &&
                !failure &&
                preview &&
                preview.warnings.length > 0 && (
                    <DetailButton
                        label={preview.warnings.length === 1 ? '1 warning' : preview.warnings.length + ' warnings'}
                        className="compile-badge"
                        large
                    >
                        <pre>{preview.warnings.join('\n')}</pre>
                    </DetailButton>
                )}
            {children ??
                (preview ? (
                    <div className="pdfview">
                        <PdfView
                            source={preview.data}
                            docKey={preview.key}
                            zoom={percent / 100}
                            edgeToEdge
                            jumpPage={target}
                            readingKey={storage ? storage + ':offset' : ''}
                            onPage={position}
                            onPoint={onPoint}
                            spot={spot}
                        />
                    </div>
                ) : (
                    !failure && (
                        <div className="awaiting">
                            {building ? (
                                <p>Compiling {doc.root}…</p>
                            ) : (
                                <p>Press {shortcut('⌘Enter')} to compile {doc.root}.</p>
                            )}
                        </div>
                    )
                ))}
        </section>
    );
}
