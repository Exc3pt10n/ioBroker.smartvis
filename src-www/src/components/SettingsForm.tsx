import {
    getSendToRequest,
    getSettingsGroups,
    getText,
    toSendToOptions,
    type WebComponentManifest,
    type WebComponentSetting,
    type WebComponentSettingOption,
} from '@iobroker/web-components';
import { useEffect, useId, useMemo, useState } from 'react';
import { getLanguage, t } from '../../../src/shared/i18n';
import { componentSocket } from '../webComponents';
import { SwitchRow } from './Switch';

type Values = Record<string, unknown>;

const lang = (): Parameters<typeof getText>[1] => getLanguage();
const text = (value: Parameters<typeof getText>[0]): string => getText(value, lang());

/** hidden/disabled: JS-Ausdruck über data (die Werte aller Einstellungen), wie in JSON-Config */
function evaluate(expression: string | undefined, data: Values): boolean {
    if (!expression) {
        return false;
    }
    try {
        // Kommt aus dem Manifest eines installierten Adapters, dessen Code die Kachel ohnehin ausführt

        return !!(new Function('data', `return (${expression});`) as (data: Values) => unknown)(data);
    } catch {
        return false;
    }
}

function asString(v: unknown): string {
    if (v === undefined || v === null) {
        return '';
    }
    if (typeof v === 'string') {
        return v;
    }
    return typeof v === 'number' || typeof v === 'boolean' ? String(v) : JSON.stringify(v);
}

/**
 * Einstellungen einer Web-Component nach ihrem Manifest (JSON-Config-Panel, die Typen, die jeder Host zeigen muss):
 * text, password, number, slider, checkbox, color, select, selectSendTo, autocompleteSendTo, objectId, instance,
 * header, staticText, divider.
 */
export function SettingsForm({
    manifest,
    adapter,
    values,
    onChange,
}: {
    manifest: WebComponentManifest;
    /** Adapter der Komponente: Ziel von sendTo-Feldern ohne eigene Instanz */
    adapter: string;
    values: Values;
    onChange: (values: Values) => void;
}): React.JSX.Element {
    const groups = getSettingsGroups(manifest);
    return (
        <>
            {groups.map(group => (
                <div
                    key={group.name}
                    className="settings-group"
                >
                    {groups.length > 1 && group.label && <h3 className="subtitle">{text(group.label)}</h3>}
                    {Object.entries(group.panel.items || {}).map(([key, setting]) =>
                        setting && !evaluate(setting.hidden, values) ? (
                            <SettingField
                                key={key}
                                name={key}
                                setting={setting}
                                adapter={adapter}
                                values={values}
                                disabled={evaluate(setting.disabled, values)}
                                onChange={value => onChange({ ...values, [key]: value })}
                            />
                        ) : null,
                    )}
                </div>
            ))}
        </>
    );
}

