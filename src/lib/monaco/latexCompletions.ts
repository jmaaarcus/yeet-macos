const extraArguments = (
    'overrightarrow overleftarrow overleftrightarrow underrightarrow underleftarrow underleftrightarrow ' +
    'overgroup undergroup overbracket underbracket overparen underparen ' +
    'mathop mathbin mathrel mathord mathopen mathclose mathpunct mathinner ' +
    'mathnormal mathbfit mathbbm mathds mathring widecheck dddot ddddot cancel bcancel xcancel ' +
    'xrightarrow xleftarrow xRightarrow xLeftarrow xleftrightarrow xLeftrightarrow xmapsto ' +
    'smash pmod pod subfloat intertext shortintertext'
).split(' ');

// Keep the order within each prefix predictable. Common commands come first.
const commands = new Set((
    'begin end frac sqrt text textbf textit mathbb mathcal mathbf section subsection alpha ' +
    'documentclass usepackage input include includeonly RequirePackage PassOptionsToPackage ' +
    'newcommand renewcommand providecommand DeclareRobustCommand DeclareMathOperator ' +
    'newenvironment renewenvironment newtheorem theoremstyle def let newcounter setcounter ' +
    'addtocounter stepcounter refstepcounter newlength setlength addtolength newpage clearpage ' +
    'cleardoublepage pagebreak linebreak newline maketitle title author date today thanks ' +
    'part chapter subsubsection paragraph subparagraph tableofcontents listoffigures listoftables ' +
    'addcontentsline appendix frontmatter mainmatter backmatter pagestyle thispagestyle ' +
    'pagenumbering thepage footnote footnotemark footnotetext marginpar item label ref eqref ' +
    'pageref autoref nameref cref Cref cite citep citet parencite textcite autocite nocite ' +
    'bibliography bibliographystyle addbibresource printbibliography url href hyperref ' +
    'emph underline texttt textrm textsf textsc textsl textnormal textup textsuperscript ' +
    'textsubscript normalfont bfseries itshape ttfamily sffamily rmfamily scshape ' +
    'centering raggedright raggedleft par indent noindent smallskip medskip bigskip vspace ' +
    'hspace hfill vfill quad qquad enspace phantom hphantom vphantom rule mbox makebox fbox ' +
    'tiny scriptsize footnotesize small normalsize large Large LARGE huge Huge fontsize selectfont ' +
    'color textcolor colorbox definecolor colorlet pagecolor geometry setstretch ' +
    'includegraphics graphicspath caption captionof subcaption linewidth textwidth textheight ' +
    'columnwidth baselineskip parindent parskip arraystretch resizebox scalebox rotatebox ' +
    'hline cline toprule midrule bottomrule cmidrule multicolumn multirow tabularnewline ' +
    'dfrac tfrac cfrac binom dbinom tbinom left right middle big Big bigg Bigg bigl bigr Bigl Bigr ' +
    'mathrm mathit mathsf mathtt mathfrak mathscr boldsymbol bm operatorname ensuremath ' +
    'displaystyle textstyle scriptstyle scriptscriptstyle limits nolimits substack overset ' +
    'underset overline overbrace underbrace widehat widetilde hat bar tilde vec dot ' +
    'ddot acute grave check breve boxed tag notag nonumber allowdisplaybreaks ' +
    'sum prod coprod int iint iiint oint lim limsup liminf sup inf min max arg det dim ker gcd ' +
    'log ln exp sin cos tan cot sec csc arcsin arccos arctan sinh cosh tanh Pr mod bmod ' +
    'beta gamma delta epsilon varepsilon zeta eta theta vartheta iota kappa lambda mu ' +
    'nu xi pi varpi rho varrho sigma varsigma tau upsilon phi varphi chi psi omega ' +
    'Gamma Delta Theta Lambda Xi Pi Sigma Upsilon Phi Psi Omega ' +
    'infty partial nabla ell hbar forall exists nexists neg land lor implies iff therefore ' +
    'because in notin ni subset subseteq supset supseteq subsetneq supsetneq emptyset varnothing ' +
    'cup cap bigcup bigcap setminus complement times div cdot pm mp ast star circ bullet ' +
    'oplus otimes bigoplus bigotimes wedge vee angle triangle perp parallel mid vert Vert ' +
    'lvert rvert lVert rVert langle rangle lceil rceil lfloor rfloor lbrace rbrace ' +
    'leq geq neq le ge ne leqslant geqslant ll gg approx sim simeq equiv cong propto ' +
    'to mapsto gets rightarrow leftarrow leftrightarrow Rightarrow Leftarrow Leftrightarrow ' +
    'longrightarrow longleftarrow Longrightarrow Longleftrightarrow ' +
    'uparrow downarrow dots cdots ldots vdots ddots ' +
    'tikz tikzset usetikzlibrary draw node path coordinate fill filldraw foreach clip shade ' +
    'pgfplotsset addplot addlegendentry lstset lstinputlisting ' +
    'stackrel cancelto accentset mathchoice splitfrac splitdfrac ' +
    'lbrack rbrack lgroup rgroup bigm Bigm biggm Biggm bigcap bigcup bigvee bigwedge ' +
    'bigoplus bigodot bigotimes biguplus bigsqcup varliminf varlimsup injlim projlim iiiint idotsint oiint oiiint ' +
    'coth arccot deg hom approxeq asymp doteq triangleq lesssim gtrsim lessapprox gtrapprox ' +
    'leqq geqq nleq ngeq prec succ preceq succeq subsetneqq supsetneqq nsubseteq nsupseteq ' +
    'subseteqq supseteqq sqsubseteq sqsupseteq sqcup sqcap smallsetminus multimap colon coloneqq ' +
    'eqqcolon coloneq eqcolon triangleleft triangleright longmapsto hookrightarrow hookleftarrow ' +
    'leadsto rightsquigarrow rightleftharpoons leftrightharpoons rightharpoonup rightharpoondown ' +
    'updownarrow Uparrow Downarrow Updownarrow impliedby models vdash dashv ominus odot oslash ' +
    'circledast diamond square Box measuredangle sphericalangle bigtriangleup bigtriangledown nparallel ' +
    'degree prime backslash top bot dotsb dotsc dotsm dotsi aleph beth hslash imath jmath wp Re Im ' +
    'varkappa digamma qed qedhere displaybreak allowbreak newtheoremstyle subcaption subref ' +
    'citeauthor citeyear DeclarePairedDelimiter NewDocumentCommand RenewDocumentCommand'
).split(' ').concat(extraArguments));

