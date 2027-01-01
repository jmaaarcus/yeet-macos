import React from 'react';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { EditorSettings, fontFamily, readFont } from './EditorSettings';
import { MacSheet } from '../studio/MacSheet';

const invoke = vi.hoisted(() => vi.fn());
const platform = vi.hoisted(() => ({ windows: false }));
vi.mock('@tauri-apps/api/core', () => ({ invoke }));
vi.mock('./platform', () => platform);

function Settings() {
    const [font, change] = React.useState(readFont);
    return <EditorSettings font={font} change={change} />;
}

beforeEach(() => {
    vi.stubGlobal('React', React);
    invoke.mockReset();
    platform.windows = false;
});
afterEach(() => {
    cleanup();
    localStorage.clear();
    vi.unstubAllGlobals();
});

it('persists the selected installed font and size, and checks tools in the chosen distribution', async () => {
    const options = ['/texlive/2025/bin', '/texlive/2024/bin'];
    invoke.mockImplementation(async (cmd, args) => {
        if (cmd === 'editor_fonts') return ['Menlo', '.hidden', 'Menlo'];
        return {
            options, selected: args?.select || options[0],
            tools: args?.select ? ['pdflatex', 'biber'] : ['latex'],
        };
    });
    render(<Settings />);
    expect(await screen.findByText(options[0]!)).toBeTruthy();
    expect(readFont()).toEqual({ name: 'Geist Mono', size: 14 });
    fireEvent.click(screen.getByLabelText('Font name'));
    fireEvent.change(screen.getByLabelText('Find font name'), { target: { value: 'men' } });
    fireEvent.click(screen.getByRole('menuitemradio', { name: 'Menlo' }));
    fireEvent.click(screen.getByLabelText('Font size'));
    fireEvent.click(screen.getByRole('menuitemradio', { name: '18' }));
    expect(readFont()).toEqual({ name: 'Menlo', size: 18 });
    expect(fontFamily(readFont().name)).toContain('"Menlo"');
    const tools = screen.getByRole('group', { name: 'Active typesetters' });
    const row = screen.getByText('Active typesetters').closest('.form-row');
    expect(row?.querySelector('.row-value > .tool-checks')).toBe(tools);
    expect(tools.children).toHaveLength(12);
    const grid = within(tools);
    expect(grid.getAllByLabelText('Unavailable')).toHaveLength(11);
    expect(grid.getByLabelText('Available').parentElement?.textContent).toBe('latex');
    fireEvent.click(screen.getByLabelText('Distribution'));
    fireEvent.click(screen.getByRole('menuitemradio', { name: options[1]! }));
    await waitFor(() => expect(screen.getByLabelText('Distribution').textContent).toBe(options[1]));
    expect(invoke).toHaveBeenCalledWith('tex_distributions', { select: options[1] });
    expect(grid.getAllByLabelText('Available').map(el => el.parentElement?.textContent)).toEqual(['pdflatex', 'biber']);
});

it('offers a download when no distribution exists and rechecks when Yeet regains focus', async () => {
    let installed = false;
    invoke.mockImplementation(async cmd => cmd === 'editor_fonts' ? [] : installed
        ? { options: ['/bin/tex'], selected: '/bin/tex', tools: ['dvips'] }
        : { options: [], selected: null, tools: [] });
    render(<Settings />);
    fireEvent.click(await screen.findByRole('button', { name: 'Unavailable' }));
    const prompt = screen.getByRole('dialog', { name: 'Install LaTeX distribution' });
    fireEvent.click(within(prompt).getByRole('button', { name: /Download MacTeX/ }));
    expect(invoke).toHaveBeenCalledWith('open_tex_install');
    expect(screen.getAllByLabelText('Unavailable')).toHaveLength(12);
    installed = true;
    fireEvent.focus(window);
    expect(await screen.findByText('/bin/tex')).toBeTruthy();
    expect(screen.queryByRole('dialog')).toBeNull();
});

it('offers TeX Live on Windows and dismisses only the installer on Escape', async () => {
    platform.windows = true;
    invoke.mockImplementation(async cmd => cmd === 'editor_fonts' ? [] : { options: [], selected: null, tools: [] });
    const close = vi.fn();
    render(<MacSheet title="Settings" close={close}><Settings /></MacSheet>);
    fireEvent.click(await screen.findByRole('button', { name: 'Unavailable' }));
    const prompt = screen.getByRole('dialog', { name: 'Install LaTeX distribution' });
    const download = within(prompt).getByRole('button', { name: /Download TeX Live/ });
    fireEvent.keyDown(download, { key: 'Escape' });
    expect(close).not.toHaveBeenCalled();
    expect(screen.getByRole('dialog').getAttribute('aria-labelledby')).toBe(screen.getByText('Settings').id);
    expect(invoke).not.toHaveBeenCalledWith('open_tex_install');
});
