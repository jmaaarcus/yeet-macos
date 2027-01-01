const host = document.getElementById('root')!;
function explain(reason: unknown) {
    if (host.children.length) return;
    const p = document.createElement('pre');
    p.style.cssText =
        'padding:56px 28px;white-space:pre-wrap;font:14px -apple-system';
    p.textContent = 'Yeet couldn’t start.\n' + String(reason);
    host.append(p);
}
window.addEventListener('error', (event) =>
    explain(event.error ?? event.message),
);
window.addEventListener('unhandledrejection', (event) => explain(event.reason));
void import('./start').catch(explain);
