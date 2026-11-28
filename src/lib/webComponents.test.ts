import { expect } from 'chai';
import type { SvWidget } from '../shared/protocol';
import { applyEdit, emptyOverrides, parseOverrides } from './overrides';
import { componentFiles, isSafePath, parseManifest, resolveRelative } from './webComponents';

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
            manifestUrl: '../adapter/echarts/webcomponents/echarts-chart.json',
            icon: '../adapter/echarts/echarts.svg',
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
