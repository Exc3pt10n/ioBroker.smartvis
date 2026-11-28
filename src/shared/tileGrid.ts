/**
 * Kachelraster: Größen, Spaltenzahl und Platzierung.
 *
 * Web-App und native Apps (Kotlin, Swift) ordnen Kacheln gleich an. Deshalb ist die Platzierung hier ein kleiner,
 * deterministischer Algorithmus ohne DOM; `tileGrid.vectors.json` enthält Testfälle, die jede Umsetzung erfüllen muss.
 *
 * - Eine Kachel belegt `w` Spalten und `h` Zeilen (je 1–4), gespeichert als Text "2x1".
 * - Die heutige Kachel ist 1x1. Spaltenzahl: unter 600 px Fensterbreite 2, sonst so viele Spalten von mindestens
 *   170 px, wie in das Raster passen (Abstand 12 px). Eine breitere Kachel wird auf die Spaltenzahl gekürzt.
 * - Platzierung „dicht“ (wie CSS `grid-auto-flow: row dense`): Jede Kachel kommt der Reihe nach an die erste freie
 *   Stelle, oben vor unten, links vor rechts; spätere kleine Kacheln füllen Lücken davor.
 */

/** Größte Breite und Höhe einer Kachel (in Rasterzellen) */
export const TILE_MAX = 4;
/** Mindestbreite einer Spalte ab Tablet-Breite (px) */
export const TILE_MIN_WIDTH = 170;
/** Mindesthöhe einer Zeile (px) – so hoch wie die heutige Kachel */
export const TILE_ROW_HEIGHT = 112;
/** Abstand zwischen Kacheln (px) */
export const TILE_GAP = 12;
/** Unterhalb dieser Fensterbreite (px) hat das Raster immer 2 Spalten */
export const PHONE_MAX_WIDTH = 600;

/** Größe in Rasterzellen */
export interface TileCells {
    w: number;
    h: number;
}

/** Position und Größe einer Kachel im Raster (Spalte x, Zeile y, ab 0) */
export interface TilePlacement extends TileCells {
    x: number;
    y: number;
}

const SIZE = /^([1-9])x([1-9])$/;

/** "2x1" → { w: 2, h: 1 }; ungültig → undefined */
export function parseTileSize(size: unknown): TileCells | undefined {
    const m = typeof size === 'string' ? SIZE.exec(size) : null;
    if (!m) {
        return undefined;
    }
    const w = Number(m[1]);
    const h = Number(m[2]);
    return w <= TILE_MAX && h <= TILE_MAX ? { w, h } : undefined;
}

export function isTileSize(size: unknown): size is `${number}x${number}` {
    return parseTileSize(size) !== undefined;
}

export function formatTileSize(cells: TileCells): `${number}x${number}` {
    return `${cells.w}x${cells.h}`;
}

/** Größe einer Kachel, ohne Angabe 1x1 */
export function tileCells(size: unknown): TileCells {
    return parseTileSize(size) || { w: 1, h: 1 };
}

/**
 * Spaltenzahl des Rasters
 *
 * @param viewportWidth Breite des Fensters (px, bei nativen Apps dp/pt des Bildschirms)
 * @param gridWidth Breite des Rasters selbst (px)
 */
export function gridColumns(viewportWidth: number, gridWidth: number): number {
    if (viewportWidth < PHONE_MAX_WIDTH) {
        return 2;
    }
    return Math.max(1, Math.floor((gridWidth + TILE_GAP) / (TILE_MIN_WIDTH + TILE_GAP)));
}

/**
 * Platziert Kacheln der Reihe nach an die jeweils erste freie Stelle (oben vor unten, links vor rechts)
 *
 * @param sizes Größen der Kacheln in ihrer Reihenfolge
 * @param columns Spaltenzahl (≥ 1); breitere Kacheln werden darauf gekürzt
 */
export function packTiles(sizes: TileCells[], columns: number): TilePlacement[] {
    const cols = Math.max(1, Math.floor(columns));
    // belegt[y][x]
    const used: boolean[][] = [];
    const free = (x: number, y: number, w: number, h: number): boolean => {
        for (let row = y; row < y + h; row++) {
            for (let col = x; col < x + w; col++) {
                if (used[row]?.[col]) {
                    return false;
                }
            }
        }
        return true;
    };
    return sizes.map(size => {
        const w = Math.min(cols, Math.max(1, Math.floor(size.w) || 1));
        const h = Math.max(1, Math.floor(size.h) || 1);
        for (let y = 0; ; y++) {
            for (let x = 0; x + w <= cols; x++) {
                if (free(x, y, w, h)) {
                    for (let row = y; row < y + h; row++) {
                        used[row] ||= [];
                        for (let col = x; col < x + w; col++) {
                            used[row][col] = true;
                        }
                    }
                    return { x, y, w, h };
                }
            }
        }
    });
}

/** Anzahl der belegten Zeilen */
export function gridRowCount(placements: TilePlacement[]): number {
    return placements.reduce((rows, p) => Math.max(rows, p.y + p.h), 0);
}

/**
 * Die Kachelgröße, die einer Wunschgröße in px am nächsten kommt (z. B. `size` aus dem Manifest einer Web-Component).
 * Breite und Höhe werden als Verhältnis verglichen: doppelt so breit zählt so weit daneben wie halb so breit.
 *
 * @param width gewünschte Breite (px)
 * @param height gewünschte Höhe (px)
 */
export function nearestTileSize(width: number | undefined, height: number | undefined): TileCells {
    if (!width || !height || width <= 0 || height <= 0) {
        return { w: 1, h: 1 };
    }
    let best: TileCells = { w: 1, h: 1 };
    let bestDistance = Infinity;
    for (let w = 1; w <= TILE_MAX; w++) {
        for (let h = 1; h <= TILE_MAX; h++) {
            const cellW = w * TILE_MIN_WIDTH + (w - 1) * TILE_GAP;
            const cellH = h * TILE_ROW_HEIGHT + (h - 1) * TILE_GAP;
            const distance = Math.abs(Math.log(width / cellW)) + Math.abs(Math.log(height / cellH));
            if (distance < bestDistance - 1e-9) {
                best = { w, h };
                bestDistance = distance;
            }
        }
    }
    return best;
}
