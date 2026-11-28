import { t } from '../../shared/i18n';
import type { SvEnergySystem } from '../../shared/protocol';
import { ref, type AdapterProfile } from './types';

/**
 * Victron GX device (Cerbo GX, Venus OS) via the adapter victron-cerbo: the objects mirror the D-Bus tree of the
 * GX device, the summary values of the system are under `system.0`.
 *
 * Only DC systems (boats, vans, cabins): PV through solar chargers, shore power through a DC charger, a battery
 * and the consumers on the DC bus. `Dc/System/Power` is computed by the GX device as sources minus battery and
 * includes a VE.Direct inverter, which reports no DC power of its own, so it is the whole consumption.
 * With a VE.Bus Multi (grid and AC loads on the AC side) the flows would be different and incomplete, so such a
 * system is not shown.
 *
 * `Dc/Battery/Power` is signed (+ charging, − discharging): charging and discharging are the two parts of the
 * same state. The GX device creates every path, also those it has no value for (null), so the objects alone do
 * not tell whether a part exists.
 */
export const victronCerboProfile: AdapterProfile = {
    adapter: 'victron-cerbo',
    // The instance has many more states (tanks, temperatures, relays) that stay generic tiles
    claimsInstance: false,
    detect(instance, objects) {
        const id = (s: string): string => `${instance}.system.0.${s}`;
        const battery = ref(objects, id('Dc.Battery.Power'), 'Charging');
        if (!battery) {
            return null;
        }
        // A VE.Bus Multi or an inverter/charger with AC input
        const acSide = Object.keys(objects).some(
            key => key.startsWith(`${instance}.vebus.`) || key.startsWith(`${instance}.multi.`),
        );
        if (acSide) {
            return null;
        }
        const energy: SvEnergySystem = {
            id: instance,
            name: t('Victron system'),
            adapter: 'victron-cerbo',
            // Through the DC charger from the shore connection, not the public grid of a house
            gridName: t('Shore power'),
            flows: {
                pv: ref(objects, id('Dc.Pv.Power'), 'PV'),
                home: ref(objects, id('Dc.System.Power'), 'Consumption'),
                gridImport: ref(objects, id('Dc.Charger.Power'), 'Shore power'),
                batteryCharge: battery,
                batteryDischarge: { ...battery, name: t('Discharging'), negate: true },
            },
            battery: {
                soc: ref(objects, id('Dc.Battery.Soc'), 'State of charge'),
                remaining: ref(objects, id('Dc.Battery.TimeToGo'), 'Remaining time'),
            },
            connected: ref(objects, `${instance}.info.connection`, 'Connected'),
        };
        return { energy };
    },
};
