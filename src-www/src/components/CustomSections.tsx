import { t } from '../../../src/shared/i18n';
import { useLayoutEffect, useRef } from 'react';
import type { SvCardWidth, SvViewLayout } from '../../../src/shared/protocol';
import { connection, useConnection } from '../connection';
import { useEditing } from '../editing';
import { DragHandle, SortableGrid, useSortable } from './SortableGrid';

/** Ein anpassbarer Bereich einer Ansicht */
export interface SectionDef {
    /** Stabiler Schlüssel (wird gespeichert) */
    key: string;
    /** Name im Bearbeiten-Modus */
    label: string;
    /** Inhalt; null = in dieser Situation nicht vorhanden (z. B. keine Wallbox) */
    node: React.ReactNode;
    /** Zusatz im Bearbeiten-Modus, z. B. "nur Desktop" */
    note?: string;
    /** Bei mehreren Spalten über die volle Breite (z. B. Diagramme); teilt die Spalten an dieser Stelle */
    wide?: boolean;
    /** Ungefähre Höhe (relativ), damit die Spalten gleich lang werden; Standard 1 */
    weight?: number;
    /** Standardbreite im Raster (grid); im Bearbeiten-Modus änderbar */
    width?: SvCardWidth;
    /** Zusätzliche Knöpfe im Bearbeiten-Modus (z. B. Einstellungen einer Karte) */
    actions?: React.ReactNode;
}

const WIDTH_CHOICES: { width: SvCardWidth; label: string; title: string }[] = [
    { width: 'third', label: '⅓', title: t('one third') },
    { width: 'half', label: '½', title: t('half width') },
    { width: 'twothirds', label: '⅔', title: t('two thirds') },
    { width: 'full', label: '▭', title: t('full width') },
];

/** Zeilenhöhe des Mauerwerk-Rasters und Abstand zwischen Karten (px) */
const ROW = 4;
const GAP = 16;

/**
 * Mauerwerk (Desktop-Raster): Jede Karte belegt so viele kleine Zeilen, wie sie hoch ist – kurze Karten
 * rücken unter benachbarte nach, statt dass sich alle nach der höchsten Karte der Reihe richten.
 */
function useMasonry(enabled: boolean): React.RefObject<HTMLDivElement | null> {
    const ref = useRef<HTMLDivElement>(null);
    useLayoutEffect(() => {
        const grid = ref.current;
        if (!enabled || !grid) {
            return;
        }
        const layout = (): void => {
            for (const item of Array.from(grid.children) as HTMLElement[]) {
                const inner = item.firstElementChild as HTMLElement | null;
                const h = inner ? inner.getBoundingClientRect().height : 0;
                item.style.gridRowEnd = `span ${Math.max(1, Math.ceil((h + GAP) / ROW))}`;
            }
        };
        layout();
        const ro = new ResizeObserver(layout);
        for (const item of Array.from(grid.children)) {
            if (item.firstElementChild) {
                ro.observe(item.firstElementChild);
            }
        }
        return () => ro.disconnect();
    });
    return ref;
}

/** Bereiche der Reihe nach jeweils in die bisher kürzeste Spalte (bei gleichen Gewichten wie zeilenweise) */
export function distribute<T extends { weight?: number }>(items: T[], columns: number): T[][] {
    const cols: T[][] = Array.from({ length: Math.min(columns, items.length) }, () => []);
    const heights = cols.map(() => 0);
    for (const item of items) {
        const c = heights.indexOf(Math.min(...heights));
        cols[c].push(item);
        heights[c] += item.weight ?? 1;
    }
    return cols;
}

/** Reihenfolge anwenden: gespeicherte Schlüssel zuerst, neue Bereiche an ihrer Standardposition danach */
export function applyLayout<T extends { key: string }>(items: T[], layout?: SvViewLayout): T[] {
    const order = layout?.order;
    if (!order?.length) {
        return items;
    }
    const rank = new Map(order.map((k, i) => [k, i]));
    return items
        .map((item, index) => ({ item, index }))
        .sort((a, b) => {
            const ra = rank.get(a.item.key);
            const rb = rank.get(b.item.key);
            if (ra !== undefined && rb !== undefined) {
                return ra - rb;
            }
            return a.index - b.index;
        })
        .map(x => x.item);
}

