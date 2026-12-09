import type { SvOverrideStore, SvOverrides } from '../shared/protocol';

/** Buchstaben, die ohne Umlaut mit zwei Buchstaben geschrieben werden */
const TRANSLITERATION: Record<string, string> = { Ä: 'Ae', Ö: 'Oe', Ü: 'Ue', ä: 'ae', ö: 'oe', ü: 'ue', ß: 'ss' };

/**
 * Teil einer Objekt-ID so, wie Adapter ihn auf erlaubte Zeichen umschreiben (a–z, A–Z, 0–9, `_`, `-`):
 * Umlaute mit zwei Buchstaben, Akzente entfernt, alles andere `_` – z. B. philips-hue ab 0.2.0 ("Küche" → "Kueche").
 */
export function asciiIdPart(part: string): string {
    const ascii = part
        .trim()
        .normalize('NFC')
        .replace(/[ÄÖÜäöüß]/g, char => TRANSLITERATION[char] ?? char)
        .normalize('NFKD')
        .replace(/\p{M}+/gu, '')
        .replace(/[^a-zA-Z0-9_-]+/g, '_')
        .replace(/^_+|_+$/g, '');
    return ascii || 'unnamed';
}

/** ID mit umgeschriebenen Teilen; Teile, die nur erlaubte Zeichen haben, bleiben, wie sie sind */
export function asciiId(id: string): string {
    return id
        .split('.')
        .map(part => (/^[A-Za-z0-9_-]*$/.test(part) ? part : asciiIdPart(part)))
        .join('.');
}

/**
 * Anpassungen von Geräten, die es nicht mehr gibt, auf das Gerät mit der umgeschriebenen ID übertragen
 * (Adapter, die ihre IDs auf ASCII umstellen). Nur wenn es das neue Gerät gibt und es noch keine eigenen Anpassungen hat.
 *
 * @returns die neuen Anpassungen und die übertragenen IDs (alt → neu); ohne Änderung dieselben Anpassungen
 */
export function migrateDeviceIds(
    o: SvOverrides,
    known: ReadonlySet<string>,
): { overrides: SvOverrides; moved: [string, string][] } {
    const moved: [string, string][] = [];
    for (const id of Object.keys(o.devices)) {
        if (known.has(id)) {
            continue;
        }
        const next = asciiId(id);
        if (next !== id && known.has(next) && !Object.hasOwn(o.devices, next)) {
            moved.push([id, next]);
        }
    }
    if (!moved.length) {
        return { overrides: o, moved };
    }
    const devices = { ...o.devices };
    for (const [from, to] of moved) {
        devices[to] = devices[from];
        delete devices[from];
    }
    return { overrides: { ...o, devices }, moved };
}

/** Wie {@link migrateDeviceIds} für die Ausgangsbasis und alle Endgeräte */
export function migrateStoreIds(
    store: SvOverrideStore,
    known: ReadonlySet<string>,
): { store: SvOverrideStore; moved: number } {
    let moved = 0;
    const shared = migrateDeviceIds(store.shared, known);
    moved += shared.moved.length;
    const clients: SvOverrideStore['clients'] = {};
    for (const [id, client] of Object.entries(store.clients)) {
        const result = migrateDeviceIds(client.overrides, known);
        moved += result.moved.length;
        clients[id] = result.moved.length ? { ...client, overrides: result.overrides } : client;
    }
    return moved ? { store: { ...store, shared: shared.overrides, clients }, moved } : { store, moved };
}
