/**
 * Hilfen für Zeitreihen [ts, wert] (Verläufe). Gemeinsam für App und Tests.
 * Ein Wert gilt bis zum nächsten Punkt (Aufzeichnung "nur Änderungen").
 */
export type Point = [number, number];

/** Länge der Zeiträume in ms */
export const RANGE_MS: Record<string, number> = {
    '6h': 6 * 3600_000,
    '24h': 24 * 3600_000,
    '7d': 7 * 86_400_000,
};

/**
 * Auf den Zeitraum [start, end] zuschneiden: Punkte davor fallen weg, der letzte von ihnen
 * (gilt zu Beginn noch) wird auf den Anfang gesetzt.
 */
export function clipToRange(points: Point[], start: number, end: number): Point[] {
    const inside = points.filter(p => p[0] >= start && p[0] <= end);
    const before = points.filter(p => p[0] < start).pop();
    return before && (!inside.length || inside[0][0] > start) ? [[start, before[1]], ...inside] : inside;
}

/** Zeitgewichteter Mittelwert: jeder Wert zählt so lange, bis der nächste kommt (bis end) */
export function timeWeightedAverage(points: Point[], end?: number): number | undefined {
    if (!points.length) {
        return undefined;
    }
    const last = end ?? points[points.length - 1][0];
    const span = last - points[0][0];
    if (span <= 0) {
        return points.reduce((a, p) => a + p[1], 0) / points.length;
    }
    let sum = 0;
    for (let i = 0; i < points.length; i++) {
        const until = i + 1 < points.length ? points[i + 1][0] : last;
        sum += points[i][1] * Math.max(0, until - points[i][0]);
    }
    return sum / span;
}

/** Wert zum Zeitpunkt t: der letzte Punkt davor gilt weiter; vor dem ersten Punkt undefined */
export function valueAt(points: Point[], t: number): number | undefined {
    let value: number | undefined;
    for (const p of points) {
        if (p[0] > t) {
            break;
        }
        value = p[1];
    }
    return value;
}

/** Raster für das Ablesen im Diagramm (entspricht der Auflösung der Abfrage) */
export const READ_STEP_MS: Record<string, number> = {
    '6h': 5 * 60_000,
    '24h': 15 * 60_000,
    '7d': 3600_000,
};

/**
 * Teil eines vorzeichenbehafteten Verlaufs, wie `watts()` ihn live liest: `negate` den negativen Teil als positive
 * Werte (Entladen aus der Batterieleistung), sonst mit `split` den positiven Teil (Laden aus demselben State).
 */
export function signedPart(points: Point[], negate: boolean, split: boolean): Point[] {
    if (negate) {
        return points.map(([ts, v]) => [ts, Math.max(0, -v)]);
    }
    return split ? points.map(([ts, v]) => [ts, Math.max(0, v)]) : points;
}