/**
 * Bereiche einer Ansicht, die sich im Bearbeiten-Modus umsortieren (Ziehen oder Pfeile) und
 * aus-/einblenden lassen. Die Anordnung wird mit den Anpassungen gespeichert und gilt für alle Geräte.
 */
export function CustomSections({
    view,
    sections,
    className = 'csecs',
    columns = 1,
    grid = false,
}: {
    /** Schlüssel der Ansicht, z. B. "energy" */
    view: string;
    sections: SectionDef[];
    className?: string;
    /**
     * Anzahl Spalten außerhalb des Bearbeiten-Modus. Die Bereiche werden zeilenweise verteilt
     * (1. links, 2. rechts …). Bewusst keine CSS-Mehrspalten (column-count): Darin zeichnen
     * manche Browser Animationen (z. B. den Energiefluss) nicht zuverlässig neu.
     */
    columns?: number;
    /**
     * Raster (Desktop): Karten nebeneinander, Breite je Karte (⅓, ½, ⅔, ganz) im Bearbeiten-Modus
     * wählbar; auf schmaleren Fenstern werden die Karten automatisch breiter.
     */
    grid?: boolean;
}): React.JSX.Element | null {
    const { model } = useConnection();
    const { editing } = useEditing();
    const layout = model?.ui?.views?.[view];
    const hidden = new Set(layout?.hidden || []);
    const available = sections.filter(s => s.node !== null && s.node !== undefined && s.node !== false);
    const ordered = applyLayout(available, layout);
    const canEdit = editing && !!model?.editable;
    const masonryRef = useMasonry(grid && !canEdit);
    const widthOf = (s: SectionDef): SvCardWidth => layout?.widths?.[s.key] ?? s.width ?? 'full';

    if (!canEdit) {
        const visible = ordered.filter(s => !hidden.has(s.key));
        if (!visible.length) {
            return null;
        }
        if (grid) {
            return (
                <div
                    ref={masonryRef}
                    className={`${className} dgrid dgrid--masonry`}
                >
                    {visible.map(s => (
                        <div
                            key={s.key}
                            className={`csec dgrid__item dgrid__item--${widthOf(s)}`}
                        >
                            <div className="dgrid__inner">{s.node}</div>
                        </div>
                    ))}
                </div>
            );
        }
        if (columns > 1) {
            // Abschnitte zwischen breiten Bereichen werden zeilenweise auf die Spalten verteilt
            const blocks: { wide?: SectionDef; items: SectionDef[] }[] = [];
            for (const sec of visible) {
                if (sec.wide) {
                    blocks.push({ wide: sec, items: [] });
                } else if (blocks.length && !blocks[blocks.length - 1].wide) {
                    blocks[blocks.length - 1].items.push(sec);
                } else {
                    blocks.push({ items: [sec] });
                }
            }
            return (
                <div className={`${className} csecs--blocks`}>
                    {blocks.map((block, b) =>
                        block.wide ? (
                            <div
                                key={block.wide.key}
                                className="csec csec--wide"
                            >
                                {block.wide.node}
                            </div>
                        ) : (
                            <div
                                key={`cols-${b}`}
                                className="csecs--split"
                                style={{
                                    gridTemplateColumns: `repeat(${Math.min(columns, block.items.length)}, minmax(0, 1fr))`,
                                }}
                            >
                                {distribute(block.items, columns).map((col, c) => (
                                    <div
                                        key={c}
                                        className="csecs__col"
                                    >
                                        {col.map(sec => (
                                            <div
                                                key={sec.key}
                                                className="csec"
                                            >
                                                {sec.node}
                                            </div>
                                        ))}
                                    </div>
                                ))}
                            </div>
                        ),
                    )}
                </div>
            );
        }
        return (
            <div className={className}>
                {visible.map(s => (
                    <div
                        key={s.key}
                        className="csec"
                    >
                        {s.node}
                    </div>
                ))}
            </div>
        );
    }

    const keys = ordered.map(s => s.key);
    const saveOrder = (ids: string[]): void => {
        // Vollständige Reihenfolge inkl. gerade nicht vorhandener, früher gespeicherter Bereiche
        const rest = (layout?.order || []).filter(k => !ids.includes(k));
        connection.edit({ kind: 'view', view, order: [...ids, ...rest] });
    };
    const toggle = (key: string): void => {
        const next = hidden.has(key) ? [...hidden].filter(k => k !== key) : [...hidden, key];
        connection.edit({ kind: 'view', view, hidden: next.length ? next : null });
    };
    const customized = !!(
        layout?.order?.length ||
        layout?.hidden?.length ||
        (layout?.widths && Object.keys(layout.widths).length)
    );

    return (
        <>
            <SortableGrid
                className={`${className} csecs--editing${grid ? ' dgrid' : ''}`}
                items={ordered}
                getId={s => s.key}
                onReorder={saveOrder}
                render={(s, order) => (
                    <EditableSection
                        key={s.key}
                        section={s}
                        hidden={hidden.has(s.key)}
                        index={order.indexOf(s.key)}
                        count={order.length}
                        onToggle={() => toggle(s.key)}
                        width={grid ? widthOf(s) : undefined}
                        onWidth={w =>
                            connection.edit({
                                kind: 'view',
                                view,
                                // Standardbreite wieder als "nicht angepasst" speichern
                                width: { key: s.key, width: w === (s.width ?? 'full') ? null : w },
                            })
                        }
                        onMove={delta => {
                            const i = order.indexOf(s.key);
                            const next = [...order];
                            [next[i], next[i + delta]] = [next[i + delta], next[i]];
                            saveOrder(next);
                        }}
                    />
                )}
            />
            {customized && keys.length > 0 && (
                <button
                    type="button"
                    className="linkbtn csecs__reset"
                    onClick={() => connection.edit({ kind: 'view', view, order: null, hidden: null, widths: null })}
                >
                    {t('Reset the arrangement of this view')}
                </button>
            )}
        </>
    );
}

