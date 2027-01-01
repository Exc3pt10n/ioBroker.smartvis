import { t } from '../shared/i18n';
import ChannelDetector, { Types, type PatternControl } from '@iobroker/type-detector';
import type { RoomSource, SvDevice, SvModel, SvRoom, SvSceneGroup, SvStateRef } from '../shared/protocol';
import { batteryDevices } from './batteries';
import { attachHistory } from './history';
import { getName } from './names';
import { normalizeObjects } from './normalize';
import { splitOutputs, type Unmatched } from './outputs';
import { profileStateRefs, pvForecastRefs, runProfiles, shutterControlRefs, warningRefs } from './profiles';
import { cameraRefs, stationRefs } from './profiles/eusec';
import { ADAPTER_ALLOWED_TYPES, isCandidate } from './profiles/candidates';
import { manualEnergySystem, type ManualEnergySettings } from './profiles/manualEnergy';
import { hueRoomHints } from './profiles/hueRooms';
import { hueSceneGroups } from './profiles/hueScenes';
import { DEVICE_PROFILES, type DeviceControl } from './profiles/toshibaAc';
import { systemStatus, systemStateIds } from './system';
import { DEFAULT_ROOM_NAMES, guessRoom, normalize, slug, stripRoomFromName } from './rooms';

export { getName };

export interface DiscoveryOptions {
    /** Sprache für mehrsprachige Namen */
    language: string;
    /** Adapter-Namespaces, die ignoriert werden (z. B. "system", "admin") */
    ignoreAdapters: string[];
    /** Manuell zugeordnete Energiequellen aus den Instanz-Einstellungen (State-IDs) */
    energy?: ManualEnergySettings;
}

export interface DiscoveryResult {
    model: SvModel;
    /** Alle State-IDs, die abonniert werden müssen */
    stateIds: string[];
    /** Schreibbare State-IDs (Whitelist für Schreibbefehle aus der App) */
    writableIds: Set<string>;
    /** Aufgezeichnete State-IDs → History-Instanz (Whitelist für Verlaufsabfragen) */
    historyIds: Map<string, string>;
    /** States mit umgekehrter Position (z. B. Rollladen 0 = offen) → Wertebereich zum Umrechnen */
    inverted: Map<string, { min: number; max: number }>;
    /** Kanäle/Geräte, aus denen keine Kachel wurde (für die Diagnose) */
    unmatched: Unmatched[];
    /** Für die Erkennung aufbereitete Objekte (für die Diagnose) */
    objects: ObjectMap;
}

type ObjectMap = Record<string, ioBroker.Object>;

/** Interne Markierung für Geräte mit generischem Kanalnamen (Wert: Eltern-Geräte-ID) */
const GENERIC = '__genericParent';

/** Namen nach Gerätetyp (englisch, übersetzt beim Erzeugen) */
const TYPE_NAMES: Record<string, string> = {
    blind: 'Blind',
    light: 'Light',
    dimmer: 'Light',
    socket: 'Switch',
    fan: 'Fan',
    thermostat: 'Thermostat',
    window: 'Window',
    windowTilt: 'Window',
    door: 'Door',
    percentage: 'Output',
};

/** Szene einer Lichtgruppe (hue-v2 kennzeichnet sie im native-Typ) */
function isSceneState(obj: ioBroker.Object | undefined): boolean {
    const type = (obj?.native as { type?: unknown } | undefined)?.type;
    return type === 'scene' || type === 'smart_scene';
}

/** Funktion "Lüftung" (enum.functions.ventilation u. ä.) bzw. Lüfter im Gerätenamen */
const VENTILATION = /ventilat|l(ü|ue)ft|fan\b/i;
const FAN_NAME = /l(ü|ue)fter|ventilator|\bfan\b/i;

/** Typen, die neben einem "echten" Gerät im selben Kanal nur Hilfswerte sind */
const SECONDARY_TYPES = new Set<string>([
    Types.slider,
    Types.percentage,
    Types.volume,
    Types.button,
    Types.illuminance,
    // Leistungsmessung eines Rollladen-/Lichtaktors (z. B. Shelly) gehört zum Aktor, nicht auf eine eigene Kachel
    Types.electricity,
]);

const LIGHT_TYPES = new Set<string>([
    Types.light,
    Types.dimmer,
    Types.ct,
    Types.hue,
    Types.rgb,
    Types.rgbSingle,
    Types.rgbwSingle,
    Types.cie,
]);

function parentId(id: string): string {
    return id.substring(0, id.lastIndexOf('.'));
}

/** Raumverwaltung: führt Räume aus Enums, Adaptern und Namen anhand des Namens zusammen */
class RoomRegistry {
    readonly rooms = new Map<string, SvRoom>();
    private byName = new Map<string, string>();

