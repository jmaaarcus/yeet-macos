import { useId, useLayoutEffect, useRef, type ReactNode } from 'react';

import { X } from './Icons';
import { IconButton } from './MacControls';

type SheetProps = {
    title: string;
    close: () => void;
    closeLabel?: string;
    busy?: boolean;
    size?: 'standard' | 'settings' | 'large' | 'prompt' | 'preview';
    className?: string;
    children: ReactNode;
};

export function MacSheet({
    title,
    close,
    closeLabel = 'Close',
    busy,
    size = 'standard',
    className = '',
    children,
}: SheetProps) {
    const id = useId();
    const ref = useRef<HTMLDialogElement>(null);
    useLayoutEffect(() => {
        const dialog = ref.current!;
        const previous = document.activeElement;
        if (dialog.showModal) dialog.showModal();
        else dialog.open = true;
        const initial =
            dialog.querySelector<HTMLElement>('[data-initial-focus]') ?? dialog.querySelector('h2');
        initial?.focus({ preventScroll: true });
        return () => {
            dialog.close?.();
            if (previous instanceof HTMLElement && previous.isConnected)
                previous.focus({ preventScroll: true });
        };
    }, []);
    function dismiss() {
        if (!busy) close();
    }
    return (
        <dialog
            ref={ref}
            aria-labelledby={id}
            aria-modal="true"
            aria-busy={busy}
            className={'mac-sheet ' + className}
            data-size={size}
            onCancel={(event) => {
                event.stopPropagation();
                event.preventDefault();
                dismiss();
            }}
            onMouseDown={(event) => {
                if (event.target !== event.currentTarget) return;
                const box = event.currentTarget.getBoundingClientRect();
                if (
                    event.clientX < box.left ||
                    event.clientX > box.right ||
                    event.clientY < box.top ||
                    event.clientY > box.bottom
                )
                    dismiss();
            }}
            onKeyDown={(event) => {
                event.stopPropagation();
                if (event.defaultPrevented || event.nativeEvent.isComposing) return;
                if (event.key === 'Escape') {
                    event.preventDefault();
                    dismiss();
                }
                if (event.key !== 'Tab') return;
                // Keep keyboard navigation inside the sheet even at WebKit's tab boundaries.
                const targets = Array.from(
                    event.currentTarget.querySelectorAll<HTMLElement>(
                        'button:enabled, input:enabled, textarea:enabled, select:enabled, a[href], summary, [tabindex="0"]',
                    ),
                ).filter(
                    (el) =>
                        el.tabIndex !== -1 &&
                        !el.closest('[hidden], [inert]') &&
                        el.getClientRects().length,
                );
                const edge = event.shiftKey ? targets[0] : targets.at(-1);
                if (
                    document.activeElement === edge ||
                    !targets.includes(document.activeElement as HTMLElement)
                ) {
                    event.preventDefault();
                    (event.shiftKey ? targets.at(-1) : targets[0])?.focus();
                }
            }}
        >
            <div className="sheet-heading">
                <h2 id={id} tabIndex={-1}>
                    {title}
                </h2>
                <IconButton label={closeLabel} disabled={busy} onClick={dismiss}>
                    <X />
                </IconButton>
            </div>
            {children}
        </dialog>
    );
}

export function FormRows({
    children,
    settings = false,
}: {
    children: ReactNode;
    settings?: boolean;
}) {
    return <div className={settings ? 'form-rows settings-rows' : 'form-rows'}>{children}</div>;
}

export function FormRow({ label, children }: { label: ReactNode; children: ReactNode }) {
    return (
        <div className="form-row">
            <span>{label}</span>
            <div className="row-value">{children}</div>
        </div>
    );
}

export function FormActions({
    cancel,
    busy,
    children,
    leading,
}: {
    cancel: () => void;
    busy?: boolean;
    children: ReactNode;
    leading?: ReactNode;
}) {
    return (
        <div className="form-actions">
            {leading}
            <button type="button" className="cancel" disabled={busy} onClick={cancel}>
                Cancel
            </button>
            {children}
        </div>
    );
}

export function SettingsCard({ title, children }: { title: string; children: ReactNode }) {
    return (
        <section className="settings-card" aria-label={title}>
            <h3>{title}</h3>
            <FormRows settings>{children}</FormRows>
        </section>
    );
}
