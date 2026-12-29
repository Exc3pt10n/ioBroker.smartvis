import { t } from '../shared/i18n';
import {
    CARD_WIDTHS,
    type SvAction,
    type SvActionOverride,
    type SvCardWidth,
    type SvDevice,
    type SvEdit,
    type SvModel,
    type SvOverrides,
    type SvRoom,
    type SvTile,
    type SvTileOverride,
    type SvTileSettings,
    type SvTileSize,
    type SvUiSettings,
    type SvViewLayout,
} from '../shared/protocol';
import { TILE_GAP, TILE_ROW_HEIGHT, formatTileSize, isTileSize, nearestTileSize } from '../shared/tileGrid';
import { slug } from './rooms';

export function emptyOverrides(): SvOverrides {
    return { version: 1, devices: {}, rooms: {} };
}

/** Liest gespeicherte Overrides tolerant ein (kaputte/alte Dateien → leer) */
export function parseOverrides(raw: string | Buffer | undefined | null): SvOverrides {
    if (!raw) {
        return emptyOverrides();
    }
    try {
        const data = JSON.parse(raw.toString()) as Partial<SvOverrides>;
        const result: SvOverrides = {
            version: 1,
            devices: data.devices && typeof data.devices === 'object' ? data.devices : {},
            rooms: data.rooms && typeof data.rooms === 'object' ? data.rooms : {},
        };
        const tiles = parseTiles(data.tiles);
        if (tiles) {
            result.tiles = tiles;
        }
        const actions = parseActions(data.actions);
        if (actions) {
            result.actions = actions;
        }
        const ui = parseUi(data.ui);
        if (ui) {
            result.ui = ui;
        }
        migrateWidgets(data.ui, result);
        return result;
    } catch {
        return emptyOverrides();
    }
}

const VIEW_KEY = /^[a-z][a-z0-9.-]{0,39}$/i;
const MAX_KEYS = 200;

/** Liste von Bereichs-Schlüsseln bereinigen (Strings, ohne Duplikate, begrenzt) */
function keyList(raw: unknown): string[] | undefined {
    if (!Array.isArray(raw)) {
        return undefined;
    }
    const list = [
        ...new Set(raw.filter((k): k is string => typeof k === 'string' && k.length > 0 && k.length <= 200)),
    ].slice(0, MAX_KEYS);
    return list.length ? list : undefined;
}

function widthMap(raw: unknown): Record<string, SvCardWidth> | undefined {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
        return undefined;
    }
    const entries = Object.entries(raw as Record<string, unknown>)
        .filter(
            (e): e is [string, SvCardWidth] =>
                e[0].length > 0 && e[0].length <= 200 && CARD_WIDTHS.includes(e[1] as SvCardWidth),
        )
        .slice(0, MAX_KEYS);
    return entries.length ? Object.fromEntries(entries) : undefined;
}

function parseViews(raw: unknown): Record<string, SvViewLayout> | undefined {
    if (!raw || typeof raw !== 'object') {
        return undefined;
    }
    const views: Record<string, SvViewLayout> = {};
    for (const [view, layout] of Object.entries(raw as Record<string, unknown>).slice(0, 100)) {
        if (!VIEW_KEY.test(view) || !layout || typeof layout !== 'object') {
            continue;
        }
        const order = keyList((layout as SvViewLayout).order);
        const hidden = keyList((layout as SvViewLayout).hidden);
        const widths = widthMap((layout as SvViewLayout).widths);
        if (order || hidden || widths) {
            views[view] = { ...(order && { order }), ...(hidden && { hidden }), ...(widths && { widths }) };
        }
    }
    return Object.keys(views).length ? views : undefined;
}

/** Nur bekannte Einstellungen übernehmen */
function parseUi(raw: unknown): SvUiSettings | undefined {
    if (!raw || typeof raw !== 'object') {
        return undefined;
    }
    const ui: SvUiSettings = {};
    if ((raw as SvUiSettings).hideNoRoomHint === true) {
        ui.hideNoRoomHint = true;
    }
    const views = parseViews((raw as SvUiSettings).views);
    if (views) {
        ui.views = views;
    }
    return Object.keys(ui).length ? ui : undefined;
}

const MAX_NAME = 60;

