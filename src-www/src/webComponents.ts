import {
    getDefaultSettings,
    getSettingTypes,
    getText,
    toSettings,
    toWebComponentTheme,
    type WebComponentManifest,
    type WebComponentObjectChangeHandler,
    type WebComponentSettings,
    type WebComponentSocket,
    type WebComponentTheme,
} from '@iobroker/web-components';
import { getLanguage, t } from '../../src/shared/i18n';
import type { SvRawState, SvText, SvWcRequest, SvWebComponent, SvWidget } from '../../src/shared/protocol';
import { connection } from './connection';

/**
 * Web-Components anderer Adapter (@iobroker/web-components): Manifest und Modul laden, Socket-Nachbildung über die
 * WebSocket-Verbindung von SmartVis (der Server prüft jede Anfrage gegen die Freigaben der Karte), Farbschema.
 */

type StateHandler = (id: string, state: SvRawState | null | undefined) => void;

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

const asList = (id: string | string[]): string[] => (Array.isArray(id) ? id : [id]);

/**
 * Socket einer Karte (WebComponentSocket). Jede Anfrage trägt die Kennung der Karte; der Server erlaubt nur ihre
 * Datenpunkte. Abos werden nach einem Verbindungsabbruch neu angemeldet.
 */
export class WidgetSocket implements WebComponentSocket {
    readonly systemLang = getLanguage() as ioBroker.Languages;
    private readonly states = new Map<string, Set<StateHandler>>();
    private readonly objects = new Map<string, Set<WebComponentObjectChangeHandler>>();
    private readonly off: () => void;

    constructor(private readonly widget: string) {
        this.off = connection.onWc({
            state: (id, state) => this.states.get(id)?.forEach(cb => cb(id, state)),
            object: (id, obj) => this.objects.get(id)?.forEach(cb => cb(id, obj as ioBroker.Object | null | undefined)),
            reconnect: () => this.resubscribe(),
        });
    }

    dispose(): void {
        this.off();
        const states = [...this.states.keys()];
        const objects = [...this.objects.keys()];
        this.states.clear();
        this.objects.clear();
        if (states.length) {
            this.request({ op: 'unsubscribeState', ids: states }).catch(() => undefined);
        }
        if (objects.length) {
            this.request({ op: 'unsubscribeObject', ids: objects }).catch(() => undefined);
        }
    }

    async subscribeState(id: string | string[], cb: ioBroker.StateChangeHandler): Promise<void> {
        const ids = asList(id);
        const added = ids.filter(i => !this.states.has(i));
        for (const i of ids) {
            const set = this.states.get(i) ?? new Set<StateHandler>();
            set.add(cb as unknown as StateHandler);
            this.states.set(i, set);
        }
        if (added.length) {
            await this.request({ op: 'subscribeState', ids: added });
        }
        // Wie @iobroker/socket-client: gleich mit dem aktuellen Wert melden
        await Promise.all(
            ids.map(async i => {
                const state = await this.getState(i).catch(() => null);
                (cb as unknown as StateHandler)(i, state);
            }),
        );
    }

    unsubscribeState(id: string | string[], cb?: ioBroker.StateChangeHandler): void {
        const removed = removeHandlers(this.states, asList(id), cb as unknown as StateHandler | undefined);
        if (removed.length) {
            this.request({ op: 'unsubscribeState', ids: removed }).catch(() => undefined);
        }
    }

    async getState(id: string): Promise<ioBroker.State | null | undefined> {
        return (await this.request({ op: 'getState', id })) as ioBroker.State | null;
    }

    async setState(id: string, val: ioBroker.StateValue | ioBroker.SettableState, ack?: boolean): Promise<void> {
        const state = val && typeof val === 'object' ? val : { val, ack };
        await this.request({
            op: 'setState',
            id,
            val: state.val ?? null,
            ack: (state.ack ?? ack) === true,
        });
    }

    async getObject(id: string): Promise<ioBroker.Object | null | undefined> {
        return (await this.request({ op: 'getObject', id })) as ioBroker.Object | null;
    }

    async subscribeObject(id: string | string[], cb: WebComponentObjectChangeHandler): Promise<void> {
        const ids = asList(id);
        const added = ids.filter(i => !this.objects.has(i));
        for (const i of ids) {
            const set = this.objects.get(i) ?? new Set<WebComponentObjectChangeHandler>();
            set.add(cb);
            this.objects.set(i, set);
        }
        if (added.length) {
            await this.request({ op: 'subscribeObject', ids: added });
        }
    }

    async unsubscribeObject(id: string | string[], cb?: WebComponentObjectChangeHandler): Promise<void> {
        const removed = removeHandlers(this.objects, asList(id), cb);
        if (removed.length) {
            await this.request({ op: 'unsubscribeObject', ids: removed });
        }
    }

    async getHistory(id: string, options: ioBroker.GetHistoryOptions): Promise<ioBroker.GetHistoryResult> {
        return (await this.request({
            op: 'getHistory',
            id,
            options: options as unknown as Record<string, unknown>,
        })) as ioBroker.GetHistoryResult;
    }

    async getObjectViewSystem<T extends ioBroker.ObjectType>(
        type: T,
        start?: string,
        end?: string,
    ): Promise<Record<string, ioBroker.AnyObject & { type: T }>> {
        return (await this.request({ op: 'getObjectView', type, start, end })) as Record<
            string,
            ioBroker.AnyObject & { type: T }
        >;
    }

    async sendTo<T = unknown>(instance: string, command: string, data?: unknown): Promise<T> {
        return (await this.request({ op: 'sendTo', instance, command, data })) as T;
    }

    private request(req: DistributiveOmit<WidgetRequest, 'widget'>): Promise<unknown> {
        return connection.wc({ ...req, widget: this.widget });
    }

    /** Nach neuer Verbindung: Abos erneut anmelden und aktuelle Werte melden */
    private resubscribe(): void {
        const states = [...this.states.keys()];
        const objects = [...this.objects.keys()];
        if (states.length) {
            this.request({ op: 'subscribeState', ids: states })
                .then(() =>
                    Promise.all(
                        states.map(async id => {
                            const state = (await this.getState(id).catch(() => null)) as SvRawState | null;
                            this.states.get(id)?.forEach(cb => cb(id, state));
                        }),
                    ),
                )
                .catch(() => undefined);
        }
        if (objects.length) {
            this.request({ op: 'subscribeObject', ids: objects }).catch(() => undefined);
        }
    }
}

function removeHandlers<H>(map: Map<string, Set<H>>, ids: string[], cb: H | undefined): string[] {
    const removed: string[] = [];
    for (const i of ids) {
        const set = map.get(i);
        if (!set) {
            continue;
        }
        if (cb) {
            set.delete(cb);
        } else {
            set.clear();
        }
        if (!set.size) {
            map.delete(i);
            removed.push(i);
        }
    }
    return removed;
}

type WidgetRequest = Extract<SvWcRequest, { widget: string }>;
type DistributiveOmit<T, K extends keyof never> = T extends unknown ? Omit<T, K> : never;
