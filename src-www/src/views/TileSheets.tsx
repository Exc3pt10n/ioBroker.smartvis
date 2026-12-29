import { getDefaultSettings, getSettingTypes, toSettings, type LoadedWebComponent } from '@iobroker/web-components';
import { useRef, useState } from 'react';
import { t } from '../../../src/shared/i18n';
import type { SvAction, SvTile, SvTileSettings, SvTileSize } from '../../../src/shared/protocol';
import { formatTileSize, nearestTileSize } from '../../../src/shared/tileGrid';
import { ComponentPicker } from '../components/ComponentPicker';
import { Sheet } from '../components/Sheet';
import { SettingsForm } from '../components/SettingsForm';
import { SizePicker } from '../components/SizePicker';
import { SwitchRow } from '../components/Switch';
import { connection, useConnection } from '../connection';
import type { TilePlace } from '../detail';
import { useMediaQuery } from '../media';
import { componentName, componentSocket, findComponent, useWebComponents } from '../webComponents';

const HOME = '__home__';

/** Größe einer neuen Kachel: die, in der die Komponente am besten aussieht */
function defaultSize(component: LoadedWebComponent): SvTileSize {
    const size = component.manifest.size;
    return formatTileSize(nearestTileSize(size?.width, size?.height));
}

/** Gespeicherte Werte der Einstellungen: im Typ laut Manifest, ohne leere */
function storedSettings(component: LoadedWebComponent, values: Record<string, unknown>): SvTileSettings | undefined {
    const typed = toSettings(getSettingTypes(component.manifest), values);
    const entries = Object.entries(typed).filter(
        (e): e is [string, string | number | boolean] => e[1] !== undefined && e[1] !== '',
    );
    return entries.length ? Object.fromEntries(entries) : undefined;
}

interface TileDraft {
    name: string;
    size: SvTileSize;
    roomId: string | undefined;
    favorite: boolean;
    hidden: boolean;
    settings: Record<string, unknown>;
}

/** Name, Größe, Ort und Einstellungen einer Kachel */
function TileForm({
    component,
    draft,
    onChange,
    showHidden,
}: {
    component: LoadedWebComponent | undefined;
    draft: TileDraft;
    onChange: (draft: TileDraft) => void;
    showHidden?: boolean;
}): React.JSX.Element {
    const { model } = useConnection();
    const set = (patch: Partial<TileDraft>): void => onChange({ ...draft, ...patch });
    const fixed = component?.manifest.size?.noResize;
    return (
        <>
            <div className="field">
                <label
                    className="field__label"
                    htmlFor="tile-name"
                >
                    {t('Name')}
                </label>
                <input
                    id="tile-name"
                    className="field__input"
                    value={draft.name}
                    maxLength={60}
                    autoComplete="off"
                    placeholder={component ? componentName(component) : undefined}
                    onChange={e => set({ name: e.target.value })}
                />
            </div>
            <div className="field">
                <span className="field__label">{t('Tile size')}</span>
                {fixed ? (
                    <span className="field__hint">{t('This component has a fixed size.')}</span>
                ) : (
                    <SizePicker
                        value={draft.size}
                        onChange={size => set({ size })}
                    />
                )}
            </div>
            <div className="field">
                <label
                    className="field__label"
                    htmlFor="tile-room"
                >
                    {t('Room')}
                </label>
                <select
                    id="tile-room"
                    className="field__input"
                    value={draft.roomId ?? HOME}
                    onChange={e => {
                        const roomId = e.target.value === HOME ? undefined : e.target.value;
                        set({ roomId, favorite: roomId ? draft.favorite : true });
                    }}
                >
                    <option value={HOME}>{t('Home page only')}</option>
                    {(model?.rooms || []).map(r => (
                        <option
                            key={r.id}
                            value={r.id}
                        >
                            {r.name}
                        </option>
                    ))}
                </select>
            </div>
            {draft.roomId && (
                <SwitchRow
                    label={t('Favorite')}
                    hint={t('Show on the home page')}
                    checked={draft.favorite}
                    onChange={favorite => set({ favorite })}
                />
            )}
            {showHidden && (
                <SwitchRow
                    label={t('Hide')}
                    hint={t('Only visible in edit mode')}
                    checked={draft.hidden}
                    onChange={hidden => set({ hidden })}
                />
            )}
            {component && (
                <SettingsForm
                    manifest={component.manifest}
                    adapter={component.adapter}
                    values={draft.settings}
                    onChange={settings => set({ settings })}
                />
            )}
        </>
    );
}

