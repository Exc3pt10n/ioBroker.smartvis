import { expect } from 'chai';
import { instanceState, runsInWeb } from '../shared/instances';
import type { SvStateValue } from '../shared/protocol';
import { discover } from './discovery';

type Obj = ioBroker.Object;
const obj = (id: string, type: string, common: Record<string, unknown>, native = {}): [string, Obj] => [
    id,
    { _id: id, type, common, native } as unknown as Obj,
];
const st = (id: string, type = 'number', unit?: string): [string, Obj] =>
    obj(id, 'state', { name: id, type, unit, role: 'value', read: true, write: false });

const H = 'system.host.server';
const objects = Object.fromEntries([
    obj(H, 'host', { name: 'server', hostname: 'server', installedVersion: '7.2.5' }),
    st(`${H}.alive`, 'boolean'),
    st(`${H}.cpu`, 'number', '% of one core'),
    st(`${H}.mem`, 'number', '%'),
    st(`${H}.diskFree`, 'number', 'MiB'),
    st(`${H}.diskSize`, 'number', 'MiB'),
    st(`${H}.uptime`, 'number', 'seconds'),
    st(`${H}.versions.nodeCurrent`, 'string'),
    obj('system.adapter.hue.0', 'instance', {
        name: 'hue',
        title: 'Hue',
        titleLang: { de: 'Philips Hue-Bridge', en: 'Philips Hue Bridge' },
        enabled: true,
        mode: 'daemon',
        version: '3.17.4',
        host: 'server',
    }),
    st('system.adapter.hue.0.alive', 'boolean'),
    st('system.adapter.hue.0.connected', 'boolean'),
    st('hue.0.info.connection', 'boolean'),
    obj('system.adapter.feiertage.0', 'instance', {
        name: 'feiertage',
        title: 'Feiertage',
        enabled: false,
        mode: 'schedule',
    }),
    st('system.adapter.feiertage.0.alive', 'boolean'),
]);

/** Instanz, die als Web-Erweiterung laufen kann (wie mcp, simple-api) */
const extension = (id: string, webInstance: string): [string, Obj] =>
    obj(
        `system.adapter.${id}`,
        'instance',
        { name: id.split('.')[0], enabled: true, mode: 'daemon', webExtension: 'build/lib/web.js' },
        { webInstance },
    );
const webObjects = Object.fromEntries([
    obj('system.adapter.web.1', 'instance', { name: 'web', enabled: false, mode: 'daemon' }),
    obj('system.adapter.web.2', 'instance', { name: 'web', enabled: true, mode: 'daemon' }),
    ...['web.1', 'web.2', 'mcp.0', 'mcp.1', 'mcp.2', 'mcp.3', 'frigate.0', 'rest-api.0'].flatMap(i => [
        st(`system.adapter.${i}.alive`, 'boolean'),
        st(`system.adapter.${i}.connected`, 'boolean'),
    ]),
    // In web: in a web instance of its own
    extension('mcp.0', 'web.1'),
    // In all web instances: the first enabled one
    extension('mcp.1', '*'),
    // The set web instance is gone
    extension('mcp.2', 'web.7'),
    // Own server
    extension('mcp.3', ''),
    st('mcp.0.info.connection', 'boolean'),
    st('mcp.3.info.connection', 'boolean'),
    // Keeps its own process (MQTT) next to the web extension, default webInstance "*" (frigate 3.4.0)
    extension('frigate.0', '*'),
    st('frigate.0.info.connection', 'boolean'),
    // Says itself whether it runs in web
    extension('rest-api.0', 'web.2'),
    st('rest-api.0.info.extension', 'boolean'),
    st('rest-api.0.info.connection', 'boolean'),
]);

const val = (v: boolean): SvStateValue => ({ val: v, ack: true, ts: 0 });

