import { useEffect, useRef } from 'react';
import { invoke } from '@tauri-apps/api/core';

import { FormActions, MacSheet } from '../studio/MacSheet';

export type DiskVersion = { file: string; disk: string; revised?: boolean };
export type VersionChoice = 'yeet' | 'disk' | 'cancel';

export function useDiskChanges(
    tab: string | undefined,
    paused: boolean,
    show: (change: DiskVersion) => void,
    refreshTree?: () => Promise<void>,
) {
    const refresh = useRef(refreshTree);
    refresh.current = refreshTree;
    useEffect(() => {
        if (!tab || paused) return;
        let closed = false,
            pending = false;
        async function check() {
            if (
                closed ||
                pending ||
                document.hidden ||
                document.querySelector('dialog[open]')
            )
                return;
            pending = true;
            try {
                const change = await invoke<DiskVersion | {tree: true} | null>('disk_change', { tab });
                if (change && !closed && !document.querySelector('dialog[open]')) {
                    if ('tree' in change) await refresh.current?.();
                    else show(change);
                }
            } catch {
                // A project can be unavailable briefly during an atomic save or a switch.
                // The next check retries. Save verifies every source independently.
            } finally {
                pending = false;
            }
        }
        void check();
        const timer = window.setInterval(check, 1800);
        window.addEventListener('focus', check);
        document.addEventListener('visibilitychange', check);
        return () => {
            closed = true;
            window.clearInterval(timer);
            window.removeEventListener('focus', check);
            document.removeEventListener('visibilitychange', check);
        };
    }, [tab, paused, show]);
}

// Start both snippets at the same edit, even deep inside a wrapped paragraph.
function excerpts(a: string, b: string) {
    let i = 0;
    while (i < a.length && i < b.length && a[i] === b[i]) i++;
    const start = i ? Math.max(0, i - 36, a.lastIndexOf('\n', i - 1) + 1) : 0;
    return [a, b].map((text) => {
        if (!text) return 'Empty file';
        if (start >= text.length) return 'End of file';
        const part = text.slice(start, start + 120);
        return (
            (start && text[start - 1] !== '\n' ? '…' : '') +
            part.replace(/\r/g, '␍').replace(/\n/g, ' ↵ ') +
            (start + part.length < text.length ? '…' : '')
        );
    });
}

export function FileVersions({
    version,
    local,
    busy,
    choose,
}: {
    version: DiskVersion;
    local: string;
    busy: boolean;
    choose: (choice: VersionChoice) => void;
}) {
    const cancel = () => choose('cancel');
    const [app, disk] = excerpts(local, version.disk);
    return (
        <MacSheet
            title={version.revised ? 'File changed again' : 'File changed on disk'}
            className="file-versions"
            close={cancel}
            busy={busy}
        >
            <p>
                <strong>{version.file}</strong> was edited outside Yeet. Which version do you
                want to keep?
            </p>
            <div className="version-pair">
                <section>
                    <strong>In Yeet</strong>
                    <pre>{app}</pre>
                </section>
                <section>
                    <strong>On disk</strong>
                    <pre>{disk}</pre>
                </section>
            </div>
            <p className="version-note">
                Keep Yeet leaves your draft unsaved. Use Disk replaces the text in Yeet
                with the saved version.
            </p>
            <FormActions cancel={cancel} busy={busy}>
                <button disabled={busy} onClick={() => choose('disk')}>
                    Use Disk
                </button>
                <button disabled={busy} className="primary" onClick={() => choose('yeet')}>
                    Keep Yeet
                </button>
            </FormActions>
        </MacSheet>
    );
}