interface ActionDraft {
    name: string;
    icon: string;
    state: string;
    value: string;
    ack: boolean;
    confirm: boolean;
    roomId: string | undefined;
    favorite: boolean;
    hidden: boolean;
}

/** Eingabe des festen Werts: "true"/"false" → Wahrheitswert, Zahlen → Zahl, sonst Text */
function parseActionValue(text: string): string | number | boolean {
    const trimmed = text.trim();
    if (/^(true|false)$/i.test(trimmed)) {
        return /^true$/i.test(trimmed);
    }
    if (trimmed !== '' && Number.isFinite(Number(trimmed))) {
        return Number(trimmed);
    }
    return text;
}

/** Eingabefelder einer Aktions-Kachel (Name, Symbol, Datenpunkt, Wert, Rückfrage, ack, Raum) */
function ActionFields({
    draft,
    onChange,
    showHidden,
}: {
    draft: ActionDraft;
    onChange: (draft: ActionDraft) => void;
    showHidden?: boolean;
}): React.JSX.Element {
    const { model } = useConnection();
    const set = (patch: Partial<ActionDraft>): void => onChange({ ...draft, ...patch });
    return (
        <>
            <div className="field">
                <label
                    className="field__label"
                    htmlFor="action-name"
                >
                    {t('Name')}
                </label>
                <input
                    id="action-name"
                    className="field__input"
                    value={draft.name}
                    maxLength={60}
                    required
                    autoComplete="off"
                    placeholder={`${t('Action button')} …`}
                    onChange={e => set({ name: e.target.value })}
                />
            </div>
            <div className="field">
                <label
                    className="field__label"
                    htmlFor="action-icon"
                >
                    {t('Symbol')}
                </label>
                <input
                    id="action-icon"
                    className="field__input"
                    value={draft.icon}
                    maxLength={8}
                    autoComplete="off"
                    placeholder="⚡"
                    onChange={e => set({ icon: e.target.value })}
                />
            </div>
            <div className="field">
                <label
                    className="field__label"
                    htmlFor="action-state"
                >
                    {t('Data point')}
                </label>
                <input
                    id="action-state"
                    className="field__input"
                    value={draft.state}
                    maxLength={300}
                    required
                    autoComplete="off"
                    spellCheck={false}
                    placeholder="alias.0.heizung.boost"
                    onChange={e => set({ state: e.target.value })}
                />
                <span className="field__hint">
                    {t('The ID of the state that is written, e.g. a button state or a script trigger')}
                </span>
            </div>
            <div className="field">
                <label
                    className="field__label"
                    htmlFor="action-value"
                >
                    {t('Value')}
                </label>
                <input
                    id="action-value"
                    className="field__input"
                    value={draft.value}
                    maxLength={200}
                    required
                    autoComplete="off"
                    spellCheck={false}
                    placeholder="true"
                    onChange={e => set({ value: e.target.value })}
                />
                <span className="field__hint">{t('true or false for buttons, otherwise a number or text')}</span>
            </div>
            <SwitchRow
                label={t('Ask before running')}
                hint={t('Confirmation before the value is written (e.g. for shutdown)')}
                checked={draft.confirm}
                onChange={confirm => set({ confirm })}
            />
            <SwitchRow
                label={t('Send acknowledgement (ack)')}
                hint={t('Only needed for scripts or adapters that require ack: true')}
                checked={draft.ack}
                onChange={ack => set({ ack })}
            />
            <div className="field">
                <label
                    className="field__label"
                    htmlFor="action-room"
                >
                    {t('Room')}
                </label>
                <select
                    id="action-room"
                    className="field__input"
                    value={draft.roomId ?? HOME}
                    onChange={e => {
                        const roomId = e.target.value === HOME ? undefined : e.target.value;
                        set({ roomId, favorite: roomId ? draft.favorite : true });
                    }}
                >
                    <option value={HOME}>{t('Home page only')}</option>
                    {(model?.rooms || []).map(r => (
                        <option
                            key={r.id}
                            value={r.id}
                        >
                            {r.name}
                        </option>
                    ))}
                </select>
            </div>
            {draft.roomId && (
                <SwitchRow
                    label={t('Favorite')}
                    hint={t('Show on the home page')}
                    checked={draft.favorite}
                    onChange={favorite => set({ favorite })}
                />
            )}
            {showHidden && (
                <SwitchRow
                    label={t('Hide')}
                    hint={t('Only visible in edit mode')}
                    checked={draft.hidden}
                    onChange={hidden => set({ hidden })}
                />
            )}
        </>
    );
}

