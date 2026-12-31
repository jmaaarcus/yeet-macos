import { relaunch } from '@tauri-apps/plugin-process';
import { check, type Update } from '@tauri-apps/plugin-updater';

let release: Update | null = null;
let running = false;
export async function updates(
    manual: boolean,
    message: (s: string) => void,
    ready: () => void,
) {
    if (running || release) return;
    const last = Number(localStorage.getItem('lastCheck'));
    if (!manual && Date.now() - last < 86400000) return;
    running = true;
    let update: Update | null = null;
    try {
        if (manual) message('Checking for updates…');
        update = await check({ timeout: 12000 });
        if (update) {
            await update.download();
            release = update;
            ready();
            message('Yeet ' + update.version + ' will install on quit.');
        } else if (manual) message('Yeet is up to date.');
        localStorage.setItem('lastCheck', String(Date.now()));
    } catch {
        if (update && release !== update) await update.close().catch(() => {});
        if (manual) message('Couldn’t check for updates. Try again later.');
    } finally {
        running = false;
    }
}
export async function install(restart = false) {
    const update = release;
    if (!update) return;
    release = null;
    try {
        await update.install();
        if (restart) await relaunch();
    } finally {
        await update.close().catch(() => {});
    }
}
