import { locale, t } from '../../src/shared/i18n';
import { remainingText } from '../../src/shared/duration';
import type { SvEnergySystem, SvStateRef, SvStateValue, SvWallbox, SvWallboxStatus } from '../../src/shared/protocol';

type States = Record<string, SvStateValue | null>;

/**
 * Leistung in Watt, unabhängig davon, ob der State W oder kW liefert. Negative Werte → 0; `negate` liest den
 * negativen Teil eines vorzeichenbehafteten Werts (Entladen aus der Batterieleistung).
 */
export function watts(ref: SvStateRef | undefined, states: States): number | undefined {
    if (!ref) {
        return undefined;
    }
    const raw = Number(states[ref.id]?.val);
    if (!Number.isFinite(raw)) {
        return undefined;
    }
    const unit = (ref.unit || 'W').trim().toLowerCase();
    // Achtung: "mW" (Milliwatt, z. B. Keba) ≠ "MW" (Megawatt) – daher Groß-/Kleinschreibung prüfen
    const rawUnit = (ref.unit || 'W').trim();
    const factor = rawUnit === 'mW' ? 0.001 : rawUnit === 'MW' ? 1_000_000 : unit === 'kw' ? 1000 : 1;
    return Math.max(0, (ref.negate ? -raw : raw) * factor);
}

export function formatPower(w: number | undefined): string {
    if (w === undefined) {
        return '–';
    }
    if (w >= 1000) {
        return `${(w / 1000).toLocaleString(locale(), { maximumFractionDigits: 2, minimumFractionDigits: 1 })} kW`;
    }
    return `${Math.round(w)} W`;
}

export function num(ref: SvStateRef | undefined, states: States): number | undefined {
    if (!ref) {
        return undefined;
    }
    const v = Number(states[ref.id]?.val);
    return Number.isFinite(v) ? v : undefined;
}

/** Dauer in Minuten (Restlaufzeit): Sekunden (Victron) und Stunden umgerechnet, sonst Minuten */
export function minutes(ref: SvStateRef | undefined, states: States): number | undefined {
    const v = num(ref, states);
    if (v === undefined || !ref) {
        return undefined;
    }
    const unit = (ref.unit || '').trim().toLowerCase();
    return unit === 's' || unit === 'sec' ? v / 60 : unit === 'h' ? v * 60 : v;
}

/** Energie in kWh (Wh/kWh-State) */
export function kwh(ref: SvStateRef | undefined, states: States): number | undefined {
    const v = num(ref, states);
    if (v === undefined || !ref) {
        return undefined;
    }
    return (ref.unit || '').trim().toLowerCase() === 'wh' ? v / 1000 : v;
}

/** Netzspannung für Schätzungen (wie der kecontact-Adapter) */
const VOLTAGE = 230;

export interface WallboxSnapshot {
    /** Ladeleistung in W (gemessen oder geschätzt) */
    power?: number;
    /** true, wenn die Leistung aus Strom × Spannung × Phasen geschätzt wurde */
    estimated: boolean;
    status?: SvWallboxStatus;
    plugged: boolean;
    /** Eingestellter Ladestrom (Limit) in A */
    limitA?: number;
    /** Hardware-Maximum in A */
    maxA?: number;
    phases: number;
    /** Leistung, die das Limit erlaubt, in W */
    limitW?: number;
    /** PV-Überschuss in W (negativ = kein Überschuss) */
    surplusW?: number;
    pvAutomatic?: boolean;
    paused?: boolean;
    online: boolean;
}

/** Strom in A, unabhängig davon, ob der State mA oder A liefert */
function amps(ref: SvStateRef | undefined, states: States): number | undefined {
    const v = num(ref, states);
    if (v === undefined || !ref) {
        return undefined;
    }
    return (ref.unit || '').trim() === 'mA' ? v / 1000 : v;
}

