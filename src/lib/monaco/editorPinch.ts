import type { editor } from 'monaco-editor';
import { bindPinch } from '../../components/editor/pinch';
import { latexOptions } from './latexOptions';

export function bindEditorPinch(ed: editor.IStandaloneCodeEditor, remember: (size: number) => void) {
    const node = ed.getDomNode();
    if (!node) return;
    const fontSize = () => ed.getRawOptions().fontSize ?? latexOptions.fontSize!;
    return bindPinch(node, 9, 40, fontSize, (size, x, y) => {
        // Word wrap can move the line even when the scroll offset is unchanged.
        // Keep the pointed character at its previous height without moving the caret.
        const pos = ed.getTargetAtClientPoint(x, y)?.position;
        const top = () => pos ? ed.getTopForPosition(pos.lineNumber, pos.column) : 0;
        const offset = top() - ed.getScrollTop();
        ed.updateOptions({ fontSize: size });
        if (pos) ed.setScrollTop(top() - offset);
        remember(size);
    });
}
