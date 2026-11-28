import { t } from '../shared/i18n';
import type {
    ServerMessage,
    SvRawState,
    SvWcRequest,
    SvWebComponent,
    SvWidget,
    ioBrokerValue,
} from '../shared/protocol';
import {
    isObjectId,
    manifestSettings,
    objectName,
    sanitizeObject,
    VIEW_TYPES,
    WidgetScope,
    type WcCatalogEntry,
} from './webComponents';

/** Zugriff auf ioBroker (im Adapter: Methoden von utils.Adapter) */
export interface WcBackend {
    getState(id: string): Promise<ioBroker.State | null | undefined>;
    setState(id: string, val: ioBrokerValue, ack: boolean): Promise<void>;
    getObject(id: string): Promise<ioBroker.Object | null | undefined>;
    objectView(type: string, start: string, end: string): Promise<Record<string, ioBroker.Object>>;
    sendTo(instance: string, command: string, data: unknown, timeoutMs: number): Promise<unknown>;
    subscribeState(id: string): Promise<void>;
    unsubscribeState(id: string): Promise<void>;
    /** Standard-History-Instanz aus system.config */
    defaultHistory(): Promise<string | undefined>;
}

export interface WcGatewayOptions {
    /** Karten eines Endgeräts (aus seinen Anpassungen) */
    widgets(clientId: string | undefined): SvWidget[];
    /** Darf gerade bearbeitet werden (Instanz-Einstellung)? */
    canEdit(): boolean;
    language(): string;
}

/** Eine Verbindung der App */
export interface WcSession {
    /** Kennung des Endgeräts (erst nach der Anmeldung bekannt) */
    clientId(): string | undefined;
    push(msg: ServerMessage): void;
    /** Abonnierte States/Objekte → Karten, die sie abonniert haben */
    states: Map<string, Set<string>>;
    objects: Map<string, Set<string>>;
    scopes: Map<string, { key: string; scope: WidgetScope }>;
}

const MAX_SUBSCRIPTIONS = 2000;
const MAX_FIND_RESULTS = 50;
const HISTORY_ADAPTERS = /^(history|sql|influxdb)\.\d+$/;

/**
 * Socket-Nachbildung für Web-Components: Anfragen der App werden je Karte geprüft (WidgetScope) und an ioBroker
 * weitergereicht; abonnierte Änderungen gehen an die Verbindungen, die sie abonniert haben.
 */
export class WebComponentGateway {
    private catalog = new Map<string, WcCatalogEntry>();
    private readonly sessions = new Set<WcSession>();
    /** Anzahl der Verbindungen je abonniertem State */
    private readonly stateRefs = new Map<string, number>();
    private findCache = new Map<string, { at: number; objects: Record<string, ioBroker.Object> }>();

    constructor(
        private readonly backend: WcBackend,
        private readonly options: WcGatewayOptions,
    ) {}

    setCatalog(entries: WcCatalogEntry[]): void {
        this.catalog = new Map(entries.map(e => [key(e.info.adapter, e.info.tag), e]));
        // Neue Manifeste: Freigaben neu berechnen
        for (const session of this.sessions) {
            session.scopes.clear();
        }
    }

    components(): SvWebComponent[] {
        return [...this.catalog.values()].map(e => e.info);
    }

    /** Liefert den Admin-Ordner dieses Adapters Web-Components? */
    hasAdapter(adapter: string): boolean {
        return [...this.catalog.values()].some(e => e.info.adapter === adapter);
    }

    createSession(clientId: () => string | undefined, push: (msg: ServerMessage) => void): WcSession {
        const session: WcSession = { clientId, push, states: new Map(), objects: new Map(), scopes: new Map() };
        this.sessions.add(session);
        return session;
    }

    async closeSession(session: WcSession): Promise<void> {
        this.sessions.delete(session);
        for (const id of session.states.keys()) {
            await this.release(id);
        }
        session.states.clear();
        session.objects.clear();
    }

