import { useLayoutEffect, useRef } from 'react';
import { X } from '../studio/Icons';

type Item = { id: string; title: string; path?: string | undefined; dirty: boolean };

export function ProjectStrip({
    items,
    selected,
    disabled,
    activate,
    close,
}: {
    items: Item[];
    selected: string | null;
    disabled: boolean;
    activate: (id: string) => void;
    close: (id: string) => void;
}) {
    const strip = useRef<HTMLDivElement>(null);
    useLayoutEffect(() => {
        strip.current?.querySelector('[aria-selected=true]')?.scrollIntoView?.({
            inline: 'nearest',
            block: 'nearest',
        });
    }, [selected, items.length]);
    if (!selected || !items.length) return null;
    return (
        <div
            ref={strip}
            role="tablist"
            aria-label="Open projects"
            className="project-strip"
            onWheel={(e) => {
                const box = e.currentTarget;
                if (!e.deltaX && Math.abs(e.deltaY) && box.scrollWidth > box.clientWidth)
                    box.scrollLeft += e.deltaY;
            }}
        >
            {items.map(({ id, title, path, dirty }, i) => (
                <div key={id} className="project-tab" data-selected={selected === id}>
                    <button
                        role="tab"
                        aria-selected={selected === id}
                        title={path ?? title}
                        aria-description={dirty ? 'Unsaved changes' : undefined}
                        tabIndex={selected === id ? 0 : -1}
                        disabled={disabled}
                        onClick={() => activate(id)}
                        onKeyDown={(e) => {
                            const index = {
                                ArrowLeft: i - 1,
                                ArrowRight: i + 1,
                                Home: 0,
                                End: items.length - 1,
                            }[e.key];
                            if (index === undefined) return;
                            e.preventDefault();
                            const next = (index + items.length) % items.length;
                            strip.current
                                ?.querySelectorAll<HTMLButtonElement>('[role=tab]')
                                [next]?.focus();
                            activate(items[next]!.id);
                        }}
                    >
                        {dirty && <span className="open-indicator" aria-hidden="true" />}
                        <span className="truncate">{title}</span>
                    </button>
                    <button
                        className="close-project"
                        aria-label={'Close ' + title}
                        disabled={disabled}
                        onClick={() => close(id)}
                    >
                        <X />
                    </button>
                </div>
            ))}
        </div>
    );
}