    add(id: string, name: string, source: RoomSource): string {
        const key = normalize(name);
        const existing = this.byName.get(key);
        if (existing) {
            return existing;
        }
        this.rooms.set(id, { id, name, source });
        this.byName.set(key, id);
        return id;
    }

    /** Raum anhand des Namens finden oder neu anlegen */
    ensure(name: string, source: RoomSource): string {
        return this.add(`auto.${slug(name)}`, name, source);
    }

    names(): string[] {
        return [...this.rooms.values()].map(r => r.name);
    }
}

/**
 * Hue-Zonen einordnen (die Zonen-Kachel kennt ihre Lampen bereits über groupOf):
 * - alle Lampen in einem Raum (z. B. "Esstisch" im Wohnzimmer) → Zonen-Schalter in diesen Raum
 * - Lampen in mehreren Räumen (z. B. "Erdgeschoss") → eigener Eintrag unter "Zonen" mit den Lampen als members;
 *   der Zonen-Schalter heißt dort "Alle Lichter"
 * Eine Zuordnung über enum.rooms (bewusst vom Nutzer) bleibt unangetastet.
 */
function placeHueZones(devices: SvDevice[], zones: Map<string, string>, rooms: RoomRegistry): void {
    const byId = new Map(devices.map(d => [d.id, d]));
    for (const device of devices) {
        const zoneName = zones.get(device.id);
        if (!zoneName || !device.groupOf?.length || device.roomSource === 'enum') {
            continue;
        }
        const memberRooms = new Set(device.groupOf.map(id => byId.get(id)?.roomId).filter((r): r is string => !!r));
        if (memberRooms.size === 1 && device.groupOf.every(id => byId.get(id)?.roomId)) {
            device.roomId = [...memberRooms][0];
            device.roomSource = 'adapter';
            continue;
        }
        let id = `zone.${slug(zoneName)}`;
        for (let n = 2; rooms.rooms.has(id); n++) {
            id = `zone.${slug(zoneName)}-${n}`;
        }
        rooms.rooms.set(id, { id, name: zoneName, source: 'adapter', kind: 'zone', members: [...device.groupOf] });
        device.roomId = id;
        device.roomSource = 'adapter';
        device.name = t('All lights');
    }
}

/**
 * Erzeugt aus allen ioBroker-Objekten das Device-Model der Visualisierung.
 * Reine Funktion – erleichtert Tests mit exportierten Objekt-Dumps.
 *
 * Reihenfolge der Raumquellen: enum.rooms → Adapter (Hue-Räume) → Gerätename.
 */
