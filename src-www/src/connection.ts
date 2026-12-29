import { Connection as SocketConnection } from '@iobroker/socket-client';
import type { WebComponentSocket } from '@iobroker/web-components';
import { t } from '../../src/shared/i18n';
import { applyLanguage } from './language';
import { useSyncExternalStore } from 'react';
import {
    SV_MESSAGE_TYPE,
    type DevClientMessage,
    type DevServerMessage,
    type DevSocketOp,
    type ServerMessage,
    type SvClientAction,
    type SvDiagnosis,
    type SvEdit,
    type SvHello,
    type SvHistoryRange,
    type SvModel,
    type SvReply,
    type SvRequest,
    type SvStateValue,
    type SvSubscribeAnswer,
    type SvWelcome,
    type ioBrokerValue,
} from '../../src/shared/protocol';
import { getClientId, suggestedName } from './clientId';
import { hasWebSocketLib, instanceId, onDevServer } from './web';

export type ConnectionStatus = 'connecting' | 'online' | 'offline';

/** Socket für Web-Components: der von web (socket-client) oder in der Demo ein Ersatz */
export type HostSocket = WebComponentSocket & { waitForFirstConnection(): Promise<void> };

interface Snapshot {
    status: ConnectionStatus;
    version?: string;
    model?: SvModel;
    states: Record<string, SvStateValue | null>;
    lastError?: string;
}

/** Was eine Verbindung an die App meldet */
interface LinkEvents {
    status(status: ConnectionStatus): void;
    /** Anmeldung bestätigt (mit Model und Werten, außer bei einem Lebenszeichen) */
    welcome(welcome: SvWelcome): void;
    push(msg: ServerMessage): void;
}

/** Verbindung zum Adapter */
interface Link {
    request(req: SvRequest, timeoutMs: number, timeoutMessage: string): Promise<SvReply>;
}

/** Wartezeit auf Antworten zum Schalten und Bearbeiten */
const REQUEST_TIMEOUT_MS = 15_000;

/**
 * Ohne Lebenszeichen der App beendet js-controller die Sitzung nach dieser Zeit; der Adapter nennt sie bei der
 * Anmeldung. Die App meldet sich dreimal so oft, damit gedrosselte Timer im Hintergrund nicht gleich reichen.
 */
const DEFAULT_HEARTBEAT_MS = 180_000;

function withTimeout<T>(promise: Promise<T>, ms: number, message: string): Promise<T> {
    return new Promise((resolve, reject) => {
        const timer = window.setTimeout(() => reject(new Error(message)), ms);
        promise.then(
            value => {
                window.clearTimeout(timer);
                resolve(value);
            },
            (e: unknown) => {
                window.clearTimeout(timer);
                reject(e instanceof Error ? e : new Error(String(e)));
            },
        );
    });
}

function hello(known: boolean): SvHello {
    return { clientId: getClientId(), name: suggestedName(), known };
}

/**
 * Über den Socket des web-Adapters: Anmeldung per clientSubscribe, Pushes als Instanz-Nachrichten, Anfragen per sendTo.
 * Anmeldung und Rechte regelt web (Login, Benutzer).
 */
class WebLink implements Link {
    /** Verbindung zu web; Web-Components bekommen sie als socket */
    readonly socket: SocketConnection;
    private readonly instance = instanceId();
    private connected = false;
    /** Schon einmal ein Model bekommen: Lebenszeichen statt voller Anmeldung */
    private hasModel = false;
    /** Auf dieser Socket-Verbindung angemeldet: ein Lebenszeichen beantwortet js-controller ohne Inhalt */
    private active = false;
    private heartbeat = DEFAULT_HEARTBEAT_MS;
    private subscribing?: Promise<void>;
    private timer?: number;
    private retry = 0;

