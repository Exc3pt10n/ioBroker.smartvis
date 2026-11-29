import { getDefaultSettings, getSettingTypes, toSettings } from '@iobroker/web-components';
import { useCallback, useMemo } from 'react';
import { t } from '../../../src/shared/i18n';
import type { SvModel, SvTile } from '../../../src/shared/protocol';
import { connection, useConnection } from '../connection';
import { useOpenDetail } from '../detail';
import { moved, useEditing } from '../editing';
import { componentName, componentSocket, findComponent, useHostTheme, useWebComponents } from '../webComponents';
import { MoveButtons } from './EditButton';
import { DragHandle, useSortable } from './SortableGrid';
import { WebComponentHost } from './WebComponentHost';

const TABS = ['home', 'rooms', 'energy', 'security', 'shutters', 'more'];

/** iob-navigate: Raum gleichen Namens (oder ID) bzw. ein Bereich der App */
function navigateTo(model: SvModel | undefined, view: string): boolean {
    const wanted = view.trim().toLowerCase();
    const room = model?.rooms.find(r => r.id === view || r.name.toLowerCase() === wanted);
    if (room) {
        window.location.hash = `#/rooms/${encodeURIComponent(room.id)}`;
        return true;
    }
    if (TABS.includes(wanted)) {
        window.location.hash = `#/${wanted}`;
        return true;
    }
    return false;
}

/** Kachel mit der Web-Component eines Adapters; im Bearbeiten-Modus öffnet ein Tipp ihre Einstellungen */
export function WebComponentTile({
    tile,
    reorder,
}: {
    tile: SvTile;
    /** Reihenfolge, in der die Kachel im Bearbeiten-Modus verschoben werden kann */
    reorder?: { ids: string[]; kind: 'favoriteOrder' | 'tileOrder' };
}): React.JSX.Element {
    const { model } = useConnection();
    const { editing } = useEditing();
    const { components, error } = useWebComponents();
    const component = findComponent(components, tile.adapter, tile.tag);
    const theme = useHostTheme();
    const socket = componentSocket();
    const openDetail = useOpenDetail();
    const sort = useSortable();
    const name = tile.name || (component ? componentName(component) : tile.tag);
    const settingsKey = JSON.stringify(tile.settings || {});
    const settings = useMemo(
        () =>
            component
                ? toSettings(getSettingTypes(component.manifest), {
                      ...getDefaultSettings(component.manifest),
                      ...(JSON.parse(settingsKey) as Record<string, unknown>),
                  })
                : {},
        [component, settingsKey],
    );
    const onNavigate = useCallback((view: string) => navigateTo(model, view), [model]);

    let content: React.ReactNode;
    if (!socket) {
        content = <span className="wc__state">{t('Web components need the web adapter')}</span>;
    } else if (!components && !error) {
        content = (
            <span
                className="wc__state"
                role="status"
            >
                {t('Loading …')}
            </span>
        );
    } else if (!component) {
        content = (
            <span className="wc__state wc__state--error">
                {t('{adapter} has no component {tag} (not installed?)', { adapter: tile.adapter, tag: tile.tag })}
            </span>
        );
    } else {
        content = (
            <WebComponentHost
                component={component}
                settings={settings}
                socket={socket}
                theme={theme}
                editMode={editing}
                onNavigate={onNavigate}
            />
        );
    }

    return (
        <div
            className={`tile-wrap tile-wrap--wc${tile.hidden ? ' is-hidden' : ''}${editing ? ' is-editing' : ''}${sort?.dragId === tile.id ? ' is-dragging' : ''}`}
            data-sort-id={reorder ? tile.id : undefined}
        >
            <div
                className="tile tile--wc"
                role="group"
                aria-label={name}
            >
                {content}
            </div>
            {editing && (
                <button
                    type="button"
                    className="tile__cover"
                    aria-label={t('Edit {name}', { name })}
                    onClick={() => openDetail(tile.id)}
                >
                    <span className="tile__covername">{name}</span>
                    {tile.hidden && <span className="badge">{t('hidden')}</span>}
                </button>
            )}
            {editing && reorder && (
                <DragHandle
                    id={tile.id}
                    label={name}
                />
            )}
            {editing && reorder && (
                <MoveButtons
                    label={name}
                    canBack={reorder.ids.indexOf(tile.id) > 0}
                    canForward={reorder.ids.indexOf(tile.id) < reorder.ids.length - 1}
                    onMove={delta => {
                        const ids = moved(reorder.ids, tile.id, delta);
                        if (ids) {
                            connection.edit({ kind: reorder.kind, ids });
                        }
                    }}
                />
            )}
        </div>
    );
}
