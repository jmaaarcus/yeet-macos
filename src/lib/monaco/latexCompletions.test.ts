import { describe, expect, it } from 'vitest';
import { argumentCount, CommandHints, environmentBreak } from './latexCompletions';

function source(text: string) {
    const lines = text.split(/\r?\n/);
    return { getLineContent: (n: number) => lines[n - 1]!, getLineCount: () => lines.length };
}
function hint(text: string, hints = new CommandHints()) {
    const doc = source(text);
    const n = doc.getLineCount();
    return hints.at(doc, n, doc.getLineContent(n).length + 1);
}

describe('LaTeX command suggestions', () => {
    it('only matches case-sensitive command prefixes and keeps complete commands intact', () => {
        expect(hint('Viết công thức $\\fra')?.matches).toEqual(['frac']);
        expect(hint('\\be')?.matches?.[0]).toBe('begin');
        expect(hint('\\Ga')?.matches).toEqual(['Gamma']);
        expect(hint('\\in')).toMatchObject({ exact: true, matches: expect.arrayContaining(['int']) });
        expect(hint('\\frac')).toBeUndefined();
        expect(hint('fra')).toBeUndefined();
        expect(hint('\\\\fra')).toBeUndefined();
        expect(hint('\\\\\\fra')?.matches).toEqual(['frac']);
        expect(new CommandHints().at(source('\\fraction'), 1, 5)).toBeUndefined();
    });

    it('offers names only inside begin and respects LaTeX case and starred variants', () => {
        expect(hint('\\begin{')).toMatchObject({
            kind: 'environment',
            matches: expect.arrayContaining(['equation', 'pmatrix', 'align*', 'tikzpicture']),
        });
        expect(hint('\\begin{pm')?.matches).toEqual(['pmatrix']);
        expect(hint('\\begin{eq')?.matches).toEqual(['equation', 'equation*']);
        expect(hint('\\begin{B')?.matches).toEqual(['Bmatrix']);
        expect(hint('\\begin{custom')?.matches).toBeUndefined();
        for (const text of ['\\end{eq', '\\begin{eq}', '\\\\begin{eq', '% \\begin{eq',
            '\\verb|\\begin{eq', '\\begin{verbatim}\n\\begin{eq', 'pmat']) {
            expect(hint(text)).toBeUndefined();
        }
    });

    it('only expands unambiguous typed commands with no existing arguments', () => {
        const at = (text: string) => new CommandHints().at(source(text), 1, text.length + 1, true);
        expect(at('\\dfrac')?.kind).toBe('arguments');
        expect(at('\\text')?.kind).toBe('command');
        for (const text of ['% \\dfrac', '\\newcommand{\\dfrac', '\\\\dfrac', '\\alpha']) {
            expect(at(text)).toBeUndefined();
        }
        expect(argumentCount('dfrac', '')).toBe(2);
        expect(argumentCount('sqrt', '')).toBe(1);
        expect(argumentCount('alpha', '')).toBe(0);
        expect(argumentCount('frac', ' {one}{two}')).toBe(0);
        expect(argumentCount('sqrt', '[3]{x}')).toBe(0);
    });

    it('respects escaped percent signs, comments and literal regions, including after edits', () => {
        expect(hint('% \\fra')).toBeUndefined();
        expect(hint('\\% \\fra')?.matches).toEqual(['frac']);
        expect(hint('\\verb|\\fra')).toBeUndefined();
        expect(hint('\\verb|%| \\fra')?.matches).toEqual(['frac']);
        const hints = new CommandHints();
        expect(hint('\\begin{minted}{tex}\n\\fra', hints)).toBeUndefined();
        expect(hint('\\begin{minted}{tex}\n\\end{minted}\n\\fra', hints)?.matches).toEqual(['frac']);
        hints.invalidate(1);
        expect(hint('normal\n\\fra', hints)?.matches).toEqual(['frac']);
    });
});