    /** Wird der State von einer Web-Component gebraucht? */
    wantsState(id: string): boolean {
        return this.stateRefs.has(id);
    }

    onState(id: string, state: ioBroker.State | null | undefined): void {
        if (!this.stateRefs.has(id)) {
            return;
        }
        const raw = toRaw(state);
        for (const session of this.sessions) {
            if (session.states.has(id)) {
                session.push({ t: 'wcState', id, state: raw });
            }
        }
    }

    onObject(id: string, obj: ioBroker.Object | null | undefined): void {
        for (const session of this.sessions) {
            const widgets = session.objects.get(id);
            if (!widgets) {
                continue;
            }
            for (const widget of widgets) {
                this.scopeFor(session, widget)?.learn(obj);
            }
            session.push({ t: 'wcObject', id, obj: sanitizeObject(id, obj) });
        }
    }

    async handle(session: WcSession, req: SvWcRequest): Promise<unknown> {
        if (!req || typeof req !== 'object') {
            throw new Error(t('Invalid request'));
        }
        if (req.op === 'find') {
            return this.find(req);
        }
        if (req.op === 'editorSendTo') {
            return this.editorSendTo(req);
        }
        const scope = this.scopeFor(session, req.widget);
        if (!scope) {
            throw new Error(t('Unknown card'));
        }
        switch (req.op) {
            case 'getState':
                this.checkRead(scope, req.id);
                return toRaw(await this.backend.getState(req.id));
            case 'setState':
                if (!scope.canWrite(req.id)) {
                    throw new Error(t('State {id} is not released', { id: String(req.id) }));
                }
                if (!isValue(req.val)) {
                    throw new Error(t('Invalid value'));
                }
                await this.backend.setState(req.id, req.val, req.ack === true);
                return null;
            case 'getObject': {
                this.checkRead(scope, req.id);
                const obj = sanitizeObject(req.id, await this.backend.getObject(req.id));
                scope.learn(obj);
                return obj;
            }
            case 'subscribeState':
                for (const id of list(req.ids)) {
                    this.checkRead(scope, id);
                    await this.subscribe(session, req.widget, id);
                }
                return null;
            case 'unsubscribeState':
                for (const id of list(req.ids)) {
                    await this.unsubscribe(session, req.widget, id);
                }
                return null;
            case 'subscribeObject':
                for (const id of list(req.ids)) {
                    this.checkRead(scope, id);
                    addTo(session.objects, id, req.widget);
                }
                return null;
            case 'unsubscribeObject':
                for (const id of list(req.ids)) {
                    removeFrom(session.objects, id, req.widget);
                }
                return null;
            case 'getHistory':
                return this.history(scope, req.id, req.options);
            case 'getObjectView':
                return this.objectView(scope, req.type, req.start, req.end);
            case 'sendTo':
                if (typeof req.instance !== 'string' || !scope.canSendTo(req.instance)) {
                    throw new Error(t('Messages to {instance} are not allowed', { instance: String(req.instance) }));
                }
                return this.backend.sendTo(req.instance, command(req.command), limitData(req.data), 20_000);
            default:
                throw new Error(t('Invalid request'));
        }
    }

    /** Freigaben einer Karte dieses Endgeräts (neu berechnet, sobald sich ihre Einstellungen ändern) */
    private scopeFor(session: WcSession, widgetId: string): WidgetScope | undefined {
        const widget = this.options.widgets(session.clientId()).find(w => w.id === widgetId);
        const entry = widget && this.catalog.get(key(widget.adapter, widget.tag));
        if (!widget || !entry) {
            return undefined;
        }
        const cacheKey = JSON.stringify(widget);
        const cached = session.scopes.get(widgetId);
        if (cached?.key === cacheKey) {
            return cached.scope;
        }
        const scope = new WidgetScope(widget, entry.manifest);
        session.scopes.set(widgetId, { key: cacheKey, scope });
        return scope;
    }

