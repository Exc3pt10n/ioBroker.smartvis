import type { SvText, SvWebComponent } from '../shared/protocol';

/**
 * Web-Components anderer Adapter (@iobroker/web-components): Manifeste lesen und für den Katalog aufbereiten.
 * Die Dateien liefert web unter /adapter/<Adapter>/ aus, also neben /smartvis/; die Komponenten bekommen den Socket
 * von web und damit die Rechte des angemeldeten Benutzers.
 */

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

/** Komponente im Katalog des Servers: Kurzform für die App plus das geprüfte Manifest */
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
    // Relativ zu /smartvis/: web liefert die Admin-Ordner unter /adapter/<Adapter>/ aus
    const base = `../adapter/${adapter}/`;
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