export function wallboxSnapshot(wb: SvWallbox, states: States): WallboxSnapshot {
    const statusVal = wb.status ? states[wb.status.id]?.val : undefined;
    const plugVal = num(wb.plug, states);
    const status = statusVal !== undefined && statusVal !== null ? wb.statusMap?.[String(statusVal)] : undefined;
    const limitA = amps(wb.current, states);
    // Gemessene Phasen, sonst eingestellte (Wallbox ohne Zähler), sonst 1
    const measuredPhases = num(wb.phases, states);
    const phases = measuredPhases && measuredPhases > 0 ? measuredPhases : num(wb.configuredPhases, states) || 1;
    const measured = watts(wb.power, states);
    // Ohne Energiezähler (z. B. KEBA Deutschland-Edition) meldet die Box 0 W – dann wie der kecontact-Adapter schätzen
    const estimate = status === 'charging' && !measured && limitA ? limitA * VOLTAGE * phases : undefined;
    return {
        power: estimate ?? measured,
        estimated: estimate !== undefined,
        status,
        plugged: plugVal !== undefined && (wb.vehiclePluggedValues || []).includes(plugVal),
        limitA,
        maxA: amps(wb.currentMax, states),
        phases,
        limitW: limitA !== undefined ? limitA * VOLTAGE * phases : undefined,
        surplusW: num(wb.surplus, states),
        pvAutomatic: wb.pvAutomatic ? states[wb.pvAutomatic.id]?.val === true : undefined,
        paused: wb.pause ? states[wb.pause.id]?.val === true : undefined,
        online: !wb.connected || states[wb.connected.id]?.val !== false,
    };
}

export function wallboxLabel(s: WallboxSnapshot): string {
    if (!s.online) {
        return t('No connection');
    }
    switch (s.status) {
        case 'charging':
            return t('Is charging');
        case 'error':
            return t('Fault');
        case 'interrupted':
            return t('Interrupted');
        case 'starting':
            return t('Starting');
        default:
            if (s.paused) {
                return t('Paused');
            }
            return s.plugged ? t('Vehicle connected') : t('No vehicle');
    }
}

export interface FlowSnapshot {
    /** Ladeleistung Auto (Wallbox) */
    car?: number;
    /** Ladeleistung ist geschätzt (Wallbox ohne Energiezähler) */
    carEstimated?: boolean;
    pv?: number;
    home?: number;
    gridImport?: number;
    gridExport?: number;
    batteryCharge?: number;
    batteryDischarge?: number;
    soc?: number;
    /** Aufteilung der PV-Leistung (z. B. Q.HOME / weitere Erzeuger) */
    pvParts?: { label: string; w?: number }[];
    /** Name des Netz-Knotens, wenn es nicht das öffentliche Netz ist (Landstrom) */
    gridName?: string;
}

/**
 * Momentaufnahme der Flüsse. Ist eine Wallbox vorhanden, wird ihre Leistung aus dem
 * Hausverbrauch herausgerechnet: Der Speicher misst am Netzanschluss, sein Verbrauchswert
 * enthält also auch das Laden des Autos.
 */
export function snapshot(system: SvEnergySystem, states: States, wallboxes: SvWallbox[] = []): FlowSnapshot {
    const f = system.flows;
    const carValues = wallboxes.map(w => wallboxSnapshot(w, states).power).filter((v): v is number => v !== undefined);
    const car = carValues.length ? carValues.reduce((a, b) => a + b, 0) : undefined;
    const home = watts(f.home, states);
    return {
        car,
        carEstimated: wallboxes.some(w => wallboxSnapshot(w, states).estimated),
        pv: watts(f.pv, states),
        home: home !== undefined && car !== undefined ? Math.max(0, home - car) : home,
        gridImport: watts(f.gridImport, states),
        gridExport: watts(f.gridExport, states),
        batteryCharge: watts(f.batteryCharge, states),
        batteryDischarge: watts(f.batteryDischarge, states),
        soc: num(system.battery?.soc, states),
        pvParts: system.pvParts?.map(p => ({ label: p.name, w: watts(p, states) })),
        gridName: system.gridName,
    };
}

