import type { SvText, SvWebComponent, SvWidget } from '../shared/protocol';

/**
 * Web-Components anderer Adapter (@iobroker/web-components): Manifeste lesen und festlegen, worauf eine Karte
 * zugreifen darf. Reine Funktionen (getestet); die Anbindung an ioBroker steckt in webComponentGateway.ts.
 */

/** Einstellung laut Manifest (Ausschnitt aus JSON-Config) */
export interface WcSetting {
    type: string;
    adapter?: string;
    types?: string | string[];
    root?: string;
    instance?: string;
}

interface WcPanel {
    type?: string;
    items?: Record<string, unknown>;
}

/** Manifest, so weit SmartVis es braucht */
export interface WcManifest {
    tag: string;
    name: SvText;
    description?: SvText;
    icon?: string;
    module: string;
    size?: { width: number; height: number; noResize?: boolean };
    settings?: WcPanel;
}

/** Komponente im Katalog des Servers: Kurzform für die App plus Manifest für die Zugriffsprüfung */
export interface WcCatalogEntry {
    info: SvWebComponent;
    manifest: WcManifest;
    /** Pfad des Manifests im Admin-Ordner des Adapters */
    file: string;
}

const ADAPTER = /^[a-z0-9][a-z0-9_-]{0,63}$/;
const TAG = /^[a-z][a-z0-9._]*-[a-z0-9._-]*$/;

/** Einträge aus common.webComponents (Pfad oder Objekt mit "manifest") */
export function componentFiles(instances: Record<string, ioBroker.Object>): { adapter: string; file: string }[] {
    const result: { adapter: string; file: string }[] = [];
    const seen = new Set<string>();
    for (const obj of Object.values(instances)) {
        const common = obj?.common as { name?: unknown; webComponents?: unknown } | undefined;
        const m = /^system\.adapter\.([^.]+)\.\d+$/.exec(obj?._id || '');
        if (!m || !ADAPTER.test(m[1]) || !Array.isArray(common?.webComponents)) {
            continue;
        }
        for (const entry of common.webComponents as unknown[]) {
            const file =
                typeof entry === 'string'
                    ? entry
                    : entry && typeof entry === 'object'
                      ? (entry as { manifest?: unknown }).manifest
                      : undefined;
            // Nur Manifeste (.json); Module, die ihr Manifest exportieren, müsste SmartVis ausführen
            if (typeof file !== 'string' || !isSafePath(file) || !file.endsWith('.json')) {
                continue;
            }
            const key = `${m[1]}/${file}`;
            if (!seen.has(key)) {
                seen.add(key);
                result.push({ adapter: m[1], file });
            }
        }
    }
    return result;
}

/** Relativer Pfad ohne "..", ohne führenden "/" und ohne Protokoll */
export function isSafePath(path: string): boolean {
    return (
        path.length > 0 &&
        path.length <= 300 &&
        !path.startsWith('/') &&
        !path.includes('\\') &&
        !path.includes(':') &&
        !path.split('/').some(part => part === '..' || part === '')
    );
}

/** Pfad relativ zu einer Datei auflösen ("webcomponents/a.json" + "../x.svg" → "x.svg"); null = außerhalb */
export function resolveRelative(file: string, relative: string): string | null {
    if (relative.includes(':') || relative.startsWith('/')) {
        return null;
    }
    const parts = file.split('/').slice(0, -1);
    for (const part of relative.split('/')) {
        if (part === '..') {
            if (!parts.length) {
                return null;
            }
            parts.pop();
        } else if (part && part !== '.') {
            parts.push(part);
        }
    }
    const path = parts.join('/');
    return isSafePath(path) ? path : null;
}

/** Manifest prüfen und für den Katalog aufbereiten; null = unbrauchbar */
export function parseManifest(adapter: string, file: string, raw: unknown): WcCatalogEntry | null {
    if (!raw || typeof raw !== 'object') {
        return null;
    }
    const m = raw as Partial<WcManifest>;
    const module = typeof m.module === 'string' ? resolveRelative(file, m.module) : null;
    if (typeof m.tag !== 'string' || !TAG.test(m.tag) || !module || !isText(m.name)) {
        return null;
    }
    const base = `adapter/${adapter}/`;
    const icon =
        typeof m.icon === 'string'
            ? m.icon.startsWith('data:image/')
                ? m.icon
                : (resolveRelative(file, m.icon) ?? undefined)
            : undefined;
    const size =
        m.size && Number(m.size.width) > 0 && Number(m.size.height) > 0
            ? {
                  width: Number(m.size.width),
                  height: Number(m.size.height),
                  ...(m.size.noResize === true && { noResize: true }),
              }
            : undefined;
    const manifest: WcManifest = {
        tag: m.tag,
        name: m.name,
        module,
        ...(isText(m.description) && { description: m.description }),
        ...(size && { size }),
        ...(m.settings && typeof m.settings === 'object' && { settings: m.settings }),
    };
    return {
        file,
        manifest,
        info: {
            adapter,
            tag: m.tag,
            name: m.name,
            ...(manifest.description !== undefined && { description: manifest.description }),
            manifestUrl: `${base}${file}`,
            ...(icon && { icon: icon.startsWith('data:') ? icon : `${base}${icon}` }),
            ...(size && { size }),
        },
    };
}

function isText(value: unknown): value is SvText {
    return (
        (typeof value === 'string' && value.length > 0) ||
        (!!value && typeof value === 'object' && typeof (value as Record<string, unknown>).en === 'string')
    );
}