export function discover(objects: ObjectMap, options: DiscoveryOptions): DiscoveryResult {
    const lang = options.language;
    const ignore = new Set(options.ignoreAdapters.map(a => a.trim()).filter(Boolean));
    // In ioBroker deaktivierte Instanzen (z. B. der alte Hue-Adapter beim Umstieg auf hue-v2): ihre Objekte
    // bleiben in ioBroker stehen, ihre Werte aktualisieren sich aber nicht mehr – nicht anzeigen
    const paused = new Set<string>();
    for (const [id, obj] of Object.entries(objects)) {
        if (obj?.type === 'instance' && id.startsWith('system.adapter.') && obj.common?.enabled === false) {
            paused.add(id.slice('system.adapter.'.length));
        }
    }
    const isIgnored = (id: string): boolean => {
        const parts = id.split('.');
        return ignore.has(parts[0]) || paused.has(`${parts[0]}.${parts[1]}`);
    };

    const raw: ObjectMap = {};
    for (const [id, obj] of Object.entries(objects)) {
        // Instanz-Objekte (system.adapter.*) werden für die Konfiguration einiger Profile benötigt
        if (obj && (id.startsWith('enum.') || id.startsWith('system.adapter.') || !isIgnored(id))) {
            raw[id] = obj;
        }
    }
    // Adapter-Anpassungen (Rollen, Hilfs-Datenpunkte, technische Namen) – siehe ./normalize
    const { objects: filtered, inverted } = normalizeObjects(raw, lang);

    // 1. Räume aus Enums (z. B. von hm-rega aus der CCU synchronisiert)
    const rooms = new RoomRegistry();
    const memberToRoom = new Map<string, string>();
    for (const [id, obj] of Object.entries(filtered)) {
        if (!id.startsWith('enum.rooms.') || obj.type !== 'enum') {
            continue;
        }
        const roomId = rooms.add(id, getName(obj, lang) || id.split('.').pop()!, 'enum');
        for (const member of (obj.common as ioBroker.EnumCommon).members || []) {
            memberToRoom.set(member, roomId);
        }
    }

    // Funktion "Lüftung" (enum.functions.ventilation u. ä.): geschaltete Kanäle darin sind Lüfter, keine Steckdosen
    const ventilation = new Set<string>();
    for (const [id, obj] of Object.entries(filtered)) {
        if (
            id.startsWith('enum.functions.') &&
            obj.type === 'enum' &&
            VENTILATION.test(`${id} ${getName(obj, lang)}`)
        ) {
            for (const member of (obj.common as ioBroker.EnumCommon).members || []) {
                ventilation.add(member);
            }
        }
    }

    // 2. Räume aus Adaptern
    const hue = hueRoomHints(filtered, lang, [...new Set([...rooms.names(), ...DEFAULT_ROOM_NAMES])]);

    const keys = Object.keys(filtered).sort();
    const usedIds: string[] = [];
    const devices: SvDevice[] = [];
    const stateIds = new Set<string>();
    const writableIds = new Set<string>();

    // 3. Adapter-Profile (PV, Speicher, Wallbox …) – vor dem type-detector,
    //    damit deren States nicht zusätzlich als generische Kacheln auftauchen
    const profiles = runProfiles(filtered, lang, isIgnored);
    // Manuelle Energiequellen aus den Instanz-Einstellungen wie ein weiteres Profil behandeln
    const manualEnergy = manualEnergySystem(filtered, options.energy);
    if (manualEnergy) {
        profiles.energy.push(manualEnergy);
    }
    for (const item of [...profiles.energy, ...profiles.wallboxes]) {
        for (const s of profileStateRefs(item)) {
            stateIds.add(s.id);
            usedIds.push(s.id);
            if (s.write) {
                writableIds.add(s.id);
            }
        }
    }
    for (const sc of profiles.shutterControl) {
        const refs = shutterControlRefs(sc);
        refs.read.forEach(r => stateIds.add(r.id));
        refs.write.forEach(r => {
            stateIds.add(r.id);
            writableIds.add(r.id);
        });
    }
    // PV-Prognose: nur lesend
    for (const pv of profiles.pvForecast) {
        pvForecastRefs(pv).forEach(r => stateIds.add(r.id));
    }
    // Wetter: nur lesend abonnieren, die Station darf trotzdem als normale Kachel erscheinen
    for (const item of profiles.weather) {
        for (const s of profileStateRefs(item)) {
            stateIds.add(s.id);
        }
    }
    for (const w of profiles.weatherWarnings) {
        warningRefs(w).forEach(r => stateIds.add(r.id));
    }
    // Kameras und Sicherheitsstationen: Anzeige plus freigegebene Bedienung (Kamera an/aus, Licht, Stream, Modus)
    for (const refs of [...profiles.cameras.map(cameraRefs), ...profiles.securityStations.map(stationRefs)]) {
        refs.read.forEach(r => stateIds.add(r.id));
        refs.write.forEach(r => {
            stateIds.add(r.id);
            writableIds.add(r.id);
        });
    }
    profiles.cameraEvents.forEach(r => stateIds.add(r.id));
    const claimed = profiles.claimedInstances.map(i => `${i}.`);
    const isClaimed = (id: string): boolean => claimed.some(prefix => id.startsWith(prefix));

    // 4. Gerätetypen erkennen
    // Kandidaten: alle Kanäle sowie Geräte, die States direkt (ohne Kanal-Ebene) enthalten.
    // Geräte mit Kanälen (z. B. Homematic) würden sonst doppelt erkannt.
    const hasChannels = new Set<string>();
    for (const id of keys) {
        if (filtered[id].type === 'channel') {
            hasChannels.add(parentId(id));
        }
    }
    const candidates = keys.filter(id => {
        const obj = filtered[id];
        if (isClaimed(id)) {
            return false;
        }
        if (DEVICE_PROFILES[id.split('.')[0]]) {
            return false;
        }
        const structural = obj.type === 'channel' || (obj.type === 'device' && !hasChannels.has(id));
        return structural && isCandidate(id, obj, filtered, hue.stale);
    });

    // Adapter mit eigener Geräte-Erkennung (z. B. toshiba-ac): Geräte direkt aus dem Profil
    for (const id of keys) {
        const profile = DEVICE_PROFILES[id.split('.')[0]];
        const control = profile && !isClaimed(id) ? profile(id, filtered[id], filtered) : null;
        if (!control) {
            continue;
        }
        const device = toDevice(id, id, control, filtered, lang, memberToRoom, hue, rooms);
        if (device) {
            markFan(device, id, ventilation);
            devices.push(device);
            for (const s of device.states) {
                stateIds.add(s.id);
                if (s.write) {
                    writableIds.add(s.id);
                }
            }
        }
    }

    const unmatched: Unmatched[] = [];
    const detector = new ChannelDetector();
    for (const id of candidates) {
        let controls: (PatternControl | DeviceControl)[] | null = null;
        try {
            controls = detector.detect({
                objects: filtered,
                id,
                _keysOptional: keys,
                _keysOptionalSorted: true,
                _usedIdsOptional: usedIds,
                ignoreIndicators: ['UNREACH_STICKY'],
                // "info" fasst beliebige Werte zusammen – zu unspezifisch für automatische Kacheln.
                // "buttonSensor"/"button" sind Tasten von Fernbedienungen/Wandtastern bzw. Befehlstrigger:
                // automatisch erkannt fast nur Rauschen (später manuell hinzufügbar).
                excludedTypes: [Types.info, Types.buttonSensor, Types.button],
                // Eine Lampe nur einmal erkennen (nicht zusätzlich als rgb, hue, ct …)
                limitTypesToOneOf: [['light', 'dimmer', 'ct', 'rgb', 'rgbSingle', 'rgbwSingle', 'hue', 'cie']],
            });
        } catch {
            controls = null;
        }
        if (controls?.length) {
            // Klimasensoren mit Zusatzwerten (z. B. VINDSTYRKA: Temperatur + PM2.5/VOC-Index): Messwerte ergänzen,
            // die der type-detector beim Gerätetreffer nicht berücksichtigt
            appendAirStates(id, controls, filtered, lang);
        } else {
            // Eigenständige Luftqualitäts-Messwerte ohne AQI: der type-detector verlangt für "airQuality"
            // einen AQI-Datenpunkt (value.airquality), viele Sensoren liefern aber nur einzelne Werte
            const air = airStatesOf(id, filtered, lang, new Set());
            if (!air.length) {
                unmatched.push({ id, reason: 'no-match' });
                continue;
            }
            controls = [{ type: Types.airQuality, states: air }];
        }
        const allowed = ADAPTER_ALLOWED_TYPES[id.split('.')[0]];
        // Szenen-Knöpfe und -Schalter einer Lichtgruppe (hue-v2: scenes.*, smartScenes.*) sind kein eigenes Gerät –
        // sonst teilt sich die Gruppe in "Alle Lichter" und einen Schalter auf und zählt doppelt
        controls = controls.filter(
            c =>
                (!allowed || allowed.includes(c.type)) &&
                !c.states.every(st => !st.id || isSceneState(filtered[st.id])),
        );
        if (!controls.length) {
            unmatched.push({ id, reason: 'filtered' });
            continue;
        }
        // Mehrere Treffer in einem Kanal: Hilfs-Slider/Prozentwerte neben einem Hauptgerät verwerfen
        if (controls.length > 1) {
            const primary = controls.filter(c => !SECONDARY_TYPES.has(c.type));
            if (primary.length) {
                controls = primary;
            }
            // Thermostate (z. B. HmIP-WTH) melden den Fensterstatus mit – keine eigene Fenster-Kachel
            if (controls.some(c => c.type === Types.thermostat)) {
                controls = controls.filter(c => c.type !== Types.window && c.type !== Types.windowTilt);
            }
        }
        // Mehrfach-Schalter (Tasmota POWER1–4, Tuya switch_1–3, Zigbee state_l1/l2): ein Gerät je Ausgang
        const outputs = splitOutputs(id, controls as PatternControl[], filtered, keys);
        for (const [index, { control, suffix }] of outputs.entries()) {
            const deviceId = outputs.length > 1 ? `${id}#${index}` : id;
            const device = toDevice(id, deviceId, control, filtered, lang, memberToRoom, hue, rooms, suffix);
            if (!device) {
                continue;
            }
            markFan(device, id, ventilation);
            devices.push(device);
            for (const s of device.states) {
                stateIds.add(s.id);
                if (s.write) {
                    writableIds.add(s.id);
                }
            }
        }
    }

    // Hue-Gruppen: Lampen-Geräte merken (Geräte-ID = Kanal-ID, ggf. mit "#n")
    for (const device of devices) {
        const channels = hue.members.get(device.id);
        if (channels) {
            const ids = devices
                .filter(d => d !== device && channels.some(c => d.id === c || d.id.startsWith(`${c}#`)))
                .map(d => d.id);
            if (ids.length) {
                device.groupOf = ids;
            }
        }
    }
    placeHueZones(devices, hue.zones, rooms);
    devices.sort((a, b) => a.id.localeCompare(b.id, undefined, { numeric: true }));
    // Namen aus der Rollladen-Automatik für nicht umbenannte Kanäle ("Küche Eckfenster Seite" statt "Rollladen 2")
    for (const sc of profiles.shutterControl) {
        for (const shutter of sc.shutters) {
            const device = shutter.level && devices.find(d => d.states.some(st => st.id === shutter.level!.id));
            const record = device as unknown as Record<string, string> | undefined;
            if (device && !device.roomId) {
                // Raum aus dem Rollladennamen der Automatik ableiten ("Küche Seite" → Küche)
                const guess = guessRoom([shutter.name], [...new Set([...rooms.names(), ...DEFAULT_ROOM_NAMES])]);
                if (guess) {
                    device.roomId = rooms.ensure(guess.name, 'name');
                    device.roomSource = 'name';
                }
            }
            if (device && record?.[GENERIC]) {
                delete record[GENERIC];
                const roomName = device.roomId ? rooms.rooms.get(device.roomId)?.name : undefined;
                device.name = roomName ? stripRoomFromName(shutter.name, roomName) : shutter.name;
            }
        }
    }
    renameGenericChannels(devices);

    // Kameras: Raum aus den Raum-Aufzählungen (Kamera, Station oder ein State), sonst aus dem Namen
    for (const camera of profiles.cameras) {
        const members = [camera.id, camera.stationId, ...cameraRefs(camera).read.map(r => r.id)];
        const enumRoom = members.map(m => (m ? memberToRoom.get(m) : undefined)).find(Boolean);
        if (enumRoom) {
            camera.roomId = enumRoom;
            continue;
        }
        const guess = guessRoom([camera.name], [...new Set([...rooms.names(), ...DEFAULT_ROOM_NAMES])]);
        if (guess) {
            camera.roomId = rooms.ensure(guess.name, 'name');
        }
    }
    devices.sort((a, b) => a.name.localeCompare(b.name, lang));
    const roomList = [...rooms.rooms.values()].sort((a, b) => a.name.localeCompare(b.name, lang));

    // Hue-Szenen (hue und hue-v2): Lampen-Kanäle auf erkannte Geräte abbilden (Geräte-ID = Kanal-ID, ggf. mit "#n")
    const scenes: SvSceneGroup[] = [];
    const devicesOf = (channel: string): string[] =>
        devices.filter(d => d.id === channel || d.id.startsWith(`${channel}#`)).map(d => d.id);
    for (const group of hueSceneGroups(filtered, lang, hue.stale)) {
        const { lightChannels, ...rest } = group;
        scenes.push({ ...rest, devices: [...new Set([group.id, ...lightChannels].flatMap(devicesOf))] });
        group.scenes.forEach(s => {
            writableIds.add(s.state.id);
            // Smart Scenes melden über ihren Schalter, ob sie laufen
            if (s.smart) {
                stateIds.add(s.state.id);
            }
        });
        if (group.active) {
            stateIds.add(group.active.id);
        }
    }

    // Batteriebetriebene Geräte (auch ohne Kachel); Ladestände der Energie-Profile (Hausspeicher) zählen nicht
    const energyIds = new Set(
        [...profiles.energy, ...profiles.wallboxes].flatMap(item => profileStateRefs(item).map(r => r.id)),
    );
    const knownRooms = roomList.filter(r => r.kind !== 'zone');
    const roomFromName = (name: string): { roomId: string; name: string } | undefined => {
        const guess = guessRoom(
            [name],
            knownRooms.map(r => r.name),
        );
        const room = guess && knownRooms.find(r => normalize(r.name) === normalize(guess.name));
        return room ? { roomId: room.id, name: stripRoomFromName(name, room.name) } : undefined;
    };
    const batteries = batteryDevices(filtered, lang, devices, memberToRoom, energyIds, roomFromName);
    for (const b of batteries) {
        [b.level, b.low].forEach(ref => ref && stateIds.add(ref.id));
    }

    // ioBroker-Status (Hosts, Instanzen) aus allen Objekten – unabhängig von der Ignorierliste
    const system = systemStatus(objects, lang);
    for (const instance of system.instances) {
        if (paused.has(instance.id)) {
            instance.paused = true;
        }
    }
    systemStateIds(system).forEach(id => stateIds.add(id));

    const model: SvModel = {
        rooms: roomList,
        devices,
        energy: profiles.energy,
        wallboxes: profiles.wallboxes,
        pvForecast: profiles.pvForecast,
        // Eigene Wetterstationen zuerst (Messwerte haben Vorrang), dann Wetterdienste
        weather: [...profiles.weather].sort((a, b) => Number(a.source === 'service') - Number(b.source === 'service')),
        weatherWarnings: profiles.weatherWarnings,
        cameras: profiles.cameras,
        ...(profiles.cameraEvents.length && { cameraEvents: profiles.cameraEvents }),
        securityStations: profiles.securityStations,
        shutterControl: profiles.shutterControl,
        scenes,
        batteries,
        system,
        generatedAt: Date.now(),
        editable: false,
    };
    const historyIds = attachHistory(model, filtered);

    return { model, stateIds: [...stateIds], writableIds, historyIds, inverted, unmatched, objects: filtered };
}

