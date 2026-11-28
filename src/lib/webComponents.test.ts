import { expect } from 'chai';
import type { ServerMessage, SvWidget } from '../shared/protocol';
import { applyEdit, emptyOverrides, parseOverrides } from './overrides';
import { WebComponentGateway, type WcBackend } from './webComponentGateway';
import {
    componentFiles,
    idsIn,
    isSafePath,
    parseManifest,
    resolveRelative,
    sanitizeObject,
    WidgetScope,
} from './webComponents';

const manifest = {
    manifestVersion: 1,
    tag: 'iob-echarts-chart',
    name: { en: 'E-Charts', de: 'E-Charts' },
    icon: '../echarts.svg',
    module: 'echarts-chart.js',
    size: { width: 480, height: 300 },
    settings: {
        type: 'panel',
        items: {
            preset: { type: 'objectId', types: 'chart', root: 'echarts.0' },
            historyOid: { type: 'objectId' },
            title: { type: 'text' },
            weather: { type: 'instance', adapter: 'openweathermap' },
        },
    },
};

const entry = parseManifest('echarts', 'webcomponents/echarts-chart.json', manifest)!;

const widget = (settings: SvWidget['settings'] = {}): SvWidget => ({
    id: 'wabc123',
    adapter: 'echarts',
    tag: 'iob-echarts-chart',
    settings,
});

describe('web components: manifests', () => {
    it('finds the manifests of installed adapters', () => {
        const files = componentFiles({
            'system.adapter.echarts.0': {
                _id: 'system.adapter.echarts.0',
                type: 'instance',
                common: { webComponents: [{ manifest: 'webcomponents/echarts-chart.json', tag: 'x-y' }] },
            } as unknown as ioBroker.Object,
            'system.adapter.echarts.1': {
                _id: 'system.adapter.echarts.1',
                type: 'instance',
                common: { webComponents: ['webcomponents/echarts-chart.json'] },
            } as unknown as ioBroker.Object,
            'system.adapter.evil.0': {
                _id: 'system.adapter.evil.0',
                type: 'instance',
                common: { webComponents: ['../../etc/passwd.json', 'module.js'] },
            } as unknown as ioBroker.Object,
        });
        expect(files).to.deep.equal([{ adapter: 'echarts', file: 'webcomponents/echarts-chart.json' }]);
    });

    it('reads the short form for the app', () => {
        expect(entry.info).to.deep.include({
            adapter: 'echarts',
            tag: 'iob-echarts-chart',
            manifestUrl: 'adapter/echarts/webcomponents/echarts-chart.json',
            icon: 'adapter/echarts/echarts.svg',
            size: { width: 480, height: 300 },
        });
        expect(entry.manifest.module).to.equal('webcomponents/echarts-chart.js');
    });

    it('rejects unusable manifests', () => {
        expect(parseManifest('a', 'x.json', { ...manifest, tag: 'notag' })).to.equal(null);
        expect(parseManifest('a', 'x.json', { ...manifest, module: '../../x.js' })).to.equal(null);
        expect(parseManifest('a', 'x.json', { ...manifest, module: 'https://evil.example/x.js' })).to.equal(null);
        expect(parseManifest('a', 'x.json', null)).to.equal(null);
    });

    it('keeps paths inside the admin folder', () => {
        expect(isSafePath('webcomponents/a.js')).to.equal(true);
        expect(isSafePath('../a.js')).to.equal(false);
        expect(isSafePath('/etc/passwd')).to.equal(false);
        expect(isSafePath('a//b')).to.equal(false);
        expect(resolveRelative('webcomponents/a.json', '../icon.png')).to.equal('icon.png');
        expect(resolveRelative('a.json', '../icon.png')).to.equal(null);
    });
});

