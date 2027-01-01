/**
 * Demo-Server ohne ioBroker: startet die Visualisierung mit Beispielgeräten.
 *   npm run demo   →  http://localhost:8099
 * Nützlich für Frontend-Entwicklung (zusammen mit "npm run dev:www").
 */
import { setLanguage, toLanguage } from '../src/shared/i18n';
import { readFileSync } from 'node:fs';
import { deflateSync } from 'node:zlib';
import { dirname, join } from 'node:path';
import { buildDiagnosis } from '../src/lib/diagnosis';
import { dwdTree, openweathermapTree } from '../src/lib/fixtures/weather';
import { eufyNext017Tree } from '../src/lib/fixtures/eufyNext';
import { discover } from '../src/lib/discovery';
import { applyEdit, applyOverrides } from '../src/lib/overrides';
import { historyOptions, holdGaps } from '../src/lib/history';
import {
    actionStateIds,
    applyClientAction,
    clientInfo,
    emptyStore,
    overridesFor,
    registerClient,
    withOverrides,
} from '../src/lib/clientOverrides';
import { SmartVisHub } from '../src/lib/hub';
import { nodeTimers } from '../src/lib/timers';
import { DevServer } from './devServer';
import type { SvModel, SvStateValue } from '../src/shared/protocol';

type Obj = ioBroker.Object;
const objects: Record<string, Obj> = {};
const states: Record<string, SvStateValue | null> = {};

function folder(id: string, type: 'device' | 'channel', name: string, role?: string): void {
    objects[id] = { _id: id, type, common: { name, role }, native: {} };
}
function state(
    id: string,
    role: string,
    type: ioBroker.CommonType,
    write: boolean,
    val: SvStateValue['val'],
    extra = {},
): void {
    objects[id] = {
        _id: id,
        type: 'state',
        common: { name: id.split('.').pop()!, role, type, read: true, write, ...extra },
        native: {},
    } as unknown as Obj;
    states[id] = { val, ack: true, ts: Date.now() };
}

// Homematic
folder('hm-rpc.0.MEQ001', 'device', 'Wohnzimmer Deckenlicht');
folder('hm-rpc.0.MEQ001.0', 'channel', 'Wohnzimmer Deckenlicht:0');
state('hm-rpc.0.MEQ001.0.UNREACH', 'indicator.unreach', 'boolean', false, false);
folder('hm-rpc.0.MEQ001.1', 'channel', 'Wohnzimmer Deckenlicht:1', 'light.dimmer');
state('hm-rpc.0.MEQ001.1.LEVEL', 'level.dimmer', 'number', true, 60, { min: 0, max: 100, unit: '%' });
folder('hm-rpc.0.MEQ002', 'device', 'Küche Fenster');
folder('hm-rpc.0.MEQ002.1', 'channel', 'Küche Fenster:1', 'sensor.window');
state('hm-rpc.0.MEQ002.1.STATE', 'sensor.window', 'boolean', false, true);
folder('hm-rpc.0.MEQ003', 'device', 'Schlafzimmer Thermostat');
folder('hm-rpc.0.MEQ003.1', 'channel', 'Schlafzimmer Thermostat:1', 'thermostat');
state('hm-rpc.0.MEQ003.1.SET_POINT_TEMPERATURE', 'level.temperature', 'number', true, 20.5, {
    unit: '°C',
    min: 5,
    max: 30,
});
state('hm-rpc.0.MEQ003.1.ACTUAL_TEMPERATURE', 'value.temperature', 'number', false, 19.8, { unit: '°C' });
state('hm-rpc.0.MEQ003.1.HUMIDITY', 'value.humidity', 'number', false, 54, { unit: '%' });
state('hm-rpc.0.MEQ003.1.PARTY_MODE', 'switch.mode.party', 'boolean', true, false);
state('hm-rpc.0.MEQ003.1.POWER', 'switch.power', 'boolean', true, true);
folder('hm-rpc.0.MEQ004', 'device', 'Rollladen Büro');
folder('hm-rpc.0.MEQ004.1', 'channel', 'Rollladen Büro:1', 'blind');
state('hm-rpc.0.MEQ004.1.LEVEL', 'level.blind', 'number', true, 100, { min: 0, max: 100, unit: '%' });
folder('hm-rpc.0.MEQ005', 'device', 'Steckdose Kaffeemaschine');
folder('hm-rpc.0.MEQ005.1', 'channel', 'Steckdose Kaffeemaschine:1', 'switch');
state('hm-rpc.0.MEQ005.1.STATE', 'switch', 'boolean', true, false);

// Philips Hue: Räume kommen aus den Hue-Raumgruppen, nicht aus den Lampennamen
const hueLights: [string, string, string, boolean][] = [
    ['1', 'Stehlampe', 'Stehlampe', true],
    ['2', 'Spots', 'Spots', false],
    ['3', 'Pendelleuchte', 'Pendelleuchte', false],
    ['4', 'Deckenlampe', 'Deckenlampe_Flur', false],
    // Mehrere Lampen in einem Raum (Desktop: große Räume eingeklappt)
    ['5', 'Leuchte Sideboard', 'Leuchte_Sideboard', true],
    ['6', 'Leuchte Vitrine', 'Leuchte_Vitrine', true],
    ['7', 'Leuchte Regal', 'Leuchte_Regal', true],
];
for (const [hueId, name, key, on] of hueLights) {
    folder(`hue.0.${key}`, 'channel', name, 'light.dimmer');
    objects[`hue.0.${key}`].native = { id: hueId };
    state(`hue.0.${key}.on`, 'switch.light', 'boolean', true, on);
    state(`hue.0.${key}.level`, 'level.dimmer', 'number', true, on ? 80 : 0, { min: 0, max: 100, unit: '%' });
}
for (const [gid, name, lights] of [
    ['1', 'Wohnzimmer', ['1', '5', '6', '7']],
    ['2', 'Küche', ['2', '3']],
    ['3', 'Flur', ['4']],
] as const) {
    folder(`hue.0.${name}`, 'channel', name, 'Room');
    objects[`hue.0.${name}`].native = { id: gid, type: 'Room', lights };
    state(`hue.0.${name}.on`, 'switch.light', 'boolean', true, false);
    state(`hue.0.${name}.level`, 'level.dimmer', 'number', true, 0, { min: 0, max: 100, unit: '%' });
}

// Hue-Szenen: Knöpfe an Raum und Zone (der Adapter legt sie ohne type/write an)
const hueScene = (group: string, key: string, name: string): void => {
    const id = `hue.0.${group}.scene_${key}`;
    objects[id] = {
        _id: id,
        type: 'state',
        common: { name: `Scene ${name}`, role: 'button' },
        native: {},
    } as unknown as Obj;
};
for (const [key, name] of [
    ['hell', 'Hell'],
    ['gedimmt', 'Gedimmt'],
    ['lesen', 'Lesen'],
    ['konzentrieren', 'Konzentrieren'],
    ['entspannen', 'Entspannen'],
    ['nachtlicht', 'Nachtlicht'],
    ['sonnenuntergang_savanne', 'Sonnenuntergang Savanne'],
    ['scene_recoveryscene_', 'Scene recoveryScene '],
]) {
    hueScene('Küche', key, name);
}
folder('hue.0.Esstisch', 'channel', 'Esstisch', 'Zone');
objects['hue.0.Esstisch'].native = { id: '9', type: 'Zone', name: 'Esstisch', lights: ['3'] };
hueScene('Esstisch', 'hell', 'Hell');
hueScene('Esstisch', 'essen', 'Essen');
hueScene('Wohnzimmer', 'entspannen', 'Entspannen');
hueScene('Wohnzimmer', 'fernsehen', 'Fernsehen');
// Zone über zwei Räume (Stehlampe im Wohnzimmer, Spots in der Küche) mit eigener Szene
folder('hue.0.Erdgeschoss', 'channel', 'Erdgeschoss', 'Zone');
objects['hue.0.Erdgeschoss'].native = { id: '10', type: 'Zone', name: 'Erdgeschoss', lights: ['1', '2'] };
state('hue.0.Erdgeschoss.on', 'switch.light', 'boolean', true, false);
state('hue.0.Erdgeschoss.level', 'level.dimmer', 'number', true, 0, { min: 0, max: 100, unit: '%' });
hueScene('Erdgeschoss', 'abends', 'Abends');
hueScene('Erdgeschoss', 'hell', 'Hell');
// Aktive Szene je Gruppe (wie hue-v2 "<Gruppe>.activeScene") und eine Smart Scene
for (const group of ['Wohnzimmer', 'Küche', 'Erdgeschoss']) {
    state(`hue.0.${group}.activeScene`, 'text', 'string', false, group === 'Wohnzimmer' ? 'Entspannen' : '');
}
objects['hue.0.Wohnzimmer.smartScenes.Natürliches_Licht'] = {
    _id: 'hue.0.Wohnzimmer.smartScenes.Natürliches_Licht',
    type: 'state',
    common: { name: 'Natürliches Licht', type: 'boolean', role: 'switch', read: true, write: true },
    native: { id: 'smart-1', type: 'smart_scene' },
} as unknown as Obj;
states['hue.0.Wohnzimmer.smartScenes.Natürliches_Licht'] = { val: false, ack: true, ts: Date.now() };