/** IDs der Web-Component-Kacheln */
const TILE_ID = /^tile:[a-z0-9]{1,24}$/;
/** IDs der Aktions-Kacheln */
const ACTION_ID = /^action:[a-z0-9]{1,24}$/;
/** Name eines Custom Elements: klein, mit Bindestrich */
const TAG = /^[a-z][a-z0-9._]*-[a-z0-9._-]*$/;
const ADAPTER = /^[a-z0-9][a-z0-9_-]{0,63}$/;
const SETTING_KEY = /^[\w.$-]{1,64}$/;
const MAX_TILES = 100;
const MAX_ACTIONS = 100;
const MAX_SETTINGS = 60;
const MAX_SETTING_LENGTH = 4000;

/** Werte der Einstellungen einer Kachel: nur Text, Zahl, Wahrheitswert */
function cleanSettings(raw: unknown): SvTileSettings | undefined {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
        return undefined;
    }
    const settings: SvTileSettings = {};
    let count = 0;
    for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
        if (count >= MAX_SETTINGS || !SETTING_KEY.test(key)) {
            continue;
        }
        if (
            (typeof value === 'string' && value.length <= MAX_SETTING_LENGTH) ||
            (typeof value === 'number' && Number.isFinite(value)) ||
            typeof value === 'boolean'
        ) {
            settings[key] = value;
            count++;
        }
    }
    return count ? settings : undefined;
}

const finite = (v: unknown): number | undefined => (typeof v === 'number' && Number.isFinite(v) ? v : undefined);

/** Eine Kachel prüfen; ohne Raum ist sie immer Favorit (sonst wäre sie nirgends zu sehen) */
function cleanTile(raw: unknown): SvTileOverride | undefined {
    if (!raw || typeof raw !== 'object') {
        return undefined;
    }
    const r = raw as Partial<Record<keyof SvTileOverride, unknown>>;
    if (typeof r.adapter !== 'string' || !ADAPTER.test(r.adapter) || typeof r.tag !== 'string' || !TAG.test(r.tag)) {
        return undefined;
    }
    const tile: SvTileOverride = { adapter: r.adapter, tag: r.tag, size: isTileSize(r.size) ? r.size : '1x1' };
    const name = cleanName(r.name);
    if (name) {
        tile.name = name;
    }
    if (typeof r.roomId === 'string' && r.roomId && r.roomId.length <= 200) {
        tile.roomId = r.roomId;
    }
    if (r.favorite === true || !tile.roomId) {
        tile.favorite = true;
    }
    if (r.hidden === true) {
        tile.hidden = true;
    }
    const order = finite(r.order);
    if (order !== undefined) {
        tile.order = order;
    }
    const favoriteOrder = finite(r.favoriteOrder);
    if (favoriteOrder !== undefined && tile.favorite) {
        tile.favoriteOrder = favoriteOrder;
    }
    const settings = cleanSettings(r.settings);
    if (settings) {
        tile.settings = settings;
    }
    return tile;
}

function parseTiles(raw: unknown): Record<string, SvTileOverride> | undefined {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
        return undefined;
    }
    const tiles: Record<string, SvTileOverride> = {};
    for (const [id, entry] of Object.entries(raw as Record<string, unknown>)) {
        const tile = TILE_ID.test(id) ? cleanTile(entry) : undefined;
        if (tile && Object.keys(tiles).length < MAX_TILES) {
            tiles[id] = tile;
        }
    }
    return Object.keys(tiles).length ? tiles : undefined;
}

/** Einen festen Aktionswert prüfen: Wahrheitswert, endliche Zahl oder Text (max. 200 Zeichen) */
function cleanValue(raw: unknown): string | number | boolean | undefined {
    if (typeof raw === 'boolean') {
        return raw;
    }
    if (typeof raw === 'number') {
        return Number.isFinite(raw) ? raw : undefined;
    }
    if (typeof raw === 'string') {
        return raw.length <= 200 ? raw : undefined;
    }
    return undefined;
}