    constructor(private readonly events: LinkEvents) {
        this.socket = new SocketConnection({
            name: 'smartvis',
            port: window.location.port,
            onError: (e: unknown) => console.warn('SmartVis socket:', e),
        });
        this.socket.registerConnectionHandler(connected => {
            this.connected = connected;
            // Neue Verbindung, neue Socket-ID: der Adapter kennt sie noch nicht
            this.active = false;
            if (connected) {
                void this.subscribe();
            } else {
                window.clearTimeout(this.timer);
                events.status('offline');
            }
        });
        // Kein Netz beim Start: nicht ewig "verbinde …"
        window.setTimeout(() => !this.connected && events.status('offline'), 10_000);
        // Instanz neu gestartet: sie kennt die Sitzung nicht mehr – gleich neu anmelden statt beim nächsten Lebenszeichen
        let alive: boolean | undefined;
        void this.socket
            .waitForFirstConnection()
            .then(() =>
                this.socket.subscribeState(
                    `system.adapter.${this.instance}.alive`,
                    (_id: string, state: { val?: unknown } | null | undefined) => {
                        const now = state?.val === true;
                        if (!now) {
                            this.active = false;
                            events.status('offline');
                        } else if (alive === false) {
                            void this.subscribe();
                        }
                        alive = now;
                    },
                ),
            )
            .catch(() => undefined);
        // Handy aus dem Standby: Sitzung sofort auffrischen (sie kann inzwischen abgelaufen sein)
        document.addEventListener('visibilitychange', () => {
            if (document.visibilityState === 'visible' && this.connected) {
                void this.subscribe();
            }
        });
    }

    request(req: SvRequest, timeoutMs: number, timeoutMessage: string): Promise<SvReply> {
        if (!this.connected) {
            return Promise.reject(new Error(t('No connection')));
        }
        return withTimeout(this.socket.sendTo<SvReply>(this.instance, req.t, req), timeoutMs, timeoutMessage);
    }

    private readonly onPush = (data: unknown): void => this.events.push(data as ServerMessage);

    /** Anmelden bzw. Lebenszeichen senden; nie mehrere gleichzeitig */
    private subscribe(): Promise<void> {
        this.subscribing ||= this.doSubscribe().finally(() => (this.subscribing = undefined));
        return this.subscribing;
    }

    private async doSubscribe(): Promise<void> {
        window.clearTimeout(this.timer);
        const noAnswer = t('{instance} does not respond', { instance: this.instance });
        try {
            const result = await withTimeout(
                this.socket.subscribeOnInstance<SvSubscribeAnswer | string>(
                    this.instance,
                    SV_MESSAGE_TYPE,
                    hello(this.hasModel),
                    this.onPush,
                ),
                REQUEST_TIMEOUT_MS,
                noAnswer,
            );
            if (result && typeof result === 'object') {
                if (!result.accepted) {
                    throw new Error(result.error || noAnswer);
                }
                this.active = true;
                this.heartbeat = result.heartbeat || DEFAULT_HEARTBEAT_MS;
                this.hasModel ||= !!result.model;
                this.events.welcome(result);
            } else if (!this.active) {
                // Bestätigung ohne Willkommen, obwohl der Adapter diese Verbindung nicht kennt
                throw new Error(noAnswer);
            }
            this.retry = 0;
            this.timer = window.setTimeout(() => void this.subscribe(), this.heartbeat / 3);
        } catch (e) {
            console.warn(`SmartVis: ${(e as Error).message}`);
            if (this.connected) {
                this.events.status('offline');
                const delay = Math.min(30_000, 1000 * 2 ** this.retry++);
                this.timer = window.setTimeout(() => void this.subscribe(), delay);
            }
        }
    }
}

/**
 * Socket-Ersatz für Web-Components auf dem Entwicklungs-Server: die Aufrufe gehen über dessen WebSocket an die
 * Demo-Daten. Abos werden nach einer neuen Verbindung wieder angemeldet.
 */
class DemoSocket implements HostSocket {
    private readonly handlers = new Map<string, Set<ioBroker.StateChangeHandler>>();
    private readonly ready: Promise<void>;
    private resolveReady?: () => void;

    constructor(private readonly call: (op: DevSocketOp, args: unknown[]) => Promise<unknown>) {
        this.ready = new Promise(resolve => {
            this.resolveReady = resolve;
        });
    }

