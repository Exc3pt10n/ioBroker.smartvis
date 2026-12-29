import { t } from '../shared/i18n';
import type { SvClientAction, SvClientEntry, SvClientInfo, SvOverrideStore, SvOverrides } from '../shared/protocol';
import { emptyOverrides, parseOverrides } from './overrides';

/** Geräte-Kennung aus dem Browser (zufällig erzeugt) */
const CLIENT_ID = /^[a-z0-9-]{8,64}$/i;
const MAX_NAME = 40;
/** Höchstens so viele Geräte; darüber fallen die am längsten nicht gesehenen weg */
export const MAX_CLIENTS = 50;

export function isClientId(id: unknown): id is string {
    // "constructor" und "prototype" passen zum Muster, träfen aber geerbte Eigenschaften
    return typeof id === 'string' && CLIENT_ID.test(id) && id !== 'constructor' && id !== 'prototype';
}

/** Eintrag eines Geräts – nur eigene Schlüssel, nie geerbte */
function clientOf(store: SvOverrideStore, id: string | undefined): SvClientEntry | undefined {
    return id && isClientId(id) && Object.hasOwn(store.clients, id) ? store.clients[id] : undefined;
}

function cleanName(name: unknown, fallback: string): string {
    const n = typeof name === 'string' ? name.replace(/\s+/g, ' ').trim().slice(0, MAX_NAME) : '';
    return n || fallback;
}

function copy(o: SvOverrides): SvOverrides {
    return JSON.parse(JSON.stringify(o)) as SvOverrides;
}

export function emptyStore(): SvOverrideStore {
    return { version: 2, shared: emptyOverrides(), clients: {} };
}

/**
 * Liest overrides.json tolerant ein. Format 1 (gemeinsame Anpassungen für alle Geräte) wird
 * übernommen: Es wird zur Ausgangsbasis, mit der jedes Gerät beim ersten Verbinden startet.
 */
export function parseStore(raw: string | Buffer | undefined | null): SvOverrideStore {
    if (!raw) {
        return emptyStore();
    }
    let data: unknown;
    try {
        data = JSON.parse(raw.toString());
    } catch {
        return emptyStore();
    }
    if (!data || typeof data !== 'object') {
        return emptyStore();
    }
    const d = data as Partial<SvOverrideStore> & { version?: number };
    if (d.version !== 2) {
        return { version: 2, shared: parseOverrides(raw), clients: {} };
    }
    const store: SvOverrideStore = {
        version: 2,
        shared: parseOverrides(JSON.stringify(d.shared ?? {})),
        clients: {},
    };
    for (const [id, entry] of Object.entries(d.clients && typeof d.clients === 'object' ? d.clients : {})) {
        if (!isClientId(id) || !entry || typeof entry !== 'object') {
            continue;
        }
        store.clients[id] = {
            name: cleanName(entry.name, t('Device')),
            created: Number(entry.created) || 0,
            lastSeen: Number(entry.lastSeen) || 0,
            overrides: parseOverrides(JSON.stringify(entry.overrides ?? {})),
        };
    }
    return store;
}

/** Anpassungen eines Clients (ohne Kennung: die gemeinsame Ausgangsbasis) */
export function overridesFor(store: SvOverrideStore, clientId: string | undefined): SvOverrides {
    return clientOf(store, clientId)?.overrides || store.shared;
}

/**
 * Gerät anmelden: unbekannte Geräte starten mit einer Kopie der Ausgangsbasis.
 * Aktualisiert "zuletzt gesehen"; der Name wird nur beim ersten Mal übernommen.
 */
