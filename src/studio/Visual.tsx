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
import { FloppyDisk, FolderOpen, Minus, Plus, WarningCircle, X } from './Icons';

export type Result = {
    pdf: string;
    output: string;
    warnings: string[];
    passes: number;
    engine: string;
    tool: string;
    source: Manuscript;
    key: string;
    syncId?: string;
    unverified?: boolean;
};
type Props = {
    children?: ReactNode;
    storage?: string;
    dock: HTMLDivElement | null;
    preview: Pick<Result, 'output' | 'key' | 'warnings'> | null;
    savePDF?: () => void;
    bytes: Uint8Array | null;
    doc: Pick<Manuscript, 'root' | 'files'>;
    building: boolean;
    failure: string;
    jump: (s: Span) => void;
    onPoint: ComponentProps<typeof PdfView>['onPoint'];
    spot: ComponentProps<typeof PdfView>['spot'];
    close: (() => void) | null;
    reveal: (() => void) | null;
};
export function Visual({
    children,
    storage,
    dock,
    preview,
    bytes,
    doc,
    building,
    failure,
    jump,
    onPoint,
    spot,
    close,
    reveal,
    savePDF,
}: Props) {
    const [percent, setPercent] = useState(() =>
        Math.max(
            100,
            Math.min(
                300,
                Number(storage && localStorage.getItem(storage + ':zoom')) ||
                    100,
            ),
        ),
    );
    const [page, position] = useState({ current: 1, count: 0 });
    const [target, go] = useState<{ number: number }>(() => ({
        number: Math.max(
            1,
            Number(storage && localStorage.getItem(storage + ':page')) || 1,
        ),
    }));
    useEffect(() => {
        if (!storage) return;
        if (page.count)
            localStorage.setItem(storage + ':page', String(page.current));
        localStorage.setItem(storage + ':zoom', String(percent));
    }, [page, percent, storage]);
    const output = preview?.output || doc.root.replace(/\.tex$/i, '.pdf');
    return (
        <section className="pdf-area" aria-label="Visual">
            {dock &&
                createPortal(
                    <div className="pdf-tools">
                        {savePDF && (
                            <button
                                className="output"
                                title={'Save PDF · ' + output}
                                onClick={savePDF}
                            >
                                <FloppyDisk />
                                <span>{output}</span>
                            </button>
                        )}
                        {reveal && (
                            <button
                                className="output"
                                title={'Show in Finder · ' + output}
                                onClick={reveal}
                            >
                                <FolderOpen />
                                <span>{output}</span>
                            </button>
                        )}
                        <span className="spacer" />
                        {bytes && (
                            <>
                                <div className="pagination">
                                    <input
                                        key={page.current}
                                        aria-label="Page number"
                                        type="number"
                                        min={1}
                                        max={page.count}
                                        defaultValue={page.current}
                                        onFocus={(e) =>
                                            e.currentTarget.select()
                                        }
                                        onKeyDown={(e) => {
                                            if (e.key === 'Enter')
                                                e.currentTarget.blur();
                                        }}
                                        onBlur={(e) => {
                                            const n = Number(
                                                e.currentTarget.value,
                                            );
                                            if (
                                                Number.isInteger(n) &&
                                                n >= 1 &&
                                                n <= page.count
                                            )
                                                go({ number: n });
                                            else
                                                e.currentTarget.value = String(
                                                    page.current,
                                                );
                                        }}
                                    />
                                    <span>/ {page.count || '…'}</span>
                                </div>
                                <i />
                                <button
                                    title="Zoom out"
                                    disabled={percent <= 100}
                                    onClick={() =>
                                        setPercent((p) => Math.max(100, p - 10))
                                    }
                                >
                                    <Minus />
                                </button>
                                <button
                                    title="Fit width"
                                    className="percent"
                                    onClick={() => setPercent(100)}
                                >
                                    {percent}%
                                </button>
                                <button
                                    title="Zoom in"
                                    disabled={percent >= 300}
                                    onClick={() =>
                                        setPercent((p) => Math.min(300, p + 10))
                                    }
                                >
                                    <Plus />
                                </button>
                            </>
                        )}
                        {close && (
                            <button title="Hide Visual" onClick={close}>
                                <X />
                            </button>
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
                        label={preview.warnings.length + ' warnings'}
                        className="compile-badge"
                        large
                    >
                        <pre>{preview.warnings.join('\n')}</pre>
                    </DetailButton>
                )}
            {children ??
                (preview && bytes ? (
                    <div className="pdfview">
                        <PdfView
                            source={bytes}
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
                                <p>Press ⌘Enter to compile {doc.root}.</p>
                            )}
                        </div>
                    )
                ))}
        </section>
    );
}