    // eslint-disable-next-line class-methods-use-this -- gehört zur Schnittstelle WebComponentSocket
    get systemLang(): ioBroker.Languages {
        return (document.documentElement.lang || 'en') as ioBroker.Languages;
    }

    /** Verbindung (wieder) da */
    connected(): void {
        this.resolveReady?.();
        const ids = [...this.handlers.keys()];
        if (ids.length) {
            this.call('subscribeState', [ids]).catch(() => undefined);
        }
    }

    onState(id: string, state: ioBroker.State | null): void {
        this.handlers.get(id)?.forEach(cb => cb(id, state));
    }

    waitForFirstConnection(): Promise<void> {
        return this.ready;
    }

    async subscribeState(id: string | string[], cb: ioBroker.StateChangeHandler): Promise<void> {
        const ids = Array.isArray(id) ? id : [id];
        for (const i of ids) {
            this.handlers.set(i, (this.handlers.get(i) ?? new Set()).add(cb));
        }
        await this.call('subscribeState', [ids]);
        // Wie socket-client: gleich den aktuellen Wert melden
        for (const i of ids) {
            void cb(i, (await this.getState(i)) ?? null);
        }
    }

    unsubscribeState(id: string | string[], cb?: ioBroker.StateChangeHandler): void {
        const gone = (Array.isArray(id) ? id : [id]).filter(i => {
            const set = this.handlers.get(i);
            if (cb) {
                set?.delete(cb);
            }
            if (!cb || !set?.size) {
                this.handlers.delete(i);
                return true;
            }
            return false;
        });
        if (gone.length) {
            this.call('unsubscribeState', [gone]).catch(() => undefined);
        }
    }

    getState(id: string): Promise<ioBroker.State | null> {
        return this.call('getState', [id]) as Promise<ioBroker.State | null>;
    }

    async setState(id: string, val: ioBroker.StateValue | ioBroker.SettableState, ack?: boolean): Promise<void> {
        const state =
            val !== null && typeof val === 'object' && 'val' in val ? val : { val: val as ioBroker.StateValue, ack };
        await this.call('setState', [id, state.val, state.ack ?? ack ?? false]);
    }

    getObject(id: string): Promise<ioBroker.Object | null> {
        return this.call('getObject', [id]) as Promise<ioBroker.Object | null>;
    }

    // Objekte ändern sich in der Demo nicht
    // eslint-disable-next-line class-methods-use-this
    subscribeObject(): Promise<void> {
        return Promise.resolve();
    }

    // eslint-disable-next-line class-methods-use-this
    unsubscribeObject(): Promise<void> {
        return Promise.resolve();
    }

    getHistory(id: string, options: ioBroker.GetHistoryOptions): Promise<ioBroker.GetHistoryResult> {
        return this.call('getHistory', [id, options]) as Promise<ioBroker.GetHistoryResult>;
    }

    getObjectViewSystem<T extends ioBroker.ObjectType>(
        type: T,
        start?: string,
        end?: string,
    ): Promise<Record<string, ioBroker.AnyObject & { type: T }>> {
        return this.call('getObjectView', [type, start, end]) as Promise<
            Record<string, ioBroker.AnyObject & { type: T }>
        >;
    }

    sendTo<T = unknown>(instance: string, command: string, data?: unknown): Promise<T> {
        return this.call('sendTo', [instance, command, data]) as Promise<T>;
    }
}

/** Entwicklungs-Server (npm run demo): eigener WebSocket unter ./ws mit Reconnect */
class DevLink implements Link {
    private ws?: WebSocket;
    private retry = 0;
    private nextReqId = 1;
    private readonly pending = new Map<number, (reply: SvReply) => void>();
    private readonly pendingSocket = new Map<number, (reply: { result?: unknown; error?: string }) => void>();
    /** Web-Components bekommen ihn statt des Sockets von web */
    readonly socket = new DemoSocket((op, args) => this.socketCall(op, args));

    constructor(private readonly events: LinkEvents) {
        this.connect();
        document.addEventListener('visibilitychange', () => {
            if (document.visibilityState === 'visible' && this.ws?.readyState !== WebSocket.OPEN) {
                this.connect();
            }
        });
    }

