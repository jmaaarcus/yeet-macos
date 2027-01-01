import React from 'react';
import { act, cleanup, fireEvent, render, renderHook, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { FileVersions, useDiskChanges, type DiskVersion } from './FileVersions';

const invoke = vi.hoisted(() => vi.fn());
vi.mock('@tauri-apps/api/core', () => ({ invoke }));
beforeEach(() => {
    vi.stubGlobal('React', React);
    invoke.mockReset();
});
afterEach(() => {
    cleanup();
    vi.useRealTimers();
    vi.unstubAllGlobals();
});

it('shows both sides of the first change and offers all three actions', () => {
    const choose = vi.fn();
    const prefix = 'start of a long paragraph '.repeat(18);
    const version = { file: 'chapters/bản thảo.tex', disk: prefix + 'outside' };
    const props = { local: prefix + 'inside', busy: false, choose };
    const { rerender } = render(<FileVersions version={version} {...props} />);
    const dialog = screen.getByRole('dialog', { name: 'File changed on disk' });
    expect(screen.getByText(version.file)).toBeTruthy();
    expect(screen.getByText(/inside$/)).toBeTruthy();
    expect(screen.getByText(/outside$/)).toBeTruthy();
    for (const name of ['Keep Yeet', 'Use Disk', 'Cancel']) {
        fireEvent.click(screen.getByRole('button', { name }));
    }
    fireEvent.keyDown(dialog, { key: 'Escape' });
    expect(choose.mock.calls).toEqual([['yeet'], ['disk'], ['cancel'], ['cancel']]);
    rerender(
        <FileVersions {...props} version={{ ...version, disk: '', revised: true }} busy />,
    );
    expect(screen.getByRole('dialog', { name: 'File changed again' })).toBeTruthy();
    expect(screen.getByText('Empty file')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Use Disk' }));
    fireEvent.keyDown(dialog, { key: 'Escape' });
    expect(choose).toHaveBeenCalledTimes(4);
});

it('checks on focus and while visible, ignoring stale responses and pausing for sheets', async () => {
    vi.useFakeTimers();
    const show = vi.fn();
    const change = { file: 'main.tex', disk: 'edited' };
    let finish!: (change: DiskVersion) => void;
    invoke
        .mockImplementationOnce(
            () =>
                new Promise((resolve) => {
                    finish = resolve;
                }),
        )
        .mockResolvedValue(null);
    const { rerender, unmount } = renderHook(
        ({ folder, paused }) => useDiskChanges(folder, paused, show),
        { initialProps: { folder: '/first', paused: false } },
    );
    await act(async () => {
        await vi.advanceTimersByTimeAsync(2000);
    });
    expect(invoke).toHaveBeenCalledTimes(1);
    rerender({ folder: '/next', paused: false });
    await act(async () => {
        finish(change);
    });
    expect(show).not.toHaveBeenCalled();
    expect(invoke).toHaveBeenLastCalledWith('disk_change', { tab: '/next' });
    await act(async () => {
        await vi.advanceTimersByTimeAsync(2000);
    });
    expect(invoke).toHaveBeenCalledTimes(3);
    invoke.mockResolvedValueOnce(change);
    await act(async () => {
        fireEvent.focus(window);
    });
    expect(show).toHaveBeenCalledWith(change);
    rerender({ folder: '/next', paused: true });
    await act(async () => {
        fireEvent.focus(window);
        await vi.advanceTimersByTimeAsync(4000);
    });
    expect(invoke).toHaveBeenCalledTimes(4);
    unmount();
});

it('reconciles changes from Finder without opening a text conflict prompt', async () => {
    const show = vi.fn();
    const sync = vi.fn().mockResolvedValue(undefined);
    invoke.mockResolvedValueOnce({ tree: true });
    const hook = renderHook(() => useDiskChanges('/project', false, show, sync));
    await act(async () => {});
    expect(sync).toHaveBeenCalledOnce();
    expect(show).not.toHaveBeenCalled();
    hook.unmount();
});
