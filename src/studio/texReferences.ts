// Keep UTF-16 offsets so every result can jump to its original TeX command.
export function visibleTeX(text: string) {
    return text.replace(
        /\\begin\s*\{(verbatim\*?|lstlisting|minted|comment)\}[\s\S]*?\\end\s*\{\1\}|\\verb\*?([^\w\s])[^\n]*?\2|\\[%\\]|%[^\r\n]*/g,
        (s) => (s === '\\%' || s === '\\\\' ? s : s.replace(/[^\r\n]/g, ' ')),
    );
}
