import { expect } from 'chai';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
    formatTileSize,
    gridColumns,
    gridRowCount,
    nearestTileSize,
    packTiles,
    parseTileSize,
    tileCells,
    type TilePlacement,
} from './tileGrid';

interface Vectors {
    columns: { viewportWidth: number; gridWidth: number; columns: number }[];
    pack: { name: string; columns: number; sizes: string[]; placements: TilePlacement[] }[];
    nearestSize: { width: number; height: number; size: string }[];
}

const vectors = JSON.parse(readFileSync(join(__dirname, 'tileGrid.vectors.json'), 'utf8')) as Vectors;

describe('tileGrid', () => {
    it('reads and writes sizes', () => {
        expect(parseTileSize('2x1')).to.deep.equal({ w: 2, h: 1 });
        expect(parseTileSize('4x4')).to.deep.equal({ w: 4, h: 4 });
        for (const bad of ['5x1', '0x1', '1x0', '2x', 'x1', '2X1', ' 2x1', 2, null, undefined]) {
            expect(parseTileSize(bad), String(bad)).to.equal(undefined);
        }
        expect(tileCells(undefined)).to.deep.equal({ w: 1, h: 1 });
        expect(formatTileSize({ w: 3, h: 2 })).to.equal('3x2');
    });

    describe('columns (shared vectors)', () => {
        for (const v of vectors.columns) {
            it(`${v.viewportWidth} px window, ${v.gridWidth} px grid → ${v.columns}`, () => {
                expect(gridColumns(v.viewportWidth, v.gridWidth)).to.equal(v.columns);
            });
        }
    });

    describe('packing (shared vectors)', () => {
        for (const v of vectors.pack) {
            it(v.name, () => {
                const placements = packTiles(
                    v.sizes.map(s => tileCells(s)),
                    v.columns,
                );
                expect(placements).to.deep.equal(v.placements);
                // Keine Überlappung, nichts außerhalb der Spalten
                const cells = new Set<string>();
                for (const p of placements) {
                    expect(p.x + p.w).to.be.at.most(v.columns);
                    for (let y = p.y; y < p.y + p.h; y++) {
                        for (let x = p.x; x < p.x + p.w; x++) {
                            expect(cells.has(`${x},${y}`)).to.equal(false);
                            cells.add(`${x},${y}`);
                        }
                    }
                }
            });
        }
    });

    describe('nearest size (shared vectors)', () => {
        for (const v of vectors.nearestSize) {
            it(`${v.width}×${v.height} px → ${v.size}`, () => {
                expect(formatTileSize(nearestTileSize(v.width, v.height))).to.equal(v.size);
            });
        }
    });

    it('counts the rows', () => {
        expect(gridRowCount([])).to.equal(0);
        expect(gridRowCount(packTiles([{ w: 1, h: 3 }], 2))).to.equal(3);
    });
});
