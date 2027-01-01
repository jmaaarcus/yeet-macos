import { useEffect, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { latexOptions } from '../lib/monaco/latexOptions';
import { ArrowSquareOut, CheckCircle, XCircle } from '../studio/Icons';
import { FormRow, MacSheet, SettingsCard } from '../studio/MacSheet';
import { Picker } from '../studio/Picker';
import { windows } from './platform';
import { readPosition, storePosition } from './positions';

const defaultFont = 'Geist Mono';
const sizes = Array.from({ length: 32 }, (_, i) => String(i + 9));
const tools = [
    'latex', 'pdflatex', 'lualatex', 'dvips',
    'dvipdfm', 'dvipdfmx', 'bibtex', 'bibtex8',
    'biber', 'makeindex', 'platex', 'xelatex',
];

export type EditorFont = { name: string; size: number };

export function readFont(): EditorFont {
    const size = readPosition('editorFontSize');
    return {
        name: readPosition('editorFontName') || defaultFont,
        size: size && sizes.includes(size) ? Number(size) : latexOptions.fontSize!,
    };
}

export function fontFamily(name: string) {
    return name === defaultFont ? latexOptions.fontFamily! : JSON.stringify(name) + ', ' + latexOptions.fontFamily!;
}

type Distribution = { options: string[]; selected: string | null; tools: string[] };

export function EditorSettings({ font, change }: { font: EditorFont; change: (font: EditorFont) => void }) {
    const [families, setFamilies] = useState<string[]>([]);
    const [distribution, setDistribution] = useState<Distribution | null>(null);
    const [install, showInstall] = useState(false);
    const [saving, setSaving] = useState(false);
    const [error, setError] = useState('');
    const [linkError, setLinkError] = useState('');
    useEffect(() => {
        void invoke<string[]>('editor_fonts').then((names) => {
            setFamilies([...new Set(names)].filter(n => n && !n.startsWith('.') && n !== defaultFont)
                .sort((a, b) => a.localeCompare(b)));
        }).catch(() => setFamilies(windows ? ['Cascadia Mono', 'Consolas', 'Courier New'] : ['Menlo', 'Monaco', 'Courier']));
    }, []);
    useEffect(() => {
        let cancelled = false;
        const refresh = () => {
            void invoke<Distribution>('tex_distributions').then(data => {
                if (!cancelled) {
                    setDistribution(data);
                    setError('');
                    if (data.selected) showInstall(false);
                }
            }).catch(e => { if (!cancelled) setError(String(e)); });
        };
        refresh();
        window.addEventListener('focus', refresh);
        return () => {
            cancelled = true;
            window.removeEventListener('focus', refresh);
        };
    }, []);
    async function chooseDistribution(select: string) {
        setSaving(true);
        try {
            setDistribution(await invoke<Distribution>('tex_distributions', { select }));
            setError('');
        } catch (e) {
            setError(String(e));
        } finally {
            setSaving(false);
        }
    }
    const available = new Set(distribution?.tools);
    const installer = windows ? 'TeX Live' : 'MacTeX';
    return (
        <>
            <SettingsCard title="Editor">
                <Picker
                    label="Font name"
                    value={font.name}
                    options={[defaultFont, ...families]}
                    search={query => name => name.toLowerCase().includes(query.toLowerCase())}
                    choose={name => {
                        storePosition('editorFontName', name);
                        change({ ...font, name });
                    }}
                    disabled={false}
                />
                <Picker
                    label="Font size"
                    value={String(font.size)}
                    options={sizes}
                    choose={size => {
                        storePosition('editorFontSize', size);
                        change({ ...font, size: Number(size) });
                    }}
                    disabled={false}
                />
            </SettingsCard>
            <SettingsCard title="LaTeX distribution">
                {distribution?.selected ? (
                    <Picker
                        label="Distribution"
                        value={distribution.selected}
                        options={distribution.options}
                        choose={chooseDistribution}
                        disabled={saving}
                    />
                ) : (
                    <FormRow label="Distribution">
                        {distribution ? (
                            <button className="install-link" onClick={() => {
                                setLinkError('');
                                showInstall(true);
                            }}>Unavailable</button>
                        ) : <span role="status">{error ? 'Detection failed' : 'Checking…'}</span>}
                    </FormRow>
                )}
                {error && <div className="danger" role="alert">{error}</div>}
                <FormRow label="Active typesetters">
                    <div className="tool-checks" role="group" aria-label="Active typesetters">
                        {tools.map(tool => {
                            const found = available.has(tool);
                            const Status = found ? CheckCircle : XCircle;
                            const status = !distribution ? 'Checking' : found ? 'Available' : 'Unavailable';
                            return (
                                <span key={tool} data-found={found} title={tool + ' · ' + status}>
                                    {distribution ? <Status aria-label={status} /> : <i />}
                                    {tool}
                                </span>
                            );
                        })}
                    </div>
                </FormRow>
            </SettingsCard>
            {install && (
                <MacSheet title="Install LaTeX distribution" size="prompt" close={() => showInstall(false)}>
                    <p>Install {installer} to compile PDFs in Yeet. After installation, reopen Settings to check the available tools.</p>
                    <button className="primary install-tex" onClick={() => {
                        void invoke('open_tex_install').catch(e => setLinkError(String(e)));
                    }}>Download {installer} <ArrowSquareOut /></button>
                    {linkError && <p role="alert" className="danger">{linkError}</p>}
                </MacSheet>
            )}
        </>
    );
}
