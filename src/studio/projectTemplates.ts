import { fresh, newEssay, templates, type Manuscript } from './document';
import { latexText } from './prose';

export const types = ['Essay', 'Thesis', 'Exercise'] as const;
export type ProjectType = (typeof types)[number];
export const topics = [
    'General',
    'Maths',
    'Computer Science',
    'Engineering',
    'Physics',
    'Life Sciences',
    'Social Sciences',
    'Humanities',
] as const;
export type Topic = (typeof topics)[number];

type Format = {
    label: string;
    type: ProjectType;
    priority?: Partial<Record<Topic, number>>;
    build: (name: string, topic: Topic) => Manuscript;
};

const sections = (titles: string[], level = 'section') =>
    titles.map((t) => '\\' + level + '{' + latexText(t) + '}\n\n').join('\n');

const tex = String.raw;
const maths = tex`\usepackage{amsmath,amssymb,amsthm}
\newtheorem{theorem}{Theorem}
\newtheorem{lemma}[theorem]{Lemma}`;
const research = templates['Research paper']!;
const proof = templates.Mathematics!;
const abstract = tex`\begin{abstract}
% Summarize the question, approach and main result.
\end{abstract}`;
const front = tex`\maketitle`;

type Layout = {
    cls: string;
    packages?: string;
    author?: string;
    start?: string;
    body: string;
    bibliography?: string;
    pdfLatex?: boolean;
    titleInBody?: boolean;
};

export function scaffold(name: string, layout: Layout) {
    const doc = fresh(name, 'Blank');
    const unicode = /[^\x20-\x7e]/.test(name);
    const pdf = layout.pdfLatex && (!unicode || /{(?:IEEEtran|acmart)}/.test(layout.cls));
    const title = '\\title{' + latexText(name) + '}';
    const begin = '\\begin{document}';
    doc.engine = pdf ? 'pdflatex' : 'xelatex';
    doc.files[doc.root] = [
        '\\documentclass' + layout.cls,
        pdf ? '\\usepackage[utf8]{inputenc}' : '\\usepackage{fontspec}',
        pdf && unicode && layout.cls.endsWith('{acmart}')
            ? '\\usepackage[nomath]{lmodern}'
            : undefined,
        pdf && unicode ? '\\usepackage[T5]{fontenc}' : undefined,
        layout.packages,
        layout.titleInBody ? begin : undefined,
        title,
        layout.author ?? '\\author{}\n\\date{}',
        layout.titleInBody ? undefined : begin,
        layout.start ?? front,
        '',
        layout.body,
        '',
        layout.bibliography ?? '\\bibliographystyle{plain}\n\\bibliography{references}',
        '\\end{document}',
        '',
    ]
        .filter((line) => line !== undefined)
        .join('\n');
    return doc;
}

const science: Partial<Record<Topic, number>> = {
    Maths: 10,
    Physics: 8,
    'Computer Science': 8,
    Engineering: 6,
};
function ieee(mode: 'conference' | 'journal') {
    return (name: string) =>
        scaffold(name, {
            cls: '[' + mode + ']{IEEEtran}',
            pdfLatex: true,
            packages: tex`\usepackage{amsmath,amssymb,graphicx}`,
            start:
                front +
                '\n' +
                abstract +
                '\n\\begin{IEEEkeywords}\n% Keywords\n\\end{IEEEkeywords}',
            body: sections(research),
            bibliography: tex`\bibliographystyle{IEEEtran}
% Uncomment after adding your first citation.
% \bibliography{references}`,
        });
}
function thesis(cls: string, titles: string[], packages = '') {
    return (name: string) =>
        scaffold(name, {
            cls,
            packages: [maths, '\\usepackage{graphicx}', packages].join('\n'),
            start: front + '\n\\chapter*{Abstract}\n\n\\tableofcontents',
            body: sections(titles, 'chapter') + '\n\\appendix\n% \\chapter{Supporting material}',
        });
}
function exercise(body: string, exam = false) {
    return (name: string) =>
        scaffold(name, {
            cls: exam ? '[11pt,addpoints]{exam}' : '[11pt]{article}',
            packages: maths + '\n\\usepackage[margin=1in]{geometry}',
            body,
        });
}

