import { compilerProfile, linkedInputs } from '../../local/tex-root.mjs';
import type { Fields } from './document';
import { visibleTeX } from './texReferences';

export const compilerChoices = ['auto', 'pdflatex', 'xelatex', 'lualatex'] as const;
export type CompilerChoice = (typeof compilerChoices)[number];
export type Engine = Exclude<CompilerChoice, 'auto'>;
export const compilerNames = { pdflatex: 'pdfLaTeX', xelatex: 'XeLaTeX', lualatex: 'LuaLaTeX' };

// A project is the folder, including all of its independent TeX roots.
function storageKey(folder: string) {
    return 'yeet:compiler:' + folder.normalize();
}
export function projectCompiler(folder?: string): CompilerChoice {
    const value = folder && localStorage.getItem(storageKey(folder));
    return compilerChoices.find((choice) => choice === value) ?? 'auto';
}
export function rememberCompiler(folder: string | undefined, choice: CompilerChoice) {
    if (!folder) return;
    if (choice === 'auto') localStorage.removeItem(storageKey(folder));
    else localStorage.setItem(storageKey(folder), choice);
}

// Some Vietnamese keyboards produce a vowel and one or two separate marks.
// Compose them only in the compiler's snapshot. Keep file names and editor
// offsets intact, and leave unrelated Unicode sequences alone.
function composeVowels(text: string) {
    return text.replace(
        /[aeiouyăâêôơưà-ãè-êìíò-õùúý\u1ea0-\u1ef9][\u0300-\u0303\u0306\u0309\u031b\u0323]+/giu,
        (match) => match.normalize('NFC'),
    );
}

function containsVietnamese(files: Fields, root: string) {
    const pending = [root];
    const seen = new Set<string>();
    while (pending.length) {
        const file = pending.pop()!;
        if (seen.has(file)) continue;
        seen.add(file);
        const text = visibleTeX(composeVowels(files[file] ?? ''));
        if (/[ĐđĂăƠơƯư\u1ea0-\u1ef9]/u.test(text)) return true;
        for (const link of linkedInputs(files, root, file, text)) pending.push(link.file);
    }
    return false;
}

export function compilationPlan(files: Fields, root: string, choice: CompilerChoice) {
    const profile = compilerProfile({ files, root, engine: 'xelatex' });
    const needsT5 =
        !profile.t5 &&
        (profile.legacy || profile.engine === 'pdflatex' || choice === 'pdflatex') &&
        containsVietnamese(files, root);
    const automatic: Engine = profile.legacy && needsT5 ? 'pdflatex' : profile.engine;
    const engine = choice === 'auto' ? automatic : choice;
    return { automatic, engine, addT5: engine === 'pdflatex' && needsT5 };
}

export function prepareCompilation(
    originals: Fields,
    root: string,
    plan = compilationPlan(originals, root, 'auto'),
) {
    const files = { ...originals };
    for (const [name, text] of Object.entries(files)) {
        if (/[\u0300-\u0303\u0306\u0309\u031b\u0323]/u.test(text))
            files[name] = composeVowels(text);
    }
    // A pdfLaTeX template may have been created with an English title, long
    // before Vietnamese text was added to a chapter. Supply T5 in that case.
    if (plan.addT5) {
        const main = files[root]!;
        const visible = visibleTeX(main);
        const start = visible.search(/\\begin\s*\{document\}/);
        if (start >= 0) {
            const fonts = /\\documentclass\s*(?:\[[^\]]*\]\s*)?\{acmart\}/.test(visible)
                ? '\\usepackage[nomath]{lmodern}'
                : '';
            // No extra line: diagnostics must still point to the editor's line.
            files[root] =
                main.slice(0, start) + fonts + '\\usepackage[T5]{fontenc}' + main.slice(start);
        }
    }
    return { root, files, engine: plan.engine };
}

// Collect independent documents once. A chapter (including a subfiles
// document) belongs to its parent even if it can also be run separately.
export function projectRoots(files: Fields, current: string) {
    const included = new Set<string>();
    const roots: string[] = [];
    for (const [name, body] of Object.entries(files)) {
        if (!/\.tex$/i.test(name)) continue;
        const text = visibleTeX(body);
        for (const link of linkedInputs(files, name, name, text)) included.add(link.file);
        if (/\\(?:documentclass\b|begin\s*\{document\})/.test(text) &&
            !/^\s*%\s*!\s*TEX\s+root\s*=/im.test(body)) roots.push(name);
    }
    return [current, ...roots.filter(name => name !== current && !included.has(name))];
}
