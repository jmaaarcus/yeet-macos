export type TextEdit = { start: number; end: number; value: string };
export type Hit = { file: string; start: number; end: number; match?: RegExpMatchArray };
export const maxHits = 100_000;

export function findMatches(
    files: Record<string, string>,
    query: string,
    exact: boolean,
    regex: boolean,
) {
    const hits: Hit[] = [];
    if (!query) return { hits, invalid: false };
    let pattern: RegExp;
    try {
        const source = regex ? query : query.replace(/[.*+?^$()|[\]\\]/g, '\\$&');
        pattern = new RegExp(source, exact ? 'gmu' : 'gimu');
    } catch {
        return { hits, invalid: true };
    }
    for (const [file, text] of Object.entries(files)) {
        // matchAll advances by a full code point after a zero-width match.
        for (const match of text.matchAll(pattern)) {
            const hit: Hit = { file, start: match.index, end: match.index + match[0].length };
            if (regex) hit.match = match;
            hits.push(hit);
            if (hits.length > maxHits) return { hits, invalid: false };
        }
    }
    return { hits, invalid: false };
}

function expand(match: RegExpMatchArray, template: string) {
    // Only expand capture references in regex mode. Keep TeX backslashes intact.
    return template.replace(/\$(\$|&|\d{1,2}|<[^>]+>)/g, (token, id: string) => {
        if (id === '$') return '$';
        if (id === '&') return match[0];
        if (id.startsWith('<')) return match.groups ? match.groups[id.slice(1, -1)] ?? '' : token;
        const n = Number(id);
        if (n > 0 && n < match.length) return match[n] ?? '';
        if (n >= 10 && Math.floor(n / 10) < match.length)
            return (match[Math.floor(n / 10)] ?? '') + id[1];
        return token;
    });
}

export function replacements(targets: Hit[], sub: string) {
    const patches = new Map<string, TextEdit[]>();
    for (const { file, start, end, match } of targets) {
        const edits = patches.get(file) ?? [];
        edits.push({ start, end, value: match ? expand(match, sub) : sub });
        patches.set(file, edits);
    }
    return patches;
}

export function editText(text: string, edits: TextEdit[]) {
    const parts: string[] = [];
    let offset = 0;
    for (const { start, end, value } of edits) {
        parts.push(text.slice(offset, start), value);
        offset = end;
    }
    parts.push(text.slice(offset));
    return parts.join('');
}
