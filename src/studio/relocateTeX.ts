import type { Project } from '../app/main';
import { visibleTeX } from './texReferences';

type Arg = { start: number; end: number; name: string; bare?: boolean };
type Link = { command: string; arg: Arg; directory?: Arg };
type Location = { before: string; after: string };
type Source = { source: string; links: Link[]; root: boolean };
const graphics = ['pdf', 'png', 'jpg', 'jpeg', 'eps', 'svg', 'webp', 'gif', 'bmp', 'tif', 'tiff', 'avif'];
const tex = ['tex'];
const extensions: Record<string, string[]> = {
    input: tex, include: tex, includeonly: tex, subfile: tex, subfileinclude: tex,
    InputIfFileExists: tex, IfFileExists: tex, loadglsentries: tex, root: tex,
    includegraphics: graphics, includesvg: ['svg'], includepdf: ['pdf'],
    bibliography: ['bib'], addbibresource: ['bib'], addglobalbib: ['bib'], addsectionbib: ['bib'],
    bibliographystyle: ['bst'], usepackage: ['sty'], RequirePackage: ['sty'],
    documentclass: ['cls'], LoadClass: ['cls'],
    pgfplotstableread: [], pgfplotstabletypeset: [], csvreader: [], csvautotabular: [],
    lstinputlisting: [], inputminted: [], verbatiminput: [], VerbatimInput: [],
};
const lists = new Set(['includeonly', 'bibliography', 'usepackage', 'RequirePackage']);
const importCommand = /^(?:sub)?(?:import|inputfrom|includefrom)$/;
const parent = (path: string) => path.slice(0, Math.max(0, path.lastIndexOf('/')));
const baseName = (path: string) => path.slice(path.lastIndexOf('/') + 1);
const key = (path: string) => path.normalize().toLowerCase();

function join(base: string, name: string) {
    if (name.startsWith('/') || name.startsWith('~')) return null;
    const parts = base ? base.split('/') : [];
    for (const part of name.split('/')) {
        if (!part || part === '.') continue;
        if (part === '..') {
            if (!parts.length) return null;
            parts.pop();
        } else parts.push(part);
    }
    return parts.join('/');
}

function relative(from: string, to: string) {
    const a = from ? from.split('/') : [];
    const b = to ? to.split('/') : [];
    let i = 0;
    while (i < a.length && a[i] === b[i]) i++;
    return [...a.slice(i).map(() => '..'), ...b.slice(i)].join('/') || '.';
}

