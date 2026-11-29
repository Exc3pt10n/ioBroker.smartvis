import { useRef, useState } from 'react';
import { t } from '../../../src/shared/i18n';
import type { SvTileSize } from '../../../src/shared/protocol';
import { formatTileSize, TILE_MAX, tileCells } from '../../../src/shared/tileGrid';

/**
 * Größe einer Kachel wählen: mit festen Größen als Knopfreihe (Gerätekacheln), sonst als Raster 4 × 4 –
 * die gewählte Zelle ist die rechte untere Ecke der Kachel.
 */
export function SizePicker({
    value,
    onChange,
    sizes,
}: {
    value: SvTileSize;
    onChange: (size: SvTileSize) => void;
    /** Erlaubte Größen; ohne Angabe jede bis 4 × 4 */
    sizes?: SvTileSize[];
}): React.JSX.Element {
    const [hover, setHover] = useState<SvTileSize | undefined>();
    const grid = useRef<HTMLDivElement>(null);
    const label = (size: SvTileSize): string => {
        const { w, h } = tileCells(size);
        return t('{w} × {h}', { w, h });
    };
    if (sizes) {
        return (
            <div
                className="segmented"
                role="radiogroup"
                aria-label={t('Tile size')}
            >
                {sizes.map(size => (
                    <button
                        key={size}
                        type="button"
                        role="radio"
                        aria-checked={size === value}
                        className={size === value ? 'segmented--active' : ''}
                        onClick={() => onChange(size)}
                    >
                        {label(size)}
                    </button>
                ))}
            </div>
        );
    }
    const shown = tileCells(hover || value);
    const current = tileCells(value);
    // Wie eine Radiogruppe: nur die gewählte Größe ist per Tab erreichbar, die Pfeiltasten ändern sie
    const onKeyDown = (e: React.KeyboardEvent): void => {
        const step: Record<string, [number, number]> = {
            ArrowLeft: [-1, 0],
            ArrowRight: [1, 0],
            ArrowUp: [0, -1],
            ArrowDown: [0, 1],
        };
        const move = step[e.key];
        if (!move) {
            return;
        }
        e.preventDefault();
        const clamp = (n: number): number => Math.min(TILE_MAX, Math.max(1, n));
        const size = formatTileSize({ w: clamp(current.w + move[0]), h: clamp(current.h + move[1]) });
        onChange(size);
        grid.current?.querySelector<HTMLButtonElement>(`[data-size="${size}"]`)?.focus();
    };
    const cells: React.JSX.Element[] = [];
    for (let h = 1; h <= TILE_MAX; h++) {
        for (let w = 1; w <= TILE_MAX; w++) {
            const size = formatTileSize({ w, h });
            cells.push(
                <button
                    key={size}
                    type="button"
                    role="radio"
                    aria-checked={size === value}
                    aria-label={label(size)}
                    data-size={size}
                    tabIndex={size === value ? 0 : -1}
                    className={`sizepick__cell${w <= shown.w && h <= shown.h ? ' sizepick__cell--on' : ''}`}
                    onClick={() => onChange(size)}
                    onPointerEnter={() => setHover(size)}
                    onFocus={() => setHover(size)}
                />,
            );
        }
    }
    return (
        <div className="sizepick">
            <div
                ref={grid}
                className="sizepick__grid"
                role="radiogroup"
                aria-label={t('Tile size')}
                onKeyDown={onKeyDown}
                onPointerLeave={() => setHover(undefined)}
                onBlur={() => setHover(undefined)}
            >
                {cells}
            </div>
            <span
                className="sizepick__label"
                aria-live="polite"
            >
                {label(formatTileSize(shown))}
            </span>
        </div>
    );
}