/** Kachel hinzufügen: Aktions-Button oder Web-Component wählen, dann einstellen */
export function AddTileSheet({ place, onClose }: { place: TilePlace; onClose: () => void }): React.JSX.Element {
    const { model } = useConnection();
    const { components, adapters, error } = useWebComponents();
    const [chosen, setChosen] = useState<LoadedWebComponent>();
    const [draft, setDraft] = useState<TileDraft>();
    const [actionDraft, setActionDraft] = useState<ActionDraft>();
    const [query, setQuery] = useState('');
    const [adapter, setAdapter] = useState<string>();
    const searchRef = useRef<HTMLInputElement>(null);
    // Auf dem Handy nicht gleich die Tastatur öffnen
    const desktop = useMediaQuery('(min-width: 900px)');

    if (actionDraft) {
        const state = actionDraft.state.trim();
        const name = actionDraft.name.trim();
        return (
            <Sheet
                title={t('Action button')}
                onClose={onClose}
            >
                <form
                    className="detail__controls"
                    onSubmit={e => {
                        e.preventDefault();
                        if (!name || !state) {
                            return;
                        }
                        connection.edit({
                            kind: 'createAction',
                            action: {
                                name,
                                ...(actionDraft.icon.trim() && { icon: actionDraft.icon.trim() }),
                                state,
                                value: parseActionValue(actionDraft.value),
                                ...(actionDraft.ack && { ack: true }),
                                ...(actionDraft.confirm && { confirm: true }),
                                ...(actionDraft.roomId && { roomId: actionDraft.roomId }),
                                favorite: actionDraft.favorite || !actionDraft.roomId,
                            },
                        });
                        onClose();
                    }}
                >
                    <ActionFields
                        draft={actionDraft}
                        onChange={setActionDraft}
                    />
                    <div className="actions actions--small">
                        <button
                            type="button"
                            className="action"
                            onClick={() => setActionDraft(undefined)}
                        >
                            {t('Back')}
                        </button>
                        <button
                            type="submit"
                            className="action action--primary"
                            disabled={!name || !state}
                        >
                            {t('Add')}
                        </button>
                    </div>
                </form>
            </Sheet>
        );
    }

    if (chosen && draft) {
        return (
            <Sheet
                title={componentName(chosen)}
                subtitle={chosen.adapter}
                onClose={onClose}
            >
                <form
                    className="detail__controls"
                    onSubmit={e => {
                        e.preventDefault();
                        connection.edit({
                            kind: 'createTile',
                            tile: {
                                adapter: chosen.adapter,
                                tag: chosen.manifest.tag,
                                size: draft.size,
                                ...(draft.name.trim() && { name: draft.name.trim() }),
                                ...(draft.roomId && { roomId: draft.roomId }),
                                favorite: draft.favorite || !draft.roomId,
                                settings: storedSettings(chosen, draft.settings),
                            },
                        });
                        onClose();
                    }}
                >
                    <TileForm
                        component={chosen}
                        draft={draft}
                        onChange={setDraft}
                    />
                    <div className="actions actions--small">
                        <button
                            type="button"
                            className="action"
                            onClick={() => {
                                setChosen(undefined);
                                setDraft(undefined);
                            }}
                        >
                            {t('Back')}
                        </button>
                        <button
                            type="submit"
                            className="action action--primary"
                        >
                            {t('Add')}
                        </button>
                    </div>
                </form>
            </Sheet>
        );
    }

    let body: React.ReactNode;
    if (model && !model.webComponents) {
        body = <p className="hint hint--static">{t('Web components are disabled in the instance settings.')}</p>;
    } else if (!componentSocket()) {
        body = <p className="hint hint--static">{t('Web components need the web adapter')}</p>;
    } else if (error) {
        body = <p className="hint hint--static">{t('The components could not be read: {error}', { error })}</p>;
    } else if (!components) {
        body = <p className="hint hint--static">{t('Loading …')}</p>;
    } else if (!components.length) {
        body = (
            <p className="hint hint--static">
                {t(
                    'No installed adapter brings web components yet. Adapters list them in common.webComponents of their io-package.json.',
                )}
            </p>
        );
    } else {
        body = (
            <ComponentPicker
                components={components}
                adapters={adapters}
                query={query}
                adapter={adapter}
                onAdapter={setAdapter}
                onPick={component => {
                    setChosen(component);
                    setDraft({
                        name: '',
                        size: defaultSize(component),
                        roomId: place.roomId,
                        favorite: !place.roomId,
                        hidden: false,
                        settings: getDefaultSettings(component.manifest),
                    });
                }}
            />
        );
    }
    return (
        <Sheet
            title={t('Add tile')}
            wide
            initialFocus={desktop ? searchRef : undefined}
            toolbar={
                <label className="searchbox">
                    <svg
                        className="searchbox__icon"
                        viewBox="0 0 24 24"
                        fill="none"
                        stroke="currentColor"
                        strokeWidth="2.2"
                        strokeLinecap="round"
                        aria-hidden="true"
                    >
                        <circle
                            cx="10.5"
                            cy="10.5"
                            r="6.5"
                        />
                        <path d="m15.5 15.5 5 5" />
                    </svg>
                    <input
                        ref={searchRef}
                        type="search"
                        className="field__input searchbox__input"
                        value={query}
                        placeholder={t('Search components')}
                        aria-label={t('Search components')}
                        autoComplete="off"
                        spellCheck={false}
                        onChange={e => setQuery(e.target.value)}
                        onKeyDown={e => {
                            // Escape leert erst die Suche, dann schließt es das Fenster
                            if (e.key === 'Escape' && query) {
                                e.preventDefault();
                                e.stopPropagation();
                                setQuery('');
                            }
                        }}
                    />
                </label>
            }
            onClose={onClose}
        >
            <div className="actions actions--small">
                <button
                    type="button"
                    className="action"
                    onClick={() =>
                        setActionDraft({
                            name: '',
                            icon: '',
                            state: '',
                            value: 'true',
                            ack: false,
                            confirm: false,
                            roomId: place.roomId,
                            favorite: !place.roomId,
                            hidden: false,
                        })
                    }
                >
                    ⚡ {t('Action button')}
                </button>
            </div>
            <p className="hint hint--static">
                {t('Writes a fixed value to a data point – e.g. a script or a button state')}
            </p>
            {body}
        </Sheet>
    );
}

