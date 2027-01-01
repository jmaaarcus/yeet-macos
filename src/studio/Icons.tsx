import { useSyncExternalStore } from 'react';

import * as Fallback from '@phosphor-icons/react';

const names = new Set<string>();
const listeners = new Set<() => void>();
let symbols: Record<string, string> = {};
const snapshot = () => symbols;
function subscribe(fn: () => void) {
    listeners.add(fn);
    return () => {
        listeners.delete(fn);
    };
}

// One AppKit request for the workspace. Browser builds and missing symbols
// use the matching vector icon without shipping any system artwork.
function symbol(name: string, Icon: Fallback.Icon) {
    names.add(name);
    return function SymbolIcon(
        props: Pick<Fallback.IconProps, 'weight' | 'style' | 'className' | 'aria-label'>,
    ) {
        const image = useSyncExternalStore(subscribe, snapshot)[name];
        if (!image) return <Icon {...props} />;
        const mask = 'url("data:image/png;base64,' + image + '") center / contain no-repeat';
        return (
            <svg
                data-symbol={name}
                className={props.className}
                aria-label={props['aria-label']}
                aria-hidden={props['aria-label'] ? undefined : true}
                style={{ backgroundColor: 'currentColor', WebkitMask: mask, mask, ...props.style }}
            />
        );
    };
}

export const Archive = symbol('archivebox', Fallback.Archive);
export const ArrowClockwise = symbol('arrow.clockwise', Fallback.ArrowClockwise);
export const ArrowCounterClockwise = symbol(
    'arrow.counterclockwise',
    Fallback.ArrowCounterClockwise,
);
export const UndoArrow = symbol('arrow.uturn.backward', Fallback.ArrowCounterClockwise);
export const RedoArrow = symbol('arrow.uturn.forward', Fallback.ArrowClockwise);
export const ArrowDown = symbol('arrow.down', Fallback.ArrowDown);
export const ArrowLeft = symbol('chevron.left', Fallback.ArrowLeft);
export const ArrowRight = symbol('arrow.right', Fallback.ArrowRight);
export const ArrowSquareOut = symbol('arrow.up.right.square', Fallback.ArrowSquareOut);
export const ArrowUp = symbol('arrow.up', Fallback.ArrowUp);
export const Article = symbol('text.alignleft', Fallback.Article);
export const Books = symbol('books.vertical', Fallback.Books);
export const CaretLeft = symbol('chevron.left', Fallback.CaretLeft);
export const CaretRight = symbol('chevron.right', Fallback.CaretRight);
export const PickerArrows = symbol('chevron.up.chevron.down', Fallback.CaretUpDown);
export const Upload = symbol('square.and.arrow.up', Fallback.UploadSimple);
export const Check = symbol('checkmark', Fallback.Check);
export const CheckCircle = symbol('checkmark.circle', Fallback.CheckCircle);
export const ClockCounterClockwise = symbol(
    'clock.arrow.circlepath',
    Fallback.ClockCounterClockwise,
);
export const Columns = symbol('rectangle.split.2x1', Fallback.Columns);
export const Dice = symbol('dice', Fallback.DiceFive);
export const Eye = symbol('eye', Fallback.Eye);
export const EyeSlash = symbol('eye.slash', Fallback.EyeSlash);
export const FormatCode = symbol('text.indentleft', Fallback.TextIndent);
export const Copy = symbol('doc.on.doc', Fallback.Copy);
export const Trash = symbol('trash', Fallback.Trash);
export const Pencil = symbol('pencil', Fallback.Pencil);
export const FileText = symbol('doc.text', Fallback.FileText);
export const Files = symbol('doc.on.doc', Fallback.Files);
export const FitPage = symbol('arrow.down.right.and.arrow.up.left', Fallback.ArrowsIn);
export const FloppyDisk = symbol('square.and.arrow.down', Fallback.FloppyDisk);
export const Settings = symbol('gearshape', Fallback.Gear);
export const Folder = symbol('folder', Fallback.Folder);
export const FolderOpen = symbol('folder', Fallback.FolderOpen);
export const Image = symbol('photo', Fallback.Image);
export const ListBullets = symbol('list.bullet', Fallback.ListBullets);
export const MagnifyingGlass = symbol('magnifyingglass', Fallback.MagnifyingGlass);
export const Minus = symbol('minus', Fallback.Minus);
export const Moon = symbol('moon', Fallback.Moon);
export const PaperPlaneTilt = symbol('paperplane', Fallback.PaperPlaneTilt);
export const Paperclip = symbol('paperclip', Fallback.Paperclip);
export const InfinityIcon = symbol('infinity', Fallback.InfinityIcon);
export const XCircle = symbol('xmark.circle', Fallback.XCircle);
export const Plus = symbol('plus', Fallback.Plus);
export const Quotes = symbol('quote.opening', Fallback.Quotes);
export const SidebarSimple = symbol('sidebar.left', Fallback.SidebarSimple);
export const SignOut = symbol('rectangle.portrait.and.arrow.right', Fallback.SignOut);
export const Sparkle = symbol('sparkles', Fallback.Sparkle);
export const SquareHalf = symbol('rectangle.lefthalf.inset.filled', Fallback.SquareHalf);
export const Star = symbol('star.fill', Fallback.Star);
export const Play = symbol('play.fill', Fallback.Play);
export const Stop = symbol('stop.fill', Fallback.Stop);
export const Sun = symbol('sun.max', Fallback.Sun);
export const WarningCircle = symbol('exclamationmark.circle', Fallback.WarningCircle);
export const X = symbol('xmark', Fallback.X);

if (typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window) {
    void import('@tauri-apps/api/core')
        .then(({ invoke }) =>
            invoke<Record<string, string> | null>('studio_symbols', { names: [...names] }),
        )
        .then((result) => {
            if (!result) return;
            symbols = result;
            if (result.accent)
                document.documentElement.style.setProperty('--mac-accent', result.accent);
            listeners.forEach((fn) => fn());
        })
        .catch(() => {
            /* Use vector fallbacks on hosts without AppKit. */
        });
}
