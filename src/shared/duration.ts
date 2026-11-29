import { t, tn } from './i18n';

/**
 * Victron meldet als Restlaufzeit höchstens 864 000 s (240 h = 10 Tage): Hält die Batterie länger, steht dort
 * dieser Wert und keine echte Schätzung (als Gleitkommazahl mit 32 Bit oft 863 999,9375 s).
 */
export const REMAINING_LIMIT_MIN = 14_400;

/** Dauer in der Sprache der Oberfläche: "45 min", "3 h 5 min" */
export function formatDuration(min: number): string {
    const m = Math.max(0, Math.round(min));
    if (m < 60) {
        return t('{n} min', { n: m });
    }
    return `${t('{n} h', { n: Math.floor(m / 60) })} ${t('{n} min', { n: m % 60 })}`;
}

/** Restlaufzeit an der Grenze von Victron: keine Schätzung, die Batterie hält länger */
export function beyondRemainingLimit(min: number): boolean {
    return Math.round(min) >= REMAINING_LIMIT_MIN;
}

/** Restlaufzeit einer Batterie: ab einem Tag ganze Stunden ("52 Std." passt auch nach "in ca."), sonst mit Minuten */
export function formatRemaining(min: number): string {
    if (min >= 1440) {
        return t('{n} h', { n: Math.round(min / 60) });
    }
    return formatDuration(min);
}

/** "leer in ca. 3 Std. 5 Min.", an der Grenze "reicht für mehr als 10 Tage" (beim Laden dann nichts) */
export function remainingText(charging: boolean, min: number): string | undefined {
    if (beyondRemainingLimit(min)) {
        return charging ? undefined : t('lasts more than {time}', { time: tn(10, '{n} day', '{n} days') });
    }
    return t(charging ? 'full in about {time}' : 'empty in about {time}', { time: formatRemaining(min) });
}
