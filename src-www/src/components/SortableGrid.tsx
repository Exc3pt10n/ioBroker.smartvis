import { t } from '../../../src/shared/i18n';
import { createContext, useContext, useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { SvEdit } from '../../../src/shared/protocol';
import { gridColumns, packTiles, tileCells, type TileCells, type TilePlacement } from '../../../src/shared/tileGrid';
import { connection } from '../connection';

type OrderKind = Extract<SvEdit, { ids: string[] }>['kind'];

interface SortState {
    /** Gerade gezogenes Element */
    dragId?: string;
    /** Ziehen über den Griff starten */
    start: (id: string, event: React.PointerEvent) => void;
}

const SortContext = createContext<SortState | undefined>(undefined);

/** Belegte Zellen der Kachel im Kachelraster (auf die Spaltenzahl gekürzt); undefined außerhalb */
const TileCellContext = createContext<TileCells | undefined>(undefined);

export function useTileCell(): TileCells | undefined {
    return useContext(TileCellContext);
}

/** Spaltenzahl des Kachelrasters, gemessen an seiner Breite (siehe tileGrid.ts) */
function useGridColumns(ref: React.RefObject<HTMLDivElement | null>, enabled: boolean): number {
    const [columns, setColumns] = useState(() => gridColumns(window.innerWidth, window.innerWidth - 32));
    useLayoutEffect(() => {
        const el = ref.current;
        if (!enabled || !el) {
            return;
        }
        const update = (): void => setColumns(gridColumns(window.innerWidth, el.clientWidth));
        update();
        const observer = new ResizeObserver(update);
        observer.observe(el);
        return () => observer.disconnect();
    }, [ref, enabled]);
    return columns;
}

const cellStyle = (p: TilePlacement): React.CSSProperties => ({
    gridColumn: `${p.x + 1} / span ${p.w}`,
    gridRow: `${p.y + 1} / span ${p.h}`,
});

/** Griff und Status für ein Element innerhalb eines SortableGrid (undefined außerhalb) */
export function useSortable(): SortState | undefined {
    return useContext(SortContext);
}

/** Neue Reihenfolge: dragId an die Position von targetId */
export function reordered(ids: string[], dragId: string, targetId: string): string[] {
    const from = ids.indexOf(dragId);
    const to = ids.indexOf(targetId);
    if (from < 0 || to < 0 || from === to) {
        return ids;
    }
    const next = ids.filter(id => id !== dragId);
    next.splice(to, 0, dragId);
    return next;
}

/**
 * Wandert das gezogene Element im Kachelraster an einen anderen Platz, wenn die Reihenfolge von current zu next
 * wechselt? Bei gemischten Größen ändert ein Tausch sonst oft nur die Plätze der anderen Kacheln.
 */
function movesTile(
    current: string[],
    next: string[],
    id: string,
    sizeOf: (id: string) => TileCells,
    columns: number,
): boolean {
    const at = (order: string[]): TilePlacement | undefined => packTiles(order.map(sizeOf), columns)[order.indexOf(id)];
    const before = at(current);
    const after = at(next);
    return !before || !after || before.x !== after.x || before.y !== after.y;
}

/**
 * Raster, dessen Elemente im Bearbeiten-Modus per Ziehen (Maus und Touch) umsortiert werden.
 * Während des Ziehens wird die Vorschau lokal angezeigt, beim Loslassen einmal gespeichert.
 * Elemente müssen data-sort-id tragen (macht DeviceTile/RoomCard selbst).
 */
export function SortableGrid<T>({
    items,
    getId,
    kind,
    onReorder,
    className = 'grid',
    render,
    after,
    tileSize,
}: {
    items: T[];
    getId: (item: T) => string;
    /** Gespeichert als Anpassung dieser Art … */
    kind?: OrderKind;
    /** … oder über einen eigenen Handler (z. B. Bereiche einer Ansicht) */
    onReorder?: (ids: string[]) => void;
    className?: string;
    render: (item: T, ids: string[]) => React.ReactNode;
    /** Weitere, nicht sortierbare Elemente am Ende (z. B. "Raum anlegen"); im Kachelraster eine 1x1-Zelle */
    after?: React.ReactNode;
    /** Kachelraster: Größe je Element ("2x1"), platziert nach tileGrid.ts wie in den nativen Apps */
    tileSize?: (item: T) => string | undefined;
}): React.JSX.Element {
    const ids = items.map(getId);
    const [drag, setDrag] = useState<{ id: string; order: string[] } | undefined>();
    const container = useRef<HTMLDivElement>(null);
    const columns = useGridColumns(container, !!tileSize);
    const cleanup = useRef<(() => void) | undefined>(undefined);
    useEffect(() => () => cleanup.current?.(), []);

    const start = (id: string, event: React.PointerEvent): void => {
        if (event.button !== 0) {
            return;
        }
        event.preventDefault();
        let order = ids;
        // Element, mit dem zuletzt getauscht wurde: erst wieder, wenn der Zeiger es verlassen hat. Bei verschieden
        // großen Kacheln landet es nach dem Tausch oft unter dem Zeiger und würde sonst sofort zurücktauschen.
        let swappedWith: string | undefined;
        const sizes = tileSize ? new Map(items.map(item => [getId(item), tileCells(tileSize(item))])) : undefined;
        const sizeOf = (x: string): TileCells => sizes?.get(x) || { w: 1, h: 1 };
        setDrag({ id, order });
        // Fenster-Listener statt Pointer-Capture: das Element wandert während des Ziehens im DOM
        const move = (e: PointerEvent): void => {
            // Element dieses Rasters unter dem Zeiger suchen; Raster können verschachtelt sein
            // (Kacheln innerhalb eines Bereichs) – Elemente anderer Raster werden übersprungen
            let el: Element | null | undefined = document.elementFromPoint(e.clientX, e.clientY);
            let target: string | undefined;
            while (el) {
                const item: HTMLElement | null = el.closest<HTMLElement>('[data-sort-id]');
                if (!item) {
                    break;
                }
                if (item.parentElement?.closest('[data-sort-root]') === container.current) {
                    target = item.getAttribute('data-sort-id') || undefined;
                    break;
                }
                el = item.parentElement;
            }
            if (target !== swappedWith) {
                swappedWith = undefined;
            }
            if (target && target !== id && !swappedWith && order.includes(target)) {
                const next = reordered(order, id, target);
                if (next !== order && (!sizes || movesTile(order, next, id, sizeOf, columns))) {
                    order = next;
                    swappedWith = target;
                    setDrag({ id, order });
                }
            }
        };
        const end = (): void => {
            cleanup.current?.();
            setDrag(undefined);
            if (order.some((x, i) => x !== ids[i])) {
                if (onReorder) {
                    onReorder(order);
                } else if (kind) {
                    connection.edit({ kind, ids: order });
                }
            }
        };
        const escape = (e: KeyboardEvent): void => {
            if (e.key === 'Escape') {
                order = ids;
                end();
            }
        };
        window.addEventListener('pointermove', move);
        window.addEventListener('pointerup', end);
        window.addEventListener('pointercancel', end);
        window.addEventListener('keydown', escape);
        cleanup.current = () => {
            window.removeEventListener('pointermove', move);
            window.removeEventListener('pointerup', end);
            window.removeEventListener('pointercancel', end);
            window.removeEventListener('keydown', escape);
            cleanup.current = undefined;
        };
    };

    const order = drag?.order || ids;
    const byId = new Map(items.map(item => [getId(item), item]));
    const shown = order.map(id => byId.get(id)).filter((item): item is T => item !== undefined);
    let content: React.ReactNode;
    if (tileSize) {
        const sizes = shown.map(item => tileCells(tileSize(item)));
        const placements = packTiles(after ? [...sizes, { w: 1, h: 1 }] : sizes, columns);
        content = (
            <>
                {shown.map((item, i) => (
                    <div
                        key={getId(item)}
                        className="grid__cell"
                        style={cellStyle(placements[i])}
                    >
                        <TileCellContext.Provider value={placements[i]}>{render(item, order)}</TileCellContext.Provider>
                    </div>
                ))}
                {after && (
                    <div
                        className="grid__cell"
                        style={cellStyle(placements[shown.length])}
                    >
                        {after}
                    </div>
                )}
            </>
        );
    } else {
        content = (
            <>
                {shown.map(item => render(item, order))}
                {after}
            </>
        );
    }
    return (
        <SortContext.Provider value={{ dragId: drag?.id, start }}>
            <div
                ref={container}
                className={`${className}${tileSize ? ' grid--tiles' : ''}${drag ? ' is-sorting' : ''}`}
                style={tileSize ? { gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))` } : undefined}
                data-sort-root=""
            >
                {content}
            </div>
        </SortContext.Provider>
    );
}

/** Ziehgriff (nur im Bearbeiten-Modus) */
export function DragHandle({ id, label }: { id: string; label: string }): React.JSX.Element | null {
    const sort = useSortable();
    if (!sort) {
        return null;
    }
    return (
        <span
            className="draghandle"
            role="img"
            aria-label={t('Drag {name} to move it', { name: label })}
            title={t('Drag to move')}
            onPointerDown={e => sort.start(id, e)}
        >
            <svg
                width="18"
                height="18"
                viewBox="0 0 24 24"
                fill="currentColor"
                aria-hidden="true"
            >
                {[6, 12, 18].flatMap(y => [
                    <circle
                        key={`a${y}`}
                        cx="9"
                        cy={y}
                        r="1.8"
                    />,
                    <circle
                        key={`b${y}`}
                        cx="15"
                        cy={y}
                        r="1.8"
                    />,
                ])}
            </svg>
        </span>
    );
}
