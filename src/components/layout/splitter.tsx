// Width-only draggable split bar between the editor columns.
// Width-only draggable split bar: pointer capture (native, no deps),
// double-click resets to the default. onActive kills the sidebar's width
// transition mid-drag so the bar tracks the cursor instead of lagging it.
export function Splitter({
    label,
    onDrag,
    onReset,
    onActive,
}: {
    label: string;
    onDrag: (clientX: number) => void;
    onReset: () => void;
    onActive: (v: boolean) => void;
}) {
    const stop = () => {
        document.body.style.cursor = '';
        document.body.style.userSelect = '';
        onActive(false);
    };
    return (
        <div
            role="separator"
            aria-label={label}
            title={`${label} — drag to resize, double-click to reset`}
            className="z-20 w-1 shrink-0 cursor-col-resize bg-border hover:bg-primary/40"
            onPointerDown={(e) => {
                try {
                    e.currentTarget.setPointerCapture(e.pointerId);
                } catch {
                    /* synthetic/lost pointer — move+up still fire */
                }
                document.body.style.cursor = 'col-resize';
                document.body.style.userSelect = 'none';
                onActive(true);
            }}
            onPointerMove={(e) => {
                if (e.buttons & 1) onDrag(e.clientX);
            }}
            onPointerUp={(e) => {
                try {
                    e.currentTarget.releasePointerCapture(e.pointerId);
                } catch {
                    /* already released */
                }
                stop();
            }}
            onDoubleClick={onReset}
        />
    );
}