export function registerClient(store: SvOverrideStore, id: string, name: unknown, now: number): SvOverrideStore {
    if (!isClientId(id)) {
        throw new Error(t('Invalid ID'));
    }
    const next: SvOverrideStore = { ...store, clients: { ...store.clients } };
    const existing = clientOf(next, id);
    next.clients[id] = existing
        ? { ...existing, lastSeen: now }
        : { name: cleanName(name, t('Device')), created: now, lastSeen: now, overrides: copy(store.shared) };
    // Begrenzen: die am längsten nicht gesehenen Geräte fallen weg (nie das gerade angemeldete)
    const ids = Object.keys(next.clients);
    if (ids.length > MAX_CLIENTS) {
        ids.filter(x => x !== id)
            .sort((a, b) => next.clients[a].lastSeen - next.clients[b].lastSeen)
            .slice(0, ids.length - MAX_CLIENTS)
            .forEach(x => delete next.clients[x]);
    }
    return next;
}

/** Anpassungen eines Clients ersetzen (ohne Kennung: Ausgangsbasis) */
export function withOverrides(
    store: SvOverrideStore,
    clientId: string | undefined,
    overrides: SvOverrides,
): SvOverrideStore {
    const entry = clientOf(store, clientId);
    if (clientId && entry) {
        return {
            ...store,
            clients: { ...store.clients, [clientId]: { ...entry, overrides } },
        };
    }
    return { ...store, shared: overrides };
}

/** Verwaltung: umbenennen, zurücksetzen, von anderem Gerät übernehmen, entfernen */
export function applyClientAction(
    store: SvOverrideStore,
    clientId: string | undefined,
    request: SvClientAction,
): SvOverrideStore {
    const own = clientOf(store, clientId);
    switch (request.action) {
        case 'rename':
            if (!own || !clientId) {
                throw new Error(t('This device is not registered'));
            }
            return {
                ...store,
                clients: { ...store.clients, [clientId]: { ...own, name: cleanName(request.name, own.name) } },
            };
        case 'reset':
            // Ausgangszustand = automatische Erkennung ohne Anpassungen
            return withOverrides(store, clientId, emptyOverrides());
        case 'resetAll':
            return {
                version: 2,
                shared: emptyOverrides(),
                clients: Object.fromEntries(
                    Object.entries(store.clients).map(([id, c]) => [id, { ...c, overrides: emptyOverrides() }]),
                ),
            };
        case 'saveDefault': {
            if (!own || !clientId) {
                throw new Error(t('This device is not registered'));
            }
            // Neue Endgeräte starten künftig mit dieser Kopie; bestehende Geräte bleiben unverändert
            return { ...store, shared: copy(own.overrides) };
        }
        case 'copyFrom': {
            const source = clientOf(store, request.id);
            if (!source) {
                throw new Error(t('Device not found'));
            }
            return withOverrides(store, clientId, copy(source.overrides));
        }
        case 'remove': {
            if (request.id === clientId) {
                throw new Error(t('This device cannot remove itself'));
            }
            if (!clientOf(store, request.id)) {
                throw new Error(t('Device not found'));
            }
            const clients = { ...store.clients };
            delete clients[request.id];
            return { ...store, clients };
        }
        default:
            throw new Error(t('Unknown action'));
    }
}

/**
 * State-IDs, die Aktions-Kacheln schreiben dürfen (gemeinsame Ausgangsbasis und alle Endgeräte).
 * Die Auswahl geschieht ausdrücklich durch den Nutzer im Bearbeiten-Modus.
 */
export function actionStateIds(store: SvOverrideStore): Set<string> {
    const ids = new Set<string>();
    for (const o of [store.shared, ...Object.values(store.clients).map(c => c.overrides)]) {
        for (const action of Object.values(o.actions || {})) {
            ids.add(action.state);
        }
    }
    return ids;
}

/** Infos für die App: eigenes Gerät und alle Geräte (zuletzt gesehen zuerst) */
export function clientInfo(store: SvOverrideStore, clientId: string | undefined): SvClientInfo {
    const own = clientOf(store, clientId);
    return {
        ...(own && clientId && { id: clientId, name: own.name }),
        devices: Object.entries(store.clients)
            .map(([id, c]) => ({ id, name: c.name, lastSeen: c.lastSeen }))
            .sort((a, b) => b.lastSeen - a.lastSeen),
    };
}
