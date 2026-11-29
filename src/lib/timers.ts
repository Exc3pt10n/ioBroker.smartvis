/**
 * Timer-Funktionen von außen: im Adapter die von ioBroker (adapter.setTimeout/clearTimeout), damit beim Beenden der
 * Instanz keine Timer weiterlaufen; in Demo und Tests die von Node.
 */
export interface Timers {
    setTimeout: (callback: () => void, ms: number) => ioBroker.Timeout | undefined;
    clearTimeout: (timer: ioBroker.Timeout | undefined) => void;
}

/** Timer von Node (Demo, Tests) */
export const nodeTimers: Timers = {
    setTimeout: (callback, ms) => globalThis.setTimeout(callback, ms) as unknown as ioBroker.Timeout,
    clearTimeout: timer => globalThis.clearTimeout(timer as unknown as NodeJS.Timeout),
};

/** Verzögerung der Neu-Erkennung: 1–3600 s, sonst 10 s (die Einstellung wird nicht nur in der Oberfläche geprüft) */
export function rediscoverDelayMs(seconds: unknown): number {
    const value = Number(seconds);
    if (!Number.isFinite(value) || value <= 0) {
        return 10_000;
    }
    return Math.round(Math.min(Math.max(value, 1), 3600) * 1000);
}

/**
 * Längste Wartezeit einer Neu-Erkennung: Ändern sich Objekte ständig (z. B. alle paar Sekunden), würde eine reine
 * Entprellung die Erkennung immer weiter verschieben und nie ausführen.
 */
export const REDISCOVER_MAX_WAIT_MS = 5 * 60_000;

/**
 * Entprellung mit Höchstwartezeit: Jeder Aufruf von {@link trigger} verschiebt die Aktion um `delay`, sie läuft aber
 * spätestens `maxWait` (mindestens `delay`) nach dem ersten Aufruf, für den sie noch nicht gelaufen ist.
 */
export class Debounce {
    private timer?: ioBroker.Timeout;
    private first?: number;

    constructor(
        private readonly timers: Timers,
        private readonly action: () => void,
        private readonly now: () => number = Date.now,
    ) {}

    trigger(delay: number, maxWait: number): void {
        const now = this.now();
        this.first ??= now;
        const deadline = this.first + Math.max(maxWait, delay);
        const wait = Math.max(0, Math.min(delay, deadline - now));
        if (this.timer) {
            this.timers.clearTimeout(this.timer);
        }
        this.timer = this.timers.setTimeout(() => {
            this.timer = undefined;
            this.first = undefined;
            this.action();
        }, wait);
    }
}
