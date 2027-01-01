import { displayPath } from '../app/platform';
import { useEffect, useRef, useState } from 'react';

import type { Manuscript } from './document';
import { FolderOpen } from './Icons';
import { Loading, Notice } from './MacControls';
import { FormActions, FormRow, FormRows, MacSheet } from './MacSheet';
import { Picker } from './Picker';
import {
    projectFrom,
    rankedTemplates,
    topics,
    types,
    type ProjectType,
    type Topic,
} from './projectTemplates';
import type { ImportedTemplate } from './templateImport';

type Props = {
    desktop: boolean;
    close: () => void;
    busy: boolean;
    problem: string;
    clearProblem: () => void;
    pickDestination: () => Promise<string | null>;
    clearDestination: (path: string) => void;
    create: (
        doc: Manuscript,
        destination: string,
        template: string,
        custom: boolean,
    ) => void;
};

export function NewProject({
    desktop,
    close,
    busy,
    problem,
    clearProblem,
    create,
    pickDestination,
    clearDestination,
}: Props) {
    const [name, setName] = useState('');
    const [type, setType] = useState<ProjectType>('Essay');
    const [topic, setTopic] = useState<Topic>('General');
    const [choice, select] = useState('');
    const [custom, setCustom] = useState<ImportedTemplate>();
    const [destination, setDestination] = useState('');
    const [pending, setPending] = useState('');
    const [pickerError, setPickerError] = useState('');
    const [error, warn] = useState('');
    const input = useRef<HTMLInputElement>(null);
    const options = rankedTemplates(type, topic);
    const format = options.find((f) => f.label === choice) ?? options[0]!;
    const locked = busy || !!pending;
    const canCreate =
        !locked &&
        !!name.trim() &&
        (!desktop || !!destination) &&
        !error &&
        !pickerError;

    useEffect(
        () => () => {
            if (destination) clearDestination(destination);
        },
        [destination, clearDestination],
    );

    function reset() {
        clearProblem();
        warn('');
    }
    async function pick() {
        clearProblem();
        setPickerError('');
        setPending('Choosing a folder…');
        try {
            const next = await pickDestination();
            if (next) setDestination(next);
        } catch (e) {
            setPickerError(String(e));
        } finally {
            setPending('');
        }
    }
    async function analyse(file: File) {
        reset();
        setPending('Reading template…');
        try {
            const { analyseTemplate } = await import('./templateImport');
            setCustom(await analyseTemplate(file, type));
        } catch (e) {
            warn(e instanceof Error ? e.message : String(e));
        } finally {
            setPending('');
        }
    }
    return (
        <MacSheet
            title="New Project"
            className="new-project"
            busy={locked}
            close={close}
        >
            <form
                className="sheet-form"
                onSubmit={(e) => {
                    e.preventDefault();
                    if (!canCreate) return;
                    const title = name.trim();
                    const doc = custom
                        ? { ...custom.build(title), kind: type, topic }
                        : projectFrom(format, title, topic);
                    create(
                        doc,
                        destination,
                        custom?.label ?? format.label,
                        !!custom,
                    );
                }}
            >
                <div className="sheet-scroll">
                    <FormRows>
                        <FormRow label="Name">
                            <input
                                type="text"
                                aria-label="Name"
                                data-initial-focus=""
                                disabled={locked}
                                maxLength={220}
                                value={name}
                                onChange={(e) => {
                                    setName(e.target.value);
                                    clearProblem();
                                }}
                                placeholder="Project name"
                            />
                        </FormRow>
                        <Picker
                            label="Type"
                            disabled={locked}
                            value={type}
                            options={types}
                            choose={(next) => {
                                if (next === type) return;
                                setType(next);
                                select('');
                                setCustom(undefined);
                                reset();
                            }}
                        />
                        <Picker
                            label="Topic"
                            disabled={locked}
                            value={topic}
                            options={topics}
                            choose={setTopic}
                        />
                        <Picker
                            label="Template"
                            disabled={locked}
                            value={custom?.label ?? format.label}
                            options={options.map((f) => f.label)}
                            choose={(label) => {
                                select(label);
                                setCustom(undefined);
                                reset();
                            }}
                            upload={() => input.current?.click()}
                        />
                        <FormRow label="Destination">
                            {desktop ? (
                                <button
                                    type="button"
                                    className="picker-value destination"
                                    aria-label="Destination"
                                    title={destination ? displayPath(destination) : 'Choose Folder…'}
                                    disabled={locked}
                                    onClick={() => void pick()}
                                >
                                    <span dir={destination ? 'rtl' : 'ltr'}>
                                        <bdi>
                                            {destination ? displayPath(destination) : 'Choose Folder…'}
                                        </bdi>
                                    </span>
                                    <FolderOpen />
                                </button>
                            ) : (
                                <span>Local library</span>
                            )}
                        </FormRow>
                    </FormRows>
                    <input
                        hidden
                        ref={input}
                        aria-label="Template file"
                        type="file"
                        accept=".tex,.zip,.docx,.pdf"
                        onChange={(e) => {
                            const file = e.target.files?.[0];
                            e.target.value = '';
                            if (file) void analyse(file);
                        }}
                    />
                    {pending ? (
                        <Loading>{pending}</Loading>
                    ) : error || pickerError || problem ? (
                        <Notice error>{error || pickerError || problem}</Notice>
                    ) : (
                        custom && <Notice>{custom.summary}</Notice>
                    )}
                </div>
                <FormActions cancel={close} busy={locked}>
                    <button
                        type="submit"
                        className="primary"
                        disabled={!canCreate}
                    >
                        Create
                    </button>
                </FormActions>
            </form>
        </MacSheet>
    );
}