/** Name für Geräte, die genauso heißen wie ihr Raum (z. B. Klimaanlage "Arbeitszimmer") */
const ROOM_NAMED_TYPES: Record<string, string> = {
    airCondition: 'Air conditioner',
    blind: 'Blind',
    thermostat: 'Thermostat',
    window: 'Window',
    windowTilt: 'Window',
    door: 'Door',
    socket: 'Socket',
    fan: 'Fan',
    temperature: 'Temperature',
    humidity: 'Climate',
    motion: 'Motion sensor',
    presence: 'Presence sensor',
};

/** Luftqualitäts-Messwerte, die ohne AQI als eigene Werte erkannt werden (Name im Modell → Rolle) */
const AIR_STATES: { name: string; role: RegExp }[] = [
    { name: 'CO2', role: /^value\.co2$/ },
    { name: 'PM25', role: /^value\.pm25$/ },
    { name: 'PM10', role: /^value\.pm10$/ },
    { name: 'PM1', role: /^value\.pm1$/ },
    { name: 'TVOC', role: /^value\.tvoc$/ },
    // VOC-Index (z. B. IKEA VINDSTYRKA): dimensionslose Bewertung, keine TVOC-Konzentration
    { name: 'VOC_INDEX', role: /^value\.voc_index$/ },
];

