import {
    getSendToRequest,
    getSettingsGroups,
    toSendToOptions,
    type WebComponentElement,
    type WebComponentManifest,
    type WebComponentSetting,
    type WebComponentSettingOption,
} from '@iobroker/web-components';
import { t } from '../../../src/shared/i18n';
import { useEffect, useMemo, useRef, useState } from 'react';
import {
    WIDGET_KEY_PREFIX,
    type SvCardWidth,
    type SvModel,
    type SvWebComponent,
    type SvWidget,
    type SvWidgetSetting,
} from '../../../src/shared/protocol';
import { connection, useConnection } from '../connection';
import {
    WidgetSocket,
    currentTheme,
    defineComponent,
    loadManifest,
    newWidgetId,
    settingsFor,
    text,
    widgetHeight,
} from '../webComponents';
import type { SectionDef } from './CustomSections';
import { Sheet } from './Sheet';
import { SwitchRow } from './Switch';

/** Komponente einer Karte im Katalog des Servers */
export function componentOf(model: SvModel, widget: SvWidget): SvWebComponent | undefined {
    return model.webComponents?.find(c => c.adapter === widget.adapter && c.tag === widget.tag);
}

/** Standardbreite im Desktop-Raster aus der Wunschgröße der Komponente */
function defaultWidth(component: SvWebComponent | undefined): SvCardWidth {
    const width = component?.size?.width;
    if (!width || width <= 420) {
        return 'third';
    }
    return width <= 700 ? 'half' : 'full';
}

/**
 * Bereiche der Startseite für die Karten mit Web-Components. Sind Web-Components in der Instanz nicht erlaubt,
 * erscheinen gespeicherte Karten nur im Bearbeiten-Modus (mit Hinweis), damit man sie entfernen kann.
 */
export function widgetSections(model: SvModel, editing: boolean, onEdit: (widget: SvWidget) => void): SectionDef[] {
    return (model.ui?.widgets || []).map(widget => {
        const component = componentOf(model, widget);
        const label = widget.title || (component ? text(component.name) : widget.tag);
        let node: React.ReactNode = null;
        if (component) {
            node = (
                <WidgetCard
                    widget={widget}
                    component={component}
                    editing={editing}
                />
            );
        } else if (editing) {
            node = (
                <div className="card wcard wcard--missing">
                    <p className="empty">
                        {model.webComponents
                            ? t('{name} is not installed (any more).', { name: widget.adapter })
                            : t('Web components of other adapters are not allowed in the instance settings.')}
                    </p>
                </div>
            );
        }
        return {
            key: `${WIDGET_KEY_PREFIX}${widget.id}`,
            label,
            note: widget.adapter,
            node,
            width: defaultWidth(component),
            weight: widgetHeight(widget, component) / 200,
            actions: (
                <button
                    type="button"
                    className="csec__btn"
                    aria-label={t('Settings of {name}', { name: label })}
                    title={t('Settings')}
                    onClick={() => onEdit(widget)}
                >
                    ⚙
                </button>
            ),
        };
    });
}