describe('ioBroker-Status', () => {
    // "system" steht standardmäßig auf der Ignorierliste – der Status kommt trotzdem
    const result = discover(objects, { language: 'de', ignoreAdapters: ['system', 'hue'] });
    const status = result.model.system!;

    it('liest Hosts mit ihren Kennzahlen', () => {
        expect(status.hosts).to.have.length(1);
        const host = status.hosts[0];
        expect(host.name).to.equal('server');
        expect(host.controllerVersion).to.equal('7.2.5');
        expect(host.cpu?.id).to.equal(`${H}.cpu`);
        expect(host.nodeVersion?.id).to.equal(`${H}.versions.nodeCurrent`);
    });

    it('liest Instanzen mit Titel, Modus und Verbindungs-States', () => {
        expect(status.instances.map(i => i.id)).to.deep.equal(['feiertage.0', 'hue.0']);
        const hue = status.instances.find(i => i.id === 'hue.0')!;
        expect(hue.title).to.equal('Philips Hue-Bridge');
        expect(hue.enabled).to.equal(true);
        expect(hue.connection?.id).to.equal('hue.0.info.connection');
        expect(status.instances.find(i => i.id === 'feiertage.0')!.enabled).to.equal(false);
    });

    describe('web extensions', () => {
        const byId = Object.fromEntries(
            discover(webObjects, { language: 'en', ignoreAdapters: [] }).model.system!.instances.map(i => [i.id, i]),
        );

        it('sends the own states and those of the web instance it may run in', () => {
            expect(byId['mcp.0'].webInstance).to.equal('web.1');
            expect(byId['mcp.0'].alive?.id).to.equal('system.adapter.mcp.0.alive');
            expect(byId['mcp.0'].connection?.id).to.equal('mcp.0.info.connection');
            expect(byId['mcp.0'].webAlive?.id).to.equal('system.adapter.web.1.alive');
            expect(byId['mcp.0'].webConnected?.id).to.equal('system.adapter.web.1.connected');
            expect(byId['mcp.0'].extension).to.equal(undefined);
            // "*": the first enabled web instance
            expect(byId['mcp.1'].webAlive?.id).to.equal('system.adapter.web.2.alive');
            // The set web instance is gone: only its own process
            expect(byId['mcp.2'].webInstance).to.equal(undefined);
            expect(byId['mcp.2'].webAlive).to.equal(undefined);
            // Without webInstance as before
            expect(byId['mcp.3'].webInstance).to.equal(undefined);
            expect(byId['mcp.3'].webAlive).to.equal(undefined);
            expect(byId['rest-api.0'].extension?.id).to.equal('rest-api.0.info.extension');
        });

        it('rates an instance without own process by its web instance (mcp, simple-api)', () => {
            // mcp ends its own process in web and sets info.connection to false on the way
            const states = {
                'system.adapter.mcp.0.alive': val(false),
                'mcp.0.info.connection': val(false),
                'system.adapter.web.1.alive': val(true),
                'system.adapter.web.1.connected': val(true),
            };
            expect(runsInWeb(byId['mcp.0'], states)).to.equal(true);
            expect(instanceState(byId['mcp.0'], states)).to.equal('running');
            expect(instanceState(byId['mcp.0'], { ...states, 'system.adapter.web.1.alive': val(false) })).to.equal(
                'stopped',
            );
            // Gone web instance: not running
            expect(instanceState(byId['mcp.2'], { 'system.adapter.mcp.2.alive': val(false) })).to.equal('stopped');
        });

        it('keeps the own process and info.connection of an instance that runs itself (frigate)', () => {
            const states = {
                'system.adapter.frigate.0.alive': val(true),
                'system.adapter.frigate.0.connected': val(true),
                'frigate.0.info.connection': val(true),
                'system.adapter.web.2.alive': val(true),
                'system.adapter.web.2.connected': val(true),
            };
            expect(runsInWeb(byId['frigate.0'], states)).to.equal(false);
            expect(instanceState(byId['frigate.0'], states)).to.equal('running');
            // No MQTT connection: shown, not hidden behind the state of web
            expect(instanceState(byId['frigate.0'], { ...states, 'frigate.0.info.connection': val(false) })).to.equal(
                'disconnected',
            );
        });

        it('follows info.extension where the adapter has it (rest-api)', () => {
            const states = {
                'system.adapter.rest-api.0.alive': val(false),
                'rest-api.0.info.connection': val(false),
                'system.adapter.web.2.alive': val(true),
                'system.adapter.web.2.connected': val(true),
            };
            expect(instanceState(byId['rest-api.0'], { ...states, 'rest-api.0.info.extension': val(true) })).to.equal(
                'running',
            );
            // Not in web and no own process: not running, even though web runs
            expect(runsInWeb(byId['rest-api.0'], { ...states, 'rest-api.0.info.extension': val(false) })).to.equal(
                false,
            );
            expect(instanceState(byId['rest-api.0'], { ...states, 'rest-api.0.info.extension': val(false) })).to.equal(
                'stopped',
            );
        });
    });

    it('abonniert die Status-States (nur lesend)', () => {
        expect(result.stateIds).to.include.members([`${H}.cpu`, 'system.adapter.hue.0.alive', 'hue.0.info.connection']);
        expect(result.writableIds.has(`${H}.cpu`)).to.equal(false);
    });
});