/**
 * Luftqualitäts-Messwert eines States: über die Rolle (value.co2, value.pm25 …) oder – bei generischer Rolle
 * "state" (ESPHome, Zigbee2MQTT, Alias) – über Name und Einheit. Nur lesbare Zahlen.
 */
function airStateName(childId: string, common: ioBroker.StateCommon, label?: string): string | undefined {
    if (common.type !== 'number' || common.write === true) {
        return undefined;
    }
    const role = String(common.role || '');
    const match = AIR_STATES.find(a => a.role.test(role));
    if (match) {
        return match.name;
    }
    if (role !== 'state') {
        return undefined;
    }
    const key = childId.split('.').pop() || '';
    const text = `${key} ${label || ''}`.toLowerCase();
    const unit = String(common.unit || '')
        .trim()
        .toLowerCase();
    if (/pm\s?2[.,]?5/.test(text) && /µg|μg|ug/.test(unit)) {
        return 'PM25';
    }
    if (/voc[\s_-]?index/.test(text)) {
        return 'VOC_INDEX';
    }
    // CO₂ nur mit Einheit ppm (z. B. Alias auf eine ESPHome-Sensor-ID)
    return /\bco2\b/.test(text) && unit === 'ppm' ? 'CO2' : undefined;
}

/** Luftqualitäts-States, die direkte Kinder von id sind und noch in keinem Treffer stecken */
function airStatesOf(id: string, objects: ObjectMap, lang: string, skip: Set<string>): DeviceControl['states'] {
    const prefix = `${id}.`;
    const states: DeviceControl['states'] = [];
    for (const childId of Object.keys(objects)) {
        // nur direkte Kinder (States, keine tieferen Kanäle)
        if (!childId.startsWith(prefix) || childId.indexOf('.', prefix.length) !== -1 || skip.has(childId)) {
            continue;
        }
        const obj = objects[childId];
        if (obj?.type !== 'state') {
            continue;
        }
        const name = airStateName(childId, obj.common as ioBroker.StateCommon, getName(obj, lang));
        if (name) {
            states.push({ name, id: childId });
        }
    }
    return states;
}