/** Karte mit einer Web-Component */
export function WidgetCard({
    widget,
    component,
    editing,
}: {
    widget: SvWidget;
    component: SvWebComponent;
    editing: boolean;
}): React.JSX.Element {
    const host = useRef<HTMLDivElement>(null);
    const element = useRef<WebComponentElement | null>(null);
    const [manifest, setManifest] = useState<WebComponentManifest>();
    const [ready, setReady] = useState(false);
    const [error, setError] = useState<string>();
    const socket = useMemo(() => new WidgetSocket(widget.id), [widget.id]);
    useEffect(() => () => socket.dispose(), [socket]);

    // Manifest und Modul laden, dann das Element einmal anlegen
    useEffect(() => {
        let cancelled = false;
        loadManifest(component)
            .then(async m => {
                await defineComponent(component, m);
                if (cancelled) {
                    return;
                }
                setManifest(m);
                setReady(true);
            })
            .catch((e: Error) => !cancelled && setError(e.message));
        return () => {
            cancelled = true;
        };
    }, [component]);

    useEffect(() => {
        if (!ready || !host.current) {
            return;
        }
        const el = document.createElement(component.tag) as WebComponentElement;
        el.socket = socket;
        element.current = el;
        host.current.replaceChildren(el);
        return () => {
            el.remove();
            element.current = null;
        };
    }, [ready, component.tag, socket]);

    // Einstellungen, Farbschema und Bearbeiten-Modus weitergeben (Einstellungen immer als neues Objekt)
    const settingsKey = JSON.stringify(widget.settings);
    useEffect(() => {
        const el = element.current;
        if (el && manifest) {
            el.settings = settingsFor(manifest, widget);
        }
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [ready, manifest, settingsKey]);
    useEffect(() => {
        const el = element.current;
        if (el) {
            el.editMode = editing;
        }
    }, [ready, editing]);
    useEffect(() => {
        const apply = (): void => {
            if (element.current) {
                element.current.theme = currentTheme();
            }
        };
        apply();
        const media = window.matchMedia('(prefers-color-scheme: dark)');
        media.addEventListener('change', apply);
        return () => media.removeEventListener('change', apply);
    }, [ready]);

    const height = widgetHeight(widget, component);
    const fixed = component.size?.noResize ? component.size : undefined;
    return (
        <section
            className="card wcard"
            aria-label={widget.title || text(component.name)}
        >
            {widget.title && <h2 className="subtitle wcard__title">{widget.title}</h2>}
            {error ? (
                <p className="empty">{error}</p>
            ) : (
                <div
                    ref={host}
                    className={`wcard__host${editing ? ' wcard__host--editing' : ''}`}
                    style={fixed ? { height: fixed.height, width: fixed.width, maxWidth: '100%' } : { height }}
                >
                    <p className="empty">{t('Loading …')}</p>
                </div>
            )}
        </section>
    );
}

/** Auswahl der Komponente für eine neue Karte */
export function AddWidgetSheet({ onClose }: { onClose: () => void }): React.JSX.Element {
    const { model } = useConnection();
    const [picked, setPicked] = useState<SvWebComponent>();
    const components = [...(model?.webComponents || [])].sort((a, b) => text(a.name).localeCompare(text(b.name)));
    return (
        <Sheet
            title={picked ? text(picked.name) : t('Add card')}
            subtitle={picked ? picked.adapter : t('Charts, maps, calendars and more from other adapters')}
            onClose={onClose}
        >
            {picked ? (
                <WidgetSettings
                    component={picked}
                    onClose={onClose}
                />
            ) : components.length ? (
                <ul className="wpick">
                    {components.map(c => (
                        <li key={`${c.adapter}/${c.tag}`}>
                            <button
                                type="button"
                                className="wpick__item"
                                onClick={() => setPicked(c)}
                            >
                                {c.icon ? (
                                    <img
                                        className="wpick__icon"
                                        src={c.icon}
                                        alt=""
                                    />
                                ) : (
                                    <span
                                        className="wpick__icon"
                                        aria-hidden="true"
                                    >
                                        ▦
                                    </span>
                                )}
                                <span className="wpick__text">
                                    <span className="wpick__name">{text(c.name)}</span>
                                    <span className="wpick__desc">
                                        {[c.adapter, text(c.description)].filter(Boolean).join(' · ')}
                                    </span>
                                </span>
                            </button>
                        </li>
                    ))}
                </ul>
            ) : (
                <p className="empty">{t('None of the installed adapters brings web components.')}</p>
            )}
        </Sheet>
    );
}

/** Wählbare Höhen; undefined = Wunschgröße der Komponente */
function heightChoices(component: SvWebComponent | undefined, current: number | undefined): HeightChoice[] {
    const intended = component?.size ? ` (${Math.min(800, Math.max(120, component.size.height))} px)` : '';
    const choices: HeightChoice[] = [
        { label: `${t('As intended')}${intended}`, value: undefined },
        { label: `${t('Small')} (200 px)`, value: 200 },
        { label: `${t('Medium')} (320 px)`, value: 320 },
        { label: `${t('Large')} (480 px)`, value: 480 },
        { label: `${t('Very large')} (640 px)`, value: 640 },
    ];
    // Anders gespeicherte Höhe (z. B. von Hand in overrides.json) bleibt wählbar
    if (current !== undefined && !choices.some(c => c.value === current)) {
        choices.push({ label: `${current} px`, value: current });
    }
    return choices;
}

interface HeightChoice {
    label: string;
    value: number | undefined;
}

/** Einstellungen einer Karte: Überschrift, Höhe und die Einstellungen der Komponente laut Manifest */
export function WidgetSettingsSheet({
    widget,
    component,
    onClose,
}: {
    /** Bestehende Karte; ohne: neue Karte */
    widget?: SvWidget;
    component: SvWebComponent | undefined;
    onClose: () => void;
}): React.JSX.Element {
    return (
        <Sheet
            title={component ? text(component.name) : (widget?.tag ?? '')}
            subtitle={component?.adapter}
            onClose={onClose}
        >
            <WidgetSettings
                widget={widget}
                component={component}
                onClose={onClose}
            />
        </Sheet>
    );
}

/** Inhalt der Einstellungen (auch im Fenster "Karte hinzufügen", damit es ein Fenster bleibt) */
function WidgetSettings({
    widget,
    component,
    onClose,
}: {
    widget?: SvWidget;
    component: SvWebComponent | undefined;
    onClose: () => void;
}): React.JSX.Element {
    const [manifest, setManifest] = useState<WebComponentManifest>();
    const [error, setError] = useState<string>();
    const [title, setTitle] = useState(widget?.title ?? '');
    const [height, setHeight] = useState<number | undefined>(widget?.height);
    const [values, setValues] = useState<Record<string, SvWidgetSetting>>(widget?.settings ?? {});

    useEffect(() => {
        if (!component) {
            return;
        }
        loadManifest(component).then(
            m => {
                setManifest(m);
                // Neue Karte: mit den Standardwerten beginnen
                if (!widget) {
                    setValues(v => ({ ...defaultsOf(m), ...v }));
                }
            },
            (e: Error) => setError(e.message),
        );
    }, [component, widget]);

    const save = (): void => {
        if (!component) {
            return;
        }
        const next: SvWidget = {
            id: widget?.id ?? newWidgetId(),
            adapter: component.adapter,
            tag: component.tag,
            settings: values,
            ...(title.trim() && { title: title.trim() }),
            ...(height && { height }),
        };
        connection.edit({ kind: 'widget', widget: next });
        onClose();
    };
    const remove = (): void => {
        if (widget) {
            connection.edit({ kind: 'removeWidget', id: widget.id });
        }
        onClose();
    };
    const presets = heightChoices(component, height);

    return (
        <div className="detail__controls wsettings">
            <div className="field">
                <label
                    className="field__label"
                    htmlFor="wc-title"
                >
                    {t('Heading (optional)')}
                </label>
                <input
                    id="wc-title"
                    className="field__input"
                    value={title}
                    maxLength={60}
                    autoComplete="off"
                    onChange={e => setTitle(e.target.value)}
                />
            </div>
            {!component?.size?.noResize && (
                <div className="field">
                    <label
                        className="field__label"
                        htmlFor="wc-height"
                    >
                        {t('Height')}
                    </label>
                    <select
                        id="wc-height"
                        className="field__input"
                        value={String(presets.findIndex(h => h.value === height))}
                        onChange={e => setHeight(presets[Number(e.target.value)]?.value)}
                    >
                        {presets.map((h, i) => (
                            <option
                                key={h.label}
                                value={String(i)}
                            >
                                {h.label}
                            </option>
                        ))}
                    </select>
                </div>
            )}
            {!component && <p className="empty">{t('This component is not available.')}</p>}
            {error && <p className="empty">{error}</p>}
            {component && manifest && (
                <SettingsForm
                    manifest={manifest}
                    component={component}
                    values={values}
                    onChange={(key, value) =>
                        setValues(v => {
                            const next = { ...v };
                            if (value === undefined) {
                                delete next[key];
                            } else {
                                next[key] = value;
                            }
                            return next;
                        })
                    }
                />
            )}
            {component && (
                <button
                    type="button"
                    className="action action--primary"
                    disabled={!manifest}
                    onClick={save}
                >
                    {widget ? t('Save') : t('Add card')}
                </button>
            )}
            {widget && (
                <button
                    type="button"
                    className="action action--danger"
                    onClick={remove}
                >
                    {t('Remove card')}
                </button>
            )}
        </div>
    );
}

function defaultsOf(manifest: WebComponentManifest): Record<string, SvWidgetSetting> {
    const result: Record<string, SvWidgetSetting> = {};
    for (const group of getSettingsGroups(manifest)) {
        for (const [key, item] of Object.entries(group.panel.items)) {
            if (item.default !== undefined) {
                result[key] = item.default;
            }
        }
    }
    return result;
}

/** hidden/disabled wie in JSON-Config: JS-Ausdruck über data (Werte aller Einstellungen) */
function evaluate(expression: string | undefined, data: Record<string, unknown>): boolean {
    if (!expression) {
        return false;
    }
    try {
        return !!new Function('data', `return (${expression});`)(data);
    } catch {
        return false;
    }
}

/** Felder der Einstellungen (die Typen, die jeder Host können muss) */
function SettingsForm({
    manifest,
    component,
    values,
    onChange,
}: {
    manifest: WebComponentManifest;
    component: SvWebComponent;
    values: Record<string, SvWidgetSetting>;
    onChange: (key: string, value: SvWidgetSetting | undefined) => void;
}): React.JSX.Element {
    const groups = getSettingsGroups(manifest);
    return (
        <>
            {groups.map(group => (
                <div
                    key={group.name}
                    className="wsettings__group"
                >
                    {groups.length > 1 && group.label && <h3 className="wsettings__head">{text(group.label)}</h3>}
                    {Object.entries(group.panel.items).map(([key, setting]) =>
                        evaluate(setting.hidden, values) ? null : (
                            <SettingField
                                key={key}
                                name={key}
                                setting={setting}
                                component={component}
                                values={values}
                                disabled={evaluate(setting.disabled, values)}
                                onChange={value => onChange(key, value)}
                            />
                        ),
                    )}
                </div>
            ))}
        </>
    );
}

function SettingField({
    name,
    setting,
    component,
    values,
    disabled,
    onChange,
}: {
    name: string;
    setting: WebComponentSetting;
    component: SvWebComponent;
    values: Record<string, SvWidgetSetting>;
    disabled: boolean;
    onChange: (value: SvWidgetSetting | undefined) => void;
}): React.JSX.Element | null {
    const id = `wc-${name}`;
    const label = text(setting.label) || name;
    const help = setting.help ? <span className="field__hint">{text(setting.help)}</span> : null;
    const value = values[name];
    const str = value === undefined ? '' : String(value);

    switch (setting.type) {
        case 'header':
            return <h3 className="wsettings__head">{text(setting.text || setting.label)}</h3>;
        case 'staticText':
            return <p className="field__hint">{text(setting.text || setting.label)}</p>;
        case 'divider':
            return <hr className="wsettings__divider" />;
        case 'checkbox':
            return (
                <SwitchRow
                    label={label}
                    hint={setting.help ? text(setting.help) : undefined}
                    checked={value === true}
                    onChange={checked => !disabled && onChange(checked)}
                />
            );
        default:
    }

    let input: React.ReactNode;
    switch (setting.type) {
        case 'number':
        case 'slider': {
            const range = setting.type === 'slider';
            input = (
                <div className={range ? 'wsettings__slider' : undefined}>
                    <input
                        id={id}
                        className={range ? undefined : 'field__input'}
                        type={range ? 'range' : 'number'}
                        min={setting.min}
                        max={setting.max}
                        step={setting.step ?? (range ? 1 : 'any')}
                        disabled={disabled}
                        value={str}
                        onChange={e => onChange(e.target.value === '' ? undefined : Number(e.target.value))}
                    />
                    {range && <span className="wsettings__value">{str}</span>}
                </div>
            );
            break;
        }
        case 'select':
            input = (
                <OptionSelect
                    id={id}
                    options={setting.options || []}
                    value={value}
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
                    component={component}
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
                    adapter={setting.adapter || component.adapter}
                    value={str}
                    disabled={disabled}
                    onChange={onChange}
                />
            );
            break;
        case 'objectId':
            input = (
                <ObjectIdField
                    id={id}
                    setting={setting}
                    component={component}
                    value={str}
                    disabled={disabled}
                    onChange={onChange}
                />
            );
            break;
        case 'color':
            input = (
                <div className="wsettings__color">
                    <input
                        type="color"
                        aria-label={label}
                        disabled={disabled}
                        value={/^#[0-9a-f]{6}$/i.test(str) ? str : '#000000'}
                        onChange={e => onChange(e.target.value)}
                    />
                    <input
                        id={id}
                        className="field__input"
                        disabled={disabled}
                        value={str}
                        onChange={e => onChange(e.target.value || undefined)}
                    />
                </div>
            );
            break;
        default:
            input =
                setting.type === 'text' && (setting.minRows ?? 1) > 1 ? (
                    <textarea
                        id={id}
                        className="field__input"
                        rows={setting.minRows}
                        disabled={disabled}
                        value={str}
                        onChange={e => onChange(e.target.value || undefined)}
                    />
                ) : (
                    <input
                        id={id}
                        className="field__input"
                        type={setting.type === 'password' ? 'password' : 'text'}
                        autoComplete="off"
                        disabled={disabled}
                        value={str}
                        onChange={e => onChange(e.target.value || undefined)}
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
            {help}
        </div>
    );
}

function OptionSelect({
    id,
    options,
    value,
    disabled,
    onChange,
}: {
    id: string;
    options: WebComponentSettingOption[];
    value: SvWidgetSetting | undefined;
    disabled: boolean;
    onChange: (value: SvWidgetSetting | undefined) => void;
}): React.JSX.Element {
    // Werte können Zahlen oder Wahrheitswerte sein: über den Index auswählen
    const index = options.findIndex(o => o.value === value || String(o.value) === String(value));
    return (
        <select
            id={id}
            className="field__input"
            disabled={disabled}
            value={String(index)}
            onChange={e => onChange(options[Number(e.target.value)]?.value)}
        >
            {index < 0 && <option value="-1">{value === undefined ? '–' : String(value)}</option>}
            {options.map((o, i) => (
                <option
                    key={`${String(o.value)}-${i}`}
                    value={String(i)}
                >
                    {text(o.label)}
                </option>
            ))}
        </select>
    );
}

function InstanceSelect({
    id,
    adapter,
    value,
    disabled,
    onChange,
}: {
    id: string;
    adapter: string;
    value: string;
    disabled: boolean;
    onChange: (value: SvWidgetSetting | undefined) => void;
}): React.JSX.Element {
    const { model } = useConnection();
    const instances = (model?.system?.instances || []).filter(i => i.adapter === adapter).map(i => i.id);
    if (value && !instances.includes(value)) {
        instances.unshift(value);
    }
    return (
        <select
            id={id}
            className="field__input"
            disabled={disabled}
            value={value}
            onChange={e => onChange(e.target.value || undefined)}
        >
            <option value="">–</option>
            {instances.map(i => (
                <option
                    key={i}
                    value={i}
                >
                    {i}
                </option>
            ))}
        </select>
    );
}

/** Auswahl, deren Einträge die Instanz liefert (selectSendTo, autocompleteSendTo) */
function SendToField({
    id,
    setting,
    component,
    values,
    value,
    disabled,
    onChange,
}: {
    id: string;
    setting: WebComponentSetting;
    component: SvWebComponent;
    values: Record<string, SvWidgetSetting>;
    value: SvWidgetSetting | undefined;
    disabled: boolean;
    onChange: (value: SvWidgetSetting | undefined) => void;
}): React.JSX.Element {
    const request = getSendToRequest(setting, values, component.adapter);
    const [options, setOptions] = useState<WebComponentSettingOption[] | null>(null);
    const key = request?.key;
    useEffect(() => {
        if (!request) {
            return;
        }
        let cancelled = false;
        connection
            .wc({
                op: 'editorSendTo',
                adapter: component.adapter,
                tag: component.tag,
                instance: request.instance,
                command: request.command,
                data: request.data,
            })
            .then(
                answer => !cancelled && setOptions(toSendToOptions(answer)),
                () => !cancelled && setOptions(null),
            );
        return () => {
            cancelled = true;
        };
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [key, component.adapter, component.tag]);

    const extra = setting.type === 'autocompleteSendTo' ? setting.options || [] : [];
    const answered = request ? options : null;
    const all = [...(answered || []), ...extra];
    if (setting.type === 'selectSendTo' && answered) {
        return (
            <OptionSelect
                id={id}
                options={all}
                value={value}
                disabled={disabled}
                onChange={onChange}
            />
        );
    }
    // Ohne Antwort der Instanz (oder zum Eintippen): Textfeld, Vorschläge als Liste
    return (
        <>
            <input
                id={id}
                className="field__input"
                list={all.length ? `${id}-list` : undefined}
                autoComplete="off"
                maxLength={setting.maxLength}
                disabled={disabled}
                value={value === undefined ? '' : String(value)}
                onChange={e => onChange(e.target.value || undefined)}
            />
            {all.length > 0 && (
                <datalist id={`${id}-list`}>
                    {all.map((o, i) => (
                        <option
                            key={`${String(o.value)}-${i}`}
                            value={String(o.value)}
                        >
                            {text(o.label)}
                        </option>
                    ))}
                </datalist>
            )}
        </>
    );
}

/** Datenpunkt bzw. Objekt wählen: Eingabe mit Suche (ID oder Name) */
function ObjectIdField({
    id,
    setting,
    component,
    value,
    disabled,
    onChange,
}: {
    id: string;
    setting: WebComponentSetting;
    component: SvWebComponent;
    value: string;
    disabled: boolean;
    onChange: (value: SvWidgetSetting | undefined) => void;
}): React.JSX.Element {
    const [query, setQuery] = useState<string | null>(null);
    const [results, setResults] = useState<{ id: string; name: string }[]>([]);
    const [error, setError] = useState<string>();
    const types = setting.types ? (Array.isArray(setting.types) ? setting.types : [setting.types]) : undefined;
    useEffect(() => {
        if (query === null) {
            return;
        }
        let cancelled = false;
        const timer = window.setTimeout(() => {
            connection.wc({ op: 'find', adapter: component.adapter, types, root: setting.root, query }).then(
                found => {
                    if (!cancelled) {
                        setResults(found as { id: string; name: string }[]);
                        setError(undefined);
                    }
                },
                (e: Error) => !cancelled && setError(e.message),
            );
        }, 250);
        return () => {
            cancelled = true;
            window.clearTimeout(timer);
        };
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [query, component.adapter, setting.root]);

    return (
        <div className="wobj">
            <div className="wobj__row">
                <input
                    id={id}
                    className="field__input"
                    autoComplete="off"
                    spellCheck={false}
                    disabled={disabled}
                    value={query ?? value}
                    placeholder={setting.root ? `${setting.root}.…` : t('ID or name')}
                    onFocus={() => setQuery(value)}
                    onChange={e => setQuery(e.target.value)}
                    onBlur={() => {
                        // Eingetippte ID übernehmen (ein Eintrag der Liste wählt schon beim Drücken)
                        if (query !== null && query.trim() !== value) {
                            onChange(query.trim() || undefined);
                        }
                        setQuery(null);
                    }}
                />
                {value && (
                    <button
                        type="button"
                        className="iconbtn"
                        aria-label={t('Clear')}
                        disabled={disabled}
                        onClick={() => onChange(undefined)}
                    >
                        ✕
                    </button>
                )}
            </div>
            {query !== null && (results.length > 0 || error) && (
                <ul
                    className="wobj__list"
                    role="listbox"
                >
                    {error && <li className="field__hint">{error}</li>}
                    {results.map(r => (
                        <li key={r.id}>
                            <button
                                type="button"
                                role="option"
                                aria-selected={r.id === value}
                                className="wobj__item"
                                onMouseDown={e => {
                                    e.preventDefault();
                                    onChange(r.id);
                                    setQuery(null);
                                }}
                            >
                                <span className="wobj__name">{r.name || r.id}</span>
                                {r.name && <span className="wobj__id">{r.id}</span>}
                            </button>
                        </li>
                    ))}
                </ul>
            )}
        </div>
    );
}
