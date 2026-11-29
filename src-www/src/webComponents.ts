/**
 * Web-Components anderer Adapter (common.webComponents, Vertrag `@iobroker/web-components` – wie in vis-2 und devices).
 *
 * Die Manifeste werden einmal je Seite gelesen (für "Kachel hinzufügen" und die Einstellungen); das Modul einer
 * Komponente lädt erst ihre erste Kachel. Die Dateien liefert web unter /adapter/<Adapter>/ aus, also neben /smartvis/.
 */
import {
    getDefaultTheme,
    getText,
    getWebComponentSources,
    loadWebComponents,
    type LoadedWebComponent,
    type WebComponentInstance,
    type WebComponentSocket,
    type WebComponentTheme,
} from '@iobroker/web-components';
import { useEffect, useMemo, useSyncExternalStore } from 'react';
import { getLanguage } from '../../src/shared/i18n';
import { connection } from './connection';
import { useMediaQuery } from './media';

/** Ein Adapter, der Web-Components mitbringt: Titel und Icon aus seinem Instanz-Objekt */
export interface ComponentAdapter {
    title?: ioBroker.StringOrTranslated;
    /** URL des Icons, von web unter /adapter/<Adapter>/ ausgeliefert */
    icon?: string;
}

interface ComponentsState {
    components?: LoadedWebComponent[];
    adapters?: Record<string, ComponentAdapter>;
    error?: string;
}

interface InstanceCommon {
    name?: string;
    title?: string;
    titleLang?: ioBroker.StringOrTranslated;
    icon?: string;
}

/** Titel und Icon je Adapter; bei mehreren Instanzen zählt die erste */
function componentAdapters(instances: { _id: string; common?: InstanceCommon }[]): Record<string, ComponentAdapter> {
    const result: Record<string, ComponentAdapter> = {};
    for (const instance of instances) {
        const common = instance.common || {};
        const name = common.name || instance._id.split('.')[2];
        if (!name || result[name]) {
            continue;
        }
        result[name] = {
            title: common.titleLang || common.title,
            icon: common.icon ? new URL(`../adapter/${name}/${common.icon}`, document.baseURI).href : undefined,
        };
    }
    return result;
}

let state: ComponentsState = {};
let loading: Promise<LoadedWebComponent[]> | undefined;
const listeners = new Set<() => void>();

function setState(next: ComponentsState): void {
    state = next;
    for (const listener of listeners) {
        listener();
    }
}

/** Manifeste aller Adapter lesen (einmal; nach einem Fehler beim nächsten Aufruf erneut) */
export function loadComponents(): Promise<LoadedWebComponent[]> {
    const socket = connection.socket;
    if (!socket) {
        if (!state.components) {
            setState({ components: [], adapters: {} });
        }
        return Promise.resolve([]);
    }
    let adapters: Record<string, ComponentAdapter> = {};
    loading ||= socket
        .waitForFirstConnection()
        .then(() => socket.getObjectViewSystem('instance', 'system.adapter.', 'system.adapter.香'))
        .then(instances => {
            const list = Object.values(instances) as unknown as (WebComponentInstance & { common: InstanceCommon })[];
            adapters = componentAdapters(list);
            return loadWebComponents(getWebComponentSources(list, document.baseURI));
        })
        .then(
            components => {
                setState({ components, adapters });
                return components;
            },
            (e: unknown) => {
                loading = undefined;
                setState({ error: (e as Error)?.message || String(e) });
                return [];
            },
        );
    return loading;
}

/** Die Web-Components der installierten Adapter; lädt sie beim ersten Gebrauch */
export function useWebComponents(): ComponentsState {
    const current = useSyncExternalStore(
        listener => {
            listeners.add(listener);
            return () => listeners.delete(listener);
        },
        () => state,
    );
    useEffect(() => {
        void loadComponents();
    }, []);
    return current;
}

export function findComponent(
    components: LoadedWebComponent[] | undefined,
    adapter: string,
    tag: string,
): LoadedWebComponent | undefined {
    return components?.find(c => c.adapter === adapter && c.manifest.tag === tag);
}

/** Name einer Komponente in der Sprache der App */
export function componentName(component: LoadedWebComponent): string {
    return getText(component.manifest.name, getLanguage()) || component.manifest.tag;
}

/** Titel eines Adapters in der Sprache der App */
export function adapterTitle(adapters: Record<string, ComponentAdapter> | undefined, adapter: string): string {
    return getText(adapters?.[adapter]?.title, getLanguage()) || adapter;
}

/** Socket für die Komponenten (Connection von socket-client erfüllt WebComponentSocket) */
export function componentSocket(): WebComponentSocket | undefined {
    return connection.socket;
}

/** Farben und Schrift von SmartVis als Theme der Komponenten */
export function hostTheme(dark: boolean): WebComponentTheme {
    const base = getDefaultTheme(dark ? 'dark' : 'light');
    const css = getComputedStyle(document.documentElement);
    const read = (name: string, fallback: string): string => css.getPropertyValue(name).trim() || fallback;
    const body = getComputedStyle(document.body);
    return {
        ...base,
        primary: read('--accent', base.primary),
        primaryContrast: dark ? '#0f1115' : '#ffffff',
        background: read('--bg', base.background),
        paper: read('--surface', base.paper),
        text: read('--text', base.text),
        textSecondary: read('--text-muted', base.textSecondary),
        divider: read('--surface-2', base.divider),
        error: read('--warn', base.error),
        warning: read('--active', base.warning),
        fontFamily: body.fontFamily || base.fontFamily,
        fontSize: parseFloat(body.fontSize) || base.fontSize,
        borderRadius: 10,
    };
}

/** Theme, das dem Farbschema des Geräts folgt */
export function useHostTheme(): WebComponentTheme {
    const dark = useMediaQuery('(prefers-color-scheme: dark)');
    return useMemo(() => hostTheme(dark), [dark]);
}