const formats: Format[] = [
    { type: 'Essay', label: 'Blank essay', build: (name) => newEssay(name) },
    {
        type: 'Essay',
        label: 'Essay outline',
        priority: { Humanities: 10 },
        build: (name) => newEssay(name, true),
    },
    {
        type: 'Essay',
        label: 'Research paper',
        priority: { 'Life Sciences': 10, 'Social Sciences': 7 },
        build: (name) => fresh(name, 'Research paper'),
    },
    {
        type: 'Essay',
        label: 'arXiv preprint',
        priority: science,
        build: (name, topic) =>
            scaffold(name, {
                cls: '[11pt]{article}',
                pdfLatex: true,
                packages: maths + '\n\\usepackage{graphicx,hyperref}',
                start: front + '\n' + abstract,
                body: sections(topic === 'Maths' ? proof : research),
            }),
    },
    {
        type: 'Essay',
        label: 'AMS article',
        priority: { Maths: 9 },
        build: (name) =>
            scaffold(name, {
                cls: '[11pt]{amsart}',
                packages: tex`\usepackage{amssymb}
\newtheorem{theorem}{Theorem}[section]`,
                start: abstract + '\n' + front,
                body: sections(proof),
                pdfLatex: true,
                bibliography: tex`\bibliographystyle{amsplain}
\bibliography{references}`,
            }),
    },
    {
        type: 'Essay',
        label: 'IEEE conference',
        priority: { Engineering: 10, 'Computer Science': 9 },
        build: ieee('conference'),
    },
    {
        type: 'Essay',
        label: 'IEEE journal',
        priority: { Engineering: 9, 'Computer Science': 7 },
        build: ieee('journal'),
    },
    {
        type: 'Essay',
        label: 'ACM manuscript',
        priority: { 'Computer Science': 10 },
        build: (name) =>
            scaffold(name, {
                cls: '[manuscript,review,anonymous]{acmart}',
                pdfLatex: true,
                author: tex`\author{Anonymous}
\setcopyright{none}
\settopmatter{printacmref=false}`,
                start: abstract + '\n' + front,
                body: sections(research),
                bibliography: tex`\bibliographystyle{ACM-Reference-Format}
\bibliography{references}`,
            }),
    },
    {
        type: 'Essay',
        label: 'APS · REVTeX',
        priority: { Physics: 10 },
        build: (name) =>
            scaffold(name, {
                cls: '[aps,preprint,amsmath,amssymb]{revtex4-2}',
                pdfLatex: true,
                titleInBody: true,
                start: abstract + '\n' + front,
                body: sections(['Introduction', 'Theory', 'Results', 'Discussion']),
                bibliography: tex`% \bibliography{references}`,
            }),
    },
    {
        type: 'Essay',
        label: 'APA 7 student paper',
        priority: { 'Social Sciences': 10, 'Life Sciences': 7 },
        build: (name) =>
            scaffold(name, {
                cls: '[stu,12pt]{apa7}',
                pdfLatex: true,
                author: tex`\author{Student name}
\affiliation{University}
\course{Course}
\professor{Instructor}
\duedate{\today}`,
                body: sections(['Method', 'Results', 'Discussion']),
                bibliography: tex`% \bibliographystyle{apacite}
% \bibliography{references}`,
            }),
    },
    {
        type: 'Essay',
        label: 'Mathematics',
        priority: { Maths: 8 },
        build: (name) => fresh(name, 'Mathematics'),
    },
    {
        type: 'Essay',
        label: 'Blank LaTeX document',
        build: (name) => fresh(name, 'Blank'),
    },

    {
        type: 'Thesis',
        label: 'Standard thesis',
        priority: { Humanities: 9 },
        build: thesis(
            '[12pt,a4paper]{report}',
            [
                'Introduction',
                'Literature review',
                'Methodology',
                'Results',
                'Discussion',
                'Conclusion',
            ],
            '\\usepackage[margin=1in]{geometry}',
        ),
    },
    {
        type: 'Thesis',
        label: 'Mathematics thesis',
        priority: { Maths: 10 },
        build: thesis('[12pt,oneside]{book}', [
            'Introduction',
            'Preliminaries',
            'Main results',
            'Proofs',
            'Conclusion',
        ]),
    },
    {
        type: 'Thesis',
        label: 'KOMA-Script thesis',
        priority: { Engineering: 10, 'Computer Science': 10, Physics: 10 },
        build: thesis('[12pt,a4paper,headings=normal]{scrreprt}', [
            'Introduction',
            'Background',
            'Design',
            'Evaluation',
            'Conclusion',
        ]),
    },
    {
        type: 'Thesis',
        label: 'Empirical thesis',
        priority: { 'Social Sciences': 10, 'Life Sciences': 10 },
        build: thesis(
            '[12pt,oneside]{report}',
            [
                'Introduction',
                'Research questions',
                'Methods',
                'Results',
                'Discussion',
                'Limitations',
                'Conclusion',
            ],
            '\\usepackage{setspace}\n\\onehalfspacing',
        ),
    },

    {
        type: 'Exercise',
        label: 'Problem set',
        build: exercise(tex`\begin{enumerate}
\item Problem statement.

\item Problem statement.
\end{enumerate}`),
    },
    {
        type: 'Exercise',
        label: 'Proof exercises',
        priority: { Maths: 10 },
        build: exercise(tex`\section*{Problem 1}

\begin{proof}
% Write the proof here.
\end{proof}`),
    },
    {
        type: 'Exercise',
        label: 'Exam with points',
        priority: {
            Engineering: 9,
            'Computer Science': 9,
            Maths: 7,
            Physics: 9,
        },
        build: exercise(
            tex`% \printanswers
\begin{questions}
\question[5] First question.
\begin{solution}[4cm]
% Solution
\end{solution}
\question[5] Second question.
\end{questions}`,
            true,
        ),
    },
    {
        type: 'Exercise',
        label: 'Short answers',
        priority: { Humanities: 9, 'Social Sciences': 9, 'Life Sciences': 9 },
        build: exercise(
            tex`\begin{questions}
\question Explain the main idea.
\fillwithlines{4cm}
\question Give an example.
\fillwithlines{4cm}
\end{questions}`,
            true,
        ),
    },
];

export function rankedTemplates(type: ProjectType, topic: Topic) {
    return formats
        .filter((f) => f.type === type)
        .sort((a, b) => (b.priority?.[topic] ?? 0) - (a.priority?.[topic] ?? 0));
}

export function projectFrom(format: Format, name: string, topic: Topic) {
    return { ...format.build(name, topic), kind: format.type, topic };
}
