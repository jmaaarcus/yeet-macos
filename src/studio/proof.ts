import { invoke } from '@tauri-apps/api/core';

import type { Fields } from './document';

export type Proof = {
    root: string;
    files: Fields;
    key: string;
    file: string;
    bytes: string;
    data: Uint8Array;
    syncId: number | null;
    stamp: string | null;
    warnings: string[];
};

export function makeProof(
    root: string,
    files: Fields,
    bytes: string,
    syncId: number | null,
    warnings: string[] = [],
    stamp: string | null = null,
): Proof {
    return {
        root,
        files,
        bytes,
        warnings,
        stamp,
        syncId,
        key: crypto.randomUUID(),
        data: Uint8Array.from(atob(bytes), (c) => c.charCodeAt(0)),
        file: root
            .split('/')
            .pop()!
            .replace(/\.tex$/i, '.pdf'),
    };
}

// The last compiled document is often newer than the PDF on disk.
// Keep a bounded set of recent builds within this open project only.
export class Proofs {
    constructor(private tab?: string) {}
    private recent = new Map<string, Proof>();
    // A PDF can fall out of the byte cache before the user returns to it.
    // Keep the immutable source revision to translate later edits correctly.
    private snapshots = new Map<string, { stamp: string; files: Fields }>();

    private snapshot(proof: Proof) {
        if (!proof.stamp) return;
        this.snapshots.delete(proof.root);
        this.snapshots.set(proof.root, { stamp: proof.stamp, files: proof.files });
        if (this.snapshots.size > 32) this.snapshots.delete(this.snapshots.keys().next().value!);
    }

    // If Compile was invoked from an included chapter, its output is the
    // parent book. An old standalone PDF beside that chapter must not win.
    private compiledFrom = new Map<string, string>();

    remember(proof: Proof, active = proof.root) {
        this.snapshot(proof);
        this.compiledFrom.set(active, proof.root);
        this.recent.delete(proof.root);
        this.recent.set(proof.root, proof);
        let size = 0,
            count = 0;
        for (const p of [...this.recent.values()].reverse()) {
            size += p.data.length;
            count++;
            if (p !== proof && (size > 32_000_000 || count > 3)) this.recent.delete(p.root);
        }
    }

    async open(
        active: string,
        root: string,
        files: Fields,
        current: Proof | null,
    ): Promise<Proof | null> {
        const parentFirst = this.compiledFrom.get(active) === root;
        for (const file of new Set(parentFirst ? [root, active] : [active, root])) {
            if (!/\.tex$/i.test(file)) continue;
            const cached = this.recent.get(file);
            // A preview-only build is newer than anything on disk. Saved
            // builds can be replaced in Finder or from another project tab.
            if (cached && !cached.stamp) return cached;
            const previous = cached ?? (current?.root === file ? current : null);
            const saved = await invoke<[string | null, number | null, string?] | null>('last_pdf', {
                tab: this.tab, root: file, ...(previous?.stamp ? { known: previous.stamp } : {}),
                ...(previous?.syncId ? { knownSyncId: previous.syncId } : {}),
            }).catch(() => undefined);
            // A compile may have completed while WebKit awaited the disk read.
            const newer = this.recent.get(file);
            if (newer && newer !== cached) return newer;
            if (saved === undefined && previous) return previous;
            if (!saved) {
                this.recent.delete(file);
                continue;
            }
            const [bytes, id, stamp] = saved;
            if (bytes === null) {
                if (!previous || !id || previous.syncId === id) return previous;
                const restored = { ...previous, syncId: id };
                if (cached) this.recent.set(file, restored);
                return restored;
            }
            if (cached) this.recent.delete(file);
            const original = this.snapshots.get(file);
            const snapshot = original && original.stamp === stamp ? original.files : files;
            const proof = makeProof(file, snapshot, bytes, id, [], stamp);
            this.snapshot(proof);
            return proof;
        }
        return null;
    }
}