/** Alle Einstellungen eines Manifests (Panel oder Reiter mit Panels) */
export function manifestSettings(manifest: WcManifest): Record<string, WcSetting> {
    const result: Record<string, WcSetting> = {};
    const panel = manifest.settings;
    if (!panel?.items || typeof panel.items !== 'object') {
        return result;
    }
    const panels: WcPanel[] = panel.type === 'tabs' ? (Object.values(panel.items) as WcPanel[]) : [panel];
    for (const p of panels) {
        for (const [key, item] of Object.entries(p?.items || {})) {
            if (item && typeof item === 'object' && typeof (item as WcSetting).type === 'string') {
                result[key] = item as WcSetting;
            }
        }
    }
    return result;
}

/**
 * Was jede Komponente lesen darf (bereinigt, siehe sanitizeObject): die Systemkonfiguration (Sprache,
 * Standard-History) und Instanzen mit ihrem Zustand – z. B. prüft echarts, ob eine History-Instanz Verläufe liefert
 */
const READ_ONLY_OBJECTS = new Set(['system.config']);
const READ_ONLY_PATTERN = /^system\.adapter\.[a-z0-9][a-z0-9_-]*\.\d+(?:\.(?:alive|connected))?$/;

/**
 * Zugriff einer Karte:
 * - lesen und schreiben: die in den Einstellungen gewählten Datenpunkte (objectId), alles unter den Instanzen des
 *   Adapters der Komponente ("echarts.0.…") und unter in den Einstellungen gewählten Instanzen
 * - nur lesen: IDs, die in Objekten stehen, die die Karte lesen durfte (z. B. die Datenpunkte eines echarts-Presets)
 * - sendTo: nur an Instanzen des eigenen Adapters bzw. an gewählte Instanzen
 */
export class WidgetScope {
    readonly ids = new Set<string>();
    readonly prefixes: string[];
    readonly instances: RegExp[];
    private readonly learned = new Set<string>();

    constructor(
        readonly widget: SvWidget,
        manifest: WcManifest,
    ) {
        const prefixes = [`${widget.adapter}.`];
        const instances = [new RegExp(`^${escapeRegExp(widget.adapter)}\\.\\d+$`)];
        for (const [key, setting] of Object.entries(manifestSettings(manifest))) {
            const value = widget.settings[key];
            if (typeof value !== 'string' || !value) {
                continue;
            }
            if (setting.type === 'objectId' && isObjectId(value)) {
                this.ids.add(value);
            } else if (setting.type === 'instance' && /^[a-z0-9][a-z0-9_-]*\.\d+$/.test(value)) {
                prefixes.push(`${value}.`);
                instances.push(new RegExp(`^${escapeRegExp(value)}$`));
            }
        }
        this.prefixes = prefixes;
        this.instances = instances;
    }

    canWrite(id: string): boolean {
        return isObjectId(id) && (this.ids.has(id) || this.prefixes.some(p => id.startsWith(p)));
    }

    canRead(id: string): boolean {
        return this.canWrite(id) || this.learned.has(id) || READ_ONLY_OBJECTS.has(id) || READ_ONLY_PATTERN.test(id);
    }

    canSendTo(instance: string): boolean {
        return this.instances.some(re => re.test(instance));
    }

    /** IDs aus einem gelesenen Objekt zum Lesen freigeben (höchstens 5000 je Karte) */
    learn(obj: unknown): void {
        for (const id of idsIn(obj)) {
            if (this.learned.size >= 5000) {
                return;
            }
            this.learned.add(id);
        }
    }
}

const OBJECT_ID = /^[A-Za-z0-9_-][^*?\s"'`\\]{0,250}$/;

export function isObjectId(id: unknown): id is string {
    return typeof id === 'string' && OBJECT_ID.test(id) && id.includes('.');
}

/** Zeichenketten in einem Objekt, die wie State-IDs einer Instanz aussehen ("hm-rpc.0.ABC.1.TEMPERATURE") */
export function idsIn(obj: unknown, found = new Set<string>(), depth = 0): Set<string> {
    if (depth > 12 || found.size > 5000) {
        return found;
    }
    if (typeof obj === 'string') {
        if (
            /^(?:[a-z0-9][a-z0-9_-]*\.\d+\.|0_userdata\.0\.|alias\.0\.)[^\s*?"'`\\]+$/i.test(obj) &&
            obj.length <= 250
        ) {
            found.add(obj);
        }
    } else if (Array.isArray(obj)) {
        for (const item of obj) {
            idsIn(item, found, depth + 1);
        }
    } else if (obj && typeof obj === 'object') {
        for (const value of Object.values(obj)) {
            idsIn(value, found, depth + 1);
        }
    }
    return found;
}

/** Vertrauliches entfernen: system.config nur mit common, Instanz- und Host-Objekte ohne native/Passwörter */
export function sanitizeObject(id: string, obj: ioBroker.Object | null | undefined): ioBroker.Object | null {
    if (!obj) {
        return null;
    }
    if (id === 'system.config') {
        return { _id: obj._id, type: obj.type, common: obj.common, native: {} } as ioBroker.Object;
    }
    if (id.startsWith('system.')) {
        return { ...obj, native: {} } as ioBroker.Object;
    }
    return obj;
}

/** Arten von Objekten, die eine Karte über getObjectViewSystem suchen darf */
export const VIEW_TYPES = new Set(['state', 'channel', 'device', 'folder', 'chart', 'meta', 'config', 'script']);

function escapeRegExp(text: string): string {
    return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** Name eines Objekts als Text in der Sprache der Oberfläche */
export function objectName(obj: ioBroker.Object, lang: string): string {
    const name = obj.common?.name as SvText | undefined;
    if (typeof name === 'string') {
        return name;
    }
    if (name && typeof name === 'object') {
        return name[lang] || name.en || Object.values(name)[0] || '';
    }
    return '';
}
