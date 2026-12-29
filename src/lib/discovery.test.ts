import { expect } from 'chai';
import { setLanguage } from '../shared/i18n';
import { discover } from './discovery';

type Obj = ioBroker.Object;

function state(
    id: string,
    role: string,
    type: ioBroker.CommonType,
    write: boolean,
    extra: Record<string, unknown> = {},
): [string, Obj] {
    return [
        id,
        {
            _id: id,
            type: 'state',
            common: { name: id.split('.').pop()!, role, type, read: true, write, ...extra },
            native: {},
        } as unknown as Obj,
    ];
}

function folder(id: string, type: 'device' | 'channel', name: string, role?: string): [string, Obj] {
    return [id, { _id: id, type, common: { name, role }, native: {} }];
}

const objects: Record<string, Obj> = Object.fromEntries([
    // Homematic Dimmer, Raum nur über den Namen
    folder('hm-rpc.0.ABC123', 'device', 'Wohnzimmer Dimmer'),
    folder('hm-rpc.0.ABC123.1', 'channel', 'Wohnzimmer Dimmer:1', 'light.dimmer'),
    state('hm-rpc.0.ABC123.1.LEVEL', 'level.dimmer', 'number', true, { min: 0, max: 100, unit: '%' }),
    // Hue-Licht, Raum über Enum
    folder('hue.0.Spots', 'channel', 'Spots', 'light.color'),
    state('hue.0.Spots.on', 'switch.light', 'boolean', true),
    state('hue.0.Spots.level', 'level.dimmer', 'number', true, { min: 0, max: 100 }),
    // Rollladen, der wie sein Raum heißt
    folder('hm-rpc.0.BL1', 'device', 'Küche'),
    folder('hm-rpc.0.BL1.3', 'channel', 'Küche', 'blind'),
    state('hm-rpc.0.BL1.3.LEVEL', 'level.blind', 'number', true, { min: 0, max: 100, unit: '%' }),
    [
        'enum.rooms.kitchen',
        {
            _id: 'enum.rooms.kitchen',
            type: 'enum',
            common: { name: { en: 'Kitchen', de: 'Küche' }, members: ['hue.0.Spots', 'hm-rpc.0.BL1.3'] },
            native: {},
        } as unknown as Obj,
    ],
    // CO₂-Sensor nur mit Konzentration (kein AQI): Rolle value.co2
    folder('mhz19.0.co2', 'channel', 'CO2 Schlafzimmer'),
    state('mhz19.0.co2.value', 'value.co2', 'number', false, { unit: 'ppm' }),
    // ESPHome: generische Rolle state, Einheit ppm, Name CO2 → Normalisierung auf value.co2
    folder('esphome.0.mhz19e', 'device', 'CO2 Wohnzimmer'),
    state('esphome.0.mhz19e.co2', 'state', 'number', false, { name: 'CO2', unit: 'ppm' }),
    // Präsenzsensor (mmWave-Radar, type-detector 6.4.0)
    folder('matter.0.Radar', 'device', 'Präsenzsensor Flur'),
    folder('matter.0.Radar.1', 'channel', 'Präsenzsensor Flur'),
    state('matter.0.Radar.1.ACTUAL', 'sensor.presence', 'boolean', false),
    // IKEA VINDSTYRKA (Alias): Temperatur, Feuchte, PM2.5 und VOC-Index mit generischer Rolle state
    folder('alias.0.vindstyrka', 'channel', 'VINDSTYRKA Büro'),
    state('alias.0.vindstyrka.temperature', 'value.temperature', 'number', false, { unit: '°C' }),
    state('alias.0.vindstyrka.humidity', 'value.humidity', 'number', false, { unit: '%' }),
    state('alias.0.vindstyrka.pm25', 'state', 'number', false, { name: 'pm25', unit: 'µg/m³' }),
    state('alias.0.vindstyrka.voc_index', 'state', 'number', false, { name: 'voc_index' }),
    // Eigenständiger PM2.5-Sensor ohne AQI
    folder('zigbee2mqtt.0.pm', 'device', 'Feinstaub Wohnzimmer'),
    state('zigbee2mqtt.0.pm.pm25', 'state', 'number', false, { unit: 'µg/m³' }),
    // Ignorierter Adapter
    folder('system.host.x', 'device', 'Host'),
]);

