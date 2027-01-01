import { diffArrays, diffChars } from 'diff';

import type { TextClick } from './pdfPosition';

// Most clicks only need the line diff. Within a changed paragraph, map
// UTF-16 offsets (Monaco's columns) through the surviving text, even if the
// author split or joined lines. Bound work on an entirely rewritten file.
const budget = { maxEditLength: 1024, timeout: 25 };

function changedPoint(from: string[], to: string[], row: number, column: number) {
    const a = from.join('\n'), b = to.join('\n');
    const start = from.slice(0, row).reduce((n, s) => n + s.length + 1, 0);
    const end = start + from[row]!.length;
    const at = Math.min(start + column - 1, end);
    const changes = diffChars(a, b, budget);
    if (!changes) return null;
    let left = 0, right = 0, distance = Infinity, mapped = 0, common = 0;
    for (const { added, removed, value } of changes) {
        const n = value.length;
        if (!added && !removed) {
            const lo = Math.max(start, left), hi = Math.min(end, left + n);
            if (hi > lo) {
                common += a.slice(lo, hi).trim().length;
                const near = Math.min(hi, Math.max(lo, at));
                if (Math.abs(near - at) <= distance) {
                    distance = Math.abs(near - at);
                    mapped = right + near - left;
                }
            }
        }
        if (!added) left += n;
        if (!removed) right += n;
    }
    // A fully deleted row has no destination. Don't jump into unrelated text.
    if (common < Math.min(4, Math.max(1, Math.ceil(from[row]!.trim().length / 2)))) return null;
    const prefix = b.slice(0, mapped);
    return { line: prefix.split('\n').length, column: mapped - prefix.lastIndexOf('\n') };
}

/** Both directions compare the live source with the exact successful build. */
export function mapTexPosition(from: string, to: string, point: TextClick): TextClick | null {
    if (from === to) return point;
    const a = from.split('\n'), b = to.split('\n');
    const row = point.line - 1;
    const text = a[row];
    if (text === undefined) return null;
    // Also handle a paragraph moved outside its original neighbourhood.
    const found = b.indexOf(text);
    if (found >= 0 && b.lastIndexOf(text) === found && a.indexOf(text) === a.lastIndexOf(text))
        return { line: found + 1, column: point.column };
    const changes = diffArrays(a, b, budget);
    if (!changes) return null;
    let left = 0, right = 0;
    for (const [i, part] of changes.entries()) {
        if (!part.added && left + part.count > row) {
            if (!part.removed) return { line: right + row - left + 1, column: point.column };
            const after = changes[i + 1];
            if (!after?.added) return null;
            const mapped = changedPoint(part.value, after.value, row - left, point.column);
            return mapped && { line: right + mapped.line, column: mapped.column };
        }
        if (!part.added) left += part.count;
        if (!part.removed) right += part.count;
    }
    return null;
}
