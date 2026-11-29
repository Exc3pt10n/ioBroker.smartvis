import { expect } from 'chai';
import { setLanguage } from '../shared/i18n';
import type { ServerMessage, SvModel, SvStateValue } from '../shared/protocol';
import { type HubHandlers, SmartVisHub } from './hub';
import type { Timers } from './timers';

/** Timer, die erst auf Zuruf laufen */
function manualTimers(): Timers & { run(): void } {
    let pending: (() => void)[] = [];
    return {
        setTimeout: callback => {
            pending.push(callback);
            return pending.length as unknown as ioBroker.Timeout;
        },
        clearTimeout: () => (pending = []),
        run: () => {
            const due = pending;
            pending = [];
            due.forEach(cb => cb());
        },
    };
}

const log = { warn: () => undefined } as unknown as ioBroker.Logger;

function setup(extra: Partial<HubHandlers> = {}): {
    hub: SmartVisHub;
    timers: ReturnType<typeof manualTimers>;
    registered: string[];
    written: { id: string; val: unknown; user?: string }[];
    counts: number[];
} {
    const timers = manualTimers();
    const registered: string[] = [];
    const written: { id: string; val: unknown; user?: string }[] = [];
    const counts: number[] = [];
    const states: Record<string, SvStateValue> = { 'a.0.x': { val: 1, ack: true, ts: 1 } };
    const hub = new SmartVisHub(
        { version: '1.2.3' },
        {
            getModel: clientId => ({ devices: [], client: { id: clientId, devices: [] } }) as unknown as SvModel,
            getStates: () => states,
            setState: (id, val, user) => {
                written.push({ id, val, user });
                return Promise.resolve();
            },
            hello: clientId => {
                registered.push(clientId);
                return Promise.resolve();
            },
            onClientCountChange: n => counts.push(n),
            log,
            ...extra,
        },
        timers,
    );
    return { hub, timers, registered, written, counts };
}