// Batteriegeräte ohne eigene Kachel: Fensterkontakt (Batterie schwach), Hue-Bewegungsmelder mit Ladestand
folder('hm-rpc.0.0000000000WIN1', 'device', 'Fensterkontakt Küche');
objects['hm-rpc.0.0000000000WIN1'].native = { TYPE: 'HmIP-SWDO' };
folder('hm-rpc.0.0000000000WIN1.0', 'channel', 'Fensterkontakt Küche:0');
objects['hm-rpc.0.0000000000WIN1.0'].native = { TYPE: 'MAINTENANCE' };
state('hm-rpc.0.0000000000WIN1.0.LOW_BAT', 'indicator.lowbat', 'boolean', false, true);
folder('hm-rpc.0.0000000000SW01', 'device', 'Rollladenschalter Wohnzimmer');
objects['hm-rpc.0.0000000000SW01'].native = { TYPE: 'HmIP-WRC2' };
folder('hm-rpc.0.0000000000SW01.0', 'channel', 'Rollladenschalter Wohnzimmer:0');
objects['hm-rpc.0.0000000000SW01.0'].native = { TYPE: 'MAINTENANCE' };
state('hm-rpc.0.0000000000SW01.0.LOW_BAT', 'indicator.lowbat', 'boolean', false, false);
for (const [key, name, level] of [
    ['Bewegungsmelder_Flur', 'Bewegungsmelder Flur', 12],
    ['Bewegungsmelder_Badezimmer', 'Bewegungsmelder Badezimmer', 64],
    ['Schalter_Schlafzimmer', 'Schalter Schlafzimmer', 88],
] as const) {
    folder(`hue.0.${key}`, 'channel', name, 'ZLLPresence');
    objects[`hue.0.${key}`].native = { id: key, type: 'ZLLPresence', modelid: 'SML001' };
    state(`hue.0.${key}.battery`, 'value.battery', 'number', false, level, { unit: '%' });
}

// HmIP-STHO Außensensor (Temperatur und Luftfeuchte)
folder('hm-rpc.0.0000000000TH01', 'device', 'Temperatur- und Feuchtigkeitssensor');
objects['hm-rpc.0.0000000000TH01'].native = { TYPE: 'HmIP-STHO' };
folder('hm-rpc.0.0000000000TH01.1', 'channel', 'Temperatur- und Feuchtigkeitssensor:1');
objects['hm-rpc.0.0000000000TH01.1'].native = { TYPE: 'CLIMATE_TRANSCEIVER', PARENT_TYPE: 'HmIP-STHO' };
state('hm-rpc.0.0000000000TH01.1.ACTUAL_TEMPERATURE', 'value.temperature', 'number', false, 7.9, { unit: '°C' });
state('hm-rpc.0.0000000000TH01.1.HUMIDITY', 'value.humidity', 'number', false, 88, { unit: '%' });

// IKEA VINDSTYRKA über Zigbee2MQTT: Temperatur, Feuchte, PM2.5 und VOC-Index (Rolle state, wird normalisiert)
folder('zigbee2mqtt.0.vindstyrka', 'device', 'VINDSTYRKA Wohnzimmer');
state('zigbee2mqtt.0.vindstyrka.temperature', 'value.temperature', 'number', false, 21.4, { unit: '°C' });
state('zigbee2mqtt.0.vindstyrka.humidity', 'value.humidity', 'number', false, 46, { unit: '%' });
state('zigbee2mqtt.0.vindstyrka.pm25', 'state', 'number', false, 4, { unit: 'µg/m³' });
state('zigbee2mqtt.0.vindstyrka.voc_index', 'state', 'number', false, 112);
// CO₂-Sensor (MH-Z19 an ESPHome): generische Rolle state, Einheit ppm
folder('esphome.0.mhz19', 'device', 'CO2-Sensor Wohnzimmer');
state('esphome.0.mhz19.co2', 'state', 'number', false, 812, { name: 'CO2', unit: 'ppm' });

// CCU-Raum, wie ihn hm-rega als Aufzählung anlegt
objects['enum.rooms.Buero'] = {
    _id: 'enum.rooms.Buero',
    type: 'enum',
    common: { name: 'Büro', members: ['hm-rpc.0.MEQ005.1'] },
    native: {},
} as unknown as Obj;

// HmIP-SWO-PL Wetterstation + CCU-Tagesvariablen (reduzierter echter Objektbaum)
const weatherObjs = JSON.parse(
    readFileSync(join(__dirname, '..', 'test', 'fixtures', 'hmip-weather.json'), 'utf8'),
) as Record<string, Obj>;
Object.assign(objects, weatherObjs);
const WS = 'hm-rpc.0.0000000000WS01';
for (const [id, val] of Object.entries({
    [`${WS}.1.ACTUAL_TEMPERATURE`]: 8.4,
    [`${WS}.1.HUMIDITY`]: 82,
    [`${WS}.1.WIND_SPEED`]: 14,
    [`${WS}.1.WIND_THRESHOLD_OVERRUN`]: false,
    [`${WS}.1.RAINING`]: false,
    [`${WS}.1.ILLUMINATION`]: 5400,
    [`${WS}.1.SUNSHINE_THRESHOLD_OVERRUN`]: true,
    [`${WS}.0.UNREACH`]: false,
    [`${WS}.0.LOW_BAT`]: false,
    'hm-rega.0.5755': 2.3,
    'hm-rega.0.5753': 6.1,
    'hm-rega.0.5738': 134,
    'hm-rpc.0.0000000000SLO1.1.CURRENT_ILLUMINATION': 18400,
    'hm-rpc.0.0000000000SLO1.1.AVERAGE_ILLUMINATION': 17900,
    'hm-rpc.0.0000000000SLO2.1.CURRENT_ILLUMINATION': 42300,
    'hm-rpc.0.0000000000SLO2.1.AVERAGE_ILLUMINATION': 40100,
    'hm-rpc.0.0000000000SLO3.1.CURRENT_ILLUMINATION': 9600,
    'hm-rpc.0.0000000000SLO3.1.AVERAGE_ILLUMINATION': 9200,
})) {
    states[id] = { val, ack: true, ts: Date.now() };
}

// shuttercontrol (echter Objektbaum + Instanz-Konfiguration) mit passenden HmIP-Rollladenaktoren
const sc = JSON.parse(readFileSync(join(__dirname, '..', 'test', 'fixtures', 'shuttercontrol.json'), 'utf8')) as Record<
    string,
    Obj
