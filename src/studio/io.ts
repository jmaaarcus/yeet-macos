import { binary } from '../../local/tex-root.mjs';
export const from64 = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
export function b64(bytes: Uint8Array) {
    let s = '';
    for (let i = 0; i < bytes.length; i += 16384)
        s += String.fromCharCode(...bytes.subarray(i, i + 16384));
    return btoa(s);
}
export { binary };
