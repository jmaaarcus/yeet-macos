import { beforeEach, expect, it, vi } from 'vitest'
import { check, type Update } from '@tauri-apps/plugin-updater'
import { relaunch } from '@tauri-apps/plugin-process'

vi.mock('@tauri-apps/plugin-updater', () => ({ check: vi.fn() }))
vi.mock('@tauri-apps/plugin-process', () => ({ relaunch: vi.fn() }))
beforeEach(() => {
    vi.resetModules()
    vi.resetAllMocks()
    localStorage.clear()
})
function release() {
    return { version: '0.1.1', download: vi.fn(), install: vi.fn(), close: vi.fn().mockResolvedValue(undefined) }
}
it('checks daily and honors an explicit check', async () => {
    const { updates } = await import('./updates')
    vi.mocked(check).mockResolvedValue(null)
    const message = vi.fn()
    await updates(false, message, vi.fn())
    await updates(false, message, vi.fn())
    expect(check).toHaveBeenCalledTimes(1)
    expect(message).not.toHaveBeenCalled()
    await updates(true, message, vi.fn())
    expect(check).toHaveBeenCalledTimes(2)
    expect(message).toHaveBeenLastCalledWith('Yeet is up to date.')
})
it('downloads once and waits for a safe restart', async () => {
    const { updates, install } = await import('./updates')
    const next = release()
    vi.mocked(check).mockResolvedValue(next as unknown as Update)
    const ready = vi.fn()
    await Promise.all([updates(true, vi.fn(), ready), updates(false, vi.fn(), ready)])
    expect(next.download).toHaveBeenCalledTimes(1)
    expect(ready).toHaveBeenCalledTimes(1)
    expect(next.install).not.toHaveBeenCalled()
    await install(true)
    await install()
    expect(next.install).toHaveBeenCalledTimes(1)
    expect(relaunch).toHaveBeenCalledTimes(1)
    expect(next.close).toHaveBeenCalledTimes(1)
})
it('releases a failed download without scheduling an install and allows retry', async () => {
    const { updates, install } = await import('./updates')
    const next = release()
    next.download.mockRejectedValueOnce(new Error('offline'))
    vi.mocked(check).mockResolvedValue(next as unknown as Update)
    const ready = vi.fn()
    await updates(false, vi.fn(), ready)
    await install()
    expect(ready).not.toHaveBeenCalled()
    expect(next.install).not.toHaveBeenCalled()
    expect(next.close).toHaveBeenCalledTimes(1)
    await updates(false, vi.fn(), ready)
    await install()
    expect(next.install).toHaveBeenCalledTimes(1)
    expect(relaunch).not.toHaveBeenCalled()
})
