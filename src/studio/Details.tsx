import { useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';

import { MacSheet } from './MacSheet';

// Keep details out of the scroll geometry of the panel that opened them.
export function Sheet({ children }: { children: ReactNode }) {
    return createPortal(children, document.querySelector('.studio') ?? document.body);
}

export function DetailButton({
    label,
    trigger,
    children,
    className = '',
    large,
}: {
    label: string;
    trigger?: ReactNode;
    children: ReactNode;
    className?: string;
    large?: boolean;
}) {
    const [open, setOpen] = useState(false);
    return (
        <>
            <button
                type="button"
                className={'detail-link ' + className}
                aria-label={label}
                aria-haspopup="dialog"
                onClick={() => setOpen(true)}
            >
                {trigger ?? label}
            </button>
            {open && (
                <Sheet>
                    <MacSheet
                        title={label}
                        close={() => setOpen(false)}
                        size={large ? 'large' : 'standard'}
                    >
                        <div
                            className="sheet-scroll detail-body"
                            onClick={(e) => {
                                if ((e.target as Element).closest('[data-return]')) setOpen(false);
                            }}
                        >
                            {children}
                        </div>
                    </MacSheet>
                </Sheet>
            )}
        </>
    );
}
