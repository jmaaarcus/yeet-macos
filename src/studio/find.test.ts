import { expect, it } from 'vitest';
import { editText, findMatches, replacements } from './find';

it('keeps TeX and dollar signs literal outside regex mode', () => {
    const text = '\\alpha+[x] \\Alpha+[x]';
    const result = findMatches({ text }, '\\alpha+[x]', false, false);
    expect(result.hits.length).toBe(2);
    expect(editText(text, replacements(result.hits, '\\beta{$1}').get('text')!))
        .toBe('\\beta{$1} \\beta{$1}');
});
it('matches zero-width expressions once per code point and expands captures', () => {
    const text = '🐝a';
    const { hits } = findMatches({ text }, '(?=(?<next>.))', true, true);
    expect(hits.map(h => h.start)).toEqual([0, 2]);
    expect(editText(text, replacements(hits, '$<next>').get('text')!)).toBe('🐝🐝aa');
});