>;
Object.assign(objects, sc);
const scEvents = (sc['system.adapter.shuttercontrol.0'].native as { events: { shutterName: string; name: string }[] })
    .events;
for (const [i, e] of scEvents.entries()) {
    const channel = e.name.replace(/\.LEVEL$/, '');
    const device = channel.replace(/\.\d+$/, '');
    folder(device, 'device', 'Rollladenaktor');
    objects[device].native = { TYPE: 'HmIPW-DRBL4' };
    folder(channel, 'channel', e.shutterName, 'blind');
    objects[channel].native = { TYPE: 'BLIND_VIRTUAL_RECEIVER' };
    // Vor jedem Ausgang liegt bei HmIP der Status-Kanal (BLIND_TRANSMITTER)
    const transmitter = `${device}.${Number(channel.split('.').pop()) - 1}`;
    folder(transmitter, 'channel', `Rollladenaktor:${transmitter.split('.').pop()}`);
    objects[transmitter].native = { TYPE: 'BLIND_TRANSMITTER' };
    state(e.name, 'level.blind', 'number', true, i % 3 === 0 ? 30 : 100, { unit: '%', min: 0, max: 100 });
    const key = e.shutterName.replace(/[.;, ]/g, '_');
    states[`shuttercontrol.0.shutters.autoState.${key}`] = {
        val: i % 3 === 0 ? 'sunProtect' : 'up',
        ack: true,
        ts: Date.now(),
    };
    for (const f of ['autoUp', 'autoDown', 'autoSun']) {
        states[`shuttercontrol.0.shutters.${f}.${key}`] = {
            val: !(f === 'autoSun' && i === 4),
            ack: true,
            ts: Date.now(),
        };
    }
}
for (const [key, val] of Object.entries({
    'control.autoLiving': true,
    'control.autoSleep': true,
    'control.autoChildren': false,
    'control.Holiday': false,
    'control.schoolfree': false,
    'info.Sunrise': '07:52',
    'info.Sunset': '16:58',
    'info.Elevation': 18.4,
    'info.Azimut': 203.7,
    'info.upTimeLiving': '07:30',
    'info.downTimeLiving': '21:45',
    'info.upTimeSleep': '07:45',
    'info.downTimeSleep': '21:45',
    'info.upTimeChildren': '09:00',
    'info.downTimeChildren': '21:45',
})) {
    states[`shuttercontrol.0.${key}`] = { val, ack: true, ts: Date.now() };
}
for (const k of ['autoLiving', 'autoSleep', 'autoChildren', 'Holiday']) {
    states[`0_userdata.0.Rollladen.${k}`] = { ...states[`shuttercontrol.0.control.${k}`]! };
}

/** Reaktion der Demo auf shuttercontrol-Tasten und gespiegelte Trigger-Datenpunkte */
function simulateShutterControl(id: string, val: SvStateValue['val']): void {
    const push = (sid: string, v: SvStateValue['val']): void => {
        states[sid] = { val: v, ack: true, ts: Date.now() };
        // Wird erst nach dem Serverstart aufgerufen
        // eslint-disable-next-line @typescript-eslint/no-use-before-define
        hub.queueState(sid, states[sid]);
    };
    const player = /^(alexa2\.0\.Echo-Devices\.[^.]+\.Player)\.control(Play|Pause)$/.exec(id);
    if (player && val === true) {
        push(`${player[1]}.currentState`, player[2] === 'Play');
        push(id, false);
        return;
    }
    const mirror = /^0_userdata\.0\.Rollladen\.(.+)$/.exec(id);
    if (mirror) {
        push(`shuttercontrol.0.control.${mirror[1]}`, val);
        return;
    }
    const m = /^shuttercontrol\.0\.control\.(open|close|sunProtect)(All|Living|Sleep|Children)?$/.exec(id);
    if (!m || val !== true) {
        return;
    }
    const [, action, scope = 'All'] = m;
    const native = sc['system.adapter.shuttercontrol.0'].native as {
        events: { shutterName: string; name: string; typeUp: string }[];
    };
    for (const e of native.events) {
        if (scope !== 'All' && !e.typeUp.startsWith(scope.toLowerCase())) {
            continue;
        }
        const key = e.shutterName.replace(/[.;, ]/g, '_');
        push(e.name, action === 'open' ? 100 : action === 'close' ? 0 : 30);
        push(
            `shuttercontrol.0.shutters.autoState.${key}`,
            action === 'open' ? 'up' : action === 'close' ? 'down' : 'sunProtect',
        );
    }
    push(id, false);
}

// pvforecast (echter Objektbaum, zwei Anlagen) mit erzeugter Prognosekurve für heute und morgen
Object.assign(
    objects,
    JSON.parse(readFileSync(join(__dirname, '..', 'test', 'fixtures', 'pvforecast.json'), 'utf8')) as Record<
        string,
        Obj
    >,
);
{
    const curve: { t: number; y: number }[] = [];
    const midnight = new Date();
    midnight.setHours(0, 0, 0, 0);
    for (let day = 0; day < 2; day++) {
        for (let h = 0; h < 24; h += 0.5) {
            // Glockenkurve 7–18 Uhr, morgen etwas sonniger
            const x = (h - 12.5) / 3.2;
            const y = h < 7 || h > 18 ? 0 : (day ? 7.4 : 6.1) * Math.exp(-x * x);
            curve.push({ t: midnight.getTime() + (day * 24 + h) * 3600_000, y: Math.round(y * 1000) / 1000 });
        }
    }
    const hour = new Date().getHours() + new Date().getMinutes() / 60;
    const todayKwh = curve.slice(0, 48).reduce((a, p) => a + p.y * 0.5, 0);
    const sofar = curve.slice(0, Math.floor(hour * 2)).reduce((a, p) => a + p.y * 0.5, 0);
    const tomorrowKwh = curve.slice(48).reduce((a, p) => a + p.y * 0.5, 0);
    const nowKw = curve[Math.floor(hour * 2)]?.y ?? 0;
    const pvValues: Record<string, SvStateValue['val']> = {
        'summary.JSONData': JSON.stringify(curve),
        'summary.power.now': nowKw,
        'summary.power.installed': 9.6,
        'summary.energy.today': Math.round(todayKwh * 10) / 10,
        'summary.energy.now': Math.round(sofar * 10) / 10,
        'summary.energy.nowUntilEndOfDay': Math.round((todayKwh - sofar) * 10) / 10,
        'summary.energy.tomorrow': Math.round(tomorrowKwh * 10) / 10,
        'summary.lastUpdated': Date.now() - 25 * 60_000,
        'plants.osten.power.now': Math.round(nowKw * 0.55 * 100) / 100,
        'plants.osten.energy.today': Math.round(todayKwh * 0.52 * 10) / 10,
        'plants.osten.energy.tomorrow': Math.round(tomorrowKwh * 0.52 * 10) / 10,
        'plants.westen.power.now': Math.round(nowKw * 0.45 * 100) / 100,
        'plants.westen.energy.today': Math.round(todayKwh * 0.48 * 10) / 10,
        'plants.westen.energy.tomorrow': Math.round(tomorrowKwh * 0.48 * 10) / 10,
    };
    for (const [key, val] of Object.entries(pvValues)) {
        states[`pvforecast.0.${key}`] = { val, ack: true, ts: Date.now() };
    }
}

// Stehlampe als Hue Color Ambiance (wie ioBroker.hue: r/g/b, Farbton, Sättigung, Kelvin, Farbmodus)
objects['hue.0.Stehlampe'].common.role = 'light.color';
state('hue.0.Stehlampe.ct', 'level.color.temperature', 'number', true, 2700, { min: 2200, max: 6500, unit: '°K' });
state('hue.0.Stehlampe.hue', 'level.color.hue', 'number', true, 28, { min: 0, max: 360, unit: '°' });
state('hue.0.Stehlampe.sat', 'level.color.saturation', 'number', true, 230, { min: 0, max: 254 });
state('hue.0.Stehlampe.r', 'level.color.red', 'number', true, 255, { min: 0, max: 255 });
state('hue.0.Stehlampe.g', 'level.color.green', 'number', true, 140, { min: 0, max: 255 });
state('hue.0.Stehlampe.b', 'level.color.blue', 'number', true, 30, { min: 0, max: 255 });
state('hue.0.Stehlampe.colormode', 'colormode', 'string', false, 'hs');

