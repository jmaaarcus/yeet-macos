// Shared by the native folder reader and browser imports. Paths are project-relative.
export const binary = (name) => /\.(pdf|png|jpe?g|eps|svg|gif|webp|avif|bmp|tiff?)$/i.test(name);

export function pathOK(file) {
    return (
        typeof file === 'string' &&
        file.length < 380 &&
        file
            .split('/')
            .every((part) => /^[\p{L}\p{M}\p{N}_][\p{L}\p{M}\p{N} ._()-]*$/u.test(part)) &&
        (binary(file) || /\.(tex|bib|csl|sty|cls|bst|bbx|cbx|def|cfg|clo|txt|csv)$/i.test(file))
    );
}

function source(text) {
    return text
        .replace(/(^|[^\\])(?:\\\\)*%.*$/gm, '$1')
        .replace(/\\begin\{(verbatim\*?|lstlisting|minted|comment)\}[\s\S]*?\\end\{\1\}/g, '');
}
function resolve(files, base, name, extension = 'tex') {
    const parts = base.split('/').slice(0, -1);
    for (const segment of name.trim().split('/')) {
        if (segment === '..') {
            if (!parts.length) return;
            parts.pop();
        } else if (segment && segment !== '.') parts.push(segment);
    }
    const path = parts.join('/');
    const p = path.toLowerCase().endsWith('.' + extension) ? path : path + '.' + extension;
    if (Object.hasOwn(files, p)) return p;
    // The macOS directory entry and the spelling in the source may differ.
    if (/[^\x00-\x7f]/.test(p)) {
        for (const form of ['NFC', 'NFD']) {
            const normalized = p.normalize(form);
            if (Object.hasOwn(files, normalized)) return normalized;
        }
    }
}
// Callers building the outline supply masked TeX so offsets match the original source.
export function linkedInputs(files, root, file, text) {
    const links = [];
    const match =
        /\\(?:(input|include|subfile|InputIfFileExists)\b\s*(?:\{([^}]+)\}|([^\s{}]+))|((?:sub)?(?:import|inputfrom|includefrom))\*?\s*\{([^}]*)\}\s*\{([^}]+)\})/g;
    for (const m of text.matchAll(match)) {
        const name = m[4] ? m[5].trim() + '/' + m[6].trim() : m[2] || m[3];
        const paths = m[4]?.startsWith('sub') || m[1] === 'subfile' ? [file, root] : [root, file];
        const dest = resolve(files, paths[0], name) || resolve(files, paths[1], name);
        if (dest) links.push({ file: dest, from: m.index });
    }
    return links;
}
export function linkedFiles(files, root, file) {
    const links = linkedInputs(files, root, file, source(files[file] || ''));
    return [...new Set(links.map((link) => link.file))];
}
function rankedRoots(files, folder, active) {
    const tex = Object.keys(files)
        .filter((f) => /\.tex$/i.test(f))
        .sort();
    if (!tex.length) throw Error('Choose a folder containing a .tex file.');
    const referenced = new Set(),
        hints = new Set();
    const records = tex.map((file) => {
        const text = source(files[file]);
        const magic = /^\s*%\s*!\s*TEX\s+root\s*=\s*(.+?)\s*$/im.exec(files[file])?.[1];
        if (magic) {
            const hinted = resolve(files, file, magic);
            if (hinted) hints.add(hinted);
        }
        const links = linkedFiles(files, file, file);
        for (const f of links) if (f !== file) referenced.add(f);
        const cls = /\\documentclass\b/.test(text);
        const body = /\\begin\s*\{document\}/.test(text);
        const end = /\\end\s*\{document\}/.test(text);
        const name = file.split('/').at(-1).slice(0, -4).normalize().toLowerCase();
        // A conventional entry point can delegate even the preamble and body.
        const wrapper =
            links.length &&
            !cls &&
            !body &&
            (name === 'main' || name === folder.normalize().toLowerCase()) &&
            !text
                .replace(
                    /\\(?:input|include|subfile|(?:sub)?(?:import|inputfrom|includefrom))\*?\s*(?:\{[^}]*\}\s*(?:\{[^}]*\})?|[^\s{}]+)/g,
                    '',
                )
                .trim();
        const score =
            (wrapper ? 195 : 0) +
            (cls ? 80 : 0) +
            (body ? 90 : 0) +
            (end ? 25 : 0) +
            (links.length ? 38 : 0) +
            Math.min(22, links.length * 3) +
            (name === 'main' ? 14 : 0) +
            (name === folder.normalize().toLowerCase() ? 16 : 0) +
            (!file.includes('/') ? 8 : 0) +
            (links.includes(active) ? 10 : 0) -
            (/\\documentclass(?:\[[^\]]*\])?\{subfiles\}/.test(text) ? 90 : 0);
        return {
            file,
            score,
            wrapper: cls || body || links.length > 0,
            container: links.length > 0,
        };
    });
    for (const r of records) {
        if (referenced.has(r.file)) r.score -= 55;
        if (hints.has(r.file) && r.wrapper) r.score += 100;
    }
    return records.sort((a, b) => b.score - a.score);
}

