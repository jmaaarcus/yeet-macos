import { useLayoutEffect, useRef, useState } from 'react';

import { Check, PickerArrows, Upload } from './Icons';
import { EmptyState, SearchField } from './MacControls';
import { FormRow } from './MacSheet';

type PickerProps<T extends string> = {
    label: string;
    composer?: boolean;
    display?: (value: string) => string;
    value: string;
    options: readonly T[];
    choose: (option: T) => void;
    disabled: boolean;
    upload?: () => void;
    search?: (query: string) => (option: T) => boolean;
};

export function Picker<T extends string>({
    composer = false,
    display = (v) => v,
    label,
    value,
    options,
    choose,
    disabled,
    upload,
    search,
}: PickerProps<T>) {
    const [open, setOpen] = useState(false);
    const [query, setQuery] = useState('');
    const [limit, setLimit] = useState(60);
    const filtered = search && open ? options.filter(search(query)) : options;
    const visible = search ? filtered.slice(0, limit) : [...filtered];
    if (
        search &&
        open &&
        !query &&
        !visible.includes(value as T) &&
        options.includes(value as T)
    )
        visible.unshift(value as T);
    const trigger = useRef<HTMLButtonElement>(null);
    const popup = useRef<HTMLDivElement>(null);
    function dismiss() {
        setOpen(false);
        trigger.current?.focus({ preventScroll: true });
    }
    useLayoutEffect(() => {
        if (disabled && open) {
            setOpen(false);
            return;
        }
        if (!open) {
            setQuery('');
            setLimit(60);
            return;
        }
        const menu = popup.current!;
        const anchor = trigger.current!;
        // Position relative to the viewport, outside the transformed sheet's scroll clip.
        menu.showPopover?.();
        const place = (event?: Event) => {
            if (event?.target instanceof Node && menu.contains(event.target))
                return;
            const bounds = anchor.getBoundingClientRect();
            const margin = 8,
                gap = 5;
            const above = bounds.top - margin - gap;
            const below = window.innerHeight - bounds.bottom - margin - gap;
            menu.style.removeProperty('--menu-space');
            const height = menu.offsetHeight;
            const up = composer
                ? above >= height || above > below
                : below < height && above > below;
            const available = Math.max(0, up ? above : below);
            menu.style.setProperty('--menu-space', available + 'px');
            menu.style.left =
                Math.max(
                    margin,
                    Math.min(bounds.right, window.innerWidth - margin) -
                        menu.offsetWidth,
                ) + 'px';
            menu.style.top =
                (up
                    ? bounds.top - gap - menu.offsetHeight
                    : bounds.bottom + gap) + 'px';
        };
        place();
        const selected =
            menu.querySelector<HTMLButtonElement>('[aria-checked=true]') ||
            menu.querySelector('button');
        (menu.querySelector('input') ?? selected)?.focus({
            preventScroll: true,
        });
        if (
            selected &&
            selected.offsetTop + selected.offsetHeight > menu.clientHeight
        )
            menu.scrollTop =
                selected.offsetTop + selected.offsetHeight - menu.clientHeight;
        const outside = (e: Event) => {
            if (
                e.target instanceof Node &&
                !menu.contains(e.target) &&
                !anchor.contains(e.target)
            )
                setOpen(false);
        };
        window.addEventListener('pointerdown', outside, true);
        window.addEventListener('focusin', outside, true);
        window.addEventListener('resize', place);
        window.addEventListener('scroll', place, true);
        return () => {
            if (menu.isConnected) menu.hidePopover?.();
            window.removeEventListener('pointerdown', outside, true);
            window.removeEventListener('focusin', outside, true);
            window.removeEventListener('resize', place);
            window.removeEventListener('scroll', place, true);
        };
    }, [open, composer, disabled]);
    const control = (
        <>
            <button
                ref={trigger}
                type="button"
                className={
                    'picker-value' + (composer ? ' composer-picker' : '')
                }
                aria-label={label}
                aria-haspopup="menu"
                aria-expanded={open}
                aria-description={display(value)}
                title={composer ? label : display(value)}
                disabled={disabled}
                onClick={() => setOpen(!open)}
                onKeyDown={(e) => {
                    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
                        e.preventDefault();
                        setOpen(true);
                    }
                }}
            >
                <span>{display(value)}</span>
                <PickerArrows />
            </button>
            {open && (
                <div
                    className={'picker-menu' + (search ? ' filter-menu' : '')}
                    popover={
                        typeof HTMLElement.prototype.showPopover === 'function'
                            ? 'manual'
                            : undefined
                    }
                    role="menu"
                    aria-label={label}
                    ref={popup}
                    onMouseDown={(e) => {
                        // WebKit can refocus the modal on mouse-down and dismiss the menu
                        // before the option receives its click. Keep focus inside the menu.
                        if (
                            e.button === 0 &&
                            (e.target as Element).closest('button')
                        )
                            e.preventDefault();
                    }}
                    onKeyDown={(e) => {
                        if (e.key === 'Tab') {
                            dismiss();
                            return;
                        }
                        if (e.nativeEvent.isComposing) return;
                        if (
                            e.target instanceof HTMLInputElement &&
                            ['Home', 'End'].includes(e.key)
                        )
                            return;
                        if (
                            ![
                                'Escape',
                                'ArrowDown',
                                'ArrowUp',
                                'Home',
                                'End',
                            ].includes(e.key)
                        )
                            return;
                        e.preventDefault();
                        e.stopPropagation();
                        if (e.key === 'Escape') {
                            dismiss();
                            return;
                        }
                        const buttons = Array.from(
                            e.currentTarget.querySelectorAll('button'),
                        );
                        const index = buttons.indexOf(
                            document.activeElement as HTMLButtonElement,
                        );
                        if (!buttons.length) return;
                        if (index < 0) {
                            (e.key === 'ArrowUp'
                                ? buttons.at(-1)
                                : buttons[0]
                            )?.focus();
                            return;
                        }
                        const next =
                            e.key === 'Home'
                                ? 0
                                : e.key === 'End'
                                  ? buttons.length - 1
                                  : index + (e.key === 'ArrowUp' ? -1 : 1);
                        buttons[
                            (next + buttons.length) % buttons.length
                        ]?.focus();
                    }}
                >
                    {search && (
                        <SearchField
                            label={'Find ' + label.toLowerCase()}
                            placeholder={'Find ' + label.toLowerCase()}
                            value={query}
                            onChange={(e) => {
                                setQuery(e.target.value);
                                setLimit(60);
                                if (popup.current) popup.current.scrollTop = 0;
                            }}
                        />
                    )}
                    {upload && (
                        <button
                            type="button"
                            className="upload-choice"
                            role="menuitem"
                            onClick={() => {
                                dismiss();
                                upload();
                            }}
                        >
                            <Upload />
                            Upload template
                        </button>
                    )}
                    {visible.map((option) => (
                        <button
                            key={option}
                            type="button"
                            role="menuitemradio"
                            aria-checked={value === option}
                            title={display(option)}
                            onClick={() => {
                                dismiss();
                                choose(option);
                            }}
                        >
                            {value === option ? <Check /> : <i />}
                            {display(option)}
                        </button>
                    ))}
                    {search && filtered.length > limit && (
                        <button
                            type="button"
                            role="menuitem"
                            onClick={() => setLimit(limit + 60)}
                        >
                            Show more
                        </button>
                    )}
                    {search && !filtered.length && (
                        <EmptyState>No matches</EmptyState>
                    )}
                </div>
            )}
        </>
    );
    return composer ? control : <FormRow label={label}>{control}</FormRow>;
}