describe('web components: access of a card', () => {
    it('allows the chosen states and its own adapter', () => {
        const scope = new WidgetScope(widget({ historyOid: 'hm-rpc.0.ABC.1.TEMPERATURE' }), entry.manifest);
        expect(scope.canWrite('hm-rpc.0.ABC.1.TEMPERATURE')).to.equal(true);
        expect(scope.canWrite('echarts.0.myChart')).to.equal(true);
        expect(scope.canRead('hm-rpc.0.ABC.2.TEMPERATURE')).to.equal(false);
        expect(scope.canWrite('system.adapter.admin.0')).to.equal(false);
        expect(scope.canRead('system.config')).to.equal(true);
        expect(scope.canWrite('system.config')).to.equal(false);
        // Instanzen (ohne native) und ihr Zustand: nur lesen
        expect(scope.canRead('system.adapter.sql.0')).to.equal(true);
        expect(scope.canRead('system.adapter.sql.0.alive')).to.equal(true);
        expect(scope.canWrite('system.adapter.sql.0.alive')).to.equal(false);
        expect(scope.canRead('system.adapter.sql.0.memRss')).to.equal(false);
        expect(scope.canRead('system.host.x')).to.equal(false);
    });

    it('allows states named in objects it may read, for reading only', () => {
        const scope = new WidgetScope(widget({ preset: 'echarts.0.Temperatures' }), entry.manifest);
        scope.learn({ native: { data: { lines: [{ id: 'sql.0.x' }, { id: 'hm-rpc.0.ABC.1.TEMPERATURE' }] } } });
        expect(scope.canRead('hm-rpc.0.ABC.1.TEMPERATURE')).to.equal(true);
        expect(scope.canWrite('hm-rpc.0.ABC.1.TEMPERATURE')).to.equal(false);
    });

    it('sends messages only to its own and to chosen instances', () => {
        const scope = new WidgetScope(widget({ weather: 'openweathermap.0' }), entry.manifest);
        expect(scope.canSendTo('echarts.0')).to.equal(true);
        expect(scope.canSendTo('openweathermap.0')).to.equal(true);
        expect(scope.canSendTo('openweathermap.1')).to.equal(false);
        expect(scope.canSendTo('javascript.0')).to.equal(false);
        expect(scope.canRead('openweathermap.0.forecast.current.temperature')).to.equal(true);
    });

    it('finds state IDs in objects', () => {
        expect([
            ...idsIn({ a: ['hm-rpc.0.A.1.STATE', 'no id', 'text with hm-rpc.0.x'], b: { c: 'alias.0.x' } }),
        ]).to.deep.equal(['hm-rpc.0.A.1.STATE', 'alias.0.x']);
    });

    it('removes secrets from system objects', () => {
        const config = { _id: 'system.config', type: 'config', common: { language: 'de' }, native: { secret: 'x' } };
        expect(sanitizeObject('system.config', config as unknown as ioBroker.Object)?.native).to.deep.equal({});
    });
});

/** Gateway mit Speicher statt ioBroker */
function makeGateway(
    widgets: SvWidget[],
    canEdit = true,
): {
    gateway: WebComponentGateway;
    calls: string[];
    pushed: ServerMessage[];
    session: ReturnType<WebComponentGateway['createSession']>;
} {
    const calls: string[] = [];
    const backend: WcBackend = {
        getState: id =>
            Promise.resolve({ val: 21, ack: true, ts: 1, lc: 1, from: 'x', q: 0 } as ioBroker.State & {
                id?: string;
            }).then(s => (id.endsWith('MISSING') ? null : s)),
        setState: (id, val) => {
            calls.push(`set ${id}=${String(val)}`);
            return Promise.resolve();
        },
        getObject: id =>
            Promise.resolve({
                _id: id,
                type: 'chart',
                common: { name: 'Chart' },
                native: { lines: [{ id: 'hm-rpc.0.ABC.1.TEMPERATURE' }] },
            } as unknown as ioBroker.Object),
        objectView: (type, start) =>
            Promise.resolve({
                [`${start}a`]: {
                    _id: `${start}a`,
                    type,
                    common: { name: 'A' },
                    native: {},
                } as unknown as ioBroker.Object,
                'other.0.b': {
                    _id: 'other.0.b',
                    type,
                    common: { name: 'B' },
                    native: {},
                } as unknown as ioBroker.Object,
            }),
        sendTo: (instance, command, data) => {
            calls.push(`sendTo ${instance} ${command}`);
            return Promise.resolve(command === 'getHistory' ? { result: [{ ts: 1, val: 2 }], data } : 'ok');
        },
        subscribeState: id => {
            calls.push(`sub ${id}`);
            return Promise.resolve();
        },
        unsubscribeState: id => {
            calls.push(`unsub ${id}`);
            return Promise.resolve();
        },
        defaultHistory: () => Promise.resolve('sql.0'),
    };
    const gateway = new WebComponentGateway(backend, {
        widgets: () => widgets,
        canEdit: () => canEdit,
        language: () => 'en',
    });
    gateway.setCatalog([entry]);
    const pushed: ServerMessage[] = [];
    const session = gateway.createSession(
        () => 'client',
        m => pushed.push(m),
    );
    return { gateway, calls, pushed, session };
}