// Toshiba-Klimageräte (Adapter toshiba-ac, anonymisierter echter Objektbaum inkl. Werte)
{
    const ac = JSON.parse(readFileSync(join(__dirname, '..', 'test', 'fixtures', 'toshiba-ac.json'), 'utf8')) as Record<
        string,
        Obj & { val?: SvStateValue['val'] }
    >;
    for (const [id, obj] of Object.entries(ac)) {
        const { val, ...rest } = obj;
        objects[id] = rest;
        if (val !== undefined) {
            states[id] = { val, ack: true, ts: Date.now() };
        }
    }
    states['toshiba-ac.0.Wohnzimmer.energyConsumptionYear'] = { val: 412_300, ack: true, ts: Date.now() };
}

// KEBA KeContact (reduzierter echter Objektbaum)
const keba = JSON.parse(readFileSync(join(__dirname, '..', 'test', 'fixtures', 'kecontact.json'), 'utf8')) as Record<
    string,
    Obj
>;
Object.assign(objects, keba);
for (const [key, val] of Object.entries({
    p: 0,
    state: 2,
    plug: 7,
    ePres: 0,
    // Deutschland-Edition: kein Energiezähler, Leistung bleibt 0
    'statistics.lastChargeAmount': 0,
    currentUser: 16000,
    currentHardware: 16000,
    'automatic.calcPhases': 1,
    'statistics.surplus': 0,
    'automatic.photovoltaics': true,
    // Einstellungen der Ladeautomatik (Werte wie in der echten Anlage)
    'automatic.1p3pCharging': 0,
    'automatic.addPower': 1380,
    'automatic.maxGridPower': 0,
    'automatic.limitCurrent': 0,
    'automatic.limitCurrent1p': 0,
    'automatic.batteryStorageStrategy': 2,
    'automatic.batterySoCForCharging': 100,
    'automatic.targetSoC': 0,
    'automatic.maxSoC': 0,
    'automatic.resetTargetSoC': true,
    'automatic.stateVehicleSoC': '',
    'automatic.pauseWallbox': false,
    'info.connection': true,
})) {
    states[`kecontact.0.${key}`] = { val, ack: true, ts: Date.now() };
}

// QCells Q.HOME+ ESS HYB-G2 (Struktur wie ioBroker.qhome-ess-hyb-g2)
const Q = 'qhome-ess-hyb-g2.0';
for (const [key, unit, val] of [
    ['PvPw', 'kW', 2.8],
    ['PvPwExt', 'kW', 1.4],
    ['PvPwTotal', 'kW', 4.2],
    ['ConsPw', 'kW', 1.1],
    ['GridPwPurchaseWb', 'W', 0],
    ['GridPwFeedInWb', 'W', 1300],
    ['BtPwCharge', 'W', 1800],
    ['BtPwDisCharge', 'W', 0],
    ['BtSoc', '%', 64],
    ['BtLast', 'Min', 48],
    ['counters.day.PvGen', 'kWh', 12.4],
    ['counters.day.Cons', 'kWh', 7.9],
    ['counters.day.GridPurchase', 'kWh', 1.2],
    ['counters.day.GridFeedIn', 'kWh', 4.6],
    ['counters.day.BtCharged', 'kWh', 3.1],
    ['counters.day.BtDischarged', 'kWh', 1.4],
    ['counters.day.Autarky', '%', 85],
    ['counters.day.SelfConsRate', '%', 63],
] as const) {
    state(`${Q}.${key}`, key === 'BtSoc' ? 'value.battery' : 'value', 'number', false, val, { unit });
}
state(`${Q}.info.connection`, 'indicator.connected', 'boolean', false, true);
// Weitere Zählerzeiträume: Faktor gegenüber dem Tag, Kennung des Zeitraums
for (const [period, factor, key] of [
    ['day.previous', 0.8, undefined],
    ['week', 4, '2026-W46'],
    ['week.previous', 6.5, undefined],
    ['month', 9, '2026-11'],
    ['month.previous', 22, undefined],
    ['quarter', 31, '2026-Q4'],
    ['quarter.previous', 95, undefined],
    ['halfyear', 125, '2026-H2'],
    ['halfyear.previous', 210, undefined],
    ['year', 335, '2026'],
    ['year.previous', 360, undefined],
    ['total', 1180, undefined],
] as const) {
    for (const [name, unit, val] of [
        ['PvGen', 'kWh', 12.4],
        ['Cons', 'kWh', 7.9],
        ['GridPurchase', 'kWh', 1.2],
        ['GridFeedIn', 'kWh', 4.6],
        ['BtCharged', 'kWh', 3.1],
        ['BtDischarged', 'kWh', 1.4],
        ['Autarky', '%', 85],
        ['SelfConsRate', '%', 63],
    ] as const) {
        const v = unit === '%' ? val - (factor > 100 ? 12 : 4) : Math.round(val * factor * 10) / 10;
        state(`${Q}.counters.${period}.${name}`, 'value', 'number', false, v, { unit });
    }
    if (key) {
        state(`${Q}.counters.${period}.periodKey`, 'text', 'string', false, key);
    }
}
state(`${Q}.counters.day.periodKey`, 'text', 'string', false, new Date().toISOString().slice(0, 10));

// Echo-Player (gleiche Rollen wie alexa2), Raum über den Gerätenamen
{
    const E = 'alexa2.0.Echo-Devices.DEMO1';
    folder(E, 'device', 'Echo Arbeitszimmer');
    folder(`${E}.Player`, 'channel', 'Player');
    const P = `${E}.Player`;
    for (const [key, role, type, write, val, extra] of [
        ['currentState', 'media.state', 'boolean', false, true, {}],
        ['controlPlay', 'button.play', 'boolean', true, false, {}],
        ['controlPause', 'button.pause', 'boolean', true, false, {}],
        ['controlNext', 'button.next', 'boolean', true, false, {}],
        ['controlPrevious', 'button.prev', 'boolean', true, false, {}],
        ['controlShuffle', 'media.mode.shuffle', 'boolean', true, false, {}],
        ['controlRepeat', 'media.mode.repeat', 'boolean', true, false, {}],
        ['currentTitle', 'media.title', 'string', false, 'WDR 2 Aachen und Region', {}],
        ['currentArtist', 'media.artist', 'string', false, 'ARD Sounds', {}],
        ['currentAlbum', 'media.album', 'string', false, '', {}],
        ['mainArtUrl', 'media.cover', 'string', false, '', {}],
        ['mediaLength', 'media.duration', 'number', false, 0, {}],
        ['mediaProgress', 'media.elapsed', 'number', false, 3625, {}],
        ['volume', 'level.volume', 'number', true, 35, { min: 0, max: 100 }],
        ['muted', 'media.mute', 'boolean', false, false, {}],
    ] as const) {
        state(`${P}.${key}`, role, type, write, val, extra);
    }
}