function SettingField({
    name,
    setting,
    adapter,
    values,
    disabled,
    onChange,
}: {
    name: string;
    setting: WebComponentSetting;
    adapter: string;
    values: Values;
    disabled: boolean;
    onChange: (value: unknown) => void;
}): React.JSX.Element | null {
    const id = `${useId()}-${name}`;
    const label = text(setting.label) || name;
    const help = setting.help ? text(setting.help) : '';
    const value = values[name];

    switch (setting.type) {
        case 'header':
            return <h3 className="subtitle">{text(setting.text || setting.label)}</h3>;
        case 'staticText':
            return <p className="hint hint--static">{text(setting.text || setting.label)}</p>;
        case 'divider':
            return <hr className="settings-divider" />;
        case 'checkbox':
            return (
                <SwitchRow
                    label={label}
                    hint={help || undefined}
                    checked={value === true || value === 'true'}
                    onChange={v => !disabled && onChange(v)}
                />
            );
        default:
    }

    let input: React.ReactNode;
    switch (setting.type) {
        case 'number':
            input = (
                <input
                    id={id}
                    className="field__input"
                    type="number"
                    min={setting.min}
                    max={setting.max}
                    step={setting.step ?? 'any'}
                    value={asString(value)}
                    disabled={disabled}
                    onChange={e => onChange(e.target.value === '' ? undefined : Number(e.target.value))}
                />
            );
            break;
        case 'slider': {
            const min = setting.min ?? 0;
            const max = setting.max ?? 100;
            const current = Number(value ?? min);
            input = (
                <div className="field--inline">
                    <input
                        id={id}
                        type="range"
                        min={min}
                        max={max}
                        step={setting.step ?? 1}
                        value={Number.isFinite(current) ? current : min}
                        disabled={disabled}
                        onChange={e => onChange(Number(e.target.value))}
                    />
                    <span className="field__value">{asString(value ?? min)}</span>
                </div>
            );
            break;
        }
        case 'color':
            input = (
                <div className="field--inline">
                    <input
                        type="color"
                        aria-label={label}
                        value={/^#[0-9a-f]{6}$/i.test(asString(value)) ? asString(value) : '#000000'}
                        disabled={disabled}
                        onChange={e => onChange(e.target.value)}
                    />
                    <input
                        id={id}
                        className="field__input"
                        value={asString(value)}
                        disabled={disabled}
                        onChange={e => onChange(e.target.value)}
                    />
                </div>
            );
            break;
        case 'select':
            input = (
                <OptionsSelect
                    id={id}
                    value={value}
                    options={setting.options || []}
                    disabled={disabled}
                    onChange={onChange}
                />
            );
            break;
        case 'selectSendTo':
        case 'autocompleteSendTo':
            input = (
                <SendToField
                    id={id}
                    setting={setting}
                    adapter={adapter}
                    values={values}
                    value={value}
                    disabled={disabled}
                    onChange={onChange}
                />
            );
            break;
        case 'instance':
            input = (
                <InstanceSelect
                    id={id}
                    adapter={setting.adapter}
                    value={asString(value)}
                    disabled={disabled}
                    onChange={onChange}
                />
            );
            break;
        case 'objectId':
            input = (
                <ObjectIdField
                    id={id}
                    value={asString(value)}
                    types={setting.types}
                    root={setting.root}
                    disabled={disabled}
                    onChange={onChange}
                />
            );
            break;
        default:
            input =
                setting.type === 'text' && (setting.minRows ?? 1) > 1 ? (
                    <textarea
                        id={id}
                        className="field__input"
                        rows={setting.minRows}
                        value={asString(value)}
                        disabled={disabled}
                        onChange={e => onChange(e.target.value)}
                    />
                ) : (
                    <input
                        id={id}
                        className="field__input"
                        type={setting.type === 'password' ? 'password' : 'text'}
                        autoComplete="off"
                        value={asString(value)}
                        disabled={disabled}
                        onChange={e => onChange(e.target.value)}
                    />
                );
    }
    return (
        <div className="field">
            <label
                className="field__label"
                htmlFor={id}
            >
                {label}
            </label>
            {input}
            {help && <span className="field__hint">{help}</span>}
        </div>
    );
}

function OptionsSelect({
    id,
    value,
    options,
    disabled,
    onChange,
}: {
    id: string;
    value: unknown;
    options: WebComponentSettingOption[];
    disabled?: boolean;
    onChange: (value: unknown) => void;
}): React.JSX.Element {
    const current = asString(value);
    const known = options.some(o => String(o.value) === current);
    return (
        <select
            id={id}
            className="field__input"
            value={current}
            disabled={disabled}
            // Der Wert behält den Typ der Option (Zahl, Wahrheitswert)
            onChange={e => onChange(options.find(o => String(o.value) === e.target.value)?.value ?? e.target.value)}
        >
            {!known && <option value={current}>{current || '–'}</option>}
            {options.map(o => (
                <option
                    key={String(o.value)}
                    value={String(o.value)}
                >
                    {text(o.label) || String(o.value)}
                </option>
            ))}
        </select>
    );
}

/** Auswahl, deren Einträge der Adapter per sendTo liefert */
function SendToField({
    id,
    setting,
    adapter,
    values,
    value,
    disabled,
    onChange,
}: {
    id: string;
    setting: WebComponentSetting;
    adapter: string;
    values: Values;
    value: unknown;
    disabled: boolean;
    onChange: (value: unknown) => void;
}): React.JSX.Element {
    const request = getSendToRequest(setting, values, adapter);
    const [answer, setAnswer] = useState<{ key: string; options: WebComponentSettingOption[] }>();
    const key = request?.key;
    useEffect(() => {
        const socket = componentSocket();
        if (!request || !socket) {
            return;
        }
        let active = true;
        socket.sendTo(request.instance, request.command, request.data).then(
            result => active && setAnswer({ key: request.key, options: toSendToOptions(result) }),
            () => active && setAnswer({ key: request.key, options: [] }),
        );
        return () => {
            active = false;
        };
        // Neu fragen, wenn sich die Anfrage ändert (request.key fasst sie zusammen)
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [key]);
    const options = [...(answer && answer.key === key ? answer.options : []), ...(setting.options || [])];
    if (setting.type === 'autocompleteSendTo') {
        return (
            <>
                <input
                    id={id}
                    className="field__input"
                    list={`${id}-options`}
                    value={asString(value)}
                    maxLength={setting.maxLength}
                    autoComplete="off"
                    disabled={disabled}
                    onChange={e => onChange(e.target.value)}
                />
                <datalist id={`${id}-options`}>
                    {options.map(o => (
                        <option
                            key={String(o.value)}
                            value={String(o.value)}
                        >
                            {text(o.label)}
                        </option>
                    ))}
                </datalist>
            </>
        );
    }
    return (
        <OptionsSelect
            id={id}
            value={value}
            options={options}
            disabled={disabled}
            onChange={onChange}
        />
    );
}

/** Instanzen eines Adapters, z. B. "flow.0" */
function InstanceSelect({
    id,
    adapter,
    value,
    disabled,
    onChange,
}: {
    id: string;
    adapter?: string;
    value: string;
    disabled: boolean;
    onChange: (value: unknown) => void;
}): React.JSX.Element {
    const [instances, setInstances] = useState<string[]>();
    useEffect(() => {
        const socket = componentSocket();
        if (!socket) {
            return;
        }
        let active = true;
        const prefix = adapter ? `system.adapter.${adapter}.` : 'system.adapter.';
        socket.getObjectViewSystem('instance', prefix, `${prefix}香`).then(
            list => active && setInstances(Object.keys(list).map(oid => oid.replace(/^system\.adapter\./, ''))),
            () => active && setInstances([]),
        );
        return () => {
            active = false;
        };
    }, [adapter]);
    return (
        <OptionsSelect
            id={id}
            value={value}
            options={(instances || []).map(instance => ({ value: instance, label: instance }))}
            disabled={disabled}
            onChange={onChange}
        />
    );
}

interface ObjectEntry {
    id: string;
    name: string;
}

/** Datenpunkt suchen: nach ID oder Name, höchstens 30 Treffer */
function ObjectIdField({
    id,
    value,
    types,
    root,
    disabled,
    onChange,
}: {
    id: string;
    value: string;
    types?: WebComponentSetting['types'];
    root?: string;
    disabled: boolean;
    onChange: (value: unknown) => void;
}): React.JSX.Element {
    // Geladene Objekte gelten für diese Typen und diesen Ordner
    const loadKey = `${JSON.stringify(types ?? 'state')}|${root || ''}`;
    const [loaded, setLoaded] = useState<{ key: string; list: ObjectEntry[] }>();
    const objects = loaded?.key === loadKey ? loaded.list : undefined;
    const [open, setOpen] = useState(false);
    const load = (): void => {
        const socket = componentSocket();
        if (objects || !socket) {
            return;
        }
        const list = (Array.isArray(types) ? types : [types || 'state']) as ioBrokerObjectType[];
        const start = root ? `${root}` : '';
        const end = root ? `${root}香` : '香';
        void Promise.all(list.map(type => socket.getObjectViewSystem(type, start, end).catch(() => ({})))).then(
            results => {
                const entries: ObjectEntry[] = [];
                for (const result of results) {
                    for (const [oid, obj] of Object.entries(
                        result as Record<string, { common?: { name?: unknown } }>,
                    )) {
                        const objName = obj?.common?.name;
                        entries.push({
                            id: oid,
                            name:
                                typeof objName === 'string' ? objName : text(objName as Parameters<typeof getText>[0]),
                        });
                    }
                }
                setLoaded({ key: loadKey, list: entries.sort((a, b) => a.id.localeCompare(b.id)) });
            },
        );
    };

    const query = value.trim().toLowerCase();
    const matches = useMemo(
        () =>
            (objects || [])
                .filter(o => !query || o.id.toLowerCase().includes(query) || o.name.toLowerCase().includes(query))
                .slice(0, 30),
        [objects, query],
    );
    const exact = objects?.some(o => o.id === value);
    return (
        <div className="objpick">
            <input
                id={id}
                className="field__input"
                value={value}
                autoComplete="off"
                spellCheck={false}
                placeholder={t('Search by ID or name')}
                disabled={disabled}
                role="combobox"
                aria-expanded={open}
                aria-controls={`${id}-list`}
                onFocus={() => {
                    load();
                    setOpen(true);
                }}
                onBlur={() => window.setTimeout(() => setOpen(false), 150)}
                onChange={e => {
                    onChange(e.target.value);
                    setOpen(true);
                }}
            />
            {open && !exact && objects && (
                <ul
                    id={`${id}-list`}
                    className="objpick__list"
                    role="listbox"
                >
                    {matches.length === 0 && <li className="objpick__empty">{t('Nothing found')}</li>}
                    {matches.map(o => (
                        <li
                            key={o.id}
                            role="option"
                            aria-selected={o.id === value}
                        >
                            <button
                                type="button"
                                onMouseDown={e => e.preventDefault()}
                                onClick={() => {
                                    onChange(o.id);
                                    setOpen(false);
                                }}
                            >
                                <span className="objpick__id">{o.id}</span>
                                {o.name && <span className="objpick__name">{o.name}</span>}
                            </button>
                        </li>
                    ))}
                </ul>
            )}
        </div>
    );
}

type ioBrokerObjectType = 'state' | 'channel' | 'device' | 'folder' | 'config' | 'instance' | 'adapter' | 'enum';
