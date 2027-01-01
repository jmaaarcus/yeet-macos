type Pinch = { x: number; y: number; delta: number };

/** Coalesce trackpad samples and keep fractional changes between frames.
 * Only update React/Monaco when the displayed percentage or font size changes. */
export function bindPinch(
    element: HTMLElement,
    min: number,
    max: number,
    read: () => number,
    apply: (value: number, x: number, y: number) => void,
) {
    let precise = read();
    let frame: number | undefined;
    let factor = 1;
    function sample(x: number, y: number, scale: number) {
        if (!Number.isFinite(scale) || !Number.isFinite(x) || !Number.isFinite(y)) return;
        factor *= Math.max(0, scale);
        if (frame !== undefined) return;
        frame = requestAnimationFrame(() => {
            frame = undefined;
            const current = read();
            // The footer buttons can change zoom between gestures.
            if (Math.round(precise) !== current) precise = current;
            precise = Math.max(min, Math.min(max, precise * factor));
            factor = 1;
            const next = Math.round(precise);
            if (next !== current) apply(next, x, y);
        });
    }
    function magnify(event: Event) {
        const { x, y, delta } = (event as CustomEvent<Pinch>).detail;
        sample(x, y, 1 + delta);
    }
    // Precision touchpads in WebView2 report pinch as a Ctrl+wheel stream.
    function wheel(event: WheelEvent) {
        if (!event.ctrlKey || event.altKey || event.shiftKey || event.metaKey || !event.deltaY) return;
        event.preventDefault();
        event.stopPropagation();
        const unit = event.deltaMode === 0 ? 1 : event.deltaMode === 1 ? 16 : element.clientHeight;
        sample(event.clientX, event.clientY, Math.exp(-event.deltaY * unit / 100));
    }
    element.addEventListener('yeet-pinch', magnify);
    element.addEventListener('wheel', wheel, { passive: false, capture: true });
    return () => {
        if (frame !== undefined) cancelAnimationFrame(frame);
        element.removeEventListener('yeet-pinch', magnify);
        element.removeEventListener('wheel', wheel, true);
    };
}