// ioBroker-Status: ein Host und einige Instanzen (eine gestoppt, eine ohne Verbindung, eine deaktiviert)
{
    const H = 'system.host.demo';
    objects[H] = {
        _id: H,
        type: 'host',
        common: { name: 'demo', hostname: 'demo', installedVersion: '7.2.5' },
        native: {},
    } as unknown as Obj;
    for (const [key, type, val, unit] of [
        ['alive', 'boolean', true, undefined],
        ['cpu', 'number', 7.4, '% of one core'],
        ['mem', 'number', 62, '%'],
        ['memAvailable', 'number', 2950, 'MB'],
        ['load', 'number', 0.42, undefined],
        ['uptime', 'number', 1_123_456, 'seconds'],
        ['diskFree', 'number', 41_200, 'MiB'],
        ['diskSize', 'number', 118_000, 'MiB'],
        ['diskWarning', 'number', 85, '%'],
        ['versions.nodeCurrent', 'string', '22.11.0', undefined],
        ['versions.nodeNewest', 'string', '22.12.0', undefined],
    ] as const) {
        state(`${H}.${key}`, 'value', type, false, val, unit ? { unit } : {});
    }
    for (const [id, title, mode, enabled, alive, connection] of [
        ['admin.0', 'Admin', 'daemon', true, true, undefined],
        ['hm-rpc.0', 'HomeMatic RPC', 'daemon', true, true, true],
        ['hue.0', 'Philips Hue-Bridge', 'daemon', true, true, true],
        ['meross.0', 'Meross', 'daemon', true, true, false],
        ['backitup.0', 'BackItUp', 'daemon', true, false, undefined],
        ['feiertage.0', 'Feiertage', 'schedule', true, false, undefined],
        ['jarvis.0', 'Jarvis', 'daemon', false, false, undefined],
    ] as const) {
        const sid = `system.adapter.${id}`;
        objects[sid] = {
            _id: sid,
            type: 'instance',
            common: { name: id.split('.')[0], title, mode, enabled, version: '1.0.0', host: 'demo' },
            native: {},
        } as unknown as Obj;
        state(`${sid}.alive`, 'indicator', 'boolean', false, alive);
        state(`${sid}.connected`, 'indicator', 'boolean', false, alive);
        if (connection !== undefined) {
            state(`${id}.info.connection`, 'indicator.connected', 'boolean', false, connection);
        }
    }
}

// Verläufe: sql.0-Instanz und Aufzeichnung für ausgewählte Werte (wie im echten System)
objects['system.adapter.sql.0'] = {
    _id: 'system.adapter.sql.0',
    type: 'instance',
    common: { name: 'sql' },
    native: {},
} as unknown as Obj;
for (const id of [
    'hm-rpc.0.MEQ003.1.ACTUAL_TEMPERATURE',
    'hm-rpc.0.MEQ003.1.HUMIDITY',
    'hm-rpc.0.0000000000TH01.1.ACTUAL_TEMPERATURE',
    'hm-rpc.0.0000000000TH01.1.HUMIDITY',
    `${WS}.1.ACTUAL_TEMPERATURE`,
    `${WS}.1.WIND_SPEED`,
    'hm-rpc.0.0000000000SLO1.1.CURRENT_ILLUMINATION',
    'hm-rpc.0.0000000000SLO2.1.CURRENT_ILLUMINATION',
    'hm-rpc.0.0000000000SLO3.1.CURRENT_ILLUMINATION',
    `${Q}.PvPwTotal`,
    `${Q}.BtSoc`,
    `${Q}.ConsPw`,
    'kecontact.0.statistics.surplus',
]) {
    const obj = objects[id] as ioBroker.StateObject | undefined;
    if (obj) {
        obj.common = { ...obj.common, custom: { 'sql.0': { enabled: true } } };
    }
}

/** Synthetischer Verlauf je Größe: Tagesgang mit etwas Rauschen */
function demoHistory(id: string, range: string): [number, number][] {
    const span = range === '6h' ? 6 : range === '7d' ? 168 : 24;
    const stepMin = range === '6h' ? 5 : range === '7d' ? 60 : 15;
    const now = Date.now();
    const points: [number, number][] = [];
    let seed = id.length;
    const noise = (): number => {
        seed = (seed * 9301 + 49297) % 233280;
        return seed / 233280 - 0.5;
    };
    for (let t = now - span * 3600_000; t <= now; t += stepMin * 60_000) {
        const hour = new Date(t).getHours() + new Date(t).getMinutes() / 60;
        const day = Math.max(0, Math.sin(((hour - 6) / 13) * Math.PI)); // 0 nachts, 1 mittags
        let v: number;
        if (/TEMPERATURE/.test(id) && id.includes('MEQ003')) {
            v = 20.5 + Math.sin(((hour - 9) / 24) * 2 * Math.PI) * 1.2 + noise() * 0.3;
        } else if (/TEMPERATURE/.test(id)) {
            v = 6 + day * 6 + noise();
        } else if (/HUMIDITY/.test(id)) {
            v = (id.includes('MEQ003') ? 52 : 90 - day * 25) + noise() * 4;
        } else if (/WIND/.test(id)) {
            v = Math.max(0, 12 + noise() * 16);
        } else if (/ILLUMINATION/.test(id)) {
            v = day * (id.includes('SLO2') ? 45000 : 22000) * (0.7 + noise() * 0.4);
        } else if (/PvPwTotal$/.test(id)) {
            v = day * 6.5 * (0.85 + noise() * 0.3);
        } else if (/ConsPw/.test(id)) {
            v = 0.5 + Math.abs(noise()) * 1.2 + (hour > 17 && hour < 21 ? 0.8 : 0);
        } else if (/BtSoc/.test(id)) {
            v = Math.min(100, Math.max(5, 20 + day * 70));
        } else {
            v = (day * 5 - 1.5) * 1000 + noise() * 400;
        }
        points.push([t, Math.round(v * 100) / 100]);
    }
    // Wie sql mit "nur Änderungen aufzeichnen": gleiche Folgewerte (z. B. PV nachts 0) entfallen
    const changes = points.filter((p, i) => i === 0 || p[1] !== points[i - 1][1]);
    // PV-Überschuss der Wallbox wird erst seit 3 Stunden aufgezeichnet (frisch eingeschaltet)
    return id.endsWith('statistics.surplus') ? changes.filter(p => p[0] > now - 3 * 3600_000) : changes;
}

// Wetterdienst (OpenWeatherMap) mit Vorhersage und eine amtliche Warnung (DWD)
Object.assign(objects, openweathermapTree().objects, dwdTree().objects);
const owmNow = (key: string, val: SvStateValue['val']): void => {
    states[`openweathermap.0.forecast.${key}`] = { val, ack: true, ts: Date.now() };
};
owmNow('current.temperature', 7.4);
owmNow('current.humidity', 81);
owmNow('current.windSpeed', 4.2);
owmNow('current.pressure', 1012);
owmNow('current.title', 'überwiegend bewölkt');
owmNow('current.icon', 'https://openweathermap.org/img/w/04d.png');
[
    [9, 3, '04d', 'überwiegend bewölkt', 0],
    [11, 4, '10d', 'leichter Regen', 2.4],
    [8, 1, '13d', 'Schneeregen', 5.1],
    [6, -1, '01d', 'klarer Himmel', 0],
    [10, 2, '03d', 'Mäßig bewölkt', 0],
].forEach(([max, min, icon, title, rain], i) => {
    owmNow(`day${i}.temperatureMax`, max);
    owmNow(`day${i}.temperatureMin`, min);
    owmNow(`day${i}.icon`, `https://openweathermap.org/img/w/${String(icon)}.png`);
    owmNow(`day${i}.title`, title);
    owmNow(`day${i}.precipitation`, rain);
});
const dwdNow = (key: string, val: SvStateValue['val']): void => {
    states[`dwd.0.warning.${key}`] = { val, ack: true, ts: Date.now() };
};
dwdNow('headline', 'Amtliche WARNUNG vor STURMBÖEN');
dwdNow('level', 2);
dwdNow('begin', Date.now() - 3600_000);
dwdNow('end', Date.now() + 5 * 3600_000);
dwdNow(
    'description',
    'Es treten Sturmböen mit Geschwindigkeiten um 70 km/h (20 m/s, 38 kn, Bft 8) aus südwestlicher Richtung auf.',
);
dwdNow('instruction', 'ACHTUNG! Hinweis auf mögliche Gefahren: Es können zum Beispiel einzelne Äste herabstürzen.');

