import type { AdapterRules } from './types';

/**
 * ESPHome: eigene Sensoren haben oft die generische Rolle "state"; der type-detector erkennt daran nichts.
 * CO₂-Messwerte in ppm (z. B. MH-Z19B/MH-Z19E) bekommen deshalb die Rolle value.co2, damit sie als
 * eigenständiger CO₂-Sensor erscheinen (siehe co2Control in discovery.ts).
 */
const CO2 = /co2/i;
const PPM = /^ppm$/i;

export const esphomeRules: AdapterRules = {
    state: (id, common, ctx) => {
        if (common.role !== 'state' || common.type !== 'number' || !PPM.test(String(common.unit || ''))) {
            return undefined;
        }
        const key = id.split('.').pop() || '';
        const name = ctx.name(ctx.objects[id]) || '';
        return CO2.test(`${key} ${name}`) ? { role: 'value.co2' } : undefined;
    },
};
