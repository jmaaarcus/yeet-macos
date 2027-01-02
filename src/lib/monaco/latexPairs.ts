import { scan, type Source } from './latexCompletions';

const ordinary = new Map([['{', '}'], ['(', ')'], ['[', ']']]);
const escaped = new Map([['\\{', '\\}'], ['\\(', '\\)'], ['\\[', '\\]']]);
const sized = new Map([
    ...ordinary, ['\\{', '\\}'], ['|', '|'], ['\\|', '\\|'], ['.', '.'],
    ['<', '>'], ['/', '/'], ['\\langle', '\\rangle'], ['\\lceil', '\\rceil'],
    ['\\lfloor', '\\rfloor'], ['\\lbrace', '\\rbrace'], ['\\lvert', '\\rvert'],
    ['\\lVert', '\\rVert'], ['\\vert', '\\vert'], ['\\Vert', '\\Vert'],
]);
const directions = new Map<string, [string, number]>();
for (const [a, b] of [...ordinary, ...escaped, ['\\left', '\\right'] as const]) {
    directions.set(a, [a, 1]);
    directions.set(b, [a, -1]);
}

// Consume the delimiter after \left and \right as part of the command. In
// particular, \left( ... \right] is legal and shouldn't affect ordinary ( ).
const tokens = /\\(left|right)(?![a-zA-Z@])\s*(?:\\[a-zA-Z]+|\\.|[^\s])?|\\[{}()[\]]|[{}()[\]$]/g;
type Fence = { end: string; depth: number };
type State = { depth: Map<string, number>; fences: Fence[]; math: number; raw: string };
function advance(state: State, code: string, seek = '') {
    let spare = 0;
    let secondDollar = -1;
    for (const match of code.matchAll(tokens)) {
        const token = match[1] ? '\\' + match[1] : match[0];
        if (token === '$') {
            // Consume each opening $$ as a unit. State 3 is the gap between
            // two closing dollars when the cursor moves over them one by one.
            if (match.index === secondDollar) continue;
            if (state.math === 0) {
                state.math = code[match.index + 1] === '$' ? 2 : 1;
                if (state.math === 2) secondDollar = match.index + 1;
            } else state.math = state.math === 2 ? 3 : 0;
            continue;
        }
        if (match[1] === 'left') {
            const symbol = match[0].slice(5).trimStart();
            const end = sized.get(symbol) ?? '';
            const open = directions.get(end)?.[0] ?? '';
            state.fences.push({ end, depth: state.depth.get(open) ?? 0 });
        } else if (match[1] === 'right') state.fences.pop();
        const [kind, delta] = directions.get(token)!;
        const n = (state.depth.get(kind) ?? 0) + delta;
        if (n < 0 && kind === seek) spare++;
        state.depth.set(kind, Math.max(0, n));
    }
    return spare;
}

type Change = {
    text: string; move: number; replace?: number; back?: number;
    extraDollar?: { line: number; column: number };
};
const insert = (text: string, end = ''): Change => ({ text: text + end, move: text.length });
const skip = (move: number): Change => ({ text: '', move });
const fresh = (): State => ({ depth: new Map(), fences: [], math: 0, raw: '' });
const copy = (s: State): State => ({ ...s, fences: [...s.fences], depth: new Map(s.depth) });

export class LatexPairs {
    private states = [fresh()];
    // Reuse suffix counts while typing nested arguments on a long line.
    private tail?: { line: number; raw: string; kind: string; excess: number };
    invalidate(line: number, inline = false) {
        this.states.length = Math.min(this.states.length, line);
        if (!inline || this.tail?.line !== line) delete this.tail;
    }
    private start(source: Source, line: number) {
        while (this.states.length < line) {
            const state = copy(this.states.at(-1)!);
            const text = source.getLineContent(this.states.length);
            const { code, raw } = scan(text, state.raw, true);
            advance(state, code);
            state.raw = raw;
            if (!text.trim()) state.math = 0;
            this.states.push(state);
        }
        return this.states[line - 1]!;
    }