// eufy-Kameras (eufy-next): HomeBase mit zwei Außenkameras, eine Innenkamera mit eigener Station (im Privatmodus)
Object.assign(objects, eufyNext017Tree().objects);

// Instanzen aus den Fixtures: als laufende Dienste kennzeichnen
for (const id of [
    'shuttercontrol.0',
    'sql.0',
    'kecontact.0',
    'pvforecast.0',
    'qhome-ess-hyb-g2.0',
    'alexa2.0',
    'dwd.0',
    'eufy-next.0',
    'openweathermap.0',
]) {
    const sid = `system.adapter.${id}`;
    if (objects[sid]?.type === 'instance') {
        objects[sid].common = { ...objects[sid].common, enabled: true, mode: 'daemon' } as ioBroker.InstanceCommon;
        state(`${sid}.alive`, 'indicator', 'boolean', false, true);
    }
}
const eufy = (id: string, val: SvStateValue['val'], ago = 0): void => {
    states[`eufy-next.0.${id}`] = { val, ack: true, ts: Date.now() - ago };
};
const homeBase = 'T8010N0000000001';
[
    ['T8142N0000000011', 25 * 60_000, 92],
    ['T8142N0000000012', 3 * 3600_000, 15],
].forEach(([serial, ago, battery]) => {
    const c = String(serial);
    eufy(`${c}.snapshot.url`, `/files/eufy-next.0/${c}/snapshot.jpg`, Number(ago));
    eufy(`${c}.info.available`, true);
    eufy(`${c}.camera.enabled`, true);
    eufy(`${c}.battery.level`, Number(battery));
    eufy(`${c}.battery.charging`, false);
    eufy(`${c}.light.isOn`, false);
    eufy(`${c}.light.brightness`, 80);
    eufy(`${c}.events.motion.triggered`, false);
    eufy(`${c}.events.personDetected.triggered`, serial === 'T8142N0000000011');
    // Einstellungen
    eufy(`${c}.motion.detectionEnabled`, true);
    eufy(`${c}.camera.nightVision`, 2);
    eufy(`${c}.camera.statusLed`, false);
    eufy(`${c}.audio.microphone`, true);
    eufy(`${c}.audio.speaker`, true);
    eufy(`${c}.battery.workingMode`, 'Optimal Surveillance');
});
const indoorCam = 'T8410P0000000021';
// Die Haustürkamera hat gerade eine bekannte Person erkannt
eufy('T8142N0000000011.events.personDetected.personName', 'Anna');
eufy('T8142N0000000011.events.personDetected.lastTriggered', Date.now() - 20_000);
eufy('T8142N0000000011.speaker.talkUrl', 'https://localhost:8123/webrtc.html?src=demo_talk&media=microphone');
eufy('T8142N0000000012.speaker.talkUrl', 'http://localhost:8123/webrtc.html?src=demo_talk&media=microphone');
eufy(
    'info.recentEvents',
    JSON.stringify(
        (
            [
                ['T8142N0000000011', 'personDetected', 0.3],
                ['T8142N0000000011', 'doorbellPress', 25],
                ['T8142N0000000012', 'vehicleDetected', 180],
                ['T8142N0000000012', 'packageDelivered', 320],
                ['T8142N0000000011', 'motion', 700],
                ['T8142N0000000012', 'petDetection', 1500],
                ['T8142N0000000011', 'strangerDetected', 1900],
            ] as const
        ).map(([device, event, minutes]) => ({
            time: Date.now() - minutes * 60_000,
            device,
            name: device,
            event,
            // wie bei eufy-next: leer, solange das Bild fehlt
            image: event === 'motion' ? '' : `/files/eufy-next.0/${device}/events/${minutes}-${event}.jpg`,
        })),
    ),
);
eufy(`${indoorCam}.snapshot.url`, `/files/eufy-next.0/${indoorCam}/snapshot.jpg`, 2 * 86_400_000);
eufy(`${indoorCam}.info.available`, true);
eufy(`${indoorCam}.camera.enabled`, false);
eufy(`${homeBase}.info.available`, true);
eufy(`${homeBase}.arming.mode`, 1);
eufy(`${homeBase}.events.alarm.triggered`, false);
eufy(`${indoorCam}.arming.mode`, 63);

// Frigate mit echten Bildern: SMARTVIS_FRIGATE="http://<frigate>:5000" (Kameras: SMARTVIS_FRIGATE_CAMERAS="cockpit,inner").
// Der Demo-Server reicht die Pfade der Web-Erweiterung von frigate an Frigate weiter, wie die Erweiterung in web.
const frigateUrl = process.env.SMARTVIS_FRIGATE?.replace(/\/+$/, '');
if (frigateUrl) {
    objects['system.adapter.frigate.0'] = {
        _id: 'system.adapter.frigate.0',
        type: 'instance',
        common: { name: 'frigate', enabled: true, mode: 'daemon', webExtension: 'build/lib/web.js' },
        native: { webInstance: '*', route: '' },
    } as unknown as Obj;
    state('frigate.0.info.connection', 'indicator.connected', 'boolean', false, true);
    for (const cam of (process.env.SMARTVIS_FRIGATE_CAMERAS || 'cockpit').split(',').map(s => s.trim())) {
        folder(`frigate.0.${cam}`, 'device', `Camera ${cam}`);
        state(`frigate.0.${cam}.motion`, 'indicator', 'boolean', false, false);
        state(`frigate.0.${cam}.person`, 'value', 'number', false, 0);
        state(`frigate.0.${cam}.person_snapshot`, 'text', 'string', false, null);
        state(`frigate.0.${cam}.enabled_state`, 'switch', 'boolean', true, true);
    }
}

/** HSL (0–360, 0–1, 0–1) als RGB 0–255 */
function hslToRgb(h: number, s: number, l: number): [number, number, number] {
    const a = s * Math.min(l, 1 - l);
    const f = (n: number): number => {
        const k = (n + h / 30) % 12;
        return Math.round(255 * (l - a * Math.max(-1, Math.min(k - 3, 9 - k, 1))));
    };
    return [f(0), f(8), f(4)];
}

const CRC_TABLE = Array.from({ length: 256 }, (_, n) => {
    let c = n;
    for (let k = 0; k < 8; k++) {
        c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    return c >>> 0;
});

function pngChunk(type: string, data: Buffer): Buffer {
    const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
    let crc = 0xffffffff;
    for (const b of body) {
        crc = CRC_TABLE[(crc ^ b) & 0xff] ^ (crc >>> 8);
    }
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length);
    const end = Buffer.alloc(4);
    end.writeUInt32BE((crc ^ 0xffffffff) >>> 0);
    return Buffer.concat([len, body, end]);
}

/** Farbverlauf als PNG (für die nativen Apps, die kein SVG als Bild laden) */
function gradientPng(from: [number, number, number], to: [number, number, number], width = 320, height = 180): Buffer {
    const raw = Buffer.alloc((width * 3 + 1) * height);
    for (let y = 0; y < height; y++) {
        const row = y * (width * 3 + 1);
        for (let x = 0; x < width; x++) {
            const t = (x / width + y / height) / 2;
            for (let i = 0; i < 3; i++) {
                raw[row + 1 + x * 3 + i] = Math.round(from[i] + (to[i] - from[i]) * t);
            }
        }
    }
    const header = Buffer.alloc(13);
    header.writeUInt32BE(width, 0);
    header.writeUInt32BE(height, 4);
    header[8] = 8;
    header[9] = 2;
    return Buffer.concat([
        Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
        pngChunk('IHDR', header),
        pngChunk('IDAT', deflateSync(raw)),
        pngChunk('IEND', Buffer.alloc(0)),
    ]);
}

