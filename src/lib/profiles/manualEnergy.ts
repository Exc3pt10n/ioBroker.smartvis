import { t } from '../../shared/i18n';
import type { SvEnergySystem } from '../../shared/protocol';
import { ref, type ObjectMap } from './types';

/** State-IDs der manuell in den Instanz-Einstellungen zugeordneten Energiequellen */
export interface ManualEnergySettings {
    name?: string;
    pv?: string;
    gridImport?: string;
    gridExport?: string;
    batteryCharge?: string;
    batteryDischarge?: string;
    soc?: string;
    home?: string;
}

function clean(id: unknown): string {
    return typeof id === 'string' ? id.trim() : '';
}

/**
 * Frei zugeordnete Energiequellen (Alternative zu den festen Adapter-Profilen): Der Nutzer trägt in den
 * Instanz-Einstellungen die State-IDs ein. Leere Felder oder nicht (mehr) vorhandene States entfallen;
 * ohne einen einzigen gültigen State gibt es kein System. Vorzeichenbehaftete Zähler (Bezug/Einspeisung in
 * einem Datenpunkt) werden bewusst nicht aufgeteilt – dafür gibt es je Richtung ein eigenes Feld.
 */
export function manualEnergySystem(objects: ObjectMap, cfg: ManualEnergySettings | undefined): SvEnergySystem | null {
    if (!cfg) {
        return null;
    }
    const flows = {
        pv: ref(objects, clean(cfg.pv), 'PV'),
        home: ref(objects, clean(cfg.home), 'Consumption'),
        gridImport: ref(objects, clean(cfg.gridImport), 'Grid import'),
        gridExport: ref(objects, clean(cfg.gridExport), 'Grid export'),
        batteryCharge: ref(objects, clean(cfg.batteryCharge), 'Charging'),
        batteryDischarge: ref(objects, clean(cfg.batteryDischarge), 'Discharging'),
    };
    const soc = ref(objects, clean(cfg.soc), 'State of charge');
    if (!Object.values(flows).some(Boolean) && !soc) {
        return null;
    }
    const name =
        typeof cfg.name === 'string' && cfg.name.trim() ? cfg.name.trim().slice(0, 40) : t('Manual energy system');
    return {
        id: 'manual.energy',
        name,
        adapter: 'manual',
        flows,
        ...(soc && { battery: { soc } }),
    };
}
