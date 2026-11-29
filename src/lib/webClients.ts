import {
    SV_MESSAGE_TYPE,
    type SvHello,
    type SvReply,
    type SvRequest,
    type SvSubscribeAnswer,
} from '../shared/protocol';
import type { SmartVisHub } from './hub';

/**
 * Ohne Lebenszeichen der App beendet js-controller die Sitzung nach dieser Zeit (z. B. wenn web abgestürzt ist).
 * Die App schickt ihr Lebenszeichen öfter (ein Drittel davon), auch wenn der Browser Timer im Hintergrund drosselt.
 */
export const HEARTBEAT_MS = 180_000;

/** Anfragen der App, als sendTo-Befehle */
const REQUESTS: ReadonlySet<string> = new Set<SvRequest['t']>(['set', 'edit', 'client', 'history', 'diagnose']);

/** Was die Verbindung über web vom Adapter braucht */
export interface MessageAdapter {
    sendTo(
        instance: string,
        command: string,
        message: unknown,
        callback?: ioBroker.MessageCallback | ioBroker.MessageCallbackInfo,
    ): void;
    sendToUI(options: { clientId?: string; data: unknown }): Promise<void>;
    log: Pick<ioBroker.Logger, 'debug' | 'warn'>;
}

/** Was js-controller beim Abo einer App übergibt (uiClientSubscribe) */
export interface SubscribeInfo {
    clientId: string;
    message: ioBroker.Message;
}

/** Nachricht an die Instanz; user nennt web ab js-controller 7.2.5 (Benutzer der Socket-Verbindung) */
type Message = ioBroker.Message & { user?: string };

/**
 * Apps, die über den Socket des web-Adapters verbunden sind.
 *
 * Die App abonniert Instanz-Nachrichten dieser Instanz (clientSubscribe). js-controller verwaltet diese Abos
 * (uiClientSubscribe/uiClientUnsubscribe, Lebenszeichen) und stellt Pushes mit sendToUI über web an genau diesen
 * Socket zu. Anfragen der App kommen als sendTo.
 */
export class WebClients {
    constructor(
        private readonly adapter: MessageAdapter,
        private readonly hub: SmartVisHub,
    ) {}

    /**
     * Neues Abo einer App (uiClientSubscribe). Ein Lebenszeichen eines bekannten Abos beantwortet js-controller
     * selbst, ohne hierher zu kommen.
     */
    async subscribe(info: SubscribeInfo): Promise<SvSubscribeAnswer> {
        const { type, data } = (info.message?.message || {}) as { type?: unknown; data?: SvHello | null };
        if (type !== SV_MESSAGE_TYPE) {
            return { accepted: false, error: `Unknown message type ${JSON.stringify(type)}` };
        }
        const clientId = info.clientId;
        const welcome = await this.hub.open(clientId, data || {}, msg => this.push(clientId, msg));
        return { accepted: true, heartbeat: HEARTBEAT_MS, ...welcome };
    }

    /** Abo beendet: Socket getrennt, App abgemeldet oder Lebenszeichen ausgeblieben (uiClientUnsubscribe) */
    unsubscribe(info: { clientId: string }): void {
        this.hub.close(info.clientId);
    }

    /**
     * Anfrage der App (sendTo) beantworten
     *
     * @returns ob es eine Anfrage der App war
     */
    handle(obj: Message): boolean {
        if (!REQUESTS.has(obj.command)) {
            return false;
        }
        // Auch ein sofortiger Fehler (z. B. von sendTo) landet im Log statt als unbehandelte Ablehnung
        this.request(obj).catch(e => this.adapter.log.warn(`Request "${obj.command}" failed: ${(e as Error).message}`));
        return true;
    }

    private push(clientId: string, data: unknown): void {
        // sendToUI wirft (auch sofort), wenn js-controller das Abo nicht (mehr) kennt
        Promise.resolve()
            .then(() => this.adapter.sendToUI({ clientId, data }))
            .catch(e => this.adapter.log.debug(`Update not delivered to ${clientId}: ${(e as Error).message}`));
    }

    private async request(obj: Message): Promise<void> {
        const req = { ...(obj.message as object), t: obj.command } as SvRequest;
        const reply: SvReply = await this.hub.request(req, typeof obj.user === 'string' ? obj.user : undefined);
        if (obj.callback) {
            this.adapter.sendTo(obj.from, obj.command, reply, obj.callback);
        }
    }
}
