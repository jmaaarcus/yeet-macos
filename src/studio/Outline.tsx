import { useEffect, useMemo, useState } from 'react';
import { sectionList, type Manuscript } from './document';

type Section = ReturnType<typeof sectionList>[number];

// Keep the full index for edits and moves, even when a preceding branch is hidden.
function outlineRows(sections: Section[]) {
    const ancestors: number[] = [];
    return sections.map((section, index) => {
        while (ancestors.length && ancestors.at(-1)! >= section.level) ancestors.pop();
        const depth = ancestors.length;
        const parent = (sections[index + 1]?.level ?? -1) > section.level;
        if (parent) ancestors.push(section.level);
        return { section, index, depth, parent };
    });
}

// The workspace owns disclosure state so switching panels doesn't reset the tree.
export function useOutline({ files, root }: Pick<Manuscript,'files'|'root'>, storage?: string) {
    const sections = useMemo(() => sectionList({ files, root }), [files, root]);
    const rows = useMemo(() => outlineRows(sections), [sections]);
    const [collapsed, setCollapsed] = useState(() => {
        const initial = new Set<string>();
        if (storage && localStorage.getItem(storage))
            return new Set<string>(JSON.parse(localStorage.getItem(storage)!));
        if (rows.length > 15) {
            for (const row of rows) {
                if (!row.depth && row.parent) initial.add(row.section.key);
            }
        }
        return initial;
    });
    useEffect(() => {
        if (storage) localStorage.setItem(storage, JSON.stringify([...collapsed]));
    }, [storage, collapsed]);
    const visible = useMemo(() => {
        let hiddenBelow = Infinity;
        return rows.filter(({ section, parent, depth }) => {
            if (depth > hiddenBelow) return false;
            hiddenBelow = parent && collapsed.has(section.key) ? depth : Infinity;
            return true;
        });
    }, [rows, collapsed]);
    return { sections, visible, collapsed, setCollapsed };
}