export function detectMain(files, folder = '', active = '') {
    return rankedRoots(files, folder, active)[0].file;
}

// Opening a separate TeX document selects it. An included section belongs to
// its outer document, even through nested imports and when switching projects.
export function compileRoot(files, active, current, folder = '') {
    if (!/\.tex$/i.test(active) || !Object.hasOwn(files, active)) return current;
    const hint = /^\s*%\s*!\s*TEX\s+root\s*=\s*(.+?)\s*$/im.exec(files[active])?.[1];
    const target = hint && resolve(files, active, hint);
    if (target) return target;
    const owns = (root) => {
        const pending = [root];
        const visited = new Set();
        while (pending.length) {
            const file = pending.pop();
            if (visited.has(file)) continue;
            visited.add(file);
            for (const link of linkedFiles(files, root, file)) {
                if (link === active) return true;
                pending.push(link);
            }
        }
        return false;
    };
    // Prefer the current parent when multiple books share the same chapter.
    if (current !== active && Object.hasOwn(files, current) && owns(current)) return current;
    for (const { file, container } of rankedRoots(files, folder, active)) {
        if (file !== active && container && owns(file)) return file;
    }
    return active;
}

// Only select installed engine names. Magic comments never become shell arguments.
export function compilerProfile({ files, root, engine }) {
    const main = files[root] || '';
    const directive =
        /^[ \t]*%[ \t]*![ \t]*tex[ \t]+(?:ts-)?program[ \t]*=[ \t]*(pdf|xe|lua)latex[ \t]*\r?$/im.exec(
            main
                .replace(/^\uFEFF/, '')
                .split(/\r?\n/, 25)
                .join('\n'),
        );
    const seen = new Set();
    const packages = new Set();
    const encodings = new Set();
    let lua = false;
    let xe = false;
    function local(name, file, extension) {
        const target = resolve(files, root, name, extension) || resolve(files, file, name, extension);
        if (target) inspect(target);
    }
    function inspect(file) {
        if (seen.has(file) || seen.size >= 600) return;
        seen.add(file);
        const preamble = source(files[file] || '').split(/\\begin\s*\{document\}|\\endinput\b/, 1)[0];
        lua ||= /\\(?:directlua|latelua|luatexversion)\b/.test(preamble);
        xe ||= /\\XeTeX[a-zA-Z]+/.test(preamble);
        for (const m of preamble.matchAll(
            /\\(usepackage|RequirePackage(?:WithOptions)?|documentclass|LoadClass(?:WithOptions)?)\s*(?:\[([^\]]*)\]\s*)?\{([^{}]*)\}/g,
        )) {
            const isClass = /class/i.test(m[1]);
            for (const name of m[3].split(',').map((s) => s.trim())) {
                if (!name) continue;
                if (!isClass) packages.add(name.toLowerCase());
                if (name === 'fontenc') {
                    for (const enc of (m[2] || '').split(',')) encodings.add(enc.trim().toUpperCase());
                }
                local(name, file, isClass ? 'cls' : 'sty');
            }
        }
        for (const m of preamble.matchAll(/\\input\s*\{([^{}]+\.(sty|cls))\}/g))
            local(m[1], file, m[2]);
        for (const link of linkedInputs(files, root, file, preamble)) inspect(link.file);
    }
    inspect(root);
    const t5 = packages.has('vietnam') || packages.has('vntex') || encodings.has('T5');
    let legacy = false;
    let selected;
    if (directive) selected = directive[1].toLowerCase() + 'latex';
    else if (
        lua ||
        ['luacode', 'luatexja', 'luatexbase', 'luaotfload', 'luamplib'].some((k) => packages.has(k))
    )
        selected = 'lualatex';
    else if (xe || packages.has('xecjk') || packages.has('xunicode')) selected = 'xelatex';
    else if (['fontspec', 'unicode-math', 'polyglossia'].some((k) => packages.has(k)))
        selected = engine === 'lualatex' ? 'lualatex' : 'xelatex';
    // XeTeX can exit successfully while dropping Vietnamese letters in T5 fonts.
    else if (t5 || packages.has('inputenc')) selected = 'pdflatex';
    else {
        selected = ['pdflatex', 'lualatex'].includes(engine) ? engine : 'xelatex';
        legacy = encodings.has('T1') || encodings.has('OT1');
    }
    return { engine: selected, t5, legacy };
}

export function detectEngine(project) {
    return compilerProfile(project).engine;
}