/** Eine Aktions-Kachel prüfen; ohne Raum ist sie immer Favorit (sonst wäre sie nirgends zu sehen) */
function cleanAction(raw: unknown): SvActionOverride | undefined {
    if (!raw || typeof raw !== 'object') {
        return undefined;
    }
    const r = raw as Partial<Record<keyof SvActionOverride, unknown>>;
    const name = cleanName(r.name);
    const state = cleanStateId(r.state);
    const value = cleanValue(r.value);
    if (!name || !state || value === undefined) {
        return undefined;
    }
    const action: SvActionOverride = { name, state, value };
    // Ein Emoji (wie beim Raum-Symbol) – kein Text, keine Markup-Reste
    const icon = typeof r.icon === 'string' ? r.icon.trim() : '';
    if (icon && icon.length <= 16 && !/[\p{L}\p{N}<>&"']/u.test(icon)) {
        action.icon = icon;
    }
    if (r.ack === true) {
        action.ack = true;
    }
    if (r.confirm === true) {
        action.confirm = true;
    }
    if (typeof r.roomId === 'string' && r.roomId && r.roomId.length <= 200) {
        action.roomId = r.roomId;
    }
    if (r.favorite === true || !action.roomId) {
        action.favorite = true;
    }
    if (r.hidden === true) {
        action.hidden = true;
    }
    const order = finite(r.order);
    if (order !== undefined) {
        action.order = order;
    }
    const favoriteOrder = finite(r.favoriteOrder);
    if (favoriteOrder !== undefined && action.favorite) {
        action.favoriteOrder = favoriteOrder;
    }
    return action;
}

function parseActions(raw: unknown): Record<string, SvActionOverride> | undefined {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
        return undefined;
    }
    const actions: Record<string, SvActionOverride> = {};
    for (const [id, entry] of Object.entries(raw as Record<string, unknown>)) {
        const action = ACTION_ID.test(id) ? cleanAction(entry) : undefined;
        if (action && Object.keys(actions).length < MAX_ACTIONS) {
            actions[id] = action;
        }
    }
    return Object.keys(actions).length ? actions : undefined;
}

/** Karten aus SmartVis 0.19.0: Kennung und Schlüssel ihrer Bereiche in der Anordnung ("wc.<id>") */
const LEGACY_WIDGET_ID = /^w[a-z0-9]{4,16}$/;
const LEGACY_WIDGET_KEY = 'wc.';
/** Ungefähre Breite einer Karte auf der Startseite am Desktop (px) */
const LEGACY_WIDTH_PX: Record<SvCardWidth, number> = { third: 400, half: 600, twothirds: 800, full: 1200 };
/** Höhe einer Karte ohne eigene Höhe: zwei Reihen */
const LEGACY_HEIGHT_PX = 2 * TILE_ROW_HEIGHT + TILE_GAP;

/**
 * Karten mit Web-Components aus SmartVis 0.19.0 (ui.widgets, Startseite) werden Kacheln bei den Favoriten.
 * Die Größe kommt aus Breite und Höhe der Karte, ausgeblendet bleibt ausgeblendet. Die Kennung der Kachel
 * folgt aus der der Karte, so ergibt jedes Einlesen dasselbe, bis die Anpassungen neu gespeichert sind.
 */
function migrateWidgets(rawUi: unknown, o: SvOverrides): void {
    const widgets = rawUi && typeof rawUi === 'object' ? (rawUi as { widgets?: unknown }).widgets : undefined;
    if (!Array.isArray(widgets)) {
        return;
    }
    const layouts = Object.values(o.ui?.views || {});
    const tiles: Record<string, SvTileOverride> = { ...o.tiles };
    // In der Reihenfolge, in der die Karten angeordnet waren (ohne Anordnung: wie gespeichert)
    const position = (entry: unknown): number => {
        const id = entry && typeof entry === 'object' ? (entry as { id?: unknown }).id : undefined;
        const index = layouts
            .map(layout => layout.order?.indexOf(`${LEGACY_WIDGET_KEY}${String(id)}`) ?? -1)
            .find(i => i >= 0);
        return index ?? Number.MAX_SAFE_INTEGER;
    };
    const sorted = widgets
        .map((entry: unknown, index) => ({ entry, index, at: position(entry) }))
        .sort((a, b) => a.at - b.at || a.index - b.index)
        .map(w => w.entry);
    for (const entry of sorted) {
        const w = entry && typeof entry === 'object' ? (entry as Record<string, unknown>) : {};
        if (typeof w.id !== 'string' || !LEGACY_WIDGET_ID.test(w.id) || Object.keys(tiles).length >= MAX_TILES) {
            continue;
        }
        const id = `tile:${w.id}`;
        const key = `${LEGACY_WIDGET_KEY}${w.id}`;
        const width = layouts.map(layout => layout.widths?.[key]).find(Boolean) ?? 'third';
        const tile = tiles[id]
            ? undefined
            : cleanTile({
                  adapter: w.adapter,
                  tag: w.tag,
                  name: w.title,
                  size: formatTileSize(nearestTileSize(LEGACY_WIDTH_PX[width], finite(w.height) ?? LEGACY_HEIGHT_PX)),
                  favorite: true,
                  hidden: layouts.some(layout => layout.hidden?.includes(key)),
                  settings: w.settings,
              });
        if (tile) {
            const orders = Object.values(tiles)
                .map(other => other.order)
                .filter((v): v is number => v !== undefined);
            tile.order = orders.length ? Math.max(...orders) + 1 : 0;
            tile.favoriteOrder = nextFavoriteOrder({ ...o, tiles });
            tiles[id] = tile;
        }
    }
    if (Object.keys(tiles).length) {
        o.tiles = tiles;
    }
    // Die Bereiche der Karten gibt es nicht mehr
    if (o.ui?.views) {
        const keep = (k: string): boolean => !k.startsWith(LEGACY_WIDGET_KEY);
        const views: Record<string, SvViewLayout> = {};
        for (const [view, layout] of Object.entries(o.ui.views)) {
            const order = layout.order?.filter(keep);
            const hidden = layout.hidden?.filter(keep);
            const widths = Object.entries(layout.widths || {}).filter(([k]) => keep(k));
            const cleaned: SvViewLayout = {
                ...(order?.length && { order }),
                ...(hidden?.length && { hidden }),
                ...(widths.length && { widths: Object.fromEntries(widths) }),
            };
            if (Object.keys(cleaned).length) {
                views[view] = cleaned;
            }
        }
        const ui: SvUiSettings = { ...o.ui };
        delete ui.views;
        if (Object.keys(views).length) {
            ui.views = views;
        }
        if (Object.keys(ui).length) {
            o.ui = ui;
        } else {
            delete o.ui;
        }
    }
}