/**
 * Temperatur-/Feuchtesensor mit Zusatzwerten: Messwerte wie PM2.5 und VOC-Index aus demselben Kanal an den
 * Gerätetreffer hängen, damit ein Gerät alle Werte zeigt (der type-detector kennt sie dort nicht).
 */
function appendAirStates(
    id: string,
    controls: (PatternControl | DeviceControl)[],
    objects: ObjectMap,
    lang: string,
): void {
    const target = controls.find(c => c.type === Types.temperature || c.type === Types.humidity);
    if (!target) {
        return;
    }
    const used = new Set<string>();
    for (const c of controls) {
        for (const s of c.states) {
            if (s.id) {
                used.add(s.id);
            }
        }
    }
    const extra = airStatesOf(id, objects, lang, used);
    if (extra.length) {
        (target.states as unknown as DeviceControl['states']).push(...extra);
    }
}

/**
 * Schalter, die einen Lüfter steuern: Mitglied der Funktion "Lüftung" oder "Lüfter"/"Ventilator" im Namen.
 * Der type-detector kennt keinen Lüfter-Typ und meldet sie als Steckdose.
 */
function markFan(device: SvDevice, channelId: string, ventilation: Set<string>): void {
    if (device.type !== 'socket') {
        return;
    }
    const ids = [channelId, parentId(channelId), ...device.states.map(s => s.id)];
    if (!ids.some(i => ventilation.has(i)) && !FAN_NAME.test(device.name)) {
        return;
    }
    device.type = 'fan';
    if (device.name === ROOM_NAMED_TYPES.socket) {
        device.name = ROOM_NAMED_TYPES.fan;
    }
}

