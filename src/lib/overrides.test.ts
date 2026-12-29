import { expect } from 'chai';
import type { SvDevice, SvModel } from '../shared/protocol';
import { applyEdit, applyOverrides, emptyOverrides, parseOverrides } from './overrides';

const dev = (id: string, name: string, roomId: string | null): SvDevice => ({
    id,
    name,
    type: 'light',
    roomId,
    roomSource: roomId ? 'enum' : null,
    adapter: 'hue',
    states: [],
});

const model: SvModel = {
    rooms: [
        { id: 'enum.rooms.kitchen', name: 'Küche', source: 'enum' },
        { id: 'auto.flur', name: 'Flur', source: 'name' },
    ],
    devices: [
        dev('a', 'Spots', 'enum.rooms.kitchen'),
        dev('b', 'Decke', 'enum.rooms.kitchen'),
        dev('c', 'Lampe', null),
    ],
    energy: [],
    wallboxes: [],
    pvForecast: [],
    weather: [],
    shutterControl: [],
    scenes: [],
    generatedAt: 0,
    editable: false,
};

describe('overrides', () => {
    it('renames, moves, hides and favors devices and keeps the original values', () => {
        let o = emptyOverrides();
        o = applyEdit(o, { kind: 'device', id: 'a', patch: { name: '  Arbeitslicht ', favorite: true } });
        o = applyEdit(o, { kind: 'device', id: 'c', patch: { roomId: 'auto.flur', hidden: true } });
        const m = applyOverrides(model, o, true);
        const a = m.devices.find(d => d.id === 'a')!;
        const c = m.devices.find(d => d.id === 'c')!;
        expect(a.name).to.equal('Arbeitslicht');
        expect(a.originalName).to.equal('Spots');
        expect(a.favorite).to.equal(true);
        expect(c.roomId).to.equal('auto.flur');
        expect(c.originalRoomId).to.equal(null);
        expect(c.hidden).to.equal(true);
        expect(m.editable).to.equal(true);
    });

    it('null resets a field back to the detected value', () => {
        let o = applyEdit(emptyOverrides(), { kind: 'device', id: 'a', patch: { name: 'X' } });
        o = applyEdit(o, { kind: 'device', id: 'a', patch: { name: null } });
        expect(o.devices).to.deep.equal({});
    });

    it('speichert die gewählte Klima-Quelle je Raum und verwirft ungültige IDs', () => {
        let o = applyEdit(emptyOverrides(), {
            kind: 'room',
            id: 'enum.rooms.kitchen',
            patch: {
                temperatureState: ' sensor.raum.temp ',
                humidityState: 'sensor.raum.hum',
                co2State: 'sensor.raum.co2',
            },
        });
        expect(o.rooms['enum.rooms.kitchen'].temperatureState).to.equal('sensor.raum.temp');
        const m = applyOverrides(model, o, true);
        const kitchen = m.rooms.find(r => r.id === 'enum.rooms.kitchen')!;
        expect(kitchen.temperatureState).to.equal('sensor.raum.temp');
        expect(kitchen.humidityState).to.equal('sensor.raum.hum');
        expect(kitchen.co2State).to.equal('sensor.raum.co2');
        o = applyEdit(o, {
            kind: 'room',
            id: 'enum.rooms.kitchen',
            patch: { temperatureState: 'kein gültiger wert!' },
        });
        expect(o.rooms['enum.rooms.kitchen'].temperatureState).to.equal(undefined);
        o = applyEdit(o, { kind: 'room', id: 'enum.rooms.kitchen', patch: { humidityState: null } });
        o = applyEdit(o, { kind: 'room', id: 'enum.rooms.kitchen', patch: { co2State: null } });
        expect(o.rooms['enum.rooms.kitchen']).to.equal(undefined);
    });

    it('can move a device to "no room" explicitly', () => {
        const o = applyEdit(emptyOverrides(), { kind: 'device', id: 'a', patch: { roomId: null } });
        expect(applyOverrides(model, o, true).devices.find(d => d.id === 'a')!.roomId).to.equal(null);
    });

    it('an empty roomId moves the device back to its detected room', () => {
        let o = applyEdit(emptyOverrides(), { kind: 'device', id: 'a', patch: { roomId: 'auto.flur' } });
        o = applyEdit(o, { kind: 'device', id: 'a', patch: { roomId: '' } });
        expect(o.devices).to.deep.equal({});
    });

    it('orders devices and rooms', () => {
        let o = applyEdit(emptyOverrides(), { kind: 'deviceOrder', ids: ['b', 'a'] });
        o = applyEdit(o, { kind: 'roomOrder', ids: ['auto.flur', 'enum.rooms.kitchen'] });
        const m = applyOverrides(model, o, true);
        expect(m.devices.filter(d => d.roomId === 'enum.rooms.kitchen').map(d => d.id)).to.deep.equal(['b', 'a']);
        expect(m.rooms.map(r => r.id)).to.deep.equal(['auto.flur', 'enum.rooms.kitchen']);
    });

    it('creates and deletes custom rooms; moved devices fall back', () => {
        let o = applyEdit(emptyOverrides(), { kind: 'createRoom', name: 'Werkstatt' });
        expect(o.rooms['custom.werkstatt']).to.deep.equal({ name: 'Werkstatt', custom: true });
        o = applyEdit(o, { kind: 'device', id: 'a', patch: { roomId: 'custom.werkstatt' } });
        expect(applyOverrides(model, o, true).devices.find(d => d.id === 'a')!.roomId).to.equal('custom.werkstatt');
        o = applyEdit(o, { kind: 'deleteRoom', id: 'custom.werkstatt' });
        const m = applyOverrides(model, o, true);
        expect(m.rooms.some(r => r.id === 'custom.werkstatt')).to.equal(false);
        expect(m.devices.find(d => d.id === 'a')!.roomId).to.equal('enum.rooms.kitchen');
    });

    it('creates a room and moves a device into it in one step', () => {
        const o = applyEdit(emptyOverrides(), { kind: 'createRoom', name: 'Garage', deviceId: 'c' });
        expect(applyOverrides(model, o, true).devices.find(d => d.id === 'c')!.roomId).to.equal('custom.garage');
    });

    it('refuses to delete detected rooms', () => {
        expect(() => applyEdit(emptyOverrides(), { kind: 'deleteRoom', id: 'enum.rooms.kitchen' })).to.throw();
    });

    it('ignores moves into rooms that no longer exist', () => {
        const o = applyEdit(emptyOverrides(), { kind: 'device', id: 'a', patch: { roomId: 'enum.rooms.gone' } });
        expect(applyOverrides(model, o, true).devices.find(d => d.id === 'a')!.roomId).to.equal('enum.rooms.kitchen');
    });

    it('renames and hides rooms', () => {
        const o = applyEdit(emptyOverrides(), {
            kind: 'room',
            id: 'auto.flur',
            patch: { name: 'Diele', hidden: true },
        });
        const flur = applyOverrides(model, o, true).rooms.find(r => r.id === 'auto.flur')!;
        expect(flur.name).to.equal('Diele');
        expect(flur.originalName).to.equal('Flur');
        expect(flur.hidden).to.equal(true);
    });

    it('hides and shows the "no room" hint', () => {
        let o = applyEdit(emptyOverrides(), { kind: 'ui', patch: { hideNoRoomHint: true } });
        expect(applyOverrides(model, o, true).ui).to.deep.equal({ hideNoRoomHint: true });
        expect(parseOverrides(JSON.stringify(o)).ui).to.deep.equal({ hideNoRoomHint: true });
        o = applyEdit(o, { kind: 'ui', patch: { hideNoRoomHint: null } });
        expect(o.ui).to.equal(undefined);
        expect(applyOverrides(model, o, true).ui).to.deep.equal({});
    });

    it('stores card widths of a view and resets them', () => {
        let o = applyEdit(emptyOverrides(), {
            kind: 'view',
            view: 'home.desk',
            width: { key: 'weather', width: 'half' },
        });
        o = applyEdit(o, { kind: 'view', view: 'home.desk', width: { key: 'lights', width: 'full' } });
        expect(parseOverrides(JSON.stringify(o)).ui?.views?.['home.desk']?.widths).to.deep.equal({
            weather: 'half',
            lights: 'full',
        });
        o = applyEdit(o, { kind: 'view', view: 'home.desk', width: { key: 'weather', width: null } });
        expect(o.ui?.views?.['home.desk']?.widths).to.deep.equal({ lights: 'full' });
        expect(() =>
            applyEdit(o, { kind: 'view', view: 'home.desk', width: { key: 'x', width: 'huge' as 'full' } }),
        ).to.throw();
        o = applyEdit(o, { kind: 'view', view: 'home.desk', widths: null });
        expect(o.ui?.views?.['home.desk']).to.equal(undefined);
        expect(
            parseOverrides(JSON.stringify({ ui: { views: { a: { widths: { x: 'third', y: 'giant' } } } } })).ui,
        ).to.deep.equal({ views: { a: { widths: { x: 'third' } } } });
    });

    it('stores the layout of views (order, hidden) and resets it', () => {
        let o = applyEdit(emptyOverrides(), { kind: 'view', view: 'energy', order: ['history', 'flow', 'flow'] });
        o = applyEdit(o, { kind: 'view', view: 'energy', hidden: ['forecast'] });
        expect(applyOverrides(model, o, true).ui?.views).to.deep.equal({
            energy: { order: ['history', 'flow'], hidden: ['forecast'] },
        });
        expect(parseOverrides(JSON.stringify(o)).ui?.views?.energy?.hidden).to.deep.equal(['forecast']);
        o = applyEdit(o, { kind: 'view', view: 'energy', order: null, hidden: null });
        expect(o.ui).to.equal(undefined);
        expect(() => applyEdit(o, { kind: 'view', view: '../x', order: [] })).to.throw();
        // Fremde Inhalte in der Datei werden verworfen
        expect(
            parseOverrides(JSON.stringify({ ui: { views: { energy: { order: [1, 'a'], x: 1 }, 'bad key!': {} } } })).ui,
        ).to.deep.equal({ views: { energy: { order: ['a'] } } });
    });

    it('stores a room icon (emoji only) and resets it', () => {
        let o = applyEdit(emptyOverrides(), { kind: 'room', id: 'auto.flur', patch: { icon: '🛋️' } });
        expect(applyOverrides(model, o, true).rooms.find(r => r.id === 'auto.flur')?.icon).to.equal('🛋️');
        o = applyEdit(o, { kind: 'room', id: 'auto.flur', patch: { icon: '<b>x</b>' } });
        expect(o.rooms['auto.flur']).to.equal(undefined);
        o = applyEdit(o, { kind: 'room', id: 'auto.flur', patch: { icon: '🛁' } });
        o = applyEdit(o, { kind: 'room', id: 'auto.flur', patch: { icon: null } });
        expect(applyOverrides(model, o, true).rooms.find(r => r.id === 'auto.flur')?.icon).to.equal(undefined);
    });

    it('stores the size of a device tile (1x1 is the default)', () => {
        let o = applyEdit(emptyOverrides(), { kind: 'device', id: 'a', patch: { size: '2x1' } });
        expect(applyOverrides(model, o, true).devices.find(d => d.id === 'a')?.size).to.equal('2x1');
        o = applyEdit(o, { kind: 'device', id: 'a', patch: { size: '1x1' } });
        expect(o.devices.a).to.equal(undefined);
        expect(() => applyEdit(o, { kind: 'device', id: 'a', patch: { size: '9x9' } })).to.throw();
        // Kaputte Größe in der Datei wird nicht angezeigt
        const broken = parseOverrides(JSON.stringify({ devices: { a: { size: 'riesig' } } }));
        expect(applyOverrides(model, broken, true).devices.find(d => d.id === 'a')?.size).to.equal(undefined);
    });

    it('creates, changes and deletes web component tiles', () => {
        let o = applyEdit(emptyOverrides(), {
            kind: 'createTile',
            tile: {
                adapter: 'flow',
                tag: 'flow-diagram',
                size: '2x2',
                roomId: 'enum.rooms.kitchen',
                settings: { oid: 'flow.0.diagrams.a', scale: 2, live: true },
            },
        });
        const [id] = Object.keys(o.tiles || {});
        expect(id).to.match(/^tile:[a-z0-9]+$/);
        let tiles = applyOverrides(model, o, true).tiles || [];
        expect(tiles).to.deep.equal([
            {
                id,
                adapter: 'flow',
                tag: 'flow-diagram',
                size: '2x2',
                roomId: 'enum.rooms.kitchen',
                favorite: undefined,
                order: 0,
                settings: { oid: 'flow.0.diagrams.a', scale: 2, live: true },
            },
        ]);

        o = applyEdit(o, { kind: 'tile', id, patch: { name: '  Energie  ', size: '4x1', favorite: true } });
        tiles = applyOverrides(model, o, true).tiles || [];
        expect(tiles[0]).to.include({ name: 'Energie', size: '4x1', favorite: true, favoriteOrder: 0 });
        // No longer a favourite: no stale position either
        o = applyEdit(o, { kind: 'tile', id, patch: { favorite: false } });
        expect(o.tiles?.[id].favorite).to.equal(undefined);
        expect(o.tiles?.[id].favoriteOrder).to.equal(undefined);

        // Ohne Raum bleibt sie Favorit auf der Startseite
        o = applyEdit(o, { kind: 'tile', id, patch: { favorite: false, roomId: null } });
        expect(o.tiles?.[id]).to.include({ favorite: true });
        expect(o.tiles?.[id].roomId).to.equal(undefined);

        o = applyEdit(o, { kind: 'tile', id, patch: { settings: { oid: 'x', bad: { nested: 1 } as never } } });
        expect(o.tiles?.[id].settings).to.deep.equal({ oid: 'x' });

        expect(() => applyEdit(o, { kind: 'tile', id: 'tile:missing', patch: { name: 'x' } })).to.throw();
        expect(() => applyEdit(o, { kind: 'tile', id, patch: { size: '0x1' } })).to.throw();
        o = applyEdit(o, { kind: 'deleteTile', id });
        expect(o.tiles).to.equal(undefined);
        expect(applyOverrides(model, o, true).tiles).to.equal(undefined);
    });

    it('rejects invalid tiles', () => {
        for (const tile of [
            { adapter: 'flow', tag: 'nodash', size: '1x1' },
            { adapter: '../x', tag: 'flow-diagram', size: '1x1' },
            { adapter: 'flow', tag: 'flow-diagram', size: '5x1' },
        ]) {
            expect(() => applyEdit(emptyOverrides(), { kind: 'createTile', tile: tile as never }), tile.tag).to.throw();
        }
        // Aus der Datei: unbekannte IDs und Felder fallen weg
        const parsed = parseOverrides(
            JSON.stringify({
                tiles: {
                    'tile:a1': {
                        adapter: 'flow',
                        tag: 'flow-diagram',
                        size: '2x1',
                        x: 1,
                        roomId: 'enum.rooms.kitchen',
                    },
                    'not-a-tile': { adapter: 'flow', tag: 'flow-diagram', size: '1x1' },
                },
            }),
        );
        expect(parsed.tiles).to.deep.equal({
            'tile:a1': { adapter: 'flow', tag: 'flow-diagram', size: '2x1', roomId: 'enum.rooms.kitchen' },
        });
    });

    it('creates, changes and deletes action buttons', () => {
        let o = applyEdit(emptyOverrides(), {
            kind: 'createAction',
            action: {
                name: ' NAS aus ',
                state: 'alias.0.nas.shutdown',
                value: true,
                confirm: true,
                ack: true,
                icon: '🛑',
            },
        });
        const [id] = Object.keys(o.actions || {});
        expect(id).to.match(/^action:[a-z0-9]+$/);
        // Ohne Raum ist die Kachel Favorit auf der Startseite
        expect(o.actions?.[id]).to.include({
            name: 'NAS aus',
            state: 'alias.0.nas.shutdown',
            value: true,
            confirm: true,
            ack: true,
            icon: '🛑',
            favorite: true,
        });
        let m = applyOverrides(model, o, true);
        expect(m.actions).to.have.length(1);
        expect(m.actions?.[0]).to.include({ id, name: 'NAS aus', favorite: true });

        // Raum zuweisen, ausblenden, Zahlenwert setzen und wieder Text
        o = applyEdit(o, {
            kind: 'action',
            id,
            patch: { roomId: 'enum.rooms.kitchen', favorite: false, hidden: true, value: 30 },
        });
        m = applyOverrides(model, o, true);
        expect(m.actions?.[0]).to.include({ roomId: 'enum.rooms.kitchen', hidden: true, value: 30 });
        o = applyEdit(o, { kind: 'action', id, patch: { value: '30', icon: null, ack: false } });
        expect(o.actions?.[id]).to.include({ value: '30' });
        expect(o.actions?.[id].icon).to.equal(undefined);
        expect(o.actions?.[id].ack).to.equal(undefined);

        // Gemeinsame Favoriten-Reihenfolge mit Geräten
        o = applyEdit(o, { kind: 'action', id, patch: { favorite: true } });
        o = applyEdit(o, { kind: 'device', id: 'a', patch: { favorite: true } });
        o = applyEdit(o, { kind: 'favoriteOrder', ids: [id, 'a'] });
        expect(o.actions?.[id].favoriteOrder).to.equal(0);
        expect(o.devices.a.favoriteOrder).to.equal(1);

        // Ungültige Eingaben: ungültiger Datenpunkt, fehlender Name, unbekannte ID
        expect(() =>
            applyEdit(emptyOverrides(), {
                kind: 'createAction',
                action: { name: 'x', state: 'kein gültiger datenpunkt', value: true },
            }),
        ).to.throw();
        expect(() =>
            applyEdit(emptyOverrides(), {
                kind: 'createAction',
                action: { name: '  ', state: 'alias.0.x', value: true },
            }),
        ).to.throw();
        expect(() => applyEdit(o, { kind: 'action', id: 'action:missing', patch: { name: 'x' } })).to.throw();

        o = applyEdit(o, { kind: 'deleteAction', id });
        expect(o.actions).to.equal(undefined);
        expect(applyOverrides(model, o, true).actions).to.equal(undefined);
    });

    it('orders favorites of devices and tiles together', () => {
        let o = applyEdit(emptyOverrides(), { kind: 'device', id: 'a', patch: { favorite: true } });
        o = applyEdit(o, { kind: 'createTile', tile: { adapter: 'flow', tag: 'flow-diagram', size: '2x1' } });
        o = applyEdit(o, {
            kind: 'createTile',
            tile: { adapter: 'flow', tag: 'flow-diagram', size: '1x1', roomId: 'auto.flur' },
        });
        const [first, second] = Object.keys(o.tiles || {});
        // Neue Favoriten-Kachel kommt ans Ende, die Kachel im Raum ist kein Favorit
        expect(o.tiles?.[first].favoriteOrder).to.equal(0);
        expect(o.tiles?.[second].favorite).to.equal(undefined);
        o = applyEdit(o, { kind: 'favoriteOrder', ids: [first, 'a'] });
        expect(o.tiles?.[first].favoriteOrder).to.equal(0);
        expect(o.devices.a.favoriteOrder).to.equal(1);
        // Unbekannte Kachel-IDs legen keine Geräte an
        o = applyEdit(o, { kind: 'favoriteOrder', ids: ['tile:gone', 'a'] });
        expect(o.devices['tile:gone']).to.equal(undefined);
        o = applyEdit(o, { kind: 'tileOrder', ids: [second, first] });
        expect(applyOverrides(model, o, true).tiles?.map(tile => tile.id)).to.deep.equal([second, first]);
    });

    it('keeps the tiles of a deleted room on the home page', () => {
        let o = applyEdit(emptyOverrides(), { kind: 'createRoom', name: 'Werkstatt' });
        o = applyEdit(o, {
            kind: 'createTile',
            tile: { adapter: 'flow', tag: 'flow-diagram', size: '1x1', roomId: 'custom.werkstatt' },
        });
        const [id] = Object.keys(o.tiles || {});
        expect(o.tiles?.[id].favorite).to.equal(undefined);
        o = applyEdit(o, { kind: 'deleteRoom', id: 'custom.werkstatt' });
        expect(o.tiles?.[id]).to.deep.include({ favorite: true });
        expect(o.tiles?.[id].roomId).to.equal(undefined);
    });

    it('takes over the cards of SmartVis 0.19.0 as favourite tiles', () => {
        const raw = JSON.stringify({
            version: 1,
            devices: { a: { favorite: true, favoriteOrder: 0 } },
            rooms: {},
            ui: {
                hideNoRoomHint: true,
                widgets: [
                    {
                        id: 'wabc12',
                        adapter: 'echarts',
                        tag: 'iob-echarts-chart',
                        title: 'Strom',
                        height: 400,
                        settings: { preset: 'echarts.0.strom', dark: true },
                    },
                    { id: 'wdef34', adapter: 'demo', tag: 'smartvis-demo-value', settings: {} },
                    { id: 'bad', adapter: 'x', tag: 'nodash' },
                ],
                views: {
                    // Arranged in the other order than stored: the tiles follow the arrangement
                    'home.main': { order: ['favorites', 'wc.wdef34', 'wc.wabc12'], hidden: ['wc.wdef34'] },
                    'home.desk': { widths: { 'wc.wabc12': 'full', weather: 'half' } },
                },
            },
        });
        const o = parseOverrides(raw);
        expect(o.tiles).to.deep.equal({
            // Ganze Breite, 400 px hoch → 4 × 3
            'tile:wabc12': {
                adapter: 'echarts',
                tag: 'iob-echarts-chart',
                name: 'Strom',
                size: '4x3',
                favorite: true,
                order: 1,
                favoriteOrder: 2,
                settings: { preset: 'echarts.0.strom', dark: true },
            },
            // Standardbreite ⅓ ohne eigene Höhe → 2 × 2, ausgeblendet bleibt ausgeblendet
            'tile:wdef34': {
                adapter: 'demo',
                tag: 'smartvis-demo-value',
                size: '2x2',
                favorite: true,
                hidden: true,
                order: 0,
                favoriteOrder: 1,
            },
        });
        // Die Bereiche der Karten verschwinden aus der Anordnung
        expect(o.ui).to.deep.equal({
            hideNoRoomHint: true,
            views: { 'home.main': { order: ['favorites'] }, 'home.desk': { widths: { weather: 'half' } } },
        });
        // Erneutes Einlesen ändert nichts (gleiche Kennungen)
        expect(parseOverrides(JSON.stringify(o))).to.deep.equal(o);
        expect(parseOverrides(raw)).to.deep.equal(o);
    });

    it('parses broken files as empty', () => {
        expect(parseOverrides('{kaputt')).to.deep.equal(emptyOverrides());
        expect(parseOverrides(undefined)).to.deep.equal(emptyOverrides());
    });
});