describe('discovery', () => {
    const result = discover(objects, { language: 'de', ignoreAdapters: ['system'] });
    const byId = Object.fromEntries(result.model.devices.map(d => [d.id, d]));

    it('detects devices with type-detector', () => {
        expect(byId['hm-rpc.0.ABC123.1']?.type).to.equal('dimmer');
        expect(byId['hue.0.Spots']).to.exist;
    });

    it('detects a CO₂ sensor without AQI (value.co2) as air quality device', () => {
        const co2 = byId['mhz19.0.co2'];
        expect(co2?.type).to.equal('airQuality');
        expect(co2?.states.map(s => s.id)).to.include('mhz19.0.co2.value');
    });

    it('detects an ESPHome CO₂ sensor with generic role state and unit ppm', () => {
        const co2 = byId['esphome.0.mhz19e'];
        expect(co2?.type).to.equal('airQuality');
        expect(co2?.states.map(s => s.id)).to.include('esphome.0.mhz19e.co2');
    });

    it('assigns rooms from enums', () => {
        expect(byId['hue.0.Spots'].roomId).to.equal('enum.rooms.kitchen');
        expect(byId['hue.0.Spots'].roomSource).to.equal('enum');
    });

    it('assigns rooms from names and cleans the device name', () => {
        const dimmer = byId['hm-rpc.0.ABC123.1'];
        expect(dimmer.roomId).to.equal('auto.wohnzimmer');
        expect(dimmer.roomSource).to.equal('name');
        expect(dimmer.name).to.equal('Dimmer');
        expect(result.model.rooms.map(r => r.name)).to.include.members(['Küche', 'Wohnzimmer']);
    });

    it('names a blind that is called like its room "Rollladen"', () => {
        expect(byId['hm-rpc.0.BL1.3']?.type).to.equal('blind');
        expect(byId['hm-rpc.0.BL1.3'].name).to.equal('Rollladen');
    });

    it('detects presence sensors as their own device type', () => {
        const presence = byId['matter.0.Radar.1'];
        expect(presence?.type).to.equal('presence');
        expect(presence?.states.map(s => s.id)).to.include('matter.0.Radar.1.ACTUAL');
    });

    it('detects a standalone PM2.5 sensor without AQI', () => {
        const pm = byId['zigbee2mqtt.0.pm'];
        expect(pm?.type).to.equal('airQuality');
        expect(pm?.states.map(s => s.id)).to.include('zigbee2mqtt.0.pm.pm25');
    });

    it('adds PM2.5 and VOC index to a temperature sensor of the same channel', () => {
        const sensor = byId['alias.0.vindstyrka'];
        expect(sensor?.type).to.equal('temperature');
        const names = sensor?.states.map(s => s.name) || [];
        expect(names).to.include('PM25');
        expect(names).to.include('VOC_INDEX');
        expect(sensor?.states.map(s => s.id)).to.include('alias.0.vindstyrka.voc_index');
    });

    it('collects state ids and a write whitelist', () => {
        expect(result.stateIds).to.include('hm-rpc.0.ABC123.1.LEVEL');
        expect(result.writableIds.has('hue.0.Spots.on')).to.equal(true);
    });

    it('ignores configured adapters', () => {
        expect(result.model.devices.some(d => d.adapter === 'system')).to.equal(false);
    });
});

describe('discovery in English', () => {
    it('names generated devices in the language of the user interface', () => {
        setLanguage('en');
        const english = discover(objects, { language: 'de', ignoreAdapters: ['system'] });
        const blind = english.model.devices.find(d => d.id === 'hm-rpc.0.BL1.3');
        expect(blind?.name).to.equal('Blind');
    });
});

describe('discovery: Lüfter über die Funktion "Lüftung"', () => {
    const enumObj = (id: string, name: string, members: string[]): [string, Obj] => [
        id,
        { _id: id, type: 'enum', common: { name, members }, native: {} } as unknown as Obj,
    ];
    // Homematic IP Wired Schaltaktor (HmIPW-DRS4): nicht umbenannte Kanäle, einer davon schaltet den Lüfter
    const drs: Record<string, Obj> = Object.fromEntries([
        folder('hm-rpc.0.DRS', 'device', 'Schaltaktor'),
        folder('hm-rpc.0.DRS.2', 'channel', 'Schaltaktor:2'),
        state('hm-rpc.0.DRS.2.STATE', 'switch', 'boolean', true),
        folder('hm-rpc.0.DRS.6', 'channel', 'Schaltaktor:6'),
        state('hm-rpc.0.DRS.6.STATE', 'switch', 'boolean', true),
        folder('hm-rpc.0.DRS.10', 'channel', 'Schaltaktor:10'),
        state('hm-rpc.0.DRS.10.STATE', 'switch', 'boolean', true),
        enumObj('enum.functions.ventilation', 'Lüftung', ['hm-rpc.0.DRS.2']),
        enumObj('enum.rooms.guest_wc', 'Gäste WC', ['hm-rpc.0.DRS.2']),
        enumObj('enum.rooms.storeroom', 'Abstellraum', ['hm-rpc.0.DRS.6']),
    ]);
    const devices = discover(drs, { language: 'de', ignoreAdapters: [] }).model.devices;
    const byId = Object.fromEntries(devices.map(d => [d.id, d]));

    it('turns the switch channel into a fan named "Lüfter"', () => {
        expect(byId['hm-rpc.0.DRS.2'].type).to.equal('fan');
        expect(byId['hm-rpc.0.DRS.2'].name).to.equal('Lüfter');
        expect(byId['hm-rpc.0.DRS.2'].roomId).to.equal('enum.rooms.guest_wc');
    });

    it('leaves the other channels as switches', () => {
        expect(byId['hm-rpc.0.DRS.6'].type).to.equal('socket');
        expect(byId['hm-rpc.0.DRS.10'].type).to.equal('socket');
    });
});