    private checkRead(scope: WidgetScope, id: unknown): asserts id is string {
        if (!isObjectId(id) || !scope.canRead(id)) {
            throw new Error(t('{id} is not released for this card', { id: String(id) }));
        }
    }

    private async subscribe(session: WcSession, widget: string, id: string): Promise<void> {
        if (!session.states.has(id)) {
            if (session.states.size >= MAX_SUBSCRIPTIONS) {
                throw new Error(t('Too many subscriptions'));
            }
            const refs = this.stateRefs.get(id) ?? 0;
            this.stateRefs.set(id, refs + 1);
            if (!refs) {
                await this.backend.subscribeState(id);
            }
        }
        addTo(session.states, id, widget);
    }

    private async unsubscribe(session: WcSession, widget: string, id: string): Promise<void> {
        if (removeFrom(session.states, id, widget)) {
            await this.release(id);
        }
    }

    private async release(id: string): Promise<void> {
        const refs = (this.stateRefs.get(id) ?? 1) - 1;
        if (refs > 0) {
            this.stateRefs.set(id, refs);
            return;
        }
        this.stateRefs.delete(id);
        await this.backend.unsubscribeState(id);
    }

    private async history(scope: WidgetScope, id: unknown, raw: unknown): Promise<unknown> {
        this.checkRead(scope, id);
        const options = { ...(raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {}) };
        const instance = typeof options.instance === 'string' ? options.instance : await this.backend.defaultHistory();
        if (!instance || !HISTORY_ADAPTERS.test(instance)) {
            throw new Error(t('No history instance'));
        }
        delete options.instance;
        const response = (await this.backend.sendTo(instance, 'getHistory', { id, options }, 30_000)) as
            { result?: unknown; error?: unknown } | undefined;
        if (!response) {
            throw new Error(t('{instance} does not respond', { instance }));
        }
        if (response.error) {
            throw new Error(typeof response.error === 'string' ? response.error : JSON.stringify(response.error));
        }
        return Array.isArray(response.result) ? response.result : [];
    }

    private async objectView(scope: WidgetScope, type: unknown, start: unknown, end: unknown): Promise<unknown> {
        if (typeof type !== 'string' || !VIEW_TYPES.has(type)) {
            throw new Error(t('Invalid request'));
        }
        const from = typeof start === 'string' ? start : '';
        // Nur innerhalb der freigegebenen Bereiche suchen, nicht in der ganzen Objektdatenbank
        if (!scope.prefixes.some(p => from.startsWith(p))) {
            return {};
        }
        const objects = await this.backend.objectView(type, from, typeof end === 'string' ? end : `${from}香`);
        const result: Record<string, ioBroker.Object> = {};
        for (const [id, obj] of Object.entries(objects)) {
            if (scope.canRead(id)) {
                result[id] = obj;
                scope.learn(obj);
            }
        }
        return result;
    }

    /** Objektsuche für die Einstellung "objectId" (nur im Bearbeiten-Modus) */
    private async find(req: Extract<SvWcRequest, { op: 'find' }>): Promise<{ id: string; name: string }[]> {
        if (!this.options.canEdit()) {
            throw new Error(t('Editing is disabled in the adapter settings'));
        }
        if (!this.hasAdapter(String(req.adapter))) {
            throw new Error(t('Unknown card'));
        }
        const types = (Array.isArray(req.types) && req.types.length ? req.types : ['state']).filter(
            (type): type is string => typeof type === 'string' && VIEW_TYPES.has(type),
        );
        const root = typeof req.root === 'string' && isObjectId(`${req.root}.x`) ? req.root : '';
        const query = typeof req.query === 'string' ? req.query.trim().toLowerCase().slice(0, 100) : '';
        const lang = this.options.language();
        const result: { id: string; name: string }[] = [];
        for (const type of types) {
            for (const [id, obj] of Object.entries(await this.cachedView(type, root))) {
                if (root && id !== root && !id.startsWith(`${root}.`)) {
                    continue;
                }
                const name = objectName(obj, lang);
                if (!query || id.toLowerCase().includes(query) || name.toLowerCase().includes(query)) {
                    result.push({ id, name });
                    if (result.length >= MAX_FIND_RESULTS) {
                        return result;
                    }
                }
            }
        }
        return result;
    }

