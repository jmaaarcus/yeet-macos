export const windows = /Windows/i.test(navigator.userAgent);
export const shortcut = (label: string) =>
    windows ? label.replaceAll('⇧', 'Shift+').replaceAll('⌥', 'Alt+').replaceAll('⌘', 'Ctrl+') : label;
export const trashLabel = windows ? 'Recycle Bin' : 'Trash';
export const displayPath = (path: string) => windows
    ? path.replace(/^\\\\\?\\UNC\\/i, '\\\\').replace(/^\\\\\?\\/, '')
    : path;
