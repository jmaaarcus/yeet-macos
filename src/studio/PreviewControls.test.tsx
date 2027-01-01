import React from 'react';

import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { editText } from './find';
import { FindBar } from './FindBar';
import { MediaPreview } from './MediaPreview';
import { PreviewName } from './PreviewControls';
import { Visual } from './Visual';

vi.mock('../components/editor/pdf-view', () => ({
    PdfView: ({
        onPage,
        readingKey,
        jumpPage,
    }: {
        onPage: (page: { current: number; count: number; fit: number }) => void;
        readingKey: string;
        jumpPage: { number: number };
    }) => (
        <button
            onClick={() => onPage({ current: 1, count: 45, fit: 72 })}
            data-offset={readingKey}
            data-target={jumpPage.number}
        >
            Load pages
        </button>
    ),
}));

let dock: HTMLDivElement;
beforeEach(() => {
    vi.stubGlobal('React', React);
    dock = document.createElement('div');
    document.body.appendChild(dock);
});
afterEach(() => {
    cleanup();
    dock.remove();
    localStorage.clear();
    vi.unstubAllGlobals();
});
it('keeps standalone PDF controls in the footer and restores zoom only for that file', () => {
    const close = vi.fn();
    const preview = (
        <MediaPreview
            file="a.pdf"
            data="JVBERg=="
            storage="a"
            dock={dock}
        />
    );
    const tree = render(<>
        <PreviewName file="a.pdf" close={close} />
        {preview}
    </>);
    const pages = screen.getByText('Load pages');
    expect(pages.getAttribute('data-offset')).toBe('a:offset');
    fireEvent.click(pages);
    const number = screen.getByLabelText('Page number');
    expect(dock.contains(number)).toBe(true);
    for (const n of ['46', '2.5', '0']) {
        fireEvent.change(number, { target: { value: n } });
        fireEvent.blur(number);
        expect(pages.getAttribute('data-target')).toBe('1');
    }
    fireEvent.change(number, { target: { value: '11' } });
    fireEvent.blur(number);
    expect(pages.getAttribute('data-target')).toBe('11');
    fireEvent.click(screen.getByLabelText('Zoom in'));
    expect(localStorage.getItem('a:zoom')).toBe('110');
    fireEvent.click(screen.getByLabelText('Close preview'));
    expect(close).toHaveBeenCalledOnce();
    tree.unmount();
    expect(dock.childElementCount).toBe(0);
    const photo = render(
        <MediaPreview file="b.png" data="AA==" storage="b" dock={dock} />,
    );
    expect(screen.queryByLabelText('Page number')).toBeNull();
    expect(dock.contains(screen.getByText('100%'))).toBe(true);
    fireEvent.click(screen.getByLabelText('Zoom in'));
    expect(screen.getByText('125%')).toBeTruthy();
    photo.unmount();
    const back = render(preview);
    expect(dock.contains(screen.getByText('110%'))).toBe(true);
    fireEvent.click(screen.getByText('Load pages'));
    fireEvent.click(screen.getByTitle('Fit page'));
    back.unmount();
    render(preview);
    expect(screen.getByText('72%')).toBeTruthy();
    fireEvent.click(screen.getByTitle('Fit page'));
    expect(screen.getByText('Load pages').getAttribute('data-target')).toBe('1');
    expect(screen.getByText('72%')).toBeTruthy();
    fireEvent.click(screen.getByTitle('Fit width'));
    fireEvent.click(screen.getByLabelText('Zoom out'));
    expect(screen.getByText('90%')).toBeTruthy();
});
it('uses the same footer navigation for the compilation result', () => {
    render(
        <Visual
            dock={dock}
            preview={{ data: new Uint8Array([1]), key: 'result', warnings: [] }}
            doc={{ files: { 'main.tex': '' }, root: 'main.tex' }}
            building={false}
            failure=""
            jump={vi.fn()}
            onPoint={undefined}
            spot={undefined}
        />,
    );
    fireEvent.click(screen.getByText('Load pages'));
    expect(dock.contains(screen.getByLabelText('Page number'))).toBe(true);
    fireEvent.click(screen.getByLabelText('Zoom in'));
    expect(dock.contains(screen.getByText('110%'))).toBe(true);
    expect(screen.queryByRole('button', { name: /Save PDF/ })).toBeNull();
});
it('exposes all three Find modes directly and handles invalid patterns safely', () => {
    const close = vi.fn(), apply = vi.fn();
    render(
        <FindBar
            editor={null}
            files={{ 'a.tex': 'one One' }}
            file="a.tex"
            open={vi.fn()}
            apply={apply}
            start={{ query: 'one', replace: true }}
            close={close}
        />,
    );
    const input = screen.getByRole('textbox', { name: 'Find' });
    expect(document.activeElement).toBe(input);
    const field = input.closest('.search-field')!;
    expect(field.querySelector('button')).toBeNull();
    const controls = field.nextElementSibling!;
    expect([...controls.querySelectorAll('button[aria-pressed]')].map(b => b.getAttribute('aria-label')))
        .toEqual(['Match case', 'Use regular expression', 'Find and replace in project']);
    expect(controls.lastElementChild).toBe(screen.getByTitle('Close search (Esc)'));
    expect(screen.queryByLabelText('Find options')).toBeNull();
    expect(screen.getByRole('status').textContent).toBe('1 / 2');
    fireEvent.click(screen.getByLabelText('Match case'));
    expect(screen.getByRole('status').textContent).toBe('1 / 1');
    fireEvent.click(screen.getByLabelText('Use regular expression'));
    fireEvent.change(input, { target: { value: '[' } });
    expect(screen.getByRole('status').textContent).toBe('Invalid regex');
    fireEvent.click(screen.getByText('Replace all'));
    expect(apply).not.toHaveBeenCalled();
    fireEvent.keyDown(input, { key: 'Escape' });
    expect(close).toHaveBeenCalledOnce();
});
it('navigates a project, wraps, then replaces in the current file or all drafts', () => {
    const start = { query: 'one', replace: true };
    const original = { 'a.tex': 'one', 'b.tex': 'One one', 'refs.bib': 'none' };
    let draft: Record<string, string> = original;
    function Project() {
        const [file, open] = React.useState('a.tex');
        const [files, setFiles] = React.useState(draft);
        return (
            <FindBar
                editor={null}
                files={files}
                file={file}
                open={open}
                apply={patches => {
                    draft = { ...files };
                    for (const [name, edits] of patches) draft[name] = editText(files[name]!, edits);
                    setFiles(draft);
                }}
                start={start}
                close={vi.fn()}
            />
        );
    }
    render(<Project />);
    const project = screen.getByLabelText('Find and replace in project');
    const sub = screen.getByLabelText('Replace with');
    fireEvent.click(project);
    expect(screen.getByRole('status').textContent).toBe('1 / 4');
    fireEvent.keyDown(screen.getByRole('textbox', { name: 'Find' }), { key: 'Enter', shiftKey: true });
    expect(screen.getByText('refs.bib')).toBeTruthy();
    fireEvent.click(screen.getByTitle('Next (Enter)'));
    expect(screen.getByText('a.tex')).toBeTruthy();
    fireEvent.change(sub, { target: { value: 'two' } });
    fireEvent.click(screen.getByText('Replace'));
    expect(draft).toEqual({ ...original, 'a.tex': 'two' });
    expect(screen.getByText('b.tex')).toBeTruthy();
    fireEvent.click(project);
    fireEvent.click(screen.getByText('Replace all'));
    expect(draft).toEqual({ 'a.tex': 'two', 'b.tex': 'two two', 'refs.bib': 'none' });
    fireEvent.change(screen.getByRole('textbox', { name: 'Find' }), { target: { value: '(t)wo' } });
    fireEvent.click(screen.getByLabelText('Use regular expression'));
    fireEvent.change(sub, { target: { value: '\\textbf{$1}' } });
    fireEvent.click(project);
    fireEvent.click(screen.getByText('Replace all'));
    expect(draft).toEqual({
        'a.tex': '\\textbf{t}', 'b.tex': '\\textbf{t} \\textbf{t}', 'refs.bib': 'none',
    });
});
it('bounds Find when the editor shrinks and remembers the dragged position on reopen', () => {
    let redraw = () => {};
    vi.stubGlobal(
        'ResizeObserver',
        class {
            constructor(notify: () => void) {
                redraw = notify;
            }
            observe() {}
            disconnect() {}
        },
    );
    let width = 900;
    const canvas = document.createElement('div');
    Object.defineProperties(canvas, {
        clientWidth: { get: () => width },
        clientHeight: { value: 600 },
    });
    const find = (
        <FindBar
            editor={null}
            files={{ 'a.tex': '' }}
            file="a.tex"
            open={vi.fn()}
            apply={vi.fn()}
            close={vi.fn()}
            start={{ query: '', replace: false }}
        />
    );
    const mount = () => {
        const tree = render(find);
        const panel = screen.getByRole('search');
        Object.defineProperties(panel, {
            offsetParent: { value: canvas },
            offsetWidth: { get: () => Math.min(478, width - 16) },
            offsetHeight: { value: 50 },
            setPointerCapture: { value: vi.fn() },
            hasPointerCapture: { value: () => true },
        });
        redraw();
        return { tree, panel };
    };
    const { tree, panel } = mount();
    expect(panel.style.left).toBe('414px');
    fireEvent.pointerDown(panel, {
        pointerId: 1,
        button: 0,
        clientX: 4,
        clientY: 4,
    });
    fireEvent.pointerMove(panel, { pointerId: 1, clientX: 235, clientY: 910 });
    fireEvent.lostPointerCapture(panel, { pointerId: 1 });
    expect(panel.style.left).toBe('231px');
    expect(panel.style.top).toBe('542px');
    width = 300;
    redraw();
    expect(panel.style.left).toBe('8px');
    tree.unmount();
    width = 900;
    const reopened = mount().panel;
    expect(reopened.style.left).toBe('231px');
    expect(reopened.style.top).toBe('542px');
});