const environmentNames = (
    'equation align pmatrix bmatrix matrix cases equation* align* aligned split gather gather* ' +
    'multline multline* alignat alignat* alignedat gathered flalign flalign* subequations ' +
    'Bmatrix vmatrix Vmatrix smallmatrix array math displaymath ' +
    'itemize enumerate description document abstract figure figure* table table* tabular tabular* ' +
    'tabularx longtable minipage subfigure subtable center flushleft flushright quote quotation ' +
    'theorem proof lemma proposition corollary definition example remark problem exercise solution ' +
    'tikzpicture scope axis picture verbatim verbatim* Verbatim lstlisting minted comment ' +
    'frame block columns column algorithm algorithmic thebibliography'
).split(' ');

// Only add mandatory arguments. Ambiguous prefixes (e.g. \text in \textbf)
// can still be chosen from the menu without interrupting a longer command.
const singleArgument = new Set((
    'begin end sqrt boxed text textbf textit texttt textrm textsf textsc textsl textnormal ' +
    'textup textsuperscript textsubscript emph underline mathbb mathbf mathcal mathrm mathit ' +
    'mathsf mathtt mathfrak mathscr boldsymbol bm operatorname ensuremath substack ' +
    'overline overbrace underbrace widehat widetilde hat bar tilde vec dot ddot ' +
    'acute grave check breve phantom hphantom vphantom mbox fbox label ref eqref pageref ' +
    'autoref nameref cref Cref cite citet citep autocite textcite parencite nocite url ' +
    'includegraphics input include usepackage documentclass title author date footnote ' +
    'chapter section subsection subsubsection paragraph subparagraph caption'
).split(' ').concat(extraArguments));
const doubleArgument = new Set((
    'frac dfrac tfrac cfrac binom dbinom tbinom overset underset href textcolor colorbox ' +
    'setlength addtolength setcounter addtocounter stackrel cancelto accentset splitfrac splitdfrac'
).split(' '));