function toDevice(
    id: string,
    deviceId: string,
    control: PatternControl | DeviceControl,
    objects: ObjectMap,
    lang: string,
    memberToRoom: Map<string, string>,
    hue: { hints: Map<string, string>; roomGroups: Set<string> },
    rooms: RoomRegistry,
    /** Ausgang eines Mehrfach-Schalters, z. B. "2" → "Gartenrelais 2" */
    suffix?: string,
): SvDevice | null {
    const states: SvStateRef[] = [];
    for (const s of control.states) {
        if (!s.id || objects[s.id]?.type !== 'state') {
            continue;
        }
        const common = (objects[s.id]?.common || {}) as ioBroker.StateCommon;
        // Werteliste: vom Profil beschriftet oder aus common.states (nur Objekt-Form)
        const own =
            common.states && typeof common.states === 'object' && !Array.isArray(common.states)
                ? common.states
                : undefined;
        const labels = ('labels' in s && s.labels) || own;
        states.push({
            name: s.name,
            id: s.id,
            type: common.type,
            role: common.role,
            unit: common.unit,
            min: common.min,
            max: common.max,
            ...(typeof common.step === 'number' && common.step > 0 && { step: common.step }),
            ...(labels && { states: labels }),
            ...('codes' in s && s.codes && { codes: s.codes }),
            write: common.write === true,
            indicator: s.indicator || undefined,
        });
    }
    if (!states.length) {
        return null;
    }
    // Farblampen: Der type-detector nimmt je nach Muster nur RGB-Einzelwerte (Hue: r/g/b) oder nur den Hex-Wert
    // (hue-v2) – Farbton, Sättigung, Hex-Farbe und Farbmodus aus demselben Kanal ergänzen (für die Farbauswahl)
    if (LIGHT_TYPES.has(control.type)) {
        states.push(...colorStates(id, objects, states));
    }

    const obj = objects[id];
    const parent = objects[parentId(id)];
    let name = getName(obj, lang) || id.split('.').pop()!;
    const parentName =
        parent && (parent.type === 'device' || parent.type === 'channel') ? getName(parent, lang) : undefined;

    // Homematic: Kanalnamen sind oft "Gerät:1" (in der CCU nicht umbenannt) → Gerätenamen verwenden.
    // Hat das Gerät mehrere Ausgänge, wird der Name später durch den Gerätetyp ersetzt.
    let genericName = false;
    // Alexa: Kanal heißt immer "Player" – der Name des Echos steht am Gerät ("Echo Küche")
    if (id.startsWith('alexa2.') && /^player$/i.test(name) && parentName) {
        name = parentName;
    }
    if (/:\d+$/.test(name) && parentName) {
        name = parentName;
        genericName = true;
    }
    if (suffix) {
        name = `${name} ${suffix}`;
    }

    // Raum: Enum (Kanal, Gerät, States) → Adapter → Name
    let roomId: string | null = null;
    let roomSource: RoomSource | null = null;
    for (const candidate of [id, parentId(id), ...states.map(s => s.id)]) {
        const enumRoom = memberToRoom.get(candidate);
        if (enumRoom) {
            roomId = enumRoom;
            roomSource = 'enum';
            break;
        }
    }
    if (!roomId) {
        const hint = hue.hints.get(id) || hue.hints.get(parentId(id));
        if (hint) {
            roomId = rooms.ensure(hint, 'adapter');
            roomSource = 'adapter';
        }
    }
    if (!roomId) {
        const guess = guessRoom([name, parentName, id], [...new Set([...rooms.names(), ...DEFAULT_ROOM_NAMES])]);
        if (guess) {
            roomId = rooms.ensure(guess.name, 'name');
            roomSource = 'name';
        }
    }
    if (roomId) {
        const roomName = rooms.rooms.get(roomId)!.name;
        if (hue.roomGroups.has(id) && LIGHT_TYPES.has(control.type)) {
            // Hue-Raumgruppe → "Alle Lichter"
            name = t('All lights');
        } else if (normalize(name) !== normalize(roomName)) {
            name = stripRoomFromName(name, roomName);
        } else if (LIGHT_TYPES.has(control.type)) {
            // Einzelne Lampe, die wie ihr Raum heißt (z. B. Hue-Lampe "Wohnzimmer") – Raumgruppen sind oben erledigt
            name = t('Light');
        } else if (ROOM_NAMED_TYPES[control.type]) {
            // Gerät heißt wie der Raum → Gerätetyp als Name
            name = t(ROOM_NAMED_TYPES[control.type]);
        }
    }

    // Kontaktsensor ohne Angabe, ob Fenster oder Tür (Tuya, Zigbee, deCONZ melden nur "offen"): anhand des Namens
    const isDoorName = /t(ü|ue)r|door|tor\b|pforte/i.test(`${name} ${parentName ?? ''}`);
    const type =
        control.type === Types.contact || control.type === Types.window
            ? isDoorName
                ? 'door'
                : 'window'
            : control.type;

    return {
        id: deviceId,
        name,
        type,
        roomId,
        roomSource,
        adapter: id.split('.')[0],
        states,
        ...(genericName ? { [GENERIC]: parentId(id) } : {}),
    };
}