/** Aktions-Kachel bearbeiten: Name, Symbol, Datenpunkt, Wert, Rückfrage, ack, Raum, löschen */
export function EditActionSheet({
    actionId,
    onClose,
}: {
    actionId: string;
    onClose: () => void;
}): React.JSX.Element | null {
    const { model } = useConnection();
    const action: SvAction | undefined = model?.actions?.find(x => x.id === actionId);
    const [draft, setDraft] = useState<ActionDraft | undefined>(() =>
        action
            ? {
                  name: action.name,
                  icon: action.icon || '',
                  state: action.state,
                  value: String(action.value),
                  ack: !!action.ack,
                  confirm: !!action.confirm,
                  roomId: action.roomId,
                  favorite: !!action.favorite,
                  hidden: !!action.hidden,
              }
            : undefined,
    );
    if (!action || !draft) {
        return null;
    }
    const name = draft.name.trim();
    const state = draft.state.trim();
    return (
        <Sheet
            title={action.name}
            subtitle={t('Action button')}
            onClose={onClose}
        >
            <form
                className="detail__controls"
                onSubmit={e => {
                    e.preventDefault();
                    if (!name || !state) {
                        return;
                    }
                    connection.edit({
                        kind: 'action',
                        id: action.id,
                        patch: {
                            name,
                            icon: draft.icon.trim() || null,
                            state,
                            value: parseActionValue(draft.value),
                            ack: draft.ack,
                            confirm: draft.confirm,
                            roomId: draft.roomId ?? null,
                            favorite: draft.favorite || !draft.roomId,
                            hidden: draft.hidden,
                        },
                    });
                    onClose();
                }}
            >
                <ActionFields
                    draft={draft}
                    onChange={setDraft}
                    showHidden
                />
                <button
                    type="submit"
                    className="action action--primary"
                    disabled={!name || !state}
                >
                    {t('Save')}
                </button>
            </form>
            <button
                type="button"
                className="action action--danger"
                onClick={() => {
                    if (window.confirm(t('Delete the tile “{name}”?', { name: action.name }))) {
                        connection.edit({ kind: 'deleteAction', id: action.id });
                        onClose();
                    }
                }}
            >
                {t('Delete tile')}
            </button>
        </Sheet>
    );
}

