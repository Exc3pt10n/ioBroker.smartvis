import { t } from '../../shared/i18n';
import type { SvEnergyPeriod, SvEnergySystem, SvEnergyTotals } from '../../shared/protocol';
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
    /** Zählerstände (Wh/kWh) für heute und gesamt */
    dayPv?: string;
    dayHome?: string;
    dayGridImport?: string;
    dayGridExport?: string;
    dayBatteryCharge?: string;
    dayBatteryDischarge?: string;
    totalPv?: string;
    totalHome?: string;
    totalGridImport?: string;
    totalGridExport?: string;
    totalBatteryCharge?: string;
    totalBatteryDischarge?: string;
}

type CounterKey = 'pv' | 'home' | 'gridImport' | 'gridExport' | 'batteryCharge' | 'batteryDischarge';

/** Zählerarten mit ihrer Bezeichnung (übersetzt wird in ref) */
const COUNTERS: { key: CounterKey; name: string }[] = [
    { key: 'pv', name: 'PV' },
    { key: 'home', name: 'House' },
    { key: 'gridImport', name: 'Grid import' },
    { key: 'gridExport', name: 'Grid export' },
    { key: 'batteryCharge', name: 'Charging' },
    { key: 'batteryDischarge', name: 'Discharging' },
];

function clean(id: unknown): string {
    return typeof id === 'string' ? id.trim() : '';
}

/** Zählerstände eines Zeitraums aus den Einstellungen; nicht gesetzte oder fehlende States entfallen */
function totalsOf(objects: ObjectMap, cfg: ManualEnergySettings, period: 'day' | 'total'): SvEnergyTotals {
    const totals: SvEnergyTotals = {};
    for (const { key, name } of COUNTERS) {
        const cap = `${key[0].toUpperCase()}${key.slice(1)}`;
        const field = (period === 'day' ? `day${cap}` : `total${cap}`) as keyof ManualEnergySettings;
        const state = ref(objects, clean(cfg[field]), name);
        if (state) {
            totals[key] = state;
        }
    }
    return totals;
}

/**
 * Frei zugeordnete Energiequellen (Alternative zu den festen Adapter-Profilen): Der Nutzer trägt in den
 * Instanz-Einstellungen die State-IDs ein. Leere Felder oder nicht (mehr) vorhandene States entfallen;
 * ohne einen einzigen gültigen State gibt es kein System. Vorzeichenbehaftete Zähler (Bezug/Einspeisung in
 * einem Datenpunkt) werden bewusst nicht aufgeteilt – dafür gibt es je Richtung ein eigenes Feld.
 * Leistungen (W) und Zählerstände (Wh oder kWh) sind unabhängig; Zeiträume ohne Zählerwerte fallen weg.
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
    const day = totalsOf(objects, cfg, 'day');
    const total = totalsOf(objects, cfg, 'total');
    const hasDay = Object.keys(day).length > 0;
    const hasTotal = Object.keys(total).length > 0;
    if (!Object.values(flows).some(Boolean) && !soc && !hasDay && !hasTotal) {
        return null;
    }
    const periods: SvEnergyPeriod[] = [];
    if (hasDay) {
        periods.push({ key: 'day', group: 'day', label: t('Today'), totals: day });
    }
    if (hasTotal) {
        periods.push({ key: 'total', group: 'total', label: t('Total'), totals: total });
    }
    const name =
        typeof cfg.name === 'string' && cfg.name.trim() ? cfg.name.trim().slice(0, 40) : t('Manual energy system');
    return {
        id: 'manual.energy',
        name,
        adapter: 'manual',
        flows,
        ...(soc && { battery: { soc } }),
        ...(hasDay && { today: day }),
        ...(periods.length && { periods }),
    };
}
