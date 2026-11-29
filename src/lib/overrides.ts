import { t } from '../shared/i18n';
import {
    CARD_WIDTHS,
    type SvCardWidth,
    type SvDevice,
    type SvEdit,
    type SvModel,
    type SvOverrides,
    type SvRoom,
    type SvUiSettings,
    type SvViewLayout,
    type SvWidget,
    type SvWidgetSetting,
    WIDGET_KEY_PREFIX,
    WIDGET_MAX_HEIGHT,
    WIDGET_MIN_HEIGHT,
} from '../shared/protocol';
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
        const ui = parseUi(data.ui);
        if (ui) {
            result.ui = ui;
        }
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

const MAX_WIDGETS = 30;
const MAX_SETTINGS = 100;
const WIDGET_ID = /^w[a-z0-9]{4,16}$/;
const ADAPTER_NAME = /^[a-z0-9][a-z0-9_-]{0,63}$/;
const ELEMENT_TAG = /^[a-z][a-z0-9._]*-[a-z0-9._-]*$/;
const SETTING_KEY = /^[A-Za-z_$][A-Za-z0-9_$.-]{0,63}$/;

/** Karte mit Web-Component prüfen und bereinigen; null = ungültig */
export function parseWidget(raw: unknown): SvWidget | null {
    if (!raw || typeof raw !== 'object') {
        return null;
    }
    const w = raw as Partial<SvWidget>;
    if (
        typeof w.id !== 'string' ||
        !WIDGET_ID.test(w.id) ||
        typeof w.adapter !== 'string' ||
        !ADAPTER_NAME.test(w.adapter) ||
        typeof w.tag !== 'string' ||
        w.tag.length > 100 ||
        !ELEMENT_TAG.test(w.tag)
    ) {
        return null;
    }
    const settings: Record<string, SvWidgetSetting> = {};
    if (w.settings && typeof w.settings === 'object' && !Array.isArray(w.settings)) {
        for (const [key, value] of Object.entries(w.settings).slice(0, MAX_SETTINGS)) {
            if (!SETTING_KEY.test(key)) {
                continue;
            }
            if (typeof value === 'string') {
                settings[key] = value.slice(0, 2000);
            } else if ((typeof value === 'number' && Number.isFinite(value)) || typeof value === 'boolean') {
                settings[key] = value;
            }
        }
    }
    const widget: SvWidget = { id: w.id, adapter: w.adapter, tag: w.tag, settings };
    const title = cleanName(w.title);
    if (title) {
        widget.title = title;
    }
    if (typeof w.height === 'number' && Number.isFinite(w.height)) {
        widget.height = Math.round(Math.min(WIDGET_MAX_HEIGHT, Math.max(WIDGET_MIN_HEIGHT, w.height)));
    }
    return widget;
}

function parseWidgets(raw: unknown): SvWidget[] | undefined {
    if (!Array.isArray(raw)) {
        return undefined;
    }
    const seen = new Set<string>();
    const widgets: SvWidget[] = [];
    for (const entry of raw) {
        const widget = parseWidget(entry);
        if (widget && !seen.has(widget.id) && widgets.length < MAX_WIDGETS) {
            seen.add(widget.id);
            widgets.push(widget);
        }
    }
    return widgets.length ? widgets : undefined;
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
    const widgets = parseWidgets((raw as SvUiSettings).widgets);
    if (widgets) {
        ui.widgets = widgets;
    }
    return Object.keys(ui).length ? ui : undefined;
}

const MAX_NAME = 60;

function cleanName(name: unknown): string | undefined {
    if (typeof name !== 'string') {
        return undefined;
    }
    const trimmed = name.replace(/\s+/g, ' ').trim().slice(0, MAX_NAME);
    return trimmed || undefined;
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
            break;
        }
        case 'deviceOrder':
        case 'favoriteOrder': {
            const key = edit.kind === 'deviceOrder' ? 'order' : 'favoriteOrder';
            idList(edit.ids).forEach((id, index) => {
                entryOf(o.devices, id)[key] = index;
            });
            break;
        }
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
        case 'widget': {
            const widget = parseWidget(edit.widget);
            if (!widget) {
                throw new Error(t('Invalid card'));
            }
            const widgets = [...(o.ui?.widgets || [])];
            const index = widgets.findIndex(w => w.id === widget.id);
            if (index >= 0) {
                widgets[index] = widget;
            } else if (widgets.length >= MAX_WIDGETS) {
                throw new Error(t('No more than {n} cards are possible', { n: MAX_WIDGETS }));
            } else {
                widgets.push(widget);
            }
            o.ui = { ...o.ui, widgets };
            break;
        }
        case 'removeWidget': {
            const key = `${WIDGET_KEY_PREFIX}${edit.id}`;
            const views: Record<string, SvViewLayout> = {};
            // Auch aus Reihenfolge, ausgeblendeten Bereichen und Breiten aller Ansichten entfernen
            for (const [view, layout] of Object.entries(o.ui?.views || {})) {
                const widths = { ...layout.widths };
                delete widths[key];
                views[view] = {
                    order: layout.order?.filter(k => k !== key),
                    hidden: layout.hidden?.filter(k => k !== key),
                    widths,
                };
            }
            o.ui = { ...o.ui, views, widgets: (o.ui?.widgets || []).filter(w => w.id !== edit.id) };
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
        };
    });

    rooms.sort(byOrder(r => overrides.rooms[r.id]?.order));
    devices.sort(byOrder(d => overrides.devices[d.id]?.order));

    return { ...model, rooms, devices, editable, ui: overrides.ui || {} };
}