/** Kachel bearbeiten: Name, Größe, Ort, Einstellungen, löschen */
export function EditTileSheet({ tileId, onClose }: { tileId: string; onClose: () => void }): React.JSX.Element | null {
    const { model } = useConnection();
    const { components } = useWebComponents();
    const tile: SvTile | undefined = model?.tiles?.find(x => x.id === tileId);
    const component = tile ? findComponent(components, tile.adapter, tile.tag) : undefined;
    const [draft, setDraft] = useState<TileDraft | undefined>(() =>
        tile
            ? {
                  name: tile.name || '',
                  size: tile.size,
                  roomId: tile.roomId,
                  favorite: !!tile.favorite,
                  hidden: !!tile.hidden,
                  settings: { ...tile.settings },
              }
            : undefined,
    );
    if (!tile || !draft) {
        return null;
    }
    const name = tile.name || (component ? componentName(component) : tile.tag);
    return (
        <Sheet
            title={name}
            subtitle={`${t('Web component')} · ${tile.adapter}`}
            onClose={onClose}
        >
            <form
                className="detail__controls"
                onSubmit={e => {
                    e.preventDefault();
                    connection.edit({
                        kind: 'tile',
                        id: tile.id,
                        patch: {
                            name: draft.name.trim() || null,
                            size: draft.size,
                            roomId: draft.roomId ?? null,
                            favorite: draft.favorite || !draft.roomId,
                            hidden: draft.hidden,
                            // Ohne geladene Komponente bleiben die Einstellungen, wie sie sind
                            ...(component && { settings: storedSettings(component, draft.settings) ?? null }),
                        },
                    });
                    onClose();
                }}
            >
                {!component && components && (
                    <p className="hint hint--static">
                        {t('{adapter} has no component {tag} (not installed?)', {
                            adapter: tile.adapter,
                            tag: tile.tag,
                        })}
                    </p>
                )}
                <TileForm
                    component={component}
                    draft={draft}
                    onChange={setDraft}
                    showHidden
                />
                <button
                    type="submit"
                    className="action action--primary"
                >
                    {t('Save')}
                </button>
            </form>
            <button
                type="button"
                className="action action--danger"
                onClick={() => {
                    if (window.confirm(t('Delete the tile “{name}”?', { name: tile.name || tile.tag }))) {
                        connection.edit({ kind: 'deleteTile', id: tile.id });
                        onClose();
                    }
                }}
            >
                {t('Delete tile')}
            </button>
        </Sheet>
    );
}

/** "Kachel hinzufügen" am Ende eines Rasters im Bearbeiten-Modus */
export function AddTileButton({ onClick }: { onClick: () => void }): React.JSX.Element {
    return (
        <button
            type="button"
            className="tile tile--add"
            onClick={onClick}
        >
            <span
                className="tile__icon"
                aria-hidden="true"
            >
                ＋
            </span>
            <span className="tile__name">{t('Add tile')}</span>
        </button>
    );
}