export function argumentCount(name: string, after: string) {
    if (/^\s*[[{*]/.test(after)) return 0;
    if (name === 'mathchoice') return 4;
    if (doubleArgument.has(name)) return 2;
    return singleArgument.has(name) ? 1 : 0;
}

const literal = /^(?:verbatim\*?|Verbatim\*?|lstlisting|minted|comment)$/;
const environments = /\\(begin|end)\s*\{([^{}\s]+)\}/g;

// Mask non-code without changing offsets. A pair of backslashes is a line break,
// and \% is a literal percent sign. Neither starts another command or comment.
export function scan(line: string, raw = '', delimiters = false) {
    if (raw) {
        const end = '\\end{' + raw + '}';
        const at = line.indexOf(end);
        if (at < 0) return { code: '', raw };
        line = ' '.repeat(at) + line.slice(at);
        raw = '';
    }
    const code = line.replace(/\\verb\*?([^a-zA-Z\s]).*?(?:\1|$)|\\[^a-zA-Z@]|%.*$/g,
        token => delimiters && /^\\[{}()[\]|]$/.test(token) ? token : ' '.repeat(token.length));
    for (const [, kind, name] of code.matchAll(environments)) {
        if (kind === 'begin' && name && literal.test(name)) raw = name;
        if (kind === 'end' && name === raw) raw = '';
    }
    return { code, raw };
}

export type Source = { getLineContent(n: number): string; getLineCount(): number };

// A large chapter may contain only a few declarations. Scan those lines
// and verbatim boundaries without tokenizing every paragraph after each edit.
function projectDefinitions(text: string) {
    const definitions = new Map<string, number>();
    const candidate = /\\(?:newcommand|renewcommand|providecommand|DeclareRobustCommand|DeclareMathOperator|(?:begin|end)\s*\{(?:verbatim|Verbatim|lstlisting|minted|comment))/g;
    const declaration = /\\(?:newcommand|renewcommand|providecommand|DeclareRobustCommand|DeclareMathOperator)\*?\s*\{?\s*\\([a-zA-Z@]+)\s*\}?\s*(?:\[(\d)\]\s*(\[)?)?/g;
    let raw = '';
    for (let found; (found = candidate.exec(text));) {
        const start = text.lastIndexOf('\n', found.index) + 1;
        const newline = text.indexOf('\n', found.index);
        const end = newline === -1 ? text.length : newline;
        candidate.lastIndex = end + 1;
        const result = scan(text.slice(start, end), raw);
        raw = result.raw;
        for (const match of result.code.matchAll(declaration)) {
            const required = Number(match[2] ?? 0) - Number(!!match[3]);
            definitions.set(match[1]!, Math.max(0, required));
        }
    }
    return definitions;
}

// Only extend this cache when the user actually types a command, and invalidate
// from the first line affected by an edit.
export class CommandHints {
    private raw = [''];

    constructor(private readonly project?: () => Record<string, string>) {}

    private files = new Map<string, { text: string; definitions: Map<string, number> }>();
    private macros = new Map<string, number>();

    // Files are immutable draft snapshots. Reuse the parsed definitions from
    // unchanged siblings instead of rescanning the whole project per letter.
    private updateCommands() {
        const files = this.project?.();
        if (!files) return;
        let changed = false;
        for (const path of this.files.keys()) {
            if (Object.hasOwn(files, path)) continue;
            this.files.delete(path);
            changed = true;
        }
        for (const [path, text] of Object.entries(files)) {
            if (this.files.get(path)?.text === text || !/\.(tex|sty|cls|def|clo)$/i.test(path)) continue;
            const definitions = projectDefinitions(text);
            if (definitions.size || this.files.get(path)?.definitions.size) changed = true;
            this.files.set(path, { text, definitions });
        }
        if (changed) {
            this.macros.clear();
            for (const { definitions } of this.files.values())
                for (const [name, count] of definitions) this.macros.set(name, count);
        }
    }

    arguments(name: string, after: string) {
        if (/^\s*[[{*]/.test(after)) return 0;
        return this.macros.get(name) ?? argumentCount(name, after);
    }

    commandAt(source: Source, line: number, column: number) {
        const before = source.getLineContent(line).slice(0, column - 1);
        const match = /\\([a-zA-Z@]+)$/.exec(before);
        if (!match || !this.codeBefore(source, line, before).endsWith(match[0])) return;
        const name = match[1]!;
        return commands.has(name) || this.macros.has(name) ? name : undefined;
    }

    invalidate(line: number) {
        this.raw.length = Math.min(line, this.raw.length);
    }

    private codeBefore(source: Source, line: number, before: string) {
        while (this.raw.length < line) {
            this.raw.push(scan(source.getLineContent(this.raw.length), this.raw.at(-1)).raw);
        }
        const { code } = scan(before, this.raw[line - 1]);
        return code;
    }

    // Locate the opening brace of this argument without counting escaped
    // braces, comments or the braces in nested expressions.
    firstOfTwo(source: Source, line: number, column: number) {
        const before = source.getLineContent(line).slice(0, column - 1);
        const code = this.codeBefore(source, line, before);
        let depth = 0;
        for (let i = code.length - 1; i >= 0; i--) {
            if (code[i] === '}') depth++;
            else if (code[i] === '{') {
                if (depth) depth--;
                else {
                    const command = /\\([a-zA-Z@]+)\s*$/.exec(code.slice(0, i));
                    return !!command && this.arguments(command[1]!, '') === 2;
                }
            }
        }
        return false;
    }

    inEnvironmentName(source: Source, line: number, column: number) {
        const text = source.getLineContent(line);
        const before = text.slice(0, column - 1);
        if (/[a-zA-Z0-9*@:-]/.test(text[column - 1] ?? '')) return false;
        const opener = /\\begin\s*\{[^{}\s\\%]+$/.exec(before);
        return !!opener && this.codeBefore(source, line, before).endsWith(opener[0]);
    }

    at(source: Source, line: number, column: number, typed = false) {
        const text = source.getLineContent(line);
        const before = text.slice(0, column - 1);
        const after = text.slice(column - 1);
        const environment = before.match(/\\begin\s*\{([a-zA-Z0-9*@:-]*)$/);
        const fragment = environment ?? before.match(/\\([a-zA-Z@]+)$/);
        if (!fragment || (environment ? /^[a-zA-Z0-9*@:-]/ : /^[a-zA-Z@]/).test(after)) return;
        const prefix = fragment[1]!;

        const code = this.codeBefore(source, line, before);
        if (!code.endsWith(fragment[0])) return;
        const defining = /\\(?:newcommand|renewcommand|providecommand|DeclareRobustCommand|DeclareMathOperator|def|let)\*?\s*\{?\s*$/;
        if (defining.test(code.slice(0, fragment.index))) return;
        if (environment) {
            const matches = environmentNames.filter(name => name.startsWith(prefix));
            if (!matches.length || (matches.length === 1 && matches[0] === prefix)) return;
            return { kind: 'environment' as const, prefix, matches, exact: matches.includes(prefix) };
        }
        this.updateCommands();
        const matches = Array.from(commands).filter(name => name !== prefix && name.startsWith(prefix));
        for (const name of this.macros.keys())
            if (!commands.has(name) && name !== prefix && name.startsWith(prefix)) matches.push(name);
        if (matches.length) {
            if (this.arguments(prefix, after)) matches.unshift(prefix);
            return { kind: 'command' as const, prefix, matches, exact: commands.has(prefix) || this.macros.has(prefix) };
        }
        if (typed && this.arguments(prefix, after)) {
            return { kind: 'arguments' as const, prefix };
        }
        return undefined;
    }
}

function needsEnd(source: Source, line: number, name: string) {
    // Count pending openers too. A closing tag reserved for an outer list
    // must not suppress completion of a newly nested list of the same type.
    let depth = 0;
    let raw = '';
    for (let n = 1; n <= source.getLineCount(); n++) {
        if (n === line && raw) return;
        const result = scan(source.getLineContent(n), raw);
        raw = result.raw;
        for (const [, kind, env] of result.code.matchAll(environments)) {
            if (env !== name) continue;
            if (kind === 'begin') depth++;
            else if (depth) depth--;
            if (n > line && !depth) return false;
        }
    }
    return true;
}

export function environmentBreak(source: Source, line: number, column: number, indent: string, eol: string) {
    const text = source.getLineContent(line);
    if (!text.includes('\\begin')) return;
    // Accept Return just inside Monaco's automatically paired } or ] as well.
    const at = column - 1;
    const after = text.slice(at);
    const offset = at + (after.match(/^[}\]]*/)?.[0].length ?? 0);
    const head = text.slice(0, offset);
    const opener = /\\begin\s*\{([^{}\s\\%]+)\}(?:\s*(?:\[[^\]]*\]|\{(?:[^{}]|\{[^{}]*\})*\}))*\s*$/.exec(head);
    if (!opener || !scan(head).code.startsWith('\\begin', opener.index)) return;

    const name = opener[1]!;
    const closing = '\\end{' + name + '}';
    const tail = text.slice(offset).trimStart();
    if (tail && !tail.startsWith(closing)) return;
    const missing = needsEnd(source, line, name);
    if (missing === undefined) return;

    const base = text.match(/^\s*/)![0];
    const inner = base + indent;
    const closer = missing && !tail ? eol + base + closing : '';
    const insert = eol + inner + (tail ? eol + base + tail : closer);
    return { from: offset + 1, to: text.length + 1, insert, closer, cursor: inner.length + 1 };
}