describe('SmartVisHub', () => {
    it('welcomes an app with version, its own model and all values', async () => {
        const { hub, registered, counts } = setup();
        const welcome = await hub.open('s1', { clientId: 'phone-0001', name: 'iPhone' }, () => undefined);
        expect(welcome).to.include({ protocol: 3, version: '1.2.3' });
        expect(welcome.model?.client?.id).to.equal('phone-0001');
        expect(welcome.states).to.have.keys('a.0.x');
        expect(registered).to.deep.equal(['phone-0001']);
        expect(hub.size).to.equal(1);
        expect(counts).to.deep.equal([1]);
    });

    it('ignores invalid client ids (shared baseline)', async () => {
        const { hub, registered } = setup();
        const welcome = await hub.open('s1', { clientId: 'x' }, () => undefined);
        expect(welcome.model?.client?.id).to.equal(undefined);
        expect(registered).to.deep.equal([]);
    });

    it('answers a heartbeat of a known session without the model', async () => {
        const { hub, registered } = setup();
        await hub.open('s1', { clientId: 'phone-0001' }, () => undefined);
        const beat = await hub.open('s1', { clientId: 'phone-0001', known: true }, () => undefined);
        expect(beat.model).to.equal(undefined);
        expect(registered).to.have.length(1);
        // Unbekannte Sitzung (z. B. nach Neustart der Instanz): wieder alles
        const again = await hub.open('s2', { clientId: 'phone-0001', known: true }, () => undefined);
        expect(again.model).to.exist;
    });

    it('keeps the app working when the registration fails', async () => {
        const { hub } = setup({ hello: () => Promise.reject(new Error('disk full')) });
        const welcome = await hub.open('s1', { clientId: 'phone-0001' }, () => undefined);
        expect(welcome.model).to.exist;
        expect(hub.size).to.equal(1);
    });

    it('batches state changes for all sessions', async () => {
        const { hub, timers } = setup();
        const a: ServerMessage[] = [];
        const b: ServerMessage[] = [];
        await hub.open('s1', {}, msg => a.push(msg));
        await hub.open('s2', {}, msg => b.push(msg));
        hub.queueState('a.0.x', { val: 2, ack: true, ts: 2 });
        hub.queueState('a.0.y', null);
        expect(a).to.deep.equal([]);
        timers.run();
        const expected = { t: 'states', states: { 'a.0.x': { val: 2, ack: true, ts: 2 }, 'a.0.y': null } };
        expect(a).to.deep.equal([expected]);
        expect(b).to.deep.equal([expected]);
    });

    it('sends models only to the sessions of one end device if asked to', async () => {
        const { hub } = setup();
        const phone: ServerMessage[] = [];
        const tablet: ServerMessage[] = [];
        await hub.open('s1', { clientId: 'phone-0001' }, msg => phone.push(msg));
        await hub.open('s2', { clientId: 'tablet-0001' }, msg => tablet.push(msg));
        hub.publishModels(false, 'phone-0001');
        expect(phone.map(m => m.t)).to.deep.equal(['model']);
        expect(tablet).to.deep.equal([]);
        hub.publishModels();
        expect(tablet.map(m => m.t)).to.deep.equal(['model', 'states']);
    });

    it('stops sending to closed sessions', async () => {
        const { hub, timers, counts } = setup();
        const sent: string[] = [];
        await hub.open('stays', {}, () => sent.push('stays'));
        await hub.open('gone', {}, () => sent.push('gone'));
        expect(hub.close('gone')).to.equal(true);
        expect(hub.close('gone')).to.equal(false);
        hub.queueState('a.0.x', null);
        timers.run();
        expect(sent).to.deep.equal(['stays']);
        expect(counts).to.deep.equal([1, 2, 1]);
    });

    it('a failing push does not stop the others', async () => {
        const { hub, timers } = setup();
        const sent: string[] = [];
        await hub.open('s1', {}, () => {
            throw new Error('gone');
        });
        await hub.open('s2', {}, () => sent.push('s2'));
        hub.queueState('a.0.x', null);
        timers.run();
        expect(sent).to.deep.equal(['s2']);
    });

    it('answers requests and returns errors in the reply', async () => {
        const edits: unknown[] = [];
        const { hub, written } = setup({
            edit: (clientId, edit) => {
                edits.push({ clientId, edit });
                return Promise.resolve();
            },
            history: id =>
                id === 'a.0.x'
                    ? Promise.resolve([[1, 2]] as [number, number][])
                    : Promise.reject(new Error('No history')),
        });
        expect(await hub.request({ t: 'set', id: 'a.0.x', val: true }, 'system.user.anna')).to.deep.equal({});
        expect(written).to.deep.equal([{ id: 'a.0.x', val: true, user: 'system.user.anna' }]);
        const { token } = await hub.open('s1', { clientId: 'phone-0001' }, () => undefined);
        await hub.request({ t: 'edit', token, edit: { kind: 'deleteRoom', id: 'r' } });
        expect(edits).to.deep.equal([{ clientId: 'phone-0001', edit: { kind: 'deleteRoom', id: 'r' } }]);
        expect(await hub.request({ t: 'history', id: 'a.0.x', range: '24h' })).to.deep.equal({ points: [[1, 2]] });
        expect(await hub.request({ t: 'history', id: 'b', range: '24h' })).to.deep.equal({ error: 'No history' });
        // Nicht angeboten bzw. unbekannt
        expect((await hub.request({ t: 'diagnose' })).error).to.be.a('string');
        expect((await hub.request({ t: 'nope' } as never)).error).to.match(/Unknown request/);
    });

    it('applies customizations to the device of the session the token belongs to', async () => {
        setLanguage('en');
        const edits: unknown[] = [];
        const { hub } = setup({
            edit: clientId => {
                edits.push(clientId);
                return Promise.resolve();
            },
        });
        const phone = await hub.open('s1', { clientId: 'phone-0001' }, () => undefined);
        const tablet = await hub.open('s2', { clientId: 'tablet-0001' }, () => undefined);
        expect(phone.token).to.match(/^[0-9a-f]{32}$/);
        expect(tablet.token).to.not.equal(phone.token);
        // The heartbeat keeps the token
        expect((await hub.open('s1', { clientId: 'phone-0001', known: true }, () => undefined)).token).to.equal(
            phone.token,
        );
        // A client ID in the request does not matter (all devices know the IDs from the device list)
        await hub.request({ t: 'edit', token: tablet.token, clientId: 'phone-0001', edit: {} } as never);
        expect(edits).to.deep.equal(['tablet-0001']);
        // Without a valid token: no change
        for (const token of [undefined, '', 'unknown']) {
            expect((await hub.request({ t: 'edit', token, edit: {} } as never)).error).to.match(/renewed/);
        }
        hub.close('s2');
        expect((await hub.request({ t: 'edit', token: tablet.token, edit: {} } as never)).error).to.match(/renewed/);
        expect(edits).to.have.length(1);
    });

    it('asks for the right to manage what concerns other devices', async () => {
        setLanguage('en');
        const actions: string[] = [];
        const asked: (string | undefined)[] = [];
        const { hub } = setup({
            client: (clientId, request) => {
                actions.push(`${clientId}:${request.action}`);
                return Promise.resolve();
            },
            edit: clientId => {
                actions.push(`${clientId}:edit`);
                return Promise.resolve();
            },
            mayManage: user => {
                asked.push(user);
                return Promise.resolve(user === 'system.user.admin');
            },
        });
        const { token } = await hub.open('s1', { clientId: 'phone-0001' }, () => undefined);
        const shared = (await hub.open('s2', { clientId: 'x' }, () => undefined)).token;
        // Own device: no right needed
        await hub.request({ t: 'client', token, request: { action: 'reset' } }, 'system.user.anna');
        await hub.request(
            { t: 'client', token, request: { action: 'copyFrom', id: 'tablet-0001' } },
            'system.user.anna',
        );
        expect(asked).to.deep.equal([]);
        // Other devices and the shared baseline (session without a client ID)
        for (const request of [{ action: 'resetAll' }, { action: 'remove', id: 'tablet-0001' }] as const) {
            const denied = await hub.request({ t: 'client', token, request }, 'system.user.anna');
            expect(denied.error).to.match(/Only administrators/);
            expect(await hub.request({ t: 'client', token, request }, 'system.user.admin')).to.deep.equal({});
        }
        expect((await hub.request({ t: 'edit', token: shared, edit: {} as never }, 'system.user.anna')).error).to.match(
            /Only administrators/,
        );
        expect(actions).to.deep.equal([
            'phone-0001:reset',
            'phone-0001:copyFrom',
            'phone-0001:resetAll',
            'phone-0001:remove',
        ]);
        expect(asked).to.include('system.user.anna');
    });
});