    request(req: SvRequest, timeoutMs: number, timeoutMessage: string): Promise<SvReply> {
        if (this.ws?.readyState !== WebSocket.OPEN) {
            return Promise.reject(new Error(t('No connection')));
        }
        const reqId = this.nextReqId++;
        const answer = new Promise<SvReply>(resolve => this.pending.set(reqId, resolve));
        this.send({ t: 'req', reqId, req });
        return withTimeout(answer, timeoutMs, timeoutMessage).finally(() => this.pending.delete(reqId));
    }

    private socketCall(op: DevSocketOp, args: unknown[]): Promise<unknown> {
        if (this.ws?.readyState !== WebSocket.OPEN) {
            return Promise.reject(new Error(t('No connection')));
        }
        const reqId = this.nextReqId++;
        const answer = new Promise<{ result?: unknown; error?: string }>(resolve =>
            this.pendingSocket.set(reqId, resolve),
        );
        this.send({ t: 'socket', reqId, op, args });
        return withTimeout(answer, REQUEST_TIMEOUT_MS, t('No connection'))
            .finally(() => this.pendingSocket.delete(reqId))
            .then(reply => {
                if (reply.error) {
                    throw new Error(reply.error);
                }
                return reply.result;
            });
    }

    private connect(): void {
        this.ws?.close();
        const url = new URL('ws', window.location.href);
        url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:';
        const ws = new WebSocket(url);
        this.ws = ws;
        this.events.status('connecting');
        ws.onopen = () => {
            this.retry = 0;
            this.send({ t: 'hello', ...hello(false) });
            this.socket.connected();
        };
        ws.onmessage = event => {
            const msg = JSON.parse(event.data as string) as DevServerMessage;
            if (msg.t === 'welcome') {
                this.events.welcome(msg.welcome);
            } else if (msg.t === 'reply') {
                this.pending.get(msg.reqId)?.(msg.reply);
            } else if (msg.t === 'socketReply') {
                this.pendingSocket.get(msg.reqId)?.(msg);
            } else if (msg.t === 'socketState') {
                this.socket.onState(msg.id, msg.state as ioBroker.State | null);
            } else {
                this.events.push(msg);
            }
        };
        ws.onclose = () => {
            if (this.ws !== ws) {
                return;
            }
            this.events.status('offline');
            const delay = Math.min(30_000, 1000 * 2 ** this.retry++);
            window.setTimeout(() => this.ws === ws && this.connect(), delay);
        };
    }

    private send(msg: DevClientMessage): void {
        if (this.ws?.readyState === WebSocket.OPEN) {
            this.ws.send(JSON.stringify(msg));
        }
    }
}

/** Socket-Bibliothek von web nicht geladen (z. B. beim ersten Start ohne Netz): neu laden, sobald es wieder geht */
function missingSocketLib(events: LinkEvents): Link {
    events.status('offline');
    const reload = (): void => window.location.reload();
    window.addEventListener('online', reload, { once: true });
    document.addEventListener('visibilitychange', () => document.visibilityState === 'visible' && reload());
    return { request: () => Promise.reject(new Error(t('No connection'))) };
}

/**
 * Verbindung zum Adapter.
 * Hält Model und State-Werte als unveränderliche Snapshots (für useSyncExternalStore).
 */
class Connection {
    private listeners = new Set<() => void>();
    private snapshot: Snapshot = { status: 'connecting', states: {} };
    private readonly link: Link;
    /** Geheimnis der Sitzung aus dem Willkommen, für Anpassungen */
    private token?: string;