/** Größe einer Gerätekachel; 1x1 ist der Standard und wird nicht gespeichert */
function deviceSize(size: unknown): SvTileSize | undefined {
    return isTileSize(size) && size !== '1x1' ? size : undefined;
}

function newTileId(tiles: Record<string, SvTileOverride>): string {
    for (;;) {
        const random = Math.floor(Math.random() * 36 ** 4).toString(36);
        const id = `tile:${Date.now().toString(36)}${random}`;
        if (!tiles[id]) {
            return id;
        }
    }
}

function newActionId(actions: Record<string, SvActionOverride>): string {
    for (;;) {
        const random = Math.floor(Math.random() * 36 ** 4).toString(36);
        const id = `action:${Date.now().toString(36)}${random}`;
        if (!actions[id]) {
            return id;
        }
    }
}

/** Nächste freie Position am Ende der Favoriten (Geräte und Kacheln) */
function nextFavoriteOrder(o: SvOverrides): number {
    const orders = [
        ...Object.values(o.devices).map(d => (d.favorite ? d.favoriteOrder : undefined)),
        ...Object.values(o.tiles || {}).map(tile => tile.favoriteOrder),
        ...Object.values(o.actions || {}).map(action => action.favoriteOrder),
    ].filter((v): v is number => v !== undefined);
    return orders.length ? Math.max(...orders) + 1 : 0;
}

function cleanName(name: unknown): string | undefined {
    if (typeof name !== 'string') {
        return undefined;
    }
    const trimmed = name.replace(/\s+/g, ' ').trim().slice(0, MAX_NAME);
    return trimmed || undefined;
}