/** Demo-Ereignisbild: Farbverlauf mit Kameraname (statt echter Aufnahmen); ohne SVG im Accept-Kopf als PNG */
function demoPicture(path: string, accept = ''): { data: Buffer; mimeType: string } | null {
    // Videos: SMARTVIS_VIDEO=<Datei.mp4>
    if (path.endsWith('.mp4')) {
        return process.env.SMARTVIS_VIDEO
            ? { data: readFileSync(process.env.SMARTVIS_VIDEO), mimeType: 'video/mp4' }
            : null;
    }
    // Ereignisbild von eufy-next ".../<Kamera>/snapshot.jpg" bzw. ".../<Kamera>/events/<Zeit>-<Ereignis>.jpg"
    const serial = /\/([^/]+)\/(?:snapshot|events\/[^/]+)\.jpg$/.exec(path)?.[1];
    const id = Object.keys(objects).find(k => objects[k].type === 'device' && k === `eufy-next.0.${serial}`);
    if (!id) {
        return null;
    }
    const camera = { name: typeof objects[id].common.name === 'string' ? objects[id].common.name : serial };
    const hue = [...camera.name].reduce((h, ch) => h + ch.charCodeAt(0), 0) % 360;
    if (accept && !accept.includes('svg') && !accept.includes('*/*')) {
        return {
            data: gradientPng(hslToRgb(hue, 0.45, 0.55), hslToRgb((hue + 60) % 360, 0.4, 0.25)),
            mimeType: 'image/png',
        };
    }
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 320 180"><defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="hsl(${hue},45%,55%)"/><stop offset="1" stop-color="hsl(${(hue + 60) % 360},40%,25%)"/></linearGradient></defs><rect width="320" height="180" fill="url(#g)"/><text x="160" y="96" fill="rgba(255,255,255,.55)" font-family="sans-serif" font-size="22" text-anchor="middle">Demo-Bild ${camera.name}</text></svg>`;
    return { data: Buffer.from(svg), mimeType: 'image/svg+xml' };
}

// Sprache der Demo: SMARTVIS_LANG=en|de (Standard de)
const language = toLanguage(process.env.SMARTVIS_LANG || 'de');
setLanguage(language);
const result = discover(objects, { language, ignoreAdapters: [] });

// Anpassungen aus dem Bearbeiten-Modus (in der Demo nur im Speicher)
// Anpassungen je Endgerät, nur im Speicher (wie overrides.json im Adapter)
let store = emptyStore();
const modelFor = (clientId?: string): SvModel => ({
    ...applyOverrides(result.model, overridesFor(store, clientId), true),
    language,
    client: clientInfo(store, clientId),
    webComponents: true,
});

const hub = new SmartVisHub(
    { version: 'demo' },
    {
        getModel: modelFor,
        hello: (clientId, name) => {
            const known = !!store.clients[clientId];
            store = registerClient(store, clientId, name, Date.now());
            if (!known) {
                hub.publishModels(false);
            }
            return Promise.resolve();
        },
        client: (clientId, request) => {
            store = applyClientAction(store, clientId, request);
            hub.publishModels(false);
            return Promise.resolve();
        },
        history: (id, range) => {
            if (!result.historyIds.has(id)) {
                return Promise.reject(new Error(`Kein Verlauf für ${id}`));
            }
            // kurze Verzögerung wie bei einer echten Datenbankabfrage
            const { step, end } = historyOptions(range) as { step: number; end: number };
            return new Promise(resolve => setTimeout(() => resolve(holdGaps(demoHistory(id, range), step, end)), 250));
        },
        diagnose: () => buildDiagnosis(result, 'de'),
        edit: (clientId, edit) => {
            store = withOverrides(store, clientId, applyEdit(overridesFor(store, clientId), edit));
            hub.publishModels(false, clientId);
            return Promise.resolve();
        },
        getStates: () => states,
        setState: (id, val) => {
            if (!result.writableIds.has(id) && !actionStateIds(store).has(id)) {
                throw new Error(`State ${id} ist nicht freigegeben`);
            }
            // Gerät "bestätigt" nach kurzer Verzögerung
            setTimeout(() => {
                states[id] = { val, ack: true, ts: Date.now() };
                hub.queueState(id, states[id]);
                simulateShutterControl(id, val);
                simulateSnapshot(id);
                simulateLivestream(id);
                simulateVideo(id);
                // Hue-Raumgruppe schaltet wie die Bridge ihre Lampen mit
                simulateHueScene(id, val);
                const groupLamps: Record<string, string[]> = {
                    'hue.0.Küche': ['hue.0.Spots', 'hue.0.Pendelleuchte'],
                    'hue.0.Erdgeschoss': ['hue.0.Stehlampe', 'hue.0.Spots'],
                };
                const m = /^(hue\.0\.[^.]+)\.(on|level)$/.exec(id);
                for (const lamp of (m && groupLamps[m[1]]) || []) {
                    const lid = `${lamp}.${m![2]}`;
                    states[lid] = { val, ack: true, ts: Date.now() };
                    hub.queueState(lid, states[lid]);
                }
            }, 300);
            return Promise.resolve();
        },
        log: console as unknown as ioBroker.Logger,
    },
    nodeTimers,
);

/** "Aktuelles Bild" wie eufy-next: nach kurzer Zeit neues Ereignisbild (gleiche Adresse, neuer Zeitstempel) */
function simulateSnapshot(id: string): void {
    const m = /^(eufy-next\.0\.[^.]+)\.snapshot\.refreshLive$/.exec(id);
    if (!m) {
        return;
    }
    const urlId = `${m[1]}.snapshot.url`;
    setTimeout(() => {
        states[urlId] = { val: states[urlId]?.val ?? null, ack: true, ts: Date.now() };
        hub.queueState(urlId, states[urlId]);
    }, 2000);
}

/** Clip und Aufnahme wie eufy-next: kurz beschäftigt, dann das Video (SMARTVIS_VIDEO) oder eine Fehlermeldung */
function simulateVideo(id: string): void {
    const m = /^(eufy-next\.0\.([^.]+)\.(?:clip|recording))\.(record|load)$/.exec(id);
    if (!m) {
        return;
    }
    const set = (key: string, val: SvStateValue['val']): void => {
        states[`${m[1]}.${key}`] = { val, ack: true, ts: Date.now() };
        hub.queueState(`${m[1]}.${key}`, states[`${m[1]}.${key}`]);
    };
    const clip = m[3] === 'record';
    set(clip ? 'recording' : 'loading', true);
    set('error', '');
    setTimeout(() => {
        if (process.env.SMARTVIS_VIDEO) {
            set('url', `/files/eufy-next.0/${m[2]}/${clip ? 'clip' : 'recording'}.mp4`);
            set('updated', Date.now());
        } else {
            set('error', 'the demo has no video (set SMARTVIS_VIDEO)');
        }
        set(clip ? 'recording' : 'loading', false);
    }, 3000);
}

/** Livestream wie eufy-next: Adresse und "aktiv" setzen, nach 20 s (statt 120 s) Höchstdauer wieder leeren */
function simulateLivestream(id: string): void {
    const m = /^(eufy-next\.0\.[^.]+)\.livestream\.(start|stop)$/.exec(id);
    if (!m) {
        return;
    }
    const set = (url: string): void => {
        for (const [key, val] of [
            ['url', url],
            ['active', !!url],
        ] as const) {
            const sid = `${m[1]}.livestream.${key}`;
            states[sid] = { val, ack: true, ts: Date.now() };
            hub.queueState(sid, states[sid]);
        }
    };
    if (m[2] === 'start') {
        set('http://localhost:8123/demo-livestream/stream.html?src=demo');
        setTimeout(() => set(''), 20_000);
    } else {
        set('');
    }
}

/** Szene ausgelöst: wie die Bridge die aktive Szene der Gruppe melden (Smart Scenes laufen bis zum Ausschalten) */
function simulateHueScene(id: string, val: unknown): void {
    const set = (sid: string, v: SvStateValue['val']): void => {
        states[sid] = { val: v, ack: true, ts: Date.now() };
        hub.queueState(sid, states[sid]);
    };
    const scene = /^(hue\.0\.[^.]+)\.scene_/.exec(id);
    const smart = /^(hue\.0\.[^.]+)\.smartScenes\./.exec(id);
    const group = scene?.[1] || smart?.[1];
    if (!group) {
        return;
    }
    for (const other of Object.keys(objects).filter(o => o.startsWith(`${group}.smartScenes.`) && o !== id)) {
        set(other, false);
    }
    if (scene && val === true) {
        const name = objects[id].common.name;
        set(`${group}.activeScene`, (typeof name === 'string' ? name : '').replace(/^Scene /, ''));
    } else if (smart) {
        set(`${group}.activeScene`, '');
    }
}

/** Simuliert schwankende PV-Leistung und leitet die übrigen Flüsse daraus ab */
function simulateEnergy(): void {
    const set = (key: string, val: number): void => {
        const id = `${Q}.${key}`;
        states[id] = { val: Math.round(val * 100) / 100, ack: true, ts: Date.now() };
        hub.queueState(id, states[id]);
    };
    const pv = Math.max(0, 4.2 + Math.sin(Date.now() / 20000) * 2.5 + (Math.random() - 0.5) * 0.3);
    // Wallbox lädt mit PV-Überschuss, sobald genug Sonne da ist
    const carW =
        pv > 3.5 && states['kecontact.0.automatic.pauseWallbox']?.val !== true ? Math.round((pv - 1.8) * 1000) : 0;
    const setKeba = (key: string, val: number): void => {
        const kid = `kecontact.0.${key}`;
        states[kid] = { val, ack: true, ts: Date.now() };
        hub.queueState(kid, states[kid]);
    };
    // Wie der kecontact-Adapter: Ladestrom aus dem Überschuss (6–16 A, 1-phasig), p bleibt 0 (kein Zähler)
    const amps = carW > 0 ? Math.min(16, Math.max(6, Math.round(carW / 230))) : 6;
    setKeba('p', 0);
    setKeba('state', carW > 0 ? 3 : 2);
    setKeba('currentUser', amps * 1000);
    setKeba('statistics.surplus', Math.round((pv - 0.8) * 1000 - (carW > 0 ? amps * 230 : 0)));
    const cons = 0.8 + Math.random() * 0.8 + carW / 1000;
    const surplus = (pv - cons) * 1000;
    const charge = Math.min(Math.max(surplus, 0), 2500);
    const discharge = surplus < 0 ? Math.min(-surplus, 2500) : 0;
    const rest = surplus - charge + discharge;
    // Zweiter Wechselrichter (zusätzlicher Erzeuger): PvPwTotal = PvPw + PvPwExt
    const ext = Math.max(0, pv * 0.35 + (Math.random() - 0.5) * 0.1);
    set('PvPw', pv - ext);
    set('PvPwExt', ext);
    set('PvPwTotal', pv);
    set('ConsPw', cons);
    set('BtPwCharge', charge);
    set('BtPwDisCharge', discharge);
    set('GridPwFeedInWb', Math.max(rest, 0));
    set('GridPwPurchaseWb', Math.max(-rest, 0));
}

setInterval(simulateEnergy, 2000);

// Web-Components: Beispielkomponente aus scripts/demo-components (Adapter "demo"); weitere zum Ausprobieren mit
// SMARTVIS_WC="echarts=/pfad/zu/ioBroker.echarts/admin;…" (Admin-Ordner, io-package.json liegt daneben)
const componentDirs: Record<string, string> = { demo: join(__dirname, 'demo-components') };
for (const part of (process.env.SMARTVIS_WC || '').split(';').filter(Boolean)) {
    const [adapter, dir] = part.split('=');
    if (adapter && dir) {
        componentDirs[adapter] = dir;
    }
}
/** Instanz-Objekte mit common.webComponents, wie die App sie über den Socket von web liest */
const componentInstances: Record<string, Obj> = Object.fromEntries(
    Object.entries(componentDirs).map(([adapter, dir]) => {
        const common =
            adapter === 'demo'
                ? {
                      name: 'demo',
                      titleLang: { en: 'SmartVis demo', de: 'SmartVis-Demo' },
                      webComponents: ['webcomponents/demo-value.json'],
                  }
                : (JSON.parse(readFileSync(join(dir, '..', 'io-package.json'), 'utf8')) as { common: object }).common;
        const id = `system.adapter.${adapter}.0`;
        return [id, { _id: id, type: 'instance', common: { ...common, enabled: true }, native: {} } as unknown as Obj];
    }),
);
const allObjects = (): Record<string, Obj> => ({ ...objects, ...componentInstances });
/** State, wie ihn eine Web-Component bekommt (wie ioBroker.State) */
const toState = (st: SvStateValue | null | undefined): ioBroker.State | null =>
    st ? { ...st, lc: st.ts, from: 'system.adapter.demo.0' } : null;
const historyOf = (id: string): { ts: number; val: number }[] =>
    demoHistory(id, '24h').map(([ts, val]) => ({ ts, val }));

const server = new DevServer(
    {
        port: Number(process.env.PORT) || 8099,
        bind: '0.0.0.0',
        wwwDir: join(__dirname, '..', 'www'),
        file: (path, accept) => Promise.resolve(demoPicture(path, accept)),
        // Wie die Web-Erweiterung von frigate: aktuelles Bild (latest.jpg) und Livebild (MJPEG), Parameter wie height mit
        proxy: frigateUrl
            ? (pathname, search) => {
                  const m = /^\/frigate\.0\/([\w-]+)\/(snapshot\.jpg|stream\.mjpeg)$/.exec(pathname);
                  return m
                      ? `${frigateUrl}/api/${m[1]}${m[2] === 'snapshot.jpg' ? '/latest.jpg' : ''}${search}`
                      : undefined;
              }
            : undefined,
        adapterDirs: componentDirs,
        esmDir: dirname(require.resolve('@iobroker/web-components/esm/react-19.js')),
        // Socket-Ersatz für die Web-Components (in ioBroker bekommen sie den Socket von web)
        socket: (op, args) => {
            const [a, b, c] = args;
            switch (op) {
                case 'getState':
                    return Promise.resolve(toState(states[String(a)]));
                case 'setState':
                    states[String(a)] = { val: b as SvStateValue['val'], ack: c === true, ts: Date.now() };
                    hub.queueState(String(a), states[String(a)]);
                    return Promise.resolve();
                case 'getObject':
                    return Promise.resolve(allObjects()[String(a)] ?? null);
                case 'getObjectView': {
                    const start = typeof b === 'string' ? b : '';
                    const end = typeof c === 'string' ? c : '香';
                    return Promise.resolve(
                        Object.fromEntries(
                            Object.entries(allObjects()).filter(([id, o]) => o.type === a && id >= start && id <= end),
                        ),
                    );
                }
                case 'getHistory':
                    return Promise.resolve(
                        historyOf(String(a)).map(p => ({ ...p, ack: true, lc: p.ts, from: 'system.adapter.sql.0' })),
                    );
                case 'sendTo':
                    // echarts holt Verläufe per sendTo an die History-Instanz
                    return Promise.resolve(
                        b === 'getHistory' ? { result: historyOf(String((c as { id?: unknown })?.id)) } : null,
                    );
            }
        },
    },
    hub,
);

// Geänderte Werte auch an die Web-Components melden
const queueState = hub.queueState.bind(hub);
hub.queueState = (id, state) => {
    queueState(id, state);
    server.publishSocketState(id, toState(state));
};

void server.start().then(() => {
    console.log(
        `Demo: ${result.model.devices.length} Geräte, ${result.model.rooms.length} Räume → http://localhost:${Number(process.env.PORT) || 8099}`,
    );
});
