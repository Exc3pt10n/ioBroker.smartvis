import {
    getDefaultSettings,
    getSettingTypes,
    getText,
    resolveManifestUrl,
    toSettings,
    type LoadedWebComponent,
} from '@iobroker/web-components';
import { useState } from 'react';
import { getLanguage, t } from '../../../src/shared/i18n';
import type { SvTile, SvTileSettings, SvTileSize } from '../../../src/shared/protocol';
import { formatTileSize, nearestTileSize } from '../../../src/shared/tileGrid';
import { Sheet } from '../components/Sheet';
import { SettingsForm } from '../components/SettingsForm';
import { SizePicker } from '../components/SizePicker';
import { SwitchRow } from '../components/Switch';
import { connection, useConnection } from '../connection';
import type { TilePlace } from '../detail';
import { componentName, componentSocket, findComponent, useWebComponents } from '../webComponents';

const HOME = '__home__';
const lang = (): Parameters<typeof getText>[1] => getLanguage();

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

/** Kachel hinzufügen: Komponente wählen, dann einstellen */
export function AddTileSheet({ place, onClose }: { place: TilePlace; onClose: () => void }): React.JSX.Element {
    const { components, error } = useWebComponents();
    const [chosen, setChosen] = useState<LoadedWebComponent>();
    const [draft, setDraft] = useState<TileDraft>();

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
    if (!componentSocket()) {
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
            <ul className="wclist">
                {components.map(component => {
                    const icon = resolveManifestUrl(component.manifest.icon, component.url);
                    const description = getText(component.manifest.description, lang());
                    return (
                        <li key={`${component.adapter}/${component.manifest.tag}`}>
                            <button
                                type="button"
                                className="wclist__item"
                                onClick={() => {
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
                            >
                                <span
                                    className="wclist__icon"
                                    aria-hidden="true"
                                >
                                    {icon ? (
                                        <img
                                            src={icon}
                                            alt=""
                                        />
                                    ) : (
                                        '🧩'
                                    )}
                                </span>
                                <span className="wclist__text">
                                    <span className="wclist__name">{componentName(component)}</span>
                                    <span className="wclist__desc">
                                        {component.adapter}
                                        {description ? ` · ${description}` : ''}
                                    </span>
                                </span>
                            </button>
                        </li>
                    );
                })}
            </ul>
        );
    }
    return (
        <Sheet
            title={t('Add tile')}
            subtitle={t('Web components of your adapters')}
            onClose={onClose}
        >
            {body}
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
