import { maxPreviewPercent, minPreviewPercent } from '../components/editor/preview-pinch';
import { FitPage, Minus, Plus, X } from './Icons';
import { IconButton } from './MacControls';

export function PreviewName({ file, close }: { file: string; close: (() => void) | null }) {
    return (
        <div className="opened-file">
            <span className="truncate" title={file}>{file.split('/').at(-1)}</span>
            {close && (
                <IconButton label="Close preview" onClick={close}>
                    <X />
                </IconButton>
            )}
        </div>
    );
}

type Props = {
    page: { current: number; count: number; fit?: number } | null;
    go: (page: number) => void;
    percent: number;
    setPercent: (value: number) => void;
};

/** Keep navigation in the same footer slot for compiled and opened documents. */
export function PreviewControls({
    page,
    go,
    percent,
    setPercent,
}: Props) {
    const step = page ? 10 : 25;
    return (
        <>
            <div className="pagination">
                {page && (
                    <>
                        <input
                            key={page.current}
                            aria-label="Page number"
                            type="number"
                            min={1}
                            max={page.count}
                            disabled={!page.count}
                            defaultValue={page.current}
                            onFocus={(event) => event.currentTarget.select()}
                            onKeyDown={(event) => {
                                if (event.key === 'Escape') {
                                    event.stopPropagation();
                                    event.currentTarget.value = String(
                                        page.current,
                                    );
                                    event.currentTarget.blur();
                                }
                                if (event.key === 'Enter')
                                    event.currentTarget.blur();
                            }}
                            onBlur={(event) => {
                                const n = event.currentTarget.valueAsNumber;
                                event.currentTarget.value = String(
                                    page.current,
                                );
                                if (
                                    Number.isInteger(n) &&
                                    n >= 1 &&
                                    n <= page.count &&
                                    n !== page.current
                                )
                                    go(n);
                            }}
                        />
                        <span>/ {page.count || '…'}</span>
                    </>
                )}
            </div>
            <i />
            {page && (
                <IconButton
                    label="Fit page"
                    disabled={!page.count || !page.fit}
                    onClick={() => {
                        if (!page.fit) return;
                        setPercent(page.fit);
                        go(page.current);
                    }}
                >
                    <FitPage />
                </IconButton>
            )}
            <IconButton
                label="Zoom out"
                disabled={percent <= minPreviewPercent}
                onClick={() => setPercent(Math.max(minPreviewPercent, percent - step))}
            >
                <Minus />
            </IconButton>
            <button
                title={page ? 'Fit width' : 'Fit preview'}
                className="percent"
                onClick={() => setPercent(100)}
            >
                {percent}%
            </button>
            <IconButton
                label="Zoom in"
                disabled={percent >= maxPreviewPercent}
                onClick={() => setPercent(Math.min(maxPreviewPercent, percent + step))}
            >
                <Plus />
            </IconButton>
        </>
    );
}
