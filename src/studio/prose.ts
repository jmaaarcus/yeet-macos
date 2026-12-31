const escapes: Record<string, string> = {
    '\\': '\\textbackslash{}',
    '~': '\\textasciitilde{}',
    '^': '\\textasciicircum{}',
    '\n': '\n\n',
};
export const proseEscape = (s: string) =>
    s.replace(/\r\n?/g, '\n').replace(/[\\{}%&$#_^~\n]/g, (c) => escapes[c] ?? '\\' + c);

export const latexText = (s: string) => proseEscape(s.replace(/[\r\n]/g, ' '));
