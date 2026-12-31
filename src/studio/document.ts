import { detectMain, linkedInputs } from '../../local/tex-root.mjs';
import { latexText } from './prose';
import { visibleTeX } from './texReferences';

export type Fields = Record<string, string>;
export type Manuscript = {
    managed?: boolean;
    prose?: boolean;
    title: string;
    kind: string;
    topic?: string;
    root: string;
    active: string;
    files: Fields;
    folders?: string[];
    engine: string;
};
export type Span = { file: string; from: number; to: number };
export const templates: Record<string, string[]> = {
    Essay: ['Introduction', 'Argument', 'Counterargument', 'Conclusion'],
    'Research paper': [
        'Introduction',
        'Related work',
        'Methods',
        'Results',
        'Discussion',
        'Conclusion',
    ],
    Mathematics: ['Introduction', 'Preliminaries', 'Main result', 'Proof', 'Discussion'],
    Blank: [],
};
export function newEssay(title: string, scaffold = false) {
    const doc = fresh(title, scaffold ? 'Essay' : 'Blank');
    doc.kind = 'Essay';
    doc.prose = true;
    doc.files[doc.root] = doc.files[doc.root]!.replace('\\maketitle\n', '\\maketitle\n\n');
    return doc;
}
export function fresh(title: string, kind = 'Essay'): Manuscript {
    const safe = latexText(title);
    const tex = [
        '\\documentclass[11pt]{article}',
        '\\usepackage{fontspec}',
        '\\usepackage{amsmath,amssymb,amsthm}',
        '\\usepackage{graphicx}',
        '\\usepackage[margin=1in]{geometry}',
        kind === 'Mathematics' ? '\\newtheorem{theorem}{Theorem}' : '',
        '\\title{' + safe + '}',
        '\\author{}',
        '\\date{}',
        '\\begin{document}',
        '\\maketitle',
        '',
        ...(templates[kind] || []).flatMap((h) => ['\\section{' + h + '}', '', '']),
        '\\bibliographystyle{plain}',
        '\\bibliography{references}',
        '\\end{document}',
        '',
    ].join('\n');
    return {
        managed: true,
        title,
        kind,
        root: 'main.tex',
        active: 'main.tex',
        files: { 'main.tex': tex, 'references.bib': '' },
        engine: 'xelatex',
    };
}
export function findMain(files: Fields, active: string, folder = '') {
    return detectMain(files, folder, active) as string;
}
const headingLevels = ['part', 'chapter', 'section', 'subsection', 'subsubsection'];
function fileHeadings(file: string, text: string) {
    const lines = [
        ...text.matchAll(
            /^[ \t]*\\(part|chapter|section|subsection|subsubsection)\*?(?:\[[^\]\n]*\])?\{([^{}\n]*)\}/gm,
        ),
    ];
    const seen = new Map<string, number>();
    return lines.map((m, i) => {
        const name = m[2]!;
        const occurrence = seen.get(name) || 0;
        seen.set(name, occurrence + 1);
        const from = m.index!;
        let end = lines[i + 1]?.index;
        if (end === undefined) {
            const stop = text
                .slice(from)
                .search(/^\\(?:end\{document\}|bibliography|bibliographystyle|printbibliography)/m);
            end = stop < 0 ? text.length : from + stop;
        }
        return {
            file,
            from,
            to: from + m[0].length,
            end,
            level: headingLevels.indexOf(m[1]!),
            name,
            key: file + '|' + name + '|' + occurrence,
        };
    });
}

export function sectionList({ files, root }: Pick<Manuscript, 'files' | 'root'>) {
    const visited = new Set<string>();
    const result: ReturnType<typeof fileHeadings> = [];
    function walk(file: string) {
        if (visited.has(file) || visited.size >= 600 || !Object.hasOwn(files, file)) return;
        visited.add(file);
        const text = visibleTeX(files[file]!);
        const headings = fileHeadings(file, text);
        let i = 0;
        // Insert each file where it is referenced, keeping source ranges local to that file.
        for (const input of linkedInputs(files, root, file, text)) {
            while (i < headings.length && headings[i]!.from < input.from)
                result.push(headings[i++]!);
            walk(input.file);
        }
        for (; i < headings.length; i++) result.push(headings[i]!);
    }
    walk(root);
    return result;
}
export function countWords(text: string) {
    const body = text.split('\\begin{document}').at(-1)!.split('\\end{document}')[0]!;
    return (
        body
            .replace(/(^|[^\\])%.*/gm, '$1')
            .replace(/\\begin\{(equation\*?|align\*?|thebibliography)\}[\s\S]*?\\end\{\1\}/g, ' ')
            .replace(/\\\[[\s\S]*?\\\]|\\\([\s\S]*?\\\)|\$\$[\s\S]*?\$\$|\$[^$\n]*\$/g, ' ')
            .replace(
                /\\(?:\w*cite\w*|bibliography\w*|label|[a-z]*ref|input|include|includegraphics|begin|end|addbibresource)\*?(?:\[[^\]]*\])*\{[^}]*\}|\\[a-zA-Z]+/g,
                ' ',
            )
            .match(/[\p{L}\p{M}\p{N}]+(?:['’-][\p{L}\p{M}\p{N}]+)*/gu) || []
    ).length;
}
