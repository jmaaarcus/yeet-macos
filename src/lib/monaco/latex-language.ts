import type { languages } from 'monaco-editor';

export const LATEX_LANGUAGE_ID = 'latex';

export const languageConfiguration: languages.LanguageConfiguration = {
    comments: {
        lineComment: '%',
    },
    brackets: [
        ['{', '}'],
        ['[', ']'],
        ['(', ')'],
    ],
    // Yeet owns $ and $$ pairing, including marked text from input methods.
    autoClosingPairs: [
        { open: '{', close: '}' },
        { open: '[', close: ']' },
        { open: '(', close: ')' },
    ],
    surroundingPairs: [
        { open: '{', close: '}' },
        { open: '[', close: ']' },
        { open: '(', close: ')' },
        { open: '$', close: '$' },
    ],
};

export const monarchTokensProvider: languages.IMonarchLanguage = {
    defaultToken: '',
    tokenPostfix: '.latex',

    brackets: [
        { open: '{', close: '}', token: 'delimiter.curly' },
        { open: '[', close: ']', token: 'delimiter.square' },
        { open: '(', close: ')', token: 'delimiter.parenthesis' },
    ],

    tokenizer: {
        root: [
            // Comments
            [/%.*$/, 'comment'],

            // Verbatim environments: body is literal text, not markup
            [
                /\\begin\{(verbatim|lstlisting)\}/,
                { token: 'keyword', next: '@verbatim' },
            ],

            // Display-math environments: body is math (cases/matrix inside still
            // reads as math — good enough, see mathEnv)
            [
                /\\begin\{(equation|align|gather|multline|displaymath|math)\*?\}/,
                { token: 'keyword', next: '@mathEnv' },
            ],

            // Begin/end environments
            [/\\(begin|end)\{/, { token: 'keyword', next: '@environment' }],

            // Preamble + definition commands — the .sty/.cls workhorses
            [
                /\\(documentclass|usepackage|RequirePackage|input|include|includeonly|bibliography|bibliographystyle|newcommand|renewcommand|providecommand|DeclareRobustCommand|newenvironment|renewenvironment|newtheorem|definecolor|colorlet|setlength|setcounter)\b/,
                'keyword.import',
            ],

            // Sectioning: the heading text renders as a text block
            [
                /\\(part|chapter|section|subsection|subsubsection|paragraph|subparagraph)\*?\{/,
                { token: 'keyword.section', next: '@textBlock' },
            ],

            // Cross-references
            [
                /\\(label|ref|eqref|pageref|autoref|cref|Cref|nameref)\b/,
                'keyword.reference',
            ],

            // Text blocks (English / Vietnamese text)
            [
                /\\(text|textbf|textit|texttt|textsf|textrm|textnormal|textup)\{/,
                { token: 'keyword', next: '@textBlock' },
            ],

            // Math regions: delimiters keep keyword.math, the BODY gets string.math
            // (what LaTeX itself treats as math — "costs $5 and $6" highlights
            // between the dollars too, faithfully wrong like the compiler)
            [/\$\$/, { token: 'keyword.math', next: '@mathDollar' }],
            [/\$/, { token: 'keyword.math', next: '@mathDollar' }],
            [/\\[[(]/, { token: 'keyword.math', next: '@mathBracket' }],

            // Commands
            [/\\[a-zA-Z@]+/, 'keyword'],
            [/\\[^a-zA-Z]/, 'keyword'],

            // Numbers
            [/\d+(\.\d+)?/, 'number'],

            // Brackets
            [/[{}]/, 'delimiter.curly'],
            [/[[\]]/, 'delimiter.square'],
            [/[()]/, 'delimiter.parenthesis'],

            // Punctuation
            [/[,;:.]/, 'delimiter.punctuation'],

            // Operators
            [/[=+\-*/^_&|<>!~]/, 'operator'],
        ],

        textBlock: [
            [/[^\\{}]+/, 'string.text'],
            [/\\[a-zA-Z@]+/, 'keyword'],
            [/\\[^a-zA-Z]/, 'keyword'],
            [/\{/, { token: 'delimiter.curly', next: '@textBlock' }],
            [/\}/, { token: 'delimiter.curly', next: '@pop' }],
        ],

        environment: [
            [/[a-zA-Z*]+/, 'string.environment'],
            [/\}/, { token: 'keyword', next: '@pop' }],
        ],

        mathDollar: [
            [/\$\$/, { token: 'keyword.math', next: '@pop' }],
            [/\$/, { token: 'keyword.math', next: '@pop' }],
            [/\\[a-zA-Z@]+/, 'keyword'],
            [/\\./, 'keyword'],
            [/[^$\\]+/, 'string.math'],
            [/./, 'string.math'],
        ],

        mathBracket: [
            [/\\[\])]/, { token: 'keyword.math', next: '@pop' }],
            [/\\[a-zA-Z@]+/, 'keyword'],
            [/\\./, 'keyword'],
            [/[^\\]+/, 'string.math'],
            [/./, 'string.math'],
        ],

        mathEnv: [
            [/\\end\{[^}]*\}/, { token: 'keyword', next: '@pop' }],
            [/\\[a-zA-Z@]+/, 'keyword'],
            [/\\./, 'keyword'],
            [/[^\\]+/, 'string.math'],
            [/./, 'string.math'],
        ],

        verbatim: [
            [/\\end\{[^}]*\}/, { token: 'keyword', next: '@pop' }],
            [/./, 'string.verbatim'],
        ],
    },
};