    constructor() {
        const events: LinkEvents = {
            status: status => this.update({ status }),
            welcome: welcome => {
                // Gilt für Anpassungen dieser Sitzung; ein Lebenszeichen bringt dasselbe oder keins
                this.token = welcome.token ?? this.token;
                if (welcome.model) {
                    // Vor dem Neuzeichnen: alle Texte erscheinen gleich in der Sprache des Adapters
                    applyLanguage(welcome.model.language);
                }
                this.update({
                    status: 'online',
                    version: welcome.version,
                    lastError: undefined,
                    ...(welcome.model && { model: welcome.model }),
                    // Neue Sitzung: alle Werte frisch (auch ohne die, die es nicht mehr gibt)
                    ...(welcome.states && { states: welcome.states }),
                });
            },
            push: msg => this.onPush(msg),
        };
        this.link = onDevServer()
            ? new DevLink(events)
            : hasWebSocketLib()
              ? new WebLink(events)
              : missingSocketLib(events);
    }

    subscribe = (listener: () => void): (() => void) => {
        this.listeners.add(listener);
        return () => this.listeners.delete(listener);
    };

    getSnapshot = (): Snapshot => this.snapshot;

    /** Wert schreiben; ack: Schreibbestätigung mitschicken (z. B. Aktions-Kacheln für Skripte) */
    setState(id: string, val: ioBrokerValue, ack?: boolean): void {
        // Optimistisch anzeigen, Bestätigung (ack) kommt per Update
        this.update({ states: { ...this.snapshot.states, [id]: { val, ack: ack === true, ts: Date.now() } } });
        this.run({ t: 'set', id, val, ...(ack === true && { ack: true }) });
    }

    /** Verlauf eines aufgezeichneten States anfragen (Punkte [ts, wert]) */
    async history(id: string, range: SvHistoryRange): Promise<[number, number][]> {
        const reply = await this.link.request(
            { t: 'history', id, range },
            25_000,
            t('Timeout while loading the history'),
        );
        if (reply.error) {
            throw new Error(reply.error);
        }
        return reply.points || [];
    }

    /** Diagnose der Erkennung anfordern (erkannte Geräte, Kanäle ohne Kachel) */
    async diagnose(): Promise<SvDiagnosis> {
        const reply = await this.link.request({ t: 'diagnose' }, 15_000, t('Timeout during diagnosis'));
        if (!reply.report) {
            throw new Error(reply.error || t('Diagnosis failed'));
        }
        return reply.report;
    }

    /** Socket für Web-Components: der von web, in der Demo der Ersatz über den Entwicklungs-Server */
    get socket(): HostSocket | undefined {
        return this.link instanceof WebLink || this.link instanceof DevLink ? this.link.socket : undefined;
    }

    /** Anpassung aus dem Bearbeiten-Modus senden; der Adapter schickt danach das neue Model */
    edit(edit: SvEdit): void {
        this.update({ lastError: undefined });
        this.run({ t: 'edit', token: this.token, edit });
    }

    /** Anpassungen der Endgeräte verwalten (zurücksetzen, übernehmen, umbenennen …) */
    client(request: SvClientAction): void {
        this.update({ lastError: undefined });
        this.run({ t: 'client', token: this.token, request });
    }

    /** Wert nur lokal anzeigen (z. B. gespiegelte States), bis die echte Bestätigung kommt */
    preview(id: string, val: ioBrokerValue): void {
        this.update({ states: { ...this.snapshot.states, [id]: { val, ack: false, ts: Date.now() } } });
    }

    /** Anfrage ohne Ergebnis: nur ein Fehler wird gemeldet */
    private run(req: SvRequest): void {
        const noAnswer = t('{instance} does not respond', { instance: 'SmartVis' });
        this.link.request(req, REQUEST_TIMEOUT_MS, noAnswer).then(
            reply => reply.error && this.update({ lastError: reply.error }),
            (e: Error) => this.update({ lastError: e.message }),
        );
    }

    private onPush(msg: ServerMessage): void {
        switch (msg?.t) {
            case 'model':
                applyLanguage(msg.model.language);
                this.update({ model: msg.model });
                break;
            case 'states':
                this.update({ states: { ...this.snapshot.states, ...msg.states } });
                break;
        }
    }

    private update(patch: Partial<Snapshot>): void {
        this.snapshot = { ...this.snapshot, ...patch };
        this.listeners.forEach(l => l());
    }
}

export const connection = new Connection();

export function useConnection(): Snapshot {
    return useSyncExternalStore(connection.subscribe, connection.getSnapshot);
}
