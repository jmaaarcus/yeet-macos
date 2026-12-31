import EditorWorker from 'monaco-editor/esm/vs/editor/editor.worker?worker'
// Monaco editor initialization - runs once at app startup.
// Pre-registers LaTeX syntax and themes to avoid per-mount overhead.
//
// P2 bundle: the slim entry point `monaco-editor/esm/vs/editor/editor.api`
// re-exports just the surfaces we use (editor, languages, KeyMod, KeyCode,
// Range, MarkerSeverity, Uri, Position, …). The default `monaco-editor`
// entry instead pulls `editor.main`, which transitively registers ALL basic
// languages (CSS/HTML/JSON/TS/…) and contributions we don't need — that was
// a 3.6 MB raw / 926 KB gzip chunk (`editor.api2`) per vite build. Slimming
// to `editor.api` keeps LaTeX working (the only language we register) and
// also keeps @monaco-editor/react happy via `loader.config({ monaco })`.
import type * as Monaco from 'monaco-editor';

import {
    languageConfiguration,
    LATEX_LANGUAGE_ID,
    monarchTokensProvider,
} from '@/lib/monaco/latex-language';
import {
    DARK_THEME,
    darkTheme,
    LIGHT_THEME,
    lightTheme,
} from '@/lib/monaco/latex-theme';
import { logger } from '@/lib/logger';

let initialized = false;

/**
 * Initialize Monaco editor with LaTeX support.
 * Must be called once before any editor mounts.
 * Safe to call multiple times - subsequent calls are no-ops.
 */
export function initializeMonaco(monaco: typeof Monaco): void {
    if (initialized) return;

    initialized = true;

    // Register LaTeX language once
    const registeredLanguages = monaco.languages.getLanguages();
    if (!registeredLanguages.some((lang) => lang.id === LATEX_LANGUAGE_ID)) {
        monaco.languages.register({ id: LATEX_LANGUAGE_ID });
        monaco.languages.setMonarchTokensProvider(
            LATEX_LANGUAGE_ID,
            monarchTokensProvider,
        );
        monaco.languages.setLanguageConfiguration(
            LATEX_LANGUAGE_ID,
            languageConfiguration,
        );
    }

    // Define themes once
    monaco.editor.defineTheme(LIGHT_THEME, lightTheme);
    monaco.editor.defineTheme(DARK_THEME, darkTheme);

    logger.debug('[Monaco] LaTeX language initialized');
}

/**
 * Preload Monaco editor module AND wire it into @monaco-editor/react's loader.
 *
 * Loader wiring matters: by default the loader fetches Monaco from a CDN at
 * runtime, which would (a) re-introduce the bundle we just trimmed and
 * (b) require network access in the Tauri webview. Calling
 * `loader.config({ monaco })` BEFORE `MonacoEditor` mounts makes the React
 * wrapper use our slim in-bundle instance instead of the CDN.
 *
 * Idempotent — safe to call more than once.
 */
export async function preloadMonaco(): Promise<void> {
    try {
        self.MonacoEnvironment = { getWorker:()=>new EditorWorker() };
        const monaco = await import(
            'monaco-editor/esm/vs/editor/editor.api'
        );
        initializeMonaco(monaco);
        // Wire the preloaded Monaco into the loader used by
        // @monaco-editor/react so the React wrapper reuses the same
        // instance (no second CDN fetch, no double-init). We reach the
        // loader through the React wrapper's named export so we never
        // have to add @monaco-editor/loader as a direct dep (it's a
        // transitive dep that rolldown sometimes refuses to resolve when
        // appearing as a top-level dynamic specifier).
        try {
            const { loader } = await import('@monaco-editor/react');
            loader.config({ monaco });
        } catch {
            // @monaco-editor/react unavailable (e.g. unit tests). Direct
            // monaco imports still work; the React wrapper would just
            // bootstrap its own CDN load.
        }
    } catch (error) {
        console.error('[Monaco] Failed to preload:', error);
    }
}