    private async cachedView(type: string, root: string): Promise<Record<string, ioBroker.Object>> {
        const cacheKey = `${type}|${root}`;
        const cached = this.findCache.get(cacheKey);
        if (cached && Date.now() - cached.at < 60_000) {
            return cached.objects;
        }
        const objects = await this.backend.objectView(type, root, `${root}香`);
        if (this.findCache.size > 20) {
            this.findCache = new Map();
        }
        this.findCache.set(cacheKey, { at: Date.now(), objects });
        return objects;
    }

    /** Auswahllisten der Einstellungen (selectSendTo/autocompleteSendTo; nur im Bearbeiten-Modus) */
    private async editorSendTo(req: Extract<SvWcRequest, { op: 'editorSendTo' }>): Promise<unknown> {
        if (!this.options.canEdit()) {
            throw new Error(t('Editing is disabled in the adapter settings'));
        }
        const entry = this.catalog.get(key(String(req.adapter), String(req.tag)));
        if (!entry) {
            throw new Error(t('Unknown card'));
        }
        const adapters = new Set([entry.info.adapter]);
        for (const setting of Object.values(manifestSettings(entry.manifest))) {
            if (setting.type === 'instance' && typeof setting.adapter === 'string') {
                adapters.add(setting.adapter);
            }
        }
        const m = typeof req.instance === 'string' ? /^([a-z0-9][a-z0-9_-]*)\.\d+$/.exec(req.instance) : null;
        if (!m || !adapters.has(m[1])) {
            throw new Error(t('Messages to {instance} are not allowed', { instance: String(req.instance) }));
        }
        return this.backend.sendTo(req.instance, command(req.command), limitData(req.data), 10_000);
    }
}

function key(adapter: string, tag: string): string {
    return `${adapter}/${tag}`;
}

export function toRaw(state: ioBroker.State | null | undefined): SvRawState | null {
    if (!state) {
        return null;
    }
    return {
        val: state.val,
        ack: state.ack,
        ts: state.ts,
        lc: state.lc,
        ...(state.q !== undefined && { q: state.q }),
        ...(state.from && { from: state.from }),
        ...(state.c && { c: state.c }),
    };
}

function isValue(val: unknown): val is ioBrokerValue {
    return val === null || ['string', 'number', 'boolean'].includes(typeof val);
}

function list(ids: unknown): string[] {
    return (Array.isArray(ids) ? ids : [ids]).slice(0, MAX_SUBSCRIPTIONS).map(id => String(id));
}

function command(cmd: unknown): string {
    if (typeof cmd !== 'string' || !cmd || cmd.length > 100) {
        throw new Error(t('Invalid request'));
    }
    return cmd;
}

/** Nachrichten an Adapter klein halten */
function limitData(data: unknown): unknown {
    if (data !== undefined && JSON.stringify(data).length > 100_000) {
        throw new Error(t('Invalid request'));
    }
    return data;
}

function addTo(map: Map<string, Set<string>>, id: string, widget: string): void {
    const set = map.get(id) ?? new Set<string>();
    set.add(widget);
    map.set(id, set);
}

/** true = der Eintrag ist jetzt ganz weg */
function removeFrom(map: Map<string, Set<string>>, id: string, widget: string): boolean {
    const set = map.get(id);
    if (!set) {
        return false;
    }
    set.delete(widget);
    if (set.size) {
        return false;
    }
    map.delete(id);
    return true;
}