describe('web components: gateway', () => {
    const w = widget({ historyOid: 'hm-rpc.0.ABC.1.TEMPERATURE' });

    it('answers only for cards of this end device', async () => {
        const { gateway, session } = makeGateway([w]);
        const state = await gateway.handle(session, { op: 'getState', widget: w.id, id: 'hm-rpc.0.ABC.1.TEMPERATURE' });
        expect(state).to.deep.include({ val: 21, ack: true });
        await expectReject(gateway.handle(session, { op: 'getState', widget: 'wother1', id: 'echarts.0.x' }));
        await expectReject(gateway.handle(session, { op: 'getState', widget: w.id, id: 'javascript.0.secret' }));
        await expectReject(
            gateway.handle(session, { op: 'setState', widget: w.id, id: 'hm-rpc.0.OTHER.STATE', val: true }),
        );
    });

    it('writes released states', async () => {
        const { gateway, session, calls } = makeGateway([w]);
        await gateway.handle(session, { op: 'setState', widget: w.id, id: 'echarts.0.x', val: 5 });
        expect(calls).to.include('set echarts.0.x=5');
    });

    it('subscribes once per state and forwards changes to subscribed connections', async () => {
        const { gateway, session, calls, pushed } = makeGateway([w]);
        const id = 'hm-rpc.0.ABC.1.TEMPERATURE';
        await gateway.handle(session, { op: 'subscribeState', widget: w.id, ids: [id] });
        const other = gateway.createSession(
            () => 'client',
            () => undefined,
        );
        await gateway.handle(other, { op: 'subscribeState', widget: w.id, ids: [id] });
        expect(calls.filter(c => c === `sub ${id}`)).to.have.length(1);
        expect(gateway.wantsState(id)).to.equal(true);

        gateway.onState(id, { val: 22, ack: true, ts: 2, lc: 2 } as ioBroker.State);
        expect(pushed).to.deep.include({ t: 'wcState', id, state: { val: 22, ack: true, ts: 2, lc: 2 } });

        await gateway.closeSession(other);
        expect(calls).not.to.include(`unsub ${id}`);
        await gateway.handle(session, { op: 'unsubscribeState', widget: w.id, ids: [id] });
        expect(calls).to.include(`unsub ${id}`);
        expect(gateway.wantsState(id)).to.equal(false);
    });

    it('reads the history of states named in a preset', async () => {
        const preset = widget({ preset: 'echarts.0.Temperatures' });
        const { gateway, session } = makeGateway([preset]);
        await expectReject(
            gateway.handle(session, {
                op: 'getHistory',
                widget: preset.id,
                id: 'hm-rpc.0.ABC.1.TEMPERATURE',
                options: {},
            }),
        );
        await gateway.handle(session, { op: 'getObject', widget: preset.id, id: 'echarts.0.Temperatures' });
        const history = await gateway
            .handle(session, {
                op: 'getHistory',
                widget: preset.id,
                id: 'hm-rpc.0.ABC.1.TEMPERATURE',
                options: { instance: 'javascript.0' },
            })
            .catch((e: Error) => e.message);
        // Nur History-Adapter
        expect(history).to.be.a('string');
        expect(
            await gateway.handle(session, {
                op: 'getHistory',
                widget: preset.id,
                id: 'hm-rpc.0.ABC.1.TEMPERATURE',
                options: {},
            }),
        ).to.deep.equal([{ ts: 1, val: 2 }]);
    });

    it('lists objects only below released prefixes', async () => {
        const { gateway, session } = makeGateway([w]);
        expect(
            await gateway.handle(session, { op: 'getObjectView', widget: w.id, type: 'chart', start: 'echarts.0.' }),
        ).to.have.keys(['echarts.0.a']);
        expect(
            await gateway.handle(session, { op: 'getObjectView', widget: w.id, type: 'state', start: '' }),
        ).to.deep.equal({});
    });

    it('sends messages only to allowed instances', async () => {
        const { gateway, session, calls } = makeGateway([w]);
        await gateway.handle(session, { op: 'sendTo', widget: w.id, instance: 'echarts.0', command: 'x' });
        await expectReject(
            gateway.handle(session, { op: 'sendTo', widget: w.id, instance: 'javascript.0', command: 'x' }),
        );
        expect(calls).to.deep.equal(['sendTo echarts.0 x']);
    });

    it('searches objects for the settings in edit mode only', async () => {
        const { gateway, session } = makeGateway([w]);
        const found = await gateway.handle(session, {
            op: 'find',
            adapter: 'echarts',
            types: ['chart'],
            root: 'echarts.0',
            query: '',
        });
        expect(found).to.deep.equal([]); // "echarts.0a" liegt nicht unter "echarts.0."
        const blocked = makeGateway([w], false);
        await expectReject(blocked.gateway.handle(blocked.session, { op: 'find', adapter: 'echarts', query: 'x' }));
        await expectReject(
            blocked.gateway.handle(blocked.session, {
                op: 'editorSendTo',
                adapter: 'echarts',
                tag: 'iob-echarts-chart',
                instance: 'echarts.0',
                command: 'x',
            }),
        );
        await expectReject(
            gateway.handle(session, {
                op: 'editorSendTo',
                adapter: 'echarts',
                tag: 'iob-echarts-chart',
                instance: 'javascript.0',
                command: 'x',
            }),
        );
        expect(
            await gateway.handle(session, {
                op: 'editorSendTo',
                adapter: 'echarts',
                tag: 'iob-echarts-chart',
                instance: 'openweathermap.0',
                command: 'x',
            }),
        ).to.equal('ok');
    });
});

