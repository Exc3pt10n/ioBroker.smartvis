import { t } from '../shared/i18n';
import {
    PROTOCOL_VERSION,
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
    type SvWelcome,
    type ioBrokerValue,
} from '../shared/protocol';
import { isClientId } from './clientOverrides';
import type { Timers } from './timers';

export interface HubHandlers {
    /** Model mit den Anpassungen dieses Endgeräts (ohne Kennung: gemeinsame Ausgangsbasis) */
    getModel(clientId?: string): SvModel;
    getStates(): Record<string, SvStateValue | null>;
    /** Wert schreiben; user: ioBroker-Benutzer der Verbindung, dessen Rechte js-controller prüft */
    setState(id: string, val: ioBrokerValue, user?: string): Promise<void>;
    /** Endgerät anmelden (legt es bei Bedarf an) */
    hello?(clientId: string, name?: string): Promise<void>;
    /** Änderung aus dem Bearbeiten-Modus speichern (wirft bei Fehlern) */
    edit?(clientId: string | undefined, edit: SvEdit): Promise<void>;
    /** Verwaltung der Endgeräte-Anpassungen (zurücksetzen, übernehmen …) */
    client?(clientId: string | undefined, request: SvClientAction): Promise<void>;
    /** Verlauf eines aufgezeichneten States (Punkte [ts, wert]) */
    history?(id: string, range: SvHistoryRange): Promise<[number, number][]>;
    /** Diagnose der letzten Erkennung */
    diagnose?(): SvDiagnosis;
    onClientCountChange?(count: number): void;
    log: ioBroker.Logger;
}

/** Zustellung an eine angemeldete App (Instanz-Nachricht über web bzw. WebSocket des Entwicklungs-Servers) */
export type Push = (msg: ServerMessage) => void;

interface Session {
    clientId?: string;
    push: Push;
}

export interface HubOptions {
    version: string;
    /** Debounce für gebündelte State-Updates in ms */
    batchMs?: number;
}

/**
 * Angemeldete Apps und alles, was sie bekommen: Model je Endgerät, gebündelte Werte, Antworten auf Anfragen.
 * Unabhängig davon, wie die App verbunden ist (web-Adapter oder Entwicklungs-Server).
 */
export class SmartVisHub {
    private readonly sessions = new Map<string, Session>();
    private pending: Record<string, SvStateValue | null> = {};
    private flushTimer?: ioBroker.Timeout;

    constructor(
        private readonly options: HubOptions,
        private readonly handlers: HubHandlers,
        private readonly timers: Timers,
    ) {}

    /** Zahl der angemeldeten Apps */
    get size(): number {
        return this.sessions.size;
    }

    /**
     * App anmelden – oder Lebenszeichen einer angemeldeten App.
     * Liefert Version, Model mit den Anpassungen dieses Endgeräts und alle Werte; bei einem Lebenszeichen
     * einer bekannten Sitzung nur die Version.
     *
     * @param sid eindeutige Kennung der Verbindung
     * @param hello Anmeldung der App
     * @param push Zustellung an diese Verbindung
     */
    async open(sid: string, hello: SvHello, push: Push): Promise<SvWelcome> {
        const clientId = isClientId(hello.clientId) ? hello.clientId : undefined;
        const welcome: SvWelcome = { protocol: PROTOCOL_VERSION, version: this.options.version };
        const session = this.sessions.get(sid);
        if (session && session.clientId === clientId && hello.known) {
            session.push = push;
            return welcome;
        }
        if (clientId) {
            try {
                await this.handlers.hello?.(clientId, hello.name);
            } catch (e) {
                // Die App läuft trotzdem: mit der gemeinsamen Ausgangsbasis, bis die Anmeldung klappt
                this.handlers.log.warn(`Client registration failed: ${(e as Error).message}`);
            }
        }
        const isNew = !this.sessions.has(sid);
        this.sessions.set(sid, { clientId, push });
        if (isNew) {
            this.countChanged();
        }
        return { ...welcome, model: this.handlers.getModel(clientId), states: this.handlers.getStates() };
    }