    // Only an excess closer is reusable. A closer reserved for an outer
    // argument (even across lines) must stay with that argument.
    spare(source: Source, line: number, column: number, kind: string, count = 1, from = column) {
        const state = copy(this.start(source, line));
        const text = source.getLineContent(line);
        const { code, raw } = scan(text, state.raw, true);
        if (from === 0) state.depth.clear();
        else advance(state, code.slice(0, from - 1));
        const available = advance(state, code.slice(column - 1), kind);
        if (available >= count) return available;
        if (this.tail?.line !== line || this.tail.raw !== raw || this.tail.kind !== kind) {
            const later = fresh();
            later.raw = raw;
            let excess = 0;
            for (let n = line + 1; n <= source.getLineCount(); n++) {
                const next = source.getLineContent(n);
                if (kind !== '{' && !next.trim()) break;
                const result = scan(next, later.raw, true);
                excess += advance(later, result.code, kind);
                later.raw = result.raw;
            }
            this.tail = { line, raw, kind, excess };
        }
        return available + Math.max(0, this.tail.excess - (state.depth.get(kind) ?? 0));
    }

    private dollar(source: Source, line: number, state: State, code: string, after: string) {
        advance(state, code);
        if (state.math === 2) {
            if (after.startsWith('$$')) return skip(1);
            return after.startsWith('$') ? insert('$') : insert('$', '$');
        }
        const promote = state.math === 1 && code.endsWith('$');
        if (state.math && !promote) return after.startsWith('$') ? skip(1) : insert('$');

        // Walk from the end so balanced formulas after the cursor cancel
        // before we decide whether a single or double closer is still free.
        const runs: { line: number; column: number; count: number }[] = [];
        let raw = '';
        for (let n = line; n <= source.getLineCount(); n++) {
            const text = n === line ? after : source.getLineContent(n);
            if (n !== line && !text.trim()) break;
            const next = scan(text, raw, true);
            raw = next.raw;
            for (const match of next.code.matchAll(/\$+/g)) {
                const column = (n === line ? code.length : 0) + match.index + 1;
                runs.push({ line: n, column, count: match[0].length });
            }
        }
        let available = 0;
        let closer;
        for (const run of runs.reverse()) {
            let left = run.count;
            while (left) {
                if (available) {
                    const consumed = Math.min(left, available);
                    left -= consumed;
                    available -= consumed;
                } else {
                    available = Math.min(2, left);
                    left -= available;
                    closer = { line: run.line, column: run.column + left };
                }
            }
        }
        if (promote && available === 1 && closer) {
            if (closer.line === line && closer.column === code.length + 1) return insert('$', '$');
            return { ...insert('$'), extraDollar: closer };
        }
        return available ? insert('$') : insert('$', promote ? '$$' : '$');
    }

