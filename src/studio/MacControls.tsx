import type { ComponentProps, ReactNode } from 'react';

export function IconButton({
    label,
    className = '',
    ...props
}: ComponentProps<'button'> & { label: string }) {
    return (
        <button
            type="button"
            title={label}
            aria-label={label}
            className={'icon-button ' + className}
            {...props}
        />
    );
}

export function SearchField({ label, ...props }: ComponentProps<'input'> & { label: string }) {
    return (
        <div className="mac-search" role="search">
            <input
                type="text"
                role="searchbox"
                autoComplete="off"
                spellCheck={false}
                aria-label={label}
                {...props}
            />
        </div>
    );
}

export function PanelSearch(props: ComponentProps<typeof SearchField>) {
    return (
        <div className="panel-search">
            <SearchField {...props} />
        </div>
    );
}

export function Notice({ children, error = false }: { children: ReactNode; error?: boolean }) {
    return (
        <div className={'mac-notice' + (error ? ' danger' : '')} role={error ? 'alert' : 'status'}>
            {children}
        </div>
    );
}

export function Loading({ children }: { children: ReactNode }) {
    return (
        <span className="mac-loading" role="status">
            {children}
        </span>
    );
}

export function EmptyState({ children }: { children: ReactNode }) {
    return <p className="mac-empty">{children}</p>;
}
