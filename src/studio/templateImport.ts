import { unzipSync } from 'fflate';

import { detectEngine, pathOK } from '../../local/tex-root.mjs';
import { findMain, fresh, type Fields, type Manuscript } from './document';
import { b64, binary } from './io';
import { type ProjectType } from './projectTemplates';
import { latexText } from './prose';
import { fromLayout, pdfLayout, wordLayout } from './templateLayout';
import { visibleTeX } from './texReferences';

export type ImportedTemplate = {
    label: string;
    summary: string;
    build: (name: string) => Manuscript;
};
const maxBytes = 32_000_000;
const decode = (bytes: Uint8Array) => new TextDecoder('utf-8', { fatal: true }).decode(bytes);
function archive(bytes: Uint8Array, word = false) {
    const paths = new Set<string>();
    let size = 0;
    return unzipSync(bytes, {
        filter: (entry) => {
            const { name, originalSize } = entry;
            if (word && !/^word\/(document|styles)\.xml$/.test(name)) return false;
            if (!word && /(^|\/)(__MACOSX|node_modules|\.DS_Store|\._[^/]+)(\/|$)/.test(name))
                return false;
            if (/^\/|\\|(^|\/)\.\.?(\/|$)/.test(name))
                throw Error('Unsafe path in template archive.');
            if (name.endsWith('/')) return false;
            const key = name.normalize().toLowerCase();
            if (paths.has(key)) throw Error('Duplicate file in archive · ' + name);
            paths.add(key);
            size += originalSize;
            if (paths.size > 1000 || size > maxBytes || (word && size > 8_000_000))
                throw Error('The expanded template is too large.');
            return word || pathOK('a.' + name.split('.').at(-1));
        },
    });
}
function zipFiles(bytes: Uint8Array) {
    const unpacked = archive(bytes);
    const names = Object.keys(unpacked);
    const parts = names[0]?.split('/').slice(0, -1) ?? [];
    let prefix = '';
    for (const part of parts) {
        if (!names.every((path) => path.startsWith(prefix + part + '/'))) break;
        prefix += part + '/';
    }
    const files: Fields = {};
    const paths = new Set(names.map((name) => name.normalize().toLowerCase()));
    for (const name of names) {
        const file = name.slice(prefix.length);
        if (/\.pdf$/i.test(file) && paths.has(name.normalize().toLowerCase().slice(0, -4) + '.tex'))
            continue;
        if (!pathOK(file)) throw Error('Rename this file before importing · ' + file);
        files[file] = binary(file) ? b64(unpacked[name]!) : decode(unpacked[name]!);
    }
    return files;
}

function sourceTemplate(files: Fields) {
    if (!Object.keys(files).some((path) => /\.tex$/i.test(path)))
        throw Error('Choose a ZIP with a .tex document.');
    const root = findMain(files, '');
    const source = files[root]!;
    const visible = visibleTeX(source);
    const cls = /\\documentclass\s*(?:\[[^\]]*\]\s*)?\{([^{}]+)\}/.exec(visible)?.[1];
    if (!cls || !/\\begin\s*\{document\}/.test(visible))
        throw Error('Choose a complete LaTeX document, or a ZIP containing its main .tex file.');
    const title = /\\title\s*(?:\[[^\]]*\]\s*)?\{([^{}]*)\}/.exec(visible);
    const engine = detectEngine({ files, root, engine: 'xelatex' });
    const count = Object.keys(files).length;
    return {
        summary:
            [cls, engine, count + (count === 1 ? ' file' : ' files')].join(' · ') +
            '. Includes sample content. Only compile trusted sources.',
        build: (name: string) => {
            let main = source;
            if (title) {
                const end = title.index + title[0].length - 1;
                main =
                    source.slice(0, end - title[1]!.length) + latexText(name) + source.slice(end);
            }
            return {
                ...fresh(name, 'Blank'),
                managed: false,
                engine,
                root,
                active: root,
                files: { ...files, [root]: main },
            };
        },
    };
}

export async function analyseTemplate(file: File, type: ProjectType): Promise<ImportedTemplate> {
    if (!file.size || file.size > maxBytes) throw Error('Choose a non-empty template up to 32 MB.');
    const label = file.name;
    const bytes = new Uint8Array(await file.arrayBuffer());
    switch (label.split('.').at(-1)?.toLowerCase()) {
        case 'tex':
            return { label, ...sourceTemplate({ 'main.tex': decode(bytes) }) };
        case 'zip':
            return { label, ...sourceTemplate(zipFiles(bytes)) };
        case 'docx':
            return {
                label,
                ...fromLayout(wordLayout(archive(bytes, true)), type),
            };
        case 'pdf':
            return { label, ...fromLayout(await pdfLayout(bytes), type) };
        default:
            throw Error('Choose a .tex, .zip, .docx or .pdf template.');
    }
}
