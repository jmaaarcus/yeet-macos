import { afterEach, expect, it } from 'vitest';
import {
    compilationPlan,
    prepareCompilation,
    projectCompiler,
    rememberCompiler,
} from './compilation';

afterEach(() => localStorage.clear());

it('remembers a single override across independent roots in one project', () => {
    const folder = '/books/Đề';
    const files = {
        'main.tex': '\\usepackage[utf8]{vietnam}',
        'figures/a.tex': '% !TeX program = XeLaTeX\n\\documentclass{article}',
    };
    const engines = () =>
        Object.keys(files).map(
            (root) => compilationPlan(files, root, projectCompiler(folder)).engine,
        );
    expect(engines()).toEqual(['pdflatex', 'xelatex']);
    rememberCompiler(folder.normalize('NFD'), 'lualatex');
    expect(engines()).toEqual(['lualatex', 'lualatex']);
    expect(projectCompiler('/other/Đề')).toBe('auto');
    rememberCompiler(folder, 'auto');
    expect(engines()).toEqual(['pdflatex', 'xelatex']);
});

it('follows local class and style dependencies and ignores unrelated packages', () => {
    const files = {
        'main.tex': '\\documentclass{test}\n% \\usepackage{fontspec}',
        'test.cls': '\\LoadClass{article}\\RequirePackage{setup}',
        'setup.sty': '\\RequirePackage{setup}\\RequirePackage[utf8]{vietnam}',
        'unused.sty': '\\RequirePackage{luacode}',
    };
    expect(prepareCompilation(files, 'main.tex')).toEqual({
        root: 'main.tex',
        engine: 'pdflatex',
        files,
    });
    files['setup.sty'] = '\\RequirePackage[T5]{fontenc}';
    expect(prepareCompilation(files, 'main.tex').engine).toBe('pdflatex');
    files['setup.sty'] = '\\RequirePackage[utf8]{inputenc}\\RequirePackage{fontspec}';
    expect(prepareCompilation(files, 'main.tex').engine).toBe('xelatex');
});

it('supplies missing T5 and composes Vietnamese only in the build snapshot', () => {
    const chapter = 'phần.tex'.normalize('NFD');
    const original = 'Cửa 1, bạn chọn'.normalize('NFD');
    const main = [
        '\\documentclass{article}',
        '\\usepackage[T1]{fontenc}',
        '% \\begin{document}',
        '\\begin{document}',
        '\\input{phần}',
        '\\end{document}',
    ].join('\n');
    const files = { 'main.tex': main, [chapter]: original };
    const result = prepareCompilation(files, 'main.tex');
    expect(result.engine).toBe('pdflatex');
    expect(result.files[chapter]).toBe('Cửa 1, bạn chọn');
    expect(result.files['main.tex']!.split('\n')[3]).toBe(
        '\\usepackage[T5]{fontenc}\\begin{document}',
    );
    expect(files).toEqual({ 'main.tex': main, [chapter]: original });
    const manual = compilationPlan(files, 'main.tex', 'xelatex');
    expect(prepareCompilation(files, 'main.tex', manual).files['main.tex']).toBe(main);
});

it('does not add T5 for commented Vietnamese or unrelated standalone files', () => {
    const files = {
        'main.tex': '\\usepackage[utf8]{inputenc}\n% Cửa 1\n\\begin{document}Hello',
        'other.tex': 'Cửa 1',
    };
    expect(prepareCompilation(files, 'main.tex').files).toEqual(files);
});
