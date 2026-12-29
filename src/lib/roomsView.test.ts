import { expect } from 'chai';
import type { SvDevice, SvStateRef, SvStateValue } from '../shared/protocol';
import { climateSources, roomStatus } from '../../src-www/src/rooms';

const ref = (id: string, name: string, role: string, extra: Partial<SvStateRef> = {}): SvStateRef => ({
    id,
    name,
    role,
    type: 'number',
    write: false,
    ...extra,
});

const device = (id: string, name: string, type: string, states: SvStateRef[]): SvDevice => ({
    id,
    name,
    type,
    roomId: 'enum.rooms.bedroom',
    roomSource: 'enum',
    adapter: 'test',
    states,
});

const thermostat = device('hm.0.THERMO.1', 'Heizkörperthermostat', 'thermostat', [
    ref('hm.0.THERMO.1.ACTUAL_TEMPERATURE', 'ACTUAL', 'value.temperature', { unit: '°C' }),
]);
const sensor = device('zigbee.0.KLIMASENSOR', 'Raumklimasensor', 'humidity', [
    ref('zigbee.0.KLIMASENSOR.temperature', 'TEMPERATURE', 'value.temperature', { unit: '°C' }),
    ref('zigbee.0.KLIMASENSOR.humidity', 'HUMIDITY', 'value.humidity', { unit: '%' }),
]);
const co2Sensor = device('zigbee.0.CO2', 'CO2 Schlafzimmer', 'airQuality', [
    ref('zigbee.0.CO2.co2', 'CO2', 'value.co2', { unit: 'ppm' }),
]);
const states: Record<string, SvStateValue | null> = {
    'hm.0.THERMO.1.ACTUAL_TEMPERATURE': { val: 16.6, ack: true, ts: 1 },
    'zigbee.0.KLIMASENSOR.temperature': { val: 17.8, ack: true, ts: 2 },
    'zigbee.0.KLIMASENSOR.humidity': { val: 64.75, ack: true, ts: 3 },
    'zigbee.0.CO2.co2': { val: 812, ack: true, ts: 4 },
};

describe('Raumübersicht: Klimawerte', () => {
    it('nimmt ohne Angabe zuerst das Thermostat', () => {
        const status = roomStatus([thermostat, sensor], states);
        expect(status.temperature).to.equal(16.6);
        expect(status.humidity).to.equal(64.75);
    });

    it('bevorzugt die gewählte Quelle für Temperatur und Luftfeuchtigkeit', () => {
        const status = roomStatus([thermostat, sensor], states, undefined, {
            temperatureState: 'zigbee.0.KLIMASENSOR.temperature',
        });
        expect(status.temperature).to.equal(17.8);
        expect(status.humidity).to.equal(64.75);
        const own = roomStatus([thermostat, sensor], states, undefined, {
            temperatureState: 'hm.0.THERMO.1.ACTUAL_TEMPERATURE',
            humidityState: 'zigbee.0.KLIMASENSOR.humidity',
        });
        expect(own.temperature).to.equal(16.6);
        expect(own.humidity).to.equal(64.75);
    });

    it('fällt auf die Automatik zurück, wenn die gewählte Quelle keinen Wert liefert', () => {
        const status = roomStatus([thermostat, sensor], states, undefined, {
            temperatureState: 'zigbee.0.KLIMASENSOR.temperature',
            humidityState: 'fehlt.0.humidity',
        });
        expect(status.temperature).to.equal(17.8);
        expect(status.humidity).to.equal(64.75);
        delete states['zigbee.0.KLIMASENSOR.temperature'];
        const fallback = roomStatus([thermostat, sensor], states, undefined, {
            temperatureState: 'zigbee.0.KLIMASENSOR.temperature',
            humidityState: 'fehlt.0.humidity',
        });
        expect(fallback.temperature).to.equal(16.6);
        expect(fallback.humidity).to.equal(64.75);
        states['zigbee.0.KLIMASENSOR.temperature'] = { val: 17.8, ack: true, ts: 2 };
    });

    it('zeigt CO₂ (ppm) automatisch aus value.co2 und nutzt die gewählte Quelle', () => {
        const auto = roomStatus([thermostat, sensor, co2Sensor], states);
        expect(auto.co2).to.equal(812);
        // Raum ohne CO₂-Sensor bleibt ohne Wert
        expect(roomStatus([thermostat, sensor], states).co2).to.equal(undefined);

        // Gewählte Quelle hat Vorrang; liefert sie keinen Wert, greift die Automatik
        const statesWithSecond: Record<string, SvStateValue | null> = {
            ...states,
            'zigbee.0.CO2.second': { val: 640, ack: true, ts: 5 },
        };
        const chosen = roomStatus([thermostat, sensor, co2Sensor], statesWithSecond, undefined, {
            co2State: 'zigbee.0.CO2.second',
        });
        expect(chosen.co2).to.equal(640);
        const fallback = roomStatus([thermostat, sensor, co2Sensor], states, undefined, {
            co2State: 'fehlt.0.co2',
        });
        expect(fallback.co2).to.equal(812);
    });

    it('bietet die lesbaren Werte der Raumgeräte als Quellen an', () => {
        const sources = climateSources([thermostat, sensor]);
        expect(sources.temperature.map(o => o.id)).to.deep.equal([
            'hm.0.THERMO.1.ACTUAL_TEMPERATURE',
            'zigbee.0.KLIMASENSOR.temperature',
        ]);
        expect(sources.temperature[1].label).to.equal('Raumklimasensor (°C)');
        expect(sources.humidity.map(o => o.id)).to.deep.equal(['zigbee.0.KLIMASENSOR.humidity']);
        // CO₂-Quellen nur aus value.co2, mit Einheit in der Beschriftung
        const co2 = climateSources([thermostat, sensor, co2Sensor]).co2;
        expect(co2).to.deep.equal([{ id: 'zigbee.0.CO2.co2', label: 'CO2 Schlafzimmer (ppm)' }]);
    });
});