    // Tab leaves the innermost pair first, including pairs restored from disk.
    tab(source: Source, line: number, column: number) {
        const text = source.getLineContent(line);
        const after = text.slice(column - 1);
        const close = /^(?:\\right\s*(?:\\[a-zA-Z]+|\\.|[^\s])|\\[)\]}]|[)\]}$])/.exec(after)?.[0];
        if (!close) return 0;
        const state = copy(this.start(source, line));
        const probe = scan(text.slice(0, column - 1) + close, state.raw, true);
        if (probe.raw || !probe.code.endsWith(close)) return 0;
        advance(state, probe.code.slice(0, -close.length));
        if (close === '$') {
            if (!state.math) return 0;
            return state.math === 2 && after.startsWith('$$') ? 2 : 1;
        }
        const open = directions.get(close.startsWith('\\right') ? '\\right' : close)?.[0];
        if (!open || !state.depth.get(open)) return 0;
        return close === '}' && after.startsWith('}{') ? 2 : close.length;
    }

    sizedCommand(source: Source, line: number, column: number, name: string) {
        const end = sized.get('\\' + name);
        if (!end) return;
        const text = source.getLineContent(line);
        const { code, raw } = scan(text, this.start(source, line).raw, true);
        const left = /\\left\s*\\[a-zA-Z]+$/.exec(code.slice(0, column - 1));
        if (!left || raw || /[a-zA-Z]/.test(text[column - 1] ?? '')) return;
        if (!this.spare(source, line, column, '\\left', 1, left.index + 1))
            return '\\right' + end;
        return;
    }

    key(source: Source, line: number, column: number, key: string): Change | undefined {
        const text = source.getLineContent(line);
        const before = text.slice(0, column - 1);
        const after = text.slice(column - 1);
        const initial = this.start(source, line);
        const probe = scan(before + key, initial.raw, true);
        if (probe.raw || !probe.code.endsWith(key)) return insert(key);
        const code = probe.code.slice(0, -key.length);
        const state = copy(initial);
        if (key === '$') return this.dollar(source, line, state, code, after);

        const slash = code.endsWith('\\');
        const prefix = slash ? code.slice(0, -1) : code;
        const symbol = slash ? '\\' + key : key;
        const left = /\\left\s*$/.exec(prefix);
        const right = /\\right\s*$/.exec(prefix);
        const end = sized.get(symbol);
        if (left && end) {
            if (this.spare(source, line, column, '\\left', 1, left.index + 1)) return insert(key);
            if (!ordinary.has(symbol) && after.startsWith(end) &&
                (!escaped.has(symbol) || this.spare(source, line, column, symbol, 1, left.index + 1)))
                return insert(key, '\\right');
            if (ordinary.has(symbol) && after.includes(end)) {
                // When adding \left to existing text, reuse a free closing
                // delimiter by inserting only the missing \right command.
                const tail = scan(text, initial.raw, true).code.slice(column - 1);
                const outer = copy(initial);
                advance(outer, prefix.slice(0, left.index));
                for (const match of tail.matchAll(tokens)) {
                    if (match[0] === end && !outer.depth.get(symbol)) {
                        const n = match.index!;
                        return { text: key + after.slice(0, n) + '\\right', replace: n, move: 1 };
                    }
                    advance(outer, match[0]);
                }
            }
            return insert(key, '\\right' + end);
        }
        const closing = /^\\right\s*(?:\\[a-zA-Z]+|\\.|.)/.exec(after)?.[0];
        if (right) {
            if (closing?.endsWith(symbol)) return { ...insert(key), replace: closing.length };
            return after.startsWith(key) ? skip(1) : insert(key);
        }
        if (')]}|>'.includes(key)) {
            advance(state, prefix);
            const fence = state.fences.at(-1);
            const matches = fence?.end === symbol || (!slash && fence?.end === '\\' + key);
            const open = directions.get(matches ? fence.end : symbol)?.[0];
            const nested = open && (state.depth.get(open) ?? 0) > (matches ? fence.depth : 0);
            if (closing?.endsWith(symbol) && !nested) {
                if (matches && state.fences.length > 1 &&
                    this.spare(source, line, column, '\\left', state.fences.length, 0) < state.fences.length)
                    return { text: closing, move: closing.length - Number(slash), back: Number(slash) };
                return { ...skip(closing.length - Number(slash)), back: Number(slash) };
            }
            const escapedOpen = directions.get('\\' + key)?.[0];
            const depth = escapedOpen ? state.depth.get(escapedOpen) ?? 0 : 0;
            if (!nested && !matches && escapedOpen && depth) {
                const end = '\\' + key;
                if (this.spare(source, line, column, escapedOpen, depth, 0) < depth) {
                    const repair = slash ? key : end;
                    return { text: repair, move: repair.length, replace: after.startsWith(key) ? 1 : 0 };
                }
            }
            if (!slash && after.startsWith('\\' + key) && !nested) return skip(2);
            // Repair a half-written expression opened from disk or pasted.
            if (!nested && matches && !closing &&
                !this.spare(source, line, column, '\\left', 1, 0)) {
                const repair = '\\right' + fence.end;
                return { text: repair, move: repair.length - Number(slash),
                    back: Number(slash), replace: after.startsWith(key) ? 1 : 0 };
            }
            if (after.startsWith(key)) return skip(1);
            if (slash && after.startsWith(symbol)) return { ...insert(key), replace: symbol.length };
            return;
        }
        const close = (slash ? escaped : ordinary).get(symbol);
        if (!close) return;
        if (this.spare(source, line, column, symbol, 1, column - Number(slash))) return insert(key);
        // Leave ordinary balanced pairs to Monaco for its native deletion and undo.
        if (slash) {
            // Upgrade a free ] or ) left by the editor without consuming a
            // bracket belonging to an outer expression.
            if (after.startsWith(close[1]!) && this.spare(source, line, column, key, 1, column - 1))
                return { ...insert(key, close), replace: 1 };
            return insert(key, close);
        }
        return;
    }
}