    /** Verbindung abmelden; true, wenn sie angemeldet war */
    close(sid: string): boolean {
        const closed = this.sessions.delete(sid);
        if (closed) {
            this.countChanged();
        }
        return closed;
    }

    /** Alle Sitzungen beenden (Instanz wird beendet; info.clients setzt der nächste Start zurück) */
    stop(): void {
        this.timers.clearTimeout(this.flushTimer);
        this.flushTimer = undefined;
        this.pending = {};
        this.sessions.clear();
    }

    /**
     * Anfrage einer App beantworten; Fehler kommen als error in der Antwort zurück.
     *
     * @param req die Anfrage
     * @param user ioBroker-Benutzer der Verbindung (vom web-Adapter mitgeschickt), für die Rechte beim Schreiben
     */
    async request(req: SvRequest, user?: string): Promise<SvReply> {
        try {
            switch (req?.t) {
                case 'set':
                    await this.handlers.setState(String(req.id), req.val, user);
                    return {};
                case 'edit':
                    if (!this.handlers.edit) {
                        throw new Error(t('Editing is not available'));
                    }
                    await this.handlers.edit(clientIdOf(req), req.edit);
                    return {};
                case 'client':
                    if (!this.handlers.client) {
                        throw new Error(t('Editing is not available'));
                    }
                    await this.handlers.client(clientIdOf(req), req.request);
                    return {};
                case 'history':
                    if (!this.handlers.history) {
                        throw new Error(t('History is not available'));
                    }
                    return { points: await this.handlers.history(String(req.id), req.range) };
                case 'diagnose':
                    if (!this.handlers.diagnose) {
                        throw new Error(t('Diagnosis is not available'));
                    }
                    return { report: this.handlers.diagnose() };
                default:
                    throw new Error(`Unknown request ${JSON.stringify((req as { t?: unknown } | undefined)?.t)}`);
            }
        } catch (e) {
            return { error: (e as Error).message };
        }
    }

    /**
     * Model an die angemeldeten Apps senden – jedes Endgerät mit seinen eigenen Anpassungen.
     * Mit clientId nur an die Verbindungen dieses Geräts (z. B. nach einer Anpassung).
     */
    publishModels(withStates = true, clientId?: string): void {
        const models = new Map<string, ServerMessage>();
        const states: ServerMessage | undefined = withStates
            ? { t: 'states', states: this.handlers.getStates() }
            : undefined;
        for (const session of this.sessions.values()) {
            if (clientId !== undefined && session.clientId !== clientId) {
                continue;
            }
            const key = session.clientId ?? '';
            if (!models.has(key)) {
                models.set(key, { t: 'model', model: this.handlers.getModel(session.clientId) });
            }
            deliver(session, models.get(key)!, this.handlers.log);
            if (states) {
                deliver(session, states, this.handlers.log);
            }
        }
    }

    /** State-Änderung vormerken; wird gebündelt verschickt */
    queueState(id: string, state: SvStateValue | null): void {
        this.pending[id] = state;
        if (!this.flushTimer) {
            this.flushTimer = this.timers.setTimeout(() => this.flush(), this.options.batchMs ?? 100);
        }
    }

    private flush(): void {
        this.flushTimer = undefined;
        const states = this.pending;
        this.pending = {};
        if (!Object.keys(states).length) {
            return;
        }
        const msg: ServerMessage = { t: 'states', states };
        for (const session of this.sessions.values()) {
            deliver(session, msg, this.handlers.log);
        }
    }

    private countChanged(): void {
        this.handlers.onClientCountChange?.(this.sessions.size);
    }
}

function clientIdOf(req: { clientId?: unknown }): string | undefined {
    return isClientId(req.clientId) ? req.clientId : undefined;
}

function deliver(session: Session, msg: ServerMessage, log: ioBroker.Logger): void {
    try {
        session.push(msg);
    } catch (e) {
        log.warn(`Update could not be sent: ${(e as Error).message}`);
    }
}
