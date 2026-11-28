import {
    getDefaultSettings,
    getSettingTypes,
    getText,
    toSettings,
    toWebComponentTheme,
    type WebComponentManifest,
    type WebComponentSettings,
    type WebComponentTheme,
} from '@iobroker/web-components';
import { getLanguage, t } from '../../src/shared/i18n';
import type { SvText, SvWebComponent, SvWidget } from '../../src/shared/protocol';
import { connection, type HostSocket } from './connection';

/**
 * Web-Components anderer Adapter (@iobroker/web-components): Manifest und Modul laden (von web unter
 * /adapter/<Adapter>/), der Socket von web für die Karten, Farbschema.
 */

/** Text eines Manifests in der Sprache der Oberfläche */
export function text(value: SvText | undefined | null): string {
    return getText(value as never, getLanguage());
}

const manifests = new Map<string, Promise<WebComponentManifest>>();

/** Manifest einer Komponente (einmal je Sitzung geladen) */
export function loadManifest(component: SvWebComponent): Promise<WebComponentManifest> {
    let promise = manifests.get(component.manifestUrl);
    if (!promise) {
        promise = fetch(component.manifestUrl, { cache: 'no-cache' }).then(async res => {
            if (!res.ok) {
                throw new Error(t('Manifest of {name} could not be loaded', { name: component.tag }));
            }
            return (await res.json()) as WebComponentManifest;
        });
        promise.catch(() => manifests.delete(component.manifestUrl));
        manifests.set(component.manifestUrl, promise);
    }
    return promise;
}

const modules = new Map<string, Promise<void>>();

/** Modul der Komponente importieren, das das Custom Element registriert */
export function defineComponent(component: SvWebComponent, manifest: WebComponentManifest): Promise<void> {
    if (customElements.get(component.tag)) {
        return Promise.resolve();
    }
    let promise = modules.get(component.tag);
    if (!promise) {
        const base = new URL(component.manifestUrl, document.baseURI);
        const url = new URL(manifest.module || '', base).href;
        promise = import(/* @vite-ignore */ url).then(() => {
            if (!customElements.get(component.tag)) {
                throw new Error(t('{name} does not define the element', { name: component.tag }));
            }
        });
        promise.catch(() => modules.delete(component.tag));
        modules.set(component.tag, promise);
    }
    return promise;
}

/** Werte der Einstellungen, wie die Komponente sie bekommt (Standardwerte + gespeicherte, richtig typisiert) */
export function settingsFor(manifest: WebComponentManifest, widget: Pick<SvWidget, 'settings'>): WebComponentSettings {
    return toSettings(getSettingTypes(manifest), { ...getDefaultSettings(manifest), ...widget.settings });
}

/** Neue Kennung einer Karte */
export function newWidgetId(): string {
    const bytes = new Uint8Array(6);
    crypto.getRandomValues(bytes);
    return `w${Array.from(bytes, b => (b % 36).toString(36)).join('')}`;
}

/** Höhe einer Karte in px */
export function widgetHeight(widget: SvWidget, component: SvWebComponent | undefined): number {
    return widget.height ?? Math.min(800, Math.max(120, component?.size?.height ?? 300));
}

/** Farbschema von SmartVis für die Komponenten (aus den Design-Tokens) */
export function currentTheme(): WebComponentTheme {
    const css = getComputedStyle(document.documentElement);
    const v = (name: string): string => css.getPropertyValue(name).trim();
    const dark = window.matchMedia('(prefers-color-scheme: dark)').matches;
    return toWebComponentTheme({
        type: dark ? 'dark' : 'light',
        primary: v('--accent'),
        primaryContrast: dark ? '#0f1115' : '#ffffff',
        secondary: v('--active'),
        secondaryContrast: '#15171c',
        background: v('--bg'),
        paper: v('--surface'),
        text: v('--text'),
        textSecondary: v('--text-muted'),
        divider: v('--surface-2'),
        error: v('--warn'),
        warning: v('--active'),
        info: v('--accent'),
        fontFamily: getComputedStyle(document.body).fontFamily,
        fontSize: 16,
        borderRadius: 10,
    });
}

/** Socket der Karten: der von web (socket-client), mit den Rechten des angemeldeten Benutzers; in der Demo ein Ersatz */
export function componentSocket(): HostSocket | undefined {
    return connection.socket;
}

/** Arten von Objekten, die die Auswahl "objectId" in den Einstellungen einer Karte durchsucht */
const FIND_TYPES = new Set(['state', 'channel', 'device', 'folder', 'chart', 'meta', 'config', 'script']);
const MAX_FIND_RESULTS = 50;
const views = new Map<string, { at: number; objects: Record<string, ioBroker.Object> }>();

/** Name eines Objekts als Text in der Sprache der Oberfläche */
function objectName(obj: ioBroker.Object): string {
    return getText(obj.common?.name ?? '', getLanguage()) || '';
}

/**
 * Objekte für die Auswahl "objectId" in den Einstellungen einer Karte suchen (Kennung oder Name enthält den
 * Suchtext); über den Socket von web, also nur, was der angemeldete Benutzer sehen darf. Eine Liste je Art und
 * Wurzel bleibt eine Minute gespeichert.
 */
export async function findObjects(
    types: string[] | undefined,
    root: string | undefined,
    query: string,
): Promise<{ id: string; name: string }[]> {
    const socket = componentSocket();
    if (!socket) {
        throw new Error(t('No connection'));
    }
    const prefix = root || '';
    const text = query.trim().toLowerCase().slice(0, 100);
    const result: { id: string; name: string }[] = [];
    for (const type of (types?.length ? types : ['state']).filter(type => FIND_TYPES.has(type))) {
        const key = `${type}|${prefix}`;
        let cached = views.get(key);
        if (!cached || Date.now() - cached.at > 60_000) {
            const objects = (await socket.getObjectViewSystem(
                type as ioBroker.ObjectType,
                prefix,
                `${prefix}香`,
            )) as unknown as Record<string, ioBroker.Object>;
            cached = { at: Date.now(), objects };
            views.set(key, cached);
        }
        for (const [id, obj] of Object.entries(cached.objects)) {
            if (prefix && id !== prefix && !id.startsWith(`${prefix}.`)) {
                continue;
            }
            const name = objectName(obj);
            if (!text || id.toLowerCase().includes(text) || name.toLowerCase().includes(text)) {
                result.push({ id, name });
                if (result.length >= MAX_FIND_RESULTS) {
                    return result;
                }
            }
        }
    }
    return result;
}