/** Ab dieser Leistung gilt ein Fluss für die Statusmeldung als vorhanden (darunter: Messrauschen) */
const STATUS_MIN_W = 50;

/**
 * Deckt Solar den Verbrauch? Nur wenn der Verbrauch höchstens um 5 % (mindestens 10 W) darüber liegt –
 * sonst fehlt der Rest aus Netz oder Batterie und die Meldung würde der Autarkie widersprechen.
 */
function solarCovers(pv: number, consumption: number): boolean {
    if (consumption < STATUS_MIN_W) {
        return true;
    }
    return pv + Math.max(10, consumption * 0.05) >= consumption;
}

/** Kurzfassung der Lage: Überschuss, Bezug oder ausgeglichen – mit Autarkie jetzt und Batterie */
export function flowSummary(
    flow: FlowSnapshot,
    remainingMin?: number,
): { tone: 'surplus' | 'import' | 'neutral'; text: string; details: string[] } {
    const gi = flow.gridImport ?? 0;
    const ge = flow.gridExport ?? 0;
    const pv = flow.pv ?? 0;
    const charge = flow.batteryCharge ?? 0;
    const discharge = flow.batteryDischarge ?? 0;
    const consumption = (flow.home ?? 0) + (flow.car ?? 0);
    let tone: 'surplus' | 'import' | 'neutral' = 'neutral';
    let text: string;
    if (gi >= STATUS_MIN_W) {
        tone = 'import';
        // Solar liefert mit, der Rest kommt aus dem Netz
        text =
            pv >= STATUS_MIN_W
                ? `☀️ ${t('Solar and grid supply the house')}`
                : `⚡ ${t('Grid import {power}', { power: formatPower(gi) })}`;
    } else if (ge >= STATUS_MIN_W) {
        tone = 'surplus';
        text = `☀️ ${t('Surplus {power} is fed into the grid', { power: formatPower(ge) })}`;
    } else if (charge >= STATUS_MIN_W && pv >= STATUS_MIN_W) {
        tone = 'surplus';
        text = `☀️ ${t('Surplus charges the battery')}`;
    } else if (pv >= STATUS_MIN_W) {
        if (solarCovers(pv, consumption)) {
            text = `☀️ ${t('Solar power covers the consumption')}`;
        } else if (gi >= 20) {
            // Netzbezug unter der Meldungsschwelle, aber messbar: Solar und Netz teilen sich den Verbrauch
            tone = 'import';
            text = `☀️ ${t('Solar and grid supply the house')}`;
        } else if (discharge >= 20) {
            text = `☀️ ${t('Solar and battery supply the house')}`;
        } else {
            text = `☀️ ${t('Solar power covers the consumption')}`;
        }
    } else if (discharge >= STATUS_MIN_W) {
        text = `🔋 ${t('Battery supplies the house')}`;
    } else {
        text = `⚖️ ${t('Balanced')}`;
    }
    const details: string[] = [];
    if (consumption >= 20) {
        details.push(
            t('Self-sufficiency now {percent} %', {
                percent: Math.round((1 - Math.min(gi, consumption) / consumption) * 100),
            }),
        );
    }
    if (charge >= 20 || discharge >= 20) {
        const charging = charge >= discharge;
        const remaining = remainingMin && remainingMin > 0 ? remainingText(charging, remainingMin) : undefined;
        const time = remaining ? ` · ${remaining}` : '';
        details.push(`🔋 ${charging ? t('charging') : t('discharging')}${time}`);
    }
    return { tone, text, details };
}

/** Gibt es Zählerdaten (Zeiträume oder Tageswerte)? Ohne sie entfällt der Bereich „Energy counters“ ganz */
export function hasEnergyTotals(system: SvEnergySystem): boolean {
    return (system.periods?.length ?? 0) > 0 || !!system.today;
}