/** State-ID einer gewählten Quelle (z. B. Raumtemperatur); null/leer löscht die Zuordnung */
function cleanStateId(id: unknown): string | undefined {
    if (typeof id !== 'string') {
        return undefined;
    }
    const trimmed = id.trim();
    return trimmed && trimmed.length <= 300 && /^[\w\-.#[\]$]+$/.test(trimmed) ? trimmed : undefined;
}

/** Entfernt leere Einträge, damit die Datei klein und lesbar bleibt */
function prune(o: SvOverrides): SvOverrides {
    for (const map of [o.devices, o.rooms] as Record<string, Record<string, unknown>>[]) {
        for (const [id, entry] of Object.entries(map)) {
            for (const [k, v] of Object.entries(entry)) {
                // roomId: null ist eine bewusste Zuordnung ("Ohne Raum") und bleibt erhalten
                if (v === undefined || (v === null && k !== 'roomId')) {
                    delete entry[k];
                }
            }
            if (!Object.keys(entry).length) {
                delete map[id];
            }
        }
    }
    o.tiles = parseTiles(o.tiles);
    if (!o.tiles) {
        delete o.tiles;
    }
    o.actions = parseActions(o.actions);
    if (!o.actions) {
        delete o.actions;
    }
    o.ui = parseUi(o.ui);
    if (!o.ui) {
        delete o.ui;
    }
    return o;
}

/** Schlüssel, die nie als Kennung eines Eintrags gelten (sonst träfe der Zugriff Object.prototype) */
const RESERVED_KEYS: ReadonlySet<string> = new Set(['__proto__', 'constructor', 'prototype']);

/** Kennung eines Geräts oder Raums aus einer Änderung */
export function isEntryId(id: unknown): id is string {
    return typeof id === 'string' && id.length > 0 && id.length <= 300 && !RESERVED_KEYS.has(id);
}

/** Eintrag einer Anpassungsliste holen bzw. anlegen – nur eigene Schlüssel, nie geerbte */
function entryOf<T extends object>(map: Record<string, T>, id: unknown): T {
    if (!isEntryId(id)) {
        throw new Error(t('Invalid ID'));
    }
    if (!Object.hasOwn(map, id)) {
        map[id] = {} as T;
    }
    return map[id];
}

/** Liste von Kennungen aus einer Änderung */
function idList(ids: unknown): string[] {
    if (!Array.isArray(ids) || !ids.every(isEntryId)) {
        throw new Error(t('Invalid ID'));
    }
    return ids;
}

/** Eigene Kachel mit dieser Kennung – nie geerbte Schlüssel wie __proto__ */
function tileOf(o: SvOverrides, id: unknown): SvTileOverride | undefined {
    return o.tiles && isEntryId(id) && Object.hasOwn(o.tiles, id) ? o.tiles[id] : undefined;
}

/** Eigene Aktions-Kachel mit dieser Kennung – nie geerbte Schlüssel wie __proto__ */
function actionOf(o: SvOverrides, id: unknown): SvActionOverride | undefined {
    return o.actions && isEntryId(id) && Object.hasOwn(o.actions, id) ? o.actions[id] : undefined;
}

/**
 * Wendet eine Änderung aus dem Bearbeiten-Modus an (gibt neue Overrides zurück).
 * Wirft bei ungültigen Eingaben – der Server meldet den Fehler an die App.
 */
export function applyEdit(current: SvOverrides, edit: SvEdit): SvOverrides {
    const o: SvOverrides = JSON.parse(JSON.stringify(current)) as SvOverrides;
    switch (edit.kind) {
        case 'device': {
            const entry = entryOf(o.devices, edit.id);
            const p = edit.patch;
            if ('name' in p) {
                entry.name = p.name === null ? undefined : cleanName(p.name);
            }
            if ('roomId' in p) {
                // '' = zurück zum erkannten Raum, null = bewusst "Ohne Raum", sonst Raum-ID
                if (p.roomId === '' || p.roomId === undefined) {
                    delete entry.roomId;
                } else {
                    entry.roomId = p.roomId;
                }
            }
            for (const key of ['hidden', 'favorite'] as const) {
                if (key in p) {
                    entry[key] = p[key] ? true : undefined;
                }
            }
            for (const key of ['order', 'favoriteOrder'] as const) {
                if (key in p) {
                    const v = p[key];
                    entry[key] = typeof v === 'number' && Number.isFinite(v) ? v : undefined;
                }
            }
            if ('size' in p) {
                if (p.size !== null && p.size !== undefined && !isTileSize(p.size)) {
                    throw new Error(t('Invalid size'));
                }
                entry.size = deviceSize(p.size);
            }
            break;
        }
        case 'room': {
            const entry = entryOf(o.rooms, edit.id);
            const p = edit.patch;
            if ('name' in p) {
                entry.name = p.name === null ? undefined : cleanName(p.name);
            }
            if ('hidden' in p) {
                entry.hidden = p.hidden ? true : undefined;
            }
            if ('order' in p) {
                entry.order = typeof p.order === 'number' ? p.order : undefined;
            }
            if ('icon' in p) {
                // Ein Emoji (ggf. mit Varianten-/Verbindungszeichen) – kein Text, keine Markup-Reste
                const icon = typeof p.icon === 'string' ? p.icon.trim() : '';
                entry.icon = icon && icon.length <= 16 && !/[\p{L}\p{N}<>&"']/u.test(icon) ? icon : undefined;
            }
            if ('temperatureState' in p) {
                entry.temperatureState = cleanStateId(p.temperatureState);
            }
            if ('humidityState' in p) {
                entry.humidityState = cleanStateId(p.humidityState);
            }
            if ('co2State' in p) {
                entry.co2State = cleanStateId(p.co2State);
            }
            break;
        }
        case 'deviceOrder':
            idList(edit.ids).forEach((id, index) => {
                entryOf(o.devices, id).order = index;
            });
            break;
        case 'favoriteOrder':
            // Favoriten mischen Geräte, Kacheln und Aktions-Kacheln
            idList(edit.ids).forEach((id, index) => {
                const tile = tileOf(o, id);
                const action = actionOf(o, id);
                if (tile) {
                    tile.favoriteOrder = index;
                } else if (action) {
                    action.favoriteOrder = index;
                } else if (!TILE_ID.test(id) && !ACTION_ID.test(id)) {
                    entryOf(o.devices, id).favoriteOrder = index;
                }
            });
            break;
        case 'tileOrder':
            idList(edit.ids).forEach((id, index) => {
                const tile = tileOf(o, id);
                const action = actionOf(o, id);
                if (tile) {
                    tile.order = index;
                } else if (action) {
                    action.order = index;
                }
            });
            break;
        case 'createTile': {
            const tiles = (o.tiles ||= {});
            if (Object.keys(tiles).length >= MAX_TILES) {
                throw new Error(t('Too many tiles'));
            }
            const tile = cleanTile(edit.tile);
            if (!tile || (edit.tile.size !== undefined && !isTileSize(edit.tile.size))) {
                throw new Error(t('Invalid tile'));
            }
            // Ans Ende: im Raum und in den Favoriten
            const orders = Object.values(tiles)
                .map(other => other.order)
                .filter((v): v is number => v !== undefined);
            tile.order = orders.length ? Math.max(...orders) + 1 : 0;
            if (tile.favorite) {
                tile.favoriteOrder = nextFavoriteOrder(o);
            }
            tiles[newTileId(tiles)] = tile;
            break;
        }
        case 'tile': {
            const entry = tileOf(o, edit.id);
            if (!entry) {
                throw new Error(t('Unknown tile'));
            }
            const p = edit.patch;
            if ('name' in p) {
                entry.name = p.name === null ? undefined : cleanName(p.name);
            }
            if ('size' in p) {
                if (p.size !== null && !isTileSize(p.size)) {
                    throw new Error(t('Invalid size'));
                }
                entry.size = p.size || '1x1';
            }
            if ('roomId' in p) {
                entry.roomId = typeof p.roomId === 'string' && p.roomId ? p.roomId : undefined;
            }
            if ('favorite' in p || !entry.roomId) {
                // Ohne Raum bleibt die Kachel auf der Startseite
                const favorite = !!(p.favorite ?? entry.favorite) || !entry.roomId;
                if (favorite && !entry.favorite) {
                    entry.favoriteOrder = nextFavoriteOrder(o);
                }
                entry.favorite = favorite || undefined;
                if (!favorite) {
                    // Sonst hätte sie beim nächsten Favorisieren noch die alte Stelle
                    entry.favoriteOrder = undefined;
                }
            }
            if ('hidden' in p) {
                entry.hidden = p.hidden ? true : undefined;
            }
            if ('settings' in p) {
                entry.settings = p.settings === null ? undefined : cleanSettings(p.settings);
            }
            break;
        }
        case 'deleteTile':
            if (tileOf(o, edit.id)) {
                delete o.tiles![edit.id];
            }
            break;
        case 'createAction': {
            const actions = (o.actions ||= {});
            if (Object.keys(actions).length >= MAX_ACTIONS) {
                throw new Error(t('Too many tiles'));
            }
            const action = cleanAction(edit.action);
            if (!action) {
                throw new Error(t('Invalid action'));
            }
            // Ans Ende: im Raum und in den Favoriten
            const orders = Object.values(actions)
                .map(other => other.order)
                .filter((v): v is number => v !== undefined);
            action.order = orders.length ? Math.max(...orders) + 1 : 0;
            if (action.favorite) {
                action.favoriteOrder = nextFavoriteOrder(o);
            }
            actions[newActionId(actions)] = action;
            break;
        }
        case 'action': {
            const entry = actionOf(o, edit.id);
            if (!entry) {
                throw new Error(t('Unknown tile'));
            }
            const p = edit.patch;
            if ('name' in p) {
                entry.name = p.name === null ? undefined! : (cleanName(p.name) as string);
            }
            if ('icon' in p) {
                const icon = typeof p.icon === 'string' ? p.icon.trim() : '';
                entry.icon = icon && icon.length <= 16 && !/[\p{L}\p{N}<>&"']/u.test(icon) ? icon : undefined;
            }
            if ('state' in p) {
                const state = p.state === null ? undefined : cleanStateId(p.state);
                if (!state) {
                    throw new Error(t('Invalid action'));
                }
                entry.state = state;
            }
            if ('value' in p) {
                const value = p.value === null ? undefined : cleanValue(p.value);
                if (value === undefined) {
                    throw new Error(t('Invalid action'));
                }
                entry.value = value;
            }
            if ('ack' in p) {
                entry.ack = p.ack ? true : undefined;
            }
            if ('confirm' in p) {
                entry.confirm = p.confirm ? true : undefined;
            }
            if ('roomId' in p) {
                entry.roomId = typeof p.roomId === 'string' && p.roomId ? p.roomId : undefined;
            }
            if ('favorite' in p || !entry.roomId) {
                // Ohne Raum bleibt die Kachel auf der Startseite
                const favorite = !!(p.favorite ?? entry.favorite) || !entry.roomId;
                if (favorite && !entry.favorite) {
                    entry.favoriteOrder = nextFavoriteOrder(o);
                }
                entry.favorite = favorite || undefined;
                if (!favorite) {
                    entry.favoriteOrder = undefined;
                }
            }
            if ('hidden' in p) {
                entry.hidden = p.hidden ? true : undefined;
            }
            if (!entry.name) {
                throw new Error(t('Invalid action'));
            }
            break;
        }
        case 'deleteAction':
            if (actionOf(o, edit.id)) {
                delete o.actions![edit.id];
            }
            break;
        case 'roomOrder':
            idList(edit.ids).forEach((id, index) => {
                entryOf(o.rooms, id).order = index;
            });
            break;
        case 'createRoom': {
            const name = cleanName(edit.name);
            if (!name) {
                throw new Error(t('Room name missing'));
            }
            let id = `custom.${slug(name) || 'raum'}`;
            for (let n = 2; Object.hasOwn(o.rooms, id); n++) {
                id = `custom.${slug(name)}-${n}`;
            }
            o.rooms[id] = { name, custom: true };
            if (edit.deviceId) {
                entryOf(o.devices, edit.deviceId).roomId = id;
            }
            break;
        }
        case 'deleteRoom': {
            if (!isEntryId(edit.id) || !Object.hasOwn(o.rooms, edit.id) || !o.rooms[edit.id].custom) {
                throw new Error(t('Only rooms you created yourself can be deleted'));
            }
            delete o.rooms[edit.id];
            // Geräte, die dorthin verschoben waren, kehren in ihren erkannten Raum zurück
            for (const entry of Object.values(o.devices)) {
                if (entry.roomId === edit.id) {
                    delete entry.roomId;
                }
            }
            // Kacheln dieses Raums bleiben auf der Startseite
            for (const tile of Object.values(o.tiles || {})) {
                if (tile.roomId === edit.id) {
                    delete tile.roomId;
                }
            }
            for (const action of Object.values(o.actions || {})) {
                if (action.roomId === edit.id) {
                    delete action.roomId;
                }
            }
            break;
        }
        case 'resetDevice':
            if (isEntryId(edit.id)) {
                delete o.devices[edit.id];
            }
            break;
        case 'ui': {
            const ui = { ...o.ui };
            if ('hideNoRoomHint' in edit.patch) {
                ui.hideNoRoomHint = edit.patch.hideNoRoomHint ? true : undefined;
            }
            o.ui = ui;
            break;
        }
        case 'view': {
            if (typeof edit.view !== 'string' || !VIEW_KEY.test(edit.view)) {
                throw new Error(t('Unknown view'));
            }
            const views = { ...o.ui?.views };
            const layout: SvViewLayout = { ...views[edit.view] };
            if ('order' in edit) {
                layout.order = edit.order === null ? undefined : keyList(edit.order);
            }
            if ('hidden' in edit) {
                layout.hidden = edit.hidden === null ? undefined : keyList(edit.hidden);
            }
            if ('widths' in edit && edit.widths === null) {
                layout.widths = undefined;
            }
            if (edit.width) {
                const { key, width } = edit.width;
                if (typeof key !== 'string' || !key || key.length > 200) {
                    throw new Error(t('Invalid section'));
                }
                if (width !== null && !CARD_WIDTHS.includes(width)) {
                    throw new Error(t('Invalid width'));
                }
                const widths = { ...layout.widths };
                if (width === null) {
                    delete widths[key];
                } else {
                    widths[key] = width;
                }
                layout.widths = Object.keys(widths).length ? widths : undefined;
            }
            views[edit.view] = layout;
            o.ui = { ...o.ui, views };
            break;
        }
        default:
            throw new Error(t('Unknown change'));
    }
    return prune(o);
}

function byOrder<T extends { name: string }>(order: (item: T) => number | undefined): (a: T, b: T) => number {
    return (a, b) => {
        const oa = order(a) ?? Number.MAX_SAFE_INTEGER;
        const ob = order(b) ?? Number.MAX_SAFE_INTEGER;
        return oa - ob || a.name.localeCompare(b.name, 'de');
    };
}

/**
 * Wendet die Overrides auf das erkannte Model an. Reine Funktion.
 * Ausgeblendete Geräte/Räume bleiben im Model (für den Bearbeiten-Modus), sind aber markiert.
 */
export function applyOverrides(model: SvModel, overrides: SvOverrides, editable: boolean): SvModel {
    const rooms: SvRoom[] = model.rooms.map(r => {
        const o = overrides.rooms[r.id];
        return o
            ? {
                  ...r,
                  name: o.name || r.name,
                  hidden: o.hidden || undefined,
                  originalName: o.name ? r.name : undefined,
                  icon: o.icon || undefined,
                  temperatureState: o.temperatureState || undefined,
                  humidityState: o.humidityState || undefined,
                  co2State: o.co2State || undefined,
              }
            : r;
    });
    for (const [id, o] of Object.entries(overrides.rooms)) {
        if (o.custom && o.name && !rooms.some(r => r.id === id)) {
            rooms.push({
                id,
                name: o.name,
                source: 'custom',
                hidden: o.hidden || undefined,
                icon: o.icon || undefined,
            });
        }
    }
    const roomIds = new Set(rooms.map(r => r.id));

    const devices: SvDevice[] = model.devices.map(d => {
        const o = overrides.devices[d.id];
        if (!o) {
            return d;
        }
        // Verschoben in einen Raum, den es nicht mehr gibt → erkannter Raum
        const roomId = o.roomId === undefined || (o.roomId !== null && !roomIds.has(o.roomId)) ? d.roomId : o.roomId;
        return {
            ...d,
            name: o.name || d.name,
            roomId,
            hidden: o.hidden || undefined,
            favorite: o.favorite || undefined,
            favoriteOrder: o.favorite ? o.favoriteOrder : undefined,
            originalName: o.name ? d.name : undefined,
            originalRoomId: roomId !== d.roomId ? d.roomId : undefined,
            size: deviceSize(o.size),
        };
    });

    rooms.sort(byOrder(r => overrides.rooms[r.id]?.order));
    devices.sort(byOrder(d => overrides.devices[d.id]?.order));

    // Kachel in einem Raum, den es nicht mehr gibt: bleibt auf der Startseite
    const tiles: SvTile[] = Object.entries(overrides.tiles || {})
        .map(([id, tile]): SvTile => {
            const roomId = tile.roomId && roomIds.has(tile.roomId) ? tile.roomId : undefined;
            return { ...tile, id, roomId, favorite: tile.favorite || !roomId || undefined };
        })
        .sort(
            (a, b) =>
                (a.order ?? Number.MAX_SAFE_INTEGER) - (b.order ?? Number.MAX_SAFE_INTEGER) || a.id.localeCompare(b.id),
        );

    // Aktions-Kachel: Raum weg → bleibt als Favorit auf der Startseite
    const actions: SvAction[] = Object.entries(overrides.actions || {})
        .map(([id, action]): SvAction => {
            const roomId = action.roomId && roomIds.has(action.roomId) ? action.roomId : undefined;
            return { ...action, id, roomId, favorite: action.favorite || !roomId || undefined };
        })
        .sort(
            (a, b) =>
                (a.order ?? Number.MAX_SAFE_INTEGER) - (b.order ?? Number.MAX_SAFE_INTEGER) || a.id.localeCompare(b.id),
        );

    return {
        ...model,
        rooms,
        devices,
        ...(tiles.length && { tiles }),
        ...(actions.length && { actions }),
        editable,
        ui: overrides.ui || {},
    };
}