describe('web components: cards in the customizations', () => {
    it('adds, changes and removes a card with its layout', () => {
        let o = applyEdit(emptyOverrides(), { kind: 'widget', widget: { ...widget({ a: 1 }), height: 5000 } });
        expect(o.ui?.widgets).to.deep.equal([{ ...widget({ a: 1 }), height: 1200 }]);
        o = applyEdit(o, { kind: 'widget', widget: { ...widget({ a: 2 }), title: '  Chart  ' } });
        expect(o.ui?.widgets).to.deep.equal([{ ...widget({ a: 2 }), title: 'Chart' }]);
        o = applyEdit(o, { kind: 'view', view: 'home.desk', width: { key: 'wc.wabc123', width: 'half' } });
        o = applyEdit(o, { kind: 'view', view: 'home.desk', order: ['weather', 'wc.wabc123'] });
        o = applyEdit(o, { kind: 'removeWidget', id: 'wabc123' });
        expect(o.ui?.widgets).to.equal(undefined);
        expect(o.ui?.views?.['home.desk']).to.deep.equal({ order: ['weather'] });
    });

    it('rejects invalid cards and keeps valid ones when reading', () => {
        expect(() =>
            applyEdit(emptyOverrides(), { kind: 'widget', widget: { ...widget(), tag: '<script>' } }),
        ).to.throw();
        const parsed = parseOverrides(
            JSON.stringify({
                devices: {},
                rooms: {},
                ui: { widgets: [widget({ ok: true, bad: { x: 1 } as never }), { id: 'x' }, widget()] },
            }),
        );
        expect(parsed.ui?.widgets).to.deep.equal([widget({ ok: true })]);
    });
});

async function expectReject(promise: Promise<unknown>): Promise<void> {
    let failed = false;
    await promise.catch(() => (failed = true));
    expect(failed, 'expected the request to be rejected').to.equal(true);
}