describe('overrides: reserved keys', () => {
    const polluted = (): boolean =>
        'hidden' in ({} as Record<string, unknown>) ||
        'order' in ({} as Record<string, unknown>) ||
        'favoriteOrder' in ({} as Record<string, unknown>);

    it('never touches Object.prototype through IDs like __proto__', () => {
        for (const id of ['__proto__', 'constructor', 'prototype']) {
            expect(() => applyEdit(emptyOverrides(), { kind: 'device', id, patch: { hidden: true } })).to.throw();
            expect(() => applyEdit(emptyOverrides(), { kind: 'room', id, patch: { hidden: true } })).to.throw();
            expect(() => applyEdit(emptyOverrides(), { kind: 'deviceOrder', ids: ['a.b', id] })).to.throw();
            expect(() => applyEdit(emptyOverrides(), { kind: 'favoriteOrder', ids: [id] })).to.throw();
            expect(() => applyEdit(emptyOverrides(), { kind: 'roomOrder', ids: [id] })).to.throw();
            expect(() => applyEdit(emptyOverrides(), { kind: 'deleteRoom', id })).to.throw();
            expect(() => applyEdit(emptyOverrides(), { kind: 'createRoom', name: 'Gym', deviceId: id })).to.throw();
            expect(applyEdit(emptyOverrides(), { kind: 'resetDevice', id })).to.deep.equal(emptyOverrides());
        }
        expect(polluted()).to.equal(false);
        expect(Object.prototype).not.to.have.property('hidden');
    });

    it('never touches Object.prototype through tile edits, also with existing tiles', () => {
        const withTile = applyEdit(emptyOverrides(), {
            kind: 'createTile',
            tile: { adapter: 'demo', tag: 'smartvis-demo-value', size: '1x1', favorite: true },
        });
        const [tileId] = Object.keys(withTile.tiles || {});
        for (const id of ['__proto__', 'constructor', 'prototype']) {
            expect(() => applyEdit(withTile, { kind: 'tile', id, patch: { hidden: true } })).to.throw();
            expect(() => applyEdit(withTile, { kind: 'tileOrder', ids: [tileId, id] })).to.throw();
            expect(() => applyEdit(withTile, { kind: 'favoriteOrder', ids: [tileId, id] })).to.throw();
            expect(applyEdit(withTile, { kind: 'deleteTile', id })).to.deep.equal(withTile);
        }
        expect(polluted()).to.equal(false);
        expect(Object.prototype).not.to.have.property('hidden');
        // A normal tile still works
        const moved = applyEdit(withTile, { kind: 'tileOrder', ids: [tileId] });
        expect(moved.tiles?.[tileId].order).to.equal(0);
    });

    it('still accepts normal IDs', () => {
        const o = applyEdit(emptyOverrides(), { kind: 'deviceOrder', ids: ['hue.0.a', 'hue.0.b'] });
        expect(o.devices).to.deep.equal({ 'hue.0.a': { order: 0 }, 'hue.0.b': { order: 1 } });
    });
});