// The vertical bar represents the insertion point before and after Return.
function enter(text: string, indent = '  ', eol = '\n') {
    const at = text.indexOf('|');
    const line = text.slice(0, at).split('\n').length;
    const column = at - text.lastIndexOf('\n', at);
    const doc = source(text.replace('|', ''));
    const change = environmentBreak(doc, line, column, indent, eol);
    if (!change) return;
    const offset = at - column;
    const next = text.replace('|', '');
    const start = offset + change.from;
    const result = next.slice(0, start) + change.insert + next.slice(offset + change.to);
    const caret = start + eol.length + change.cursor - 1;
    return result.slice(0, caret) + '|' + result.slice(caret);
}

describe('Return after an environment opener', () => {
    it('handles both sides of the paired brace, starred names and custom names', () => {
        const wanted = '  \\begin{align*}\n    |\n  \\end{align*}';
        expect(enter('  \\begin{align*}|')).toBe(wanted);
        expect(enter('  \\begin{align*|}')).toBe(wanted);
        expect(enter('\\begin{custom-2}|')).toBe('\\begin{custom-2}\n  |\n\\end{custom-2}');
    });
    it('preserves options, arguments, tabs and CRLF', () => {
        expect(enter('\t\\begin{minipage}[t]{.8\\linewidth}|', '\t', '\r\n'))
            .toBe('\t\\begin{minipage}[t]{.8\\linewidth}\r\n\t\t|\r\n\t\\end{minipage}');
        expect(enter('\\begin{tikzpicture}[scale=2|]'))
            .toBe('\\begin{tikzpicture}[scale=2]\n  |\n\\end{tikzpicture}');
    });
    it('reuses existing closers, including inline and nested pairs', () => {
        expect(enter('  \\begin{a}|  \\end{a}')).toBe('  \\begin{a}\n    |\n  \\end{a}');
        expect(enter('\\begin{a}|\nBody\n\\end{a}')).toBe('\\begin{a}\n  |\nBody\n\\end{a}');
        expect(enter('\\begin{a}|\n\\begin{a}\\end{a}'))
            .toBe('\\begin{a}\n  |\n\\end{a}\n\\begin{a}\\end{a}');
        expect(enter('\\begin{a}\n  \\begin{a}|\n\\end{a}'))
            .toBe('\\begin{a}\n  \\begin{a}\n    |\n  \\end{a}\n\\end{a}');
        expect(enter('\\begin{a}\n  \\begin{a}|\n  \\end{a}\n\\end{a}'))
            .toBe('\\begin{a}\n  \\begin{a}\n    |\n  \\end{a}\n\\end{a}');
    });
    it('ignores comments, literal code and escaped commands when pairing', () => {
        expect(enter('\\begin{X}|\n% \\end{X}\n\\begin{verbatim}\n\\end{X}\n\\end{verbatim}'))
            .toContain('\n  |\n\\end{X}\n%');
        expect(enter('\\begin{verbatim}|')).toBe('\\begin{verbatim}\n  |\n\\end{verbatim}');
        for (const line of ['text|', '\\begin{}|', '\\begin{a}|body', '\\\\begin{a}|',
            '% \\begin{a}|', '\\begin{lstlisting}\n\\begin{a}|', '\\verb+\\begin{a}|']) {
            expect(enter(line)).toBeUndefined();
        }
    });
});

it('updates project command names and required argument counts without treating example code as definitions', () => {
    const files: Record<string, string> = {
        'main.tex': '\\newcommand{\\myNorm}[2]{#1+#2}\n% \\newcommand{\\myNote}{No}',
        'macro.sty': '\\providecommand*{\\myName}[2][x]{#1#2}\n\\DeclareMathOperator{\\myOp}{Op}',
        'example.tex': '\\begin{verbatim}\n\\newcommand{\\myNotReal}{}\n\\end{verbatim}',
    };
    const hints = new CommandHints(() => files);
    expect(hint('\\myN', hints)?.matches).toEqual(['myNorm', 'myName']);
    expect(hints.arguments('myNorm', '')).toBe(2);
    expect(hints.arguments('myName', '')).toBe(1);
    expect(hints.arguments('myNorm', '{x}{y}')).toBe(0);
    expect(hint('\\myO', hints)?.matches).toEqual(['myOp']);
    files['main.tex'] = '\\newcommand{\\myOther}[3]{}';
    delete files['macro.sty'];
    expect(hint('\\my', hints)?.matches).toEqual(['myOther']);
    expect(hints.arguments('myOther', '')).toBe(3);
});
