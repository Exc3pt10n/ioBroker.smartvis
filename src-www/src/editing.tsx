import { getLanguage } from '../../src/shared/i18n';
import { createContext, useContext } from 'react';
import type { SvAction, SvDevice, SvModel, SvRoom, SvTile } from '../../src/shared/protocol';

export interface EditState {
    editing: boolean;
    setEditing: (on: boolean) => void;
}

/** Bearbeiten-Modus (App-weit) */
export const EditContext = createContext<EditState>({ editing: false, setEditing: () => undefined });

export function useEditing(): EditState {
    return useContext(EditContext);
}

/** Geräte, die angezeigt werden (ausgeblendete nur im Bearbeiten-Modus) */
export function visibleDevices(model: SvModel, editing: boolean): SvDevice[] {
    return editing ? model.devices : model.devices.filter(d => !d.hidden);
}

export function visibleRooms(model: SvModel, editing: boolean): SvRoom[] {
    return editing ? model.rooms : model.rooms.filter(r => !r.hidden);
}

export function favorites(model: SvModel, editing: boolean): SvDevice[] {
    return visibleDevices(model, editing)
        .filter(d => d.favorite)
        .sort(
            (a, b) =>
                (a.favoriteOrder ?? Number.MAX_SAFE_INTEGER) - (b.favoriteOrder ?? Number.MAX_SAFE_INTEGER) ||
                a.name.localeCompare(b.name, getLanguage()),
        );
}

/** Web-Component-Kachel statt Gerät */
export function isTile(item: SvDevice | SvTile | SvAction): item is SvTile {
    return 'tag' in item;
}

/** Aktions-Kachel statt Gerät oder Web-Component */
export function isAction(item: SvDevice | SvTile | SvAction): item is SvAction {
    return 'value' in item && 'state' in item;
}

/** Favoriten der Startseite: Geräte, Web-Component- und Aktions-Kacheln in gemeinsamer Reihenfolge */
export function favoriteItems(model: SvModel, editing: boolean): (SvDevice | SvTile | SvAction)[] {
    const tiles = (model.tiles || []).filter(tile => tile.favorite && (editing || !tile.hidden));
    const actions = (model.actions || []).filter(action => action.favorite && (editing || !action.hidden));
    const name = (item: SvDevice | SvTile | SvAction): string => item.name || '';
    return [...visibleDevices(model, editing).filter(d => d.favorite), ...tiles, ...actions].sort(
        (a, b) =>
            (a.favoriteOrder ?? Number.MAX_SAFE_INTEGER) - (b.favoriteOrder ?? Number.MAX_SAFE_INTEGER) ||
            name(a).localeCompare(name(b), getLanguage()),
    );
}

/** Element in einer Liste um eine Position verschieben */
export function moved(ids: string[], id: string, delta: -1 | 1): string[] | undefined {
    const i = ids.indexOf(id);
    const j = i + delta;
    if (i < 0 || j < 0 || j >= ids.length) {
        return undefined;
    }
    const next = [...ids];
    [next[i], next[j]] = [next[j], next[i]];
    return next;
}