// Read only literal arguments. Offsets refer to the unmodified UTF-16 string,
// so comments, spacing, options, line endings and unrelated macros survive.
function parse(source: string): Source {
    const text = visibleTeX(source);
    const links: Link[] = [];
    function arg(from: number, to: number, bare = false): Arg | undefined {
        const raw = source.slice(from, to);
        const value = raw.trim();
        const start = from + raw.length - raw.trimStart().length;
        const quoted = value.length > 1 && value.startsWith('"') && value.endsWith('"');
        const name = quoted ? value.slice(1, -1) : value;
        if (!name || /[\\{}#$%~"^\r\n]/.test(name) || name.startsWith('/')) return;
        return { start: start + Number(quoted), end: start + value.length - Number(quoted), name, bare: bare && !quoted };
    }
    // Magic root comments use the directory of the file containing the hint.
    const magic = /^[ \t]*%[ \t]*![ \t]*TEX[ \t]+root[ \t]*=[ \t]*([^\r\n]+)/im.exec(source);
    if (magic && magic.index < 2048 && !text.slice(0, magic.index).trim()) {
        const ref = arg(magic.index + magic[0].length - magic[1]!.length, magic.index + magic[0].length);
        if (ref) links.push({ command: 'root', arg: ref });
    }
    let i = 0;
    function skip() {
        while (i < text.length && /\s/.test(text[i]!)) i++;
    }
    function group(open = '{', close = '}'): [number, number] | null {
        skip();
        if (text[i] !== open) return null;
        const start = ++i;
        let depth = 1;
        while (i < text.length) {
            const ch = text[i++]!;
            if (ch === '\\') i++;
            else if (ch === '{' && open === '[') {
                i--;
                if (!group()) return null;
            } else if (ch === open) depth++;
            else if (ch === close && --depth === 0) return [start, i - 1];
        }
        return null;
    }
    const commands = /\\([a-zA-Z@]+|.)/g;
    for (const m of text.matchAll(commands)) {
        const command = m[1]!;
        const pair = importCommand.test(command);
        if (!pair && command !== 'graphicspath' && !Object.hasOwn(extensions, command)) continue;
        i = m.index + m[0].length;
        if (text[i] === '*') i++;
        skip();
        while (text[i] === '[' && group('[', ']')) skip();
        if (command === 'inputminted' && !group()) continue;
        let bounds = group();
        if (!bounds) {
            if (command !== 'input') continue;
            const match = /^(?:"[^"\r\n]+"|[^\s{}%\\]+)/.exec(text.slice(i));
            const ref = match && arg(i, i + match[0].length, true);
            if (ref) links.push({ command, arg: ref });
            continue;
        }
        if (command === 'graphicspath') {
            i = bounds[0];
            while (i < bounds[1]) {
                const range = group();
                if (!range || range[1] > bounds[1]) break;
                const dir = arg(...range);
                if (dir) links.push({ command, arg: dir });
            }
            continue;
        }
        if (pair) {
            const directory = arg(...bounds);
            bounds = group();
            const file = bounds && arg(...bounds);
            if (directory && file) links.push({ command, directory, arg: file });
        } else if (lists.has(command)) {
            let from = bounds[0];
            for (const item of text.slice(...bounds).split(',')) {
                const ref = arg(from, from + item.length);
                if (ref) links.push({ command, arg: ref });
                from += item.length + 1;
            }
        } else {
            const ref = arg(...bounds);
            if (ref) links.push({ command, arg: ref });
        }
    }
    const root = /\\(?:documentclass\b|begin\s*\{document\})/.test(text);
    return { source, links, root };
}

// Match on the OLD tree. A Finder notification can contain many simultaneous
// moves. Replacing substrings sequentially would corrupt overlapping names.
export type PathEdit = { start: number; end: number; value: string };
export function relocateTeX(
    doc: Pick<Project, 'files' | 'media' | 'inputs' | 'createdFolders'>,
    move: (name: string) => string,
    patches?: Map<string, PathEdit[]>,
) {
    const files = new Set([...Object.keys(doc.files), ...(doc.media ?? []), ...(doc.inputs ?? [])]);
    const folders = new Set(['', ...(doc.createdFolders ?? [])]);
    const names = new Map<string, string | null>();
    const sources = new Map<string, Source>();
    const destinations = new Set([...files].map((name) => key(move(name))));
    for (const file of [...files, ...folders]) {
        for (let p = parent(file); p; p = parent(p)) folders.add(p);
        if (/\.(tex|sty|cls|def|clo|bbx|cbx)$/i.test(file) && Object.hasOwn(doc.files, file) && move(file))
            sources.set(file, parse(doc.files[file]!));
    }
    for (const file of [...files, ...folders]) {
        const id = key(file);
        names.set(id, names.has(id) ? null : file);
    }
    function lookup(path: string, dir = false) {
        const set = dir ? folders : files;
        if (set.has(path)) return path;
        const match = names.get(key(path));
        return match != null && set.has(match) ? match : undefined;
    }
    function folder(base: Location, name: string): Location | undefined {
        const target = join(base.before, name);
        const old = target == null ? undefined : lookup(target, true);
        if (old == null || (old && !move(old))) return;
        return { before: old, after: move(old) };
    }
    function locate(base: Location, name: string, suffixes: string[]) {
        const target = join(base.before, name);
        if (!target) return;
        const exact = lookup(target);
        if (exact) return { file: exact, implied: false };
        const candidates = suffixes.map((suffix) => lookup(target + '.' + suffix)).filter(Boolean);
        if (candidates.length > 1) return null;
        if (candidates.length === 1) return { file: candidates[0]!, implied: true };
        return undefined;
    }

    const edits = new Map<Arg, string | null>();
    function propose(ref: Arg, before: string, after: string, directory = false) {
        let replacement = ref.name;
        if (before.normalize() !== after.normalize()) {
            replacement = after.normalize();
            if (ref.name.startsWith('./') && !replacement.startsWith('.') && replacement !== '.')
                replacement = './' + replacement;
            if (directory && ref.name.endsWith('/') && !replacement.endsWith('/')) replacement += '/';
            if (ref.bare && /\s/.test(replacement)) replacement = '{' + replacement + '}';
        }
        // Two entry points may resolve the same chapter differently.
        edits.set(ref, edits.has(ref) && edits.get(ref) !== replacement ? null : replacement);
    }

    const project = { before: '', after: '' };
    const visited = new Set<string>();
    const reached = new Set<string>();
    function visit(file: string, cwd: Location, inherited: Location[], depth = 0) {
        const src = sources.get(file);
        if (!src || depth > 64) return;
        const id = JSON.stringify([file, cwd, inherited]);
        if (visited.has(id)) return;
        visited.add(id);
        reached.add(file);
        const local = { before: parent(file), after: parent(move(file)) };
        const graphicsPaths: Location[] = [];
        for (const { command, arg, directory } of src.links) {
            const localFirst = command === 'root' || command.startsWith('sub');
            const bases = localFirst ? [local, cwd, project] : [cwd, local, project];
            if (command === 'graphicspath') {
                const dir = folder(cwd, arg.name);
                if (dir) {
                    graphicsPaths.push(dir);
                    propose(arg, relative(cwd.before, dir.before), relative(cwd.after, dir.after), true);
                }
                continue;
            }
            const search = graphicsPaths.length ? graphicsPaths : inherited;
            const image = command === 'includegraphics' || command === 'includesvg';
            const candidates = image ? [cwd, ...search, local, project] : bases;
            for (const base of candidates) {
                const root = directory && folder(base, directory.name);
                if (directory && !root) continue;
                const target = locate(root || base, arg.name, directory ? tex : extensions[command]!);
                // An ambiguous hit in a higher-priority directory must not
                // redirect the reference to an unrelated file further down.
                if (target === null) break;
                if (!target) continue;
                const { file: old, implied } = target;
                const dest = move(old);
                if (!dest) break;
                let from = root || base;
                if (directory && root) {
                    if (relative(root.after, dest).startsWith('../')) from = { ...root, after: parent(dest) };
                    propose(directory, relative(base.before, root.before), relative(base.after, from.after), true);
                }
                let next = relative(from.after, dest);
                if (image && search.includes(base) && next.startsWith('../')) next = relative(cwd.after, dest);
                const stem = (name: string) => implied ? name.replace(/\.[^/.]+$/, '') : name;
                // If a second image with the same stem already exists at
                // the destination, keep the reference unambiguous.
                const collision = image && implied && graphics.some((ext) => {
                    const sibling = key(stem(dest) + '.' + ext);
                    return sibling !== key(dest) && destinations.has(sibling);
                });
                propose(arg, stem(relative(from.before, old)), collision ? next : stem(next));
                if (command !== 'root' && command !== 'includeonly')
                    visit(old, directory ? from : command.startsWith('subfile') ?
                        {before: parent(old), after: parent(dest)} : cwd, search, depth + 1);
                break;
            }
        }
    }
    function start(file: string) {
        visit(file, { before: parent(file), after: parent(move(file)) }, []);
    }
    for (const [file, src] of sources)
        if (src.root || /^main\.tex$/i.test(baseName(file))) start(file);
    for (const file of sources.keys()) if (!reached.has(file)) start(file);

    const changed: Record<string, string> = {};
    for (const [file, { source, links }] of sources) {
        const refs = links.flatMap(({ directory, arg }) => directory ? [directory, arg] : [arg]);
        const changes: PathEdit[] = [];
        for (const ref of refs.sort((a, b) => b.start - a.start)) {
            const value = edits.get(ref);
            if (value != null && value !== ref.name)
                changes.push({ start: ref.start, end: ref.end, value });
        }
        if (changes.length) {
            patches?.set(file, changes);
            let cursor = 0;
            const result = [];
            for (const { start, end, value } of changes.reverse()) {
                result.push(source.slice(cursor, start), value);
                cursor = end;
            }
            changed[move(file)] = result.join('') + source.slice(cursor);
        }
    }
    return changed;
}
