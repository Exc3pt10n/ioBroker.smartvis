import { expect } from 'chai';
import type { SvModel } from '../shared/protocol';
import { SmartVisHub } from './hub';
import { nodeTimers } from './timers';
import { HEARTBEAT_MS, type MessageAdapter, WebClients } from './webClients';

interface Sent {
    instance: string;
    command: string;
    message: unknown;
    callback?: unknown;
}

const WEB = 'system.adapter.web.0';

function setup(registered = (_clientId: string): boolean => true): {
    clients: WebClients;
    hub: SmartVisHub;
    sent: Sent[];
    ui: { clientId?: string; data: unknown }[];
    written: unknown[];
} {
    const sent: Sent[] = [];
    const ui: { clientId?: string; data: unknown }[] = [];
    const written: unknown[] = [];
    const adapter: MessageAdapter = {
        sendTo: (instance, command, message, callback) => void sent.push({ instance, command, message, callback }),
        // Wie js-controller: wirft sofort, wenn das Abo nicht registriert ist
        sendToUI: options => {
            if (!registered(options.clientId || '')) {
                throw new Error(`Client "${options.clientId}" is not registered`);
            }
            ui.push(options);
            return Promise.resolve();
        },
        log: { debug: () => undefined, warn: () => undefined },
    };
    const hub = new SmartVisHub(
        { version: '1.2.3', batchMs: 0 },
        {
            getModel: () => ({ devices: [] }) as unknown as SvModel,
            getStates: () => ({}),
            setState: (id, val, user) => {
                written.push({ id, val, user });
                return Promise.resolve();
            },
            log: { warn: () => undefined } as unknown as ioBroker.Logger,
        },
        nodeTimers,
    );
    return { clients: new WebClients(adapter, hub), hub, sent, ui, written };
}

/** Wie js-controller eine Nachricht von web an die Instanz zustellt */
function message(command: string, payload: unknown, extra: object = {}): ioBroker.Message {
    return {
        command,
        message: payload,
        from: WEB,
        callback: { message: payload, id: 7, ack: false, time: 0 },
        _id: 1,
        ...extra,
    };
}

/** Abo, wie es js-controller an uiClientSubscribe übergibt (clientId: Socket, web-Instanz und Typ) */
function subscription(sid: string, data: unknown, type = 'smartvis'): { clientId: string; message: ioBroker.Message } {
    return { clientId: `${sid}-${WEB}-${type}`, message: message('clientSubscribe', { type, sid, data }) };
}

const tick = (ms = 0): Promise<void> => new Promise(r => setTimeout(r, ms));

describe('WebClients', () => {
    it('accepts the subscription of the app with heartbeat and welcome', async () => {
        const { clients, hub } = setup();
        const answer = await clients.subscribe(subscription('abc', { clientId: 'phone-0001' }));
        expect(hub.size).to.equal(1);
        if (!answer.accepted) {
            throw new Error(`refused: ${answer.error}`);
        }
        expect(answer).to.include({ heartbeat: HEARTBEAT_MS, version: '1.2.3' });
        expect(answer.model).to.exist;
        expect(answer.states).to.deep.equal({});
    });

    it('pushes to the subscription via js-controller', async () => {
        const { clients, hub, ui } = setup();
        const sub = subscription('abc', null);
        await clients.subscribe(sub);
        hub.queueState('a.0.x', null);
        await tick(5);
        expect(ui).to.deep.equal([{ clientId: sub.clientId, data: { t: 'states', states: { 'a.0.x': null } } }]);
    });

    it('survives a subscription js-controller no longer knows', async () => {
        const { clients, hub, ui } = setup(clientId => !clientId.startsWith('gone'));
        await clients.subscribe(subscription('gone', null));
        await clients.subscribe(subscription('here', null));
        hub.queueState('a.0.x', null);
        await tick(5);
        expect(ui.map(u => u.clientId)).to.deep.equal([subscription('here', null).clientId]);
    });

    it('refuses other message types', async () => {
        const { clients, hub } = setup();
        const answer = await clients.subscribe(subscription('abc', null, 'cam1'));
        expect(hub.size).to.equal(0);
        expect(answer).to.include({ accepted: false });
    });

    it('ends the session when js-controller ends the subscription', async () => {
        const { clients, hub } = setup();
        const a = subscription('abc', null);
        const b = subscription('def', null);
        await clients.subscribe(a);
        await clients.subscribe(b);
        expect(hub.size).to.equal(2);
        clients.unsubscribe({ clientId: a.clientId });
        expect(hub.size).to.equal(1);
        clients.unsubscribe({ clientId: a.clientId });
        expect(hub.size).to.equal(1);
        clients.unsubscribe({ clientId: b.clientId });
        expect(hub.size).to.equal(0);
    });

    it('answers requests with the user of the connection', async () => {
        const { clients, sent, written } = setup();
        const req = message('set', { id: 'a.0.x', val: 5 }, { user: 'system.user.anna' });
        expect(clients.handle(req)).to.equal(true);
        await tick();
        expect(written).to.deep.equal([{ id: 'a.0.x', val: 5, user: 'system.user.anna' }]);
        expect(sent).to.have.length(1);
        expect(sent[0]).to.include({ instance: WEB, command: 'set' });
        expect(sent[0].message).to.deep.equal({});
        expect(sent[0].callback).to.equal(req.callback);
    });

    it('leaves other commands to the adapter', () => {
        const { clients } = setup();
        expect(clients.handle(message('getHistory', {}))).to.equal(false);
        expect(clients.handle(message('clientSubscribe', {}))).to.equal(false);
    });
});