/** Zusätzliche Farb-States einer Lampe: Name in SmartVis → Rolle bzw. State-Name im Kanal */
const COLOR_STATES: { name: string; match: (key: string, common: ioBroker.StateCommon) => boolean; write: boolean }[] =
    [
        { name: 'HUE', match: (_k, c) => c.role === 'level.color.hue' && c.type === 'number', write: true },
        {
            name: 'SATURATION',
            match: (_k, c) => c.role === 'level.color.saturation' && c.type === 'number',
            write: true,
        },
        { name: 'RGB', match: (_k, c) => c.role === 'level.color.rgb' && c.type === 'string', write: true },
        { name: 'COLORMODE', match: k => /^colou?r_?mode$/i.test(k), write: false },
    ];

/** Direkte Kinder je Objekt-ID (einmal je Objekt-Map aufgebaut) */
const childIndex = new WeakMap<ObjectMap, Map<string, string[]>>();

function childrenOf(objects: ObjectMap, parent: string): string[] {
    let index = childIndex.get(objects);
    if (!index) {
        index = new Map();
        for (const id of Object.keys(objects)) {
            const p = id.substring(0, id.lastIndexOf('.'));
            const list = index.get(p);
            if (list) {
                list.push(id);
            } else {
                index.set(p, [id]);
            }
        }
        childIndex.set(objects, index);
    }
    return index.get(parent) ?? [];
}

function colorStates(channelId: string, objects: ObjectMap, existing: SvStateRef[]): SvStateRef[] {
    const prefix = `${channelId}.`;
    const have = new Set(existing.map(s => s.id));
    const children = childrenOf(objects, channelId);
    const result: SvStateRef[] = [];
    for (const def of COLOR_STATES) {
        if (existing.some(s => s.name === def.name)) {
            continue;
        }
        const id = children.find(k => {
            if (have.has(k)) {
                return false;
            }
            const obj = objects[k];
            const common = obj?.common as ioBroker.StateCommon | undefined;
            return obj?.type === 'state' && !!common && def.match(k.slice(prefix.length), common);
        });
        if (!id) {
            continue;
        }
        const common = objects[id].common as ioBroker.StateCommon;
        if (def.write && common.write !== true) {
            continue;
        }
        result.push({
            name: def.name,
            id,
            type: common.type,
            role: common.role,
            unit: common.unit,
            min: common.min,
            max: common.max,
            write: common.write === true,
        });
    }
    return result;
}

/**
 * Geräte mit mehreren Ausgängen (z. B. 4-fach-Rollladenaktor) und nicht umbenannten Kanälen
 * erhalten statt "Rollladenaktor" den Gerätetyp als Namen, bei Bedarf je Raum durchnummeriert.
 */
function renameGenericChannels(devices: SvDevice[]): void {
    // Anzahl unterschiedlicher Kanäle je Gerät (mehrere Treffer in einem Kanal zählen einmal)
    const channelsPerParent = new Map<string, Set<string>>();
    for (const d of devices) {
        const parent = (d as unknown as Record<string, string>)[GENERIC];
        if (parent) {
            const set = channelsPerParent.get(parent) || new Set<string>();
            set.add(d.id.split('#')[0]);
            channelsPerParent.set(parent, set);
        }
    }
    const used = new Map<string, number>();
    for (const d of devices) {
        const record = d as unknown as Record<string, string>;
        const parent = record[GENERIC];
        delete record[GENERIC];
        const base = TYPE_NAMES[d.type] && t(TYPE_NAMES[d.type]);
        if (!parent || !base || (channelsPerParent.get(parent)?.size || 0) < 2) {
            continue;
        }
        const key = `${d.roomId}|${base}`;
        const n = (used.get(key) || 0) + 1;
        used.set(key, n);
        d.name = n === 1 ? base : `${base} ${n}`;
    }
}
