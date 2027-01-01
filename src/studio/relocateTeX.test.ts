import { expect, it, vi } from 'vitest';
import { fileChanges, mergeDiskTree, repairReferences } from '../app/fileChanges';
import { relocateTeX } from './relocateTeX';

const move = (from: string, to: string) => fileChanges([from], to).path;
const mapping = (changes: Record<string, string>) =>
    (file: string) => Object.hasOwn(changes,file) ? changes[file]! : file;
const raw = String.raw;

it('rewrites lists, bare inputs and spaces without rewriting prose or examples', () => {
    const lines = [
        raw`\includeonly{book/a,  book/b, unrelated}`,
        raw`\include{book/a}\input {book/b.tex}\input book/a `,
        raw`\input "book/a.tex" % \input{book/a}`,
        raw`\verb|\include{book/a}| \begin{verbatim}\input{book/a}\end{verbatim}`,
        raw`\begin{lstlisting}\include{book/a}\end{lstlisting} book/a`,
        raw`\input{\dir/a} \\input{book/a} \input{book/unknown}`,
        raw`\InputIfFileExists{book/a.tex}{}{}`,
    ];
    const files = {'main.tex': lines.join('\r\n'), 'book/a.tex':'', 'book/b.tex':''};
    const changes = relocateTeX({files}, move('book', 'bài tập'));
    expect(changes['main.tex']?.split('\r\n')).toEqual([
        raw`\includeonly{bài tập/a,  bài tập/b, unrelated}`,
        raw`\include{bài tập/a}\input {bài tập/b.tex}\input {bài tập/a} `,
        raw`\input "bài tập/a.tex" % \input{book/a}`,
        lines[3],lines[4],lines[5],raw`\InputIfFileExists{bài tập/a.tex}{}{}`,
    ]);
});
it('preserves stars, options, accents, extensions and a second same-named image', () => {
    const source = raw`\includegraphics*[width={0.5\linewidth},trim={2 3 1 0}]{./hình/a.pdf}
\includegraphics{hình/a}\includegraphics{other/a.pdf}\includepdf[pages={1,3}]{hình/a.pdf}`;
    const file='hình/a.pdf'.normalize('NFD');
    const changes=relocateTeX({files:{'main.tex':source},media:[file,'other/a.pdf']},move(file,'ảnh mới/Đề 1.pdf'));
    expect(changes['main.tex']).toBe(source.replaceAll('hình/a','ảnh mới/Đề 1'));
});
it('tracks Finder changes to a root and its dependencies at once', () => {
    const doc={files:{
        'a/main.tex': raw`\documentclass{article}\input{part}\includegraphics{pics/a}`,
        'a/part.tex': '% !TeX root = main.tex\n' + raw`\input{../notes}\includegraphics{pics/b.pdf}`,
        'notes.tex':'',
    },media:['a/pics/a.png','a/pics/b.pdf']};
    const result=relocateTeX(doc, mapping({'a/main.tex':'b/main.tex','a/part.tex':'b/sections/New.tex',
        'a/pics/a.png':'b/fig/1.png','a/pics/b.pdf':'b/fig/2.pdf'}));
    expect(result).toEqual({
        'b/main.tex':raw`\documentclass{article}\input{sections/New}\includegraphics{fig/1}`,
        'b/sections/New.tex':'% !TeX root = ../main.tex\n' + raw`\input{../notes}\includegraphics{fig/2.pdf}`,
    });
});
it('rebases links outside a moved subtree', () => {
    const doc={files:{'work/main.tex':raw`\input{../shared}\input{./inner}\includegraphics{figs/p}`,
        'work/inner.tex':'','shared.tex':''},media:['work/figs/p.jpg']};
    expect(relocateTeX(doc,move('work','other/a'))).toEqual({
        'other/a/main.tex':raw`\input{../../shared}\input{./inner}\includegraphics{figs/p}`});
});
it('honors graphicspath in chapters and keeps import arguments separate', () => {
    const doc={files:{'main.tex':raw`\graphicspath{{figs/}{art/}}\import{notes/}{one.tex}\input{two}`,
        'notes/one.tex':raw`\subimport{bits/}{detail}`,
        'notes/bits/detail.tex':'',
        'two.tex':raw`\includegraphics{a}\includegraphics{b}`},media:['figs/a.pdf','art/b.pdf']};
    expect(relocateTeX(doc,move('figs','pics'))).toEqual({
        'main.tex':raw`\graphicspath{{pics/}{art/}}\import{notes/}{one.tex}\input{two}`});
    expect(relocateTeX(doc,move('figs/a.pdf','other/plot.pdf'))).toEqual({
        'two.tex':raw`\includegraphics{other/plot}\includegraphics{b}`});
    expect(relocateTeX(doc,move('notes','chapters'))).toEqual({
        'main.tex':raw`\graphicspath{{figs/}{art/}}\import{chapters/}{one.tex}\input{two}`});
});
it('updates bibliography, local packages and styles', () => {
    const doc={files:{
        'main.tex':raw`\usepackage{amsmath, extras}\bibliography{refs,a}\addbibresource[location=local]{refs.bib}\bibliographystyle{fmt}`,
        'extras.sty':'','refs.bib':'','a.bib':'','fmt.bst':''}};
    expect(relocateTeX(doc,mapping({'refs.bib':'citations/file.bib','extras.sty':'style.sty','fmt.bst':'test.bst'}))['main.tex'])
        .toBe(raw`\usepackage{amsmath, style}\bibliography{citations/file,a}\addbibresource[location=local]{citations/file.bib}\bibliographystyle{test}`);
});
it('skips ambiguity, macros, deleted files and outside paths', () => {
    const doc={files:{'main.tex':raw`\includegraphics{x}\includegraphics{\prefix/x}\input{gone}\input{../outside}\input{/x}` ,'gone.tex':''},media:['x.pdf','x.jpg']};
    expect(relocateTeX(doc,mapping({'x.pdf':'new.pdf','gone.tex':''}))).toEqual({});
});
it('applies the Finder patch separately to saved content and unsaved drafts', async () => {
    const baseline={'main.tex':raw`\input{a}`, 'a.tex':'saved'};
    const doc={project:true,files:{...baseline,'main.tex':baseline['main.tex']+' extra '+raw`\include{a}`, 'a.tex':'draft'}};
    const { next, baseline:saved,path }=mergeDiskTree(doc,baseline,{
        added:{},paths:{'a.tex':'sub/b.tex'},refreshed:[],media:[],tab:'/example',path:'/example',folder:'example'});
    const persist=vi.fn().mockResolvedValue([]);
    await repairReferences(doc,baseline,next,saved,path,persist);
    expect(persist).toHaveBeenCalledWith({'main.tex':[raw`\input{a}`,raw`\input{sub/b}`]});
    expect(saved).toEqual({'main.tex':raw`\input{sub/b}`,'sub/b.tex':'saved'});
    expect(next.files).toEqual({'main.tex':raw`\input{sub/b} extra \include{sub/b}`,'sub/b.tex':'draft'});
});
it('retains repaired text as a draft on a conflicting disk change', async () => {
    const before={files:{'a.tex':'','main.tex':raw`\input{a}`}};
    const m=fileChanges(['a.tex'],'b.tex');
    const saved=m.files(before.files);
    const next=m.project(before);
    const result=await repairReferences(before,before.files,next,saved,m.path,async()=>['main.tex']);
    expect(result.failed).toEqual(['main.tex']);
    expect(saved['main.tex']).toBe(raw`\input{a}`);
    expect(next.files['main.tex']).toBe(raw`\input{b}`);
});

it('disambiguates extensionless images at the new location and handles hidden data inputs', () => {
    const doc={files:{'main.tex':raw`\includegraphics{a}\pgfplotstableread[header=true]{data/x.csv}`},
        media:['a.jpg','fig/b.pdf'], inputs:['data/x.csv']};
    expect(relocateTeX(doc,mapping({'a.jpg':'fig/b.jpg','data/x.csv':'tables/file.csv'}))['main.tex'])
        .toBe(raw`\includegraphics{fig/b.jpg}\pgfplotstableread[header=true]{tables/file.csv}`);
});

it('does not fall back to a chapter-local image when the main directory has ambiguous matches', () => {
    const files = {
        'main.tex': '\\input{chapter/part}',
        'chapter/part.tex': '\\includegraphics{plot}',
    };
    const media = ['plot.pdf', 'plot.jpg', 'chapter/plot.pdf'];
    expect(relocateTeX({ files, media }, move('chapter/plot.pdf', 'chapter/new.pdf'))).toEqual({});
});