function EditableSection({
    section,
    hidden,
    index,
    count,
    onToggle,
    onMove,
    width,
    onWidth,
}: {
    section: SectionDef;
    hidden: boolean;
    index: number;
    count: number;
    onToggle: () => void;
    onMove: (delta: -1 | 1) => void;
    /** Nur im Raster: aktuelle Breite */
    width?: SvCardWidth | undefined;
    onWidth: (width: SvCardWidth) => void;
}): React.JSX.Element {
    const sort = useSortable();
    const dragging = sort?.dragId === section.key;
    return (
        <div
            className={`csec csec--editing${hidden ? ' csec--hidden' : ''}${dragging ? ' is-dragging' : ''}${width ? ` dgrid__item dgrid__item--${width}` : ''}`}
            data-sort-id={section.key}
        >
            <div className="csec__bar">
                <DragHandle
                    id={section.key}
                    label={section.label}
                />
                <span className="csec__label">
                    {section.label}
                    {section.note && <span className="csec__note"> · {section.note}</span>}
                    {hidden && <span className="badge">{t('hidden')}</span>}
                </span>
                {section.actions}
                <button
                    type="button"
                    className="csec__btn"
                    aria-label={t('Move {name} up', { name: section.label })}
                    disabled={index <= 0}
                    onClick={() => onMove(-1)}
                >
                    ↑
                </button>
                <button
                    type="button"
                    className="csec__btn"
                    aria-label={t('Move {name} down', { name: section.label })}
                    disabled={index >= count - 1}
                    onClick={() => onMove(1)}
                >
                    ↓
                </button>
                <button
                    type="button"
                    className="csec__btn csec__toggle"
                    aria-pressed={!hidden}
                    onClick={onToggle}
                >
                    {hidden ? t('Show') : t('Hide')}
                </button>
                {width && (
                    <span
                        className="csec__widths"
                        role="radiogroup"
                        aria-label={t('Width of {name}', { name: section.label })}
                    >
                        <span className="csec__widths-label">{t('Width')}</span>
                        {WIDTH_CHOICES.map(c => (
                            <button
                                key={c.width}
                                type="button"
                                role="radio"
                                aria-checked={width === c.width}
                                aria-label={c.title}
                                title={c.title}
                                className={`csec__btn${width === c.width ? ' csec__btn--on' : ''}`}
                                onClick={() => onWidth(c.width)}
                            >
                                {c.label}
                            </button>
                        ))}
                    </span>
                )}
            </div>
            {!hidden && <div className="csec__body">{section.node}</div>}
        </div>
    );
}
