import { useLayoutEffect, useRef, useState } from 'react';
import { remainingText } from '../../../src/shared/duration';
import { t } from '../../../src/shared/i18n';
import { formatPower, type FlowSnapshot } from '../energy';

/** Ab dieser Leistung gilt eine Leitung als "aktiv" (Rauschen ausblenden) */
const THRESHOLD_W = 20;

interface Node {
    key: string;
    label: string;
    x: number;
    y: number;
    icon: string;
}

// Layout: PV oben, Netz links, Haus rechts, Batterie unten, Knoten in der Mitte
const NODES: Record<string, Node> = {
    pv: { key: 'pv', label: 'PV', x: 160, y: 46, icon: '☀️' },
    grid: { key: 'grid', label: t('Grid'), x: 46, y: 160, icon: '🔌' },
    home: { key: 'home', label: t('House'), x: 274, y: 160, icon: '🏠' },
    battery: { key: 'battery', label: t('Battery'), x: 160, y: 274, icon: '🔋' },
    car: { key: 'car', label: t('Car'), x: 274, y: 274, icon: '🚗' },
};
const HUB = { x: 160, y: 160 };
const R = 40;
/** Breite des Kreises auf Höhe der Beschriftung (22 unter der Mitte) abzüglich Rand */
const LABEL_MAX = 64;

/** SVG-Text, der kleiner wird, wenn er breiter als max ist (z. B. "discharging 43 W" im Kreis) */
function FitText({
    x,
    y,
    className,
    max,
    text,
}: {
    x: number;
    y: number;
    className: string;
    max: number;
    text: string;
}): React.JSX.Element {
    const ref = useRef<SVGTextElement>(null);
    const scaleRef = useRef(1);
    const [fontSize, setFontSize] = useState<number>();
    useLayoutEffect(() => {
        const el = ref.current;
        if (!el || typeof el.getComputedTextLength !== 'function') {
            return;
        }
        // Gemessen in der aktuellen Größe, zurückgerechnet auf die volle (aus dem CSS)
        const scale = scaleRef.current;
        const natural = el.getComputedTextLength() / scale;
        const base = parseFloat(getComputedStyle(el).fontSize) / scale;
        const next = natural > max ? max / natural : 1;
        if (natural > 0 && base > 0 && Math.abs(next - scale) > 0.01) {
            scaleRef.current = next;
            setFontSize(next < 1 ? base * next : undefined);
        }
    }, [text, max]);
    return (
        <text
            ref={ref}
            x={x}
            y={y}
            className={className}
            style={fontSize ? { fontSize: `${fontSize}px` } : undefined}
        >
            {text}
        </text>
    );
}

/** Leitung zwischen Knoten und Mitte; direction: 'in' = zum Hub, 'out' = vom Hub weg */
function Line({ node, power, direction }: { node: Node; power: number; direction: 'in' | 'out' }): React.JSX.Element {
    const active = power >= THRESHOLD_W;
    const dx = HUB.x - node.x;
    const dy = HUB.y - node.y;
    const len = Math.hypot(dx, dy);
    const sx = node.x + (dx / len) * R;
    const sy = node.y + (dy / len) * R;
    const [x1, y1, x2, y2] = direction === 'in' ? [sx, sy, HUB.x, HUB.y] : [HUB.x, HUB.y, sx, sy];
    return (
        <line
            x1={x1}
            y1={y1}
            x2={x2}
            y2={y2}
            className={`flow__line${active ? ' flow__line--active' : ''} flow__line--${node.key}`}
        />
    );
}

/** Kurzfassung der Lage: Überschuss, Bezug oder ausgeglichen – mit Autarkie jetzt und Batterie */
export function flowSummary(
    flow: FlowSnapshot,
    remainingMin?: number,
): { tone: 'surplus' | 'import' | 'neutral'; text: string; details: string[] } {
    const gi = flow.gridImport ?? 0;
    const ge = flow.gridExport ?? 0;
    const charge = flow.batteryCharge ?? 0;
    const discharge = flow.batteryDischarge ?? 0;
    const consumption = (flow.home ?? 0) + (flow.car ?? 0);
    let tone: 'surplus' | 'import' | 'neutral' = 'neutral';
    let text: string;
    if (gi >= 50) {
        tone = 'import';
        text = `⚡ ${t('Grid import {power}', { power: formatPower(gi) })}`;
    } else if (ge >= 50) {
        tone = 'surplus';
        text = `☀️ ${t('Surplus {power} is fed into the grid', { power: formatPower(ge) })}`;
    } else if (charge >= 50 && (flow.pv ?? 0) >= 50) {
        tone = 'surplus';
        text = `☀️ ${t('Surplus charges the battery')}`;
    } else if ((flow.pv ?? 0) >= 50) {
        text = `☀️ ${t('Solar power covers the consumption')}`;
    } else if (discharge >= 50) {
        text = `🔋 ${t('Battery supplies the house')}`;
    } else {
        text = `⚖️ ${t('Balanced')}`;
    }
    const details: string[] = [];
    if (consumption >= THRESHOLD_W) {
        details.push(
            t('Self-sufficiency now {percent} %', {
                percent: Math.round((1 - Math.min(gi, consumption) / consumption) * 100),
            }),
        );
    }
    if (charge >= THRESHOLD_W || discharge >= THRESHOLD_W) {
        const charging = charge >= discharge;
        const remaining = remainingMin && remainingMin > 0 ? remainingText(charging, remainingMin) : undefined;
        const time = remaining ? ` · ${remaining}` : '';
        details.push(`🔋 ${charging ? t('charging') : t('discharging')}${time}`);
    }
    return { tone, text, details };
}

export function FlowStatus({ flow, remainingMin }: { flow: FlowSnapshot; remainingMin?: number }): React.JSX.Element {
    const { tone, text, details } = flowSummary(flow, remainingMin);
    return (
        <div
            className={`flowstatus flowstatus--${tone}`}
            role="status"
        >
            <span className="flowstatus__main">{text}</span>
            {details.length > 0 && <span className="flowstatus__details">{details.join(' · ')}</span>}
        </div>
    );
}

const NODE_TITLES: Record<string, string> = {
    pv: t('Show PV history'),
    grid: t('Show grid history'),
    home: t('Show consumption history'),
    battery: t('Show battery history'),
    car: t('Show wallbox history'),
};

export function EnergyFlow({
    flow,
    onSelect,
}: {
    flow: FlowSnapshot;
    /** Antippen eines Kreises (z. B. passenden Verlauf zeigen) */
    onSelect?: (node: 'pv' | 'grid' | 'home' | 'battery' | 'car') => void;
}): React.JSX.Element {
    const gridIn = (flow.gridImport ?? 0) >= (flow.gridExport ?? 0);
    const gridPower = gridIn ? (flow.gridImport ?? 0) : (flow.gridExport ?? 0);
    const batOut = (flow.batteryDischarge ?? 0) >= (flow.batteryCharge ?? 0);
    const batPower = batOut ? (flow.batteryDischarge ?? 0) : (flow.batteryCharge ?? 0);

    const hasCar = flow.car !== undefined;
    const nodes = Object.values(NODES)
        .filter(n => n.key !== 'car' || hasCar)
        .map(n => (n.key === 'grid' && flow.gridName ? { ...n, label: flow.gridName } : n));
    const values: Record<string, { value: string; sub?: string }> = {
        car: {
            value: `${flow.carEstimated ? '≈ ' : ''}${formatPower(flow.car)}`,
            sub: (flow.car ?? 0) >= THRESHOLD_W ? t('charging') : undefined,
        },
        pv: { value: formatPower(flow.pv) },
        grid: {
            value: formatPower(gridPower),
            sub: gridPower < THRESHOLD_W ? undefined : gridIn ? t('Import') : t('Grid export'),
        },
        home: { value: formatPower(flow.home) },
        battery: {
            value: flow.soc !== undefined ? `${Math.round(flow.soc)} %` : formatPower(batPower),
            sub:
                batPower < THRESHOLD_W
                    ? undefined
                    : `${batOut ? t('discharging') : t('charging')} ${formatPower(batPower)}`,
        },
    };

    return (
        <>
            {flowSvg()}
            {flow.pvParts && flow.pvParts.length > 1 && (
                <p className="flow__split">☀️ {flow.pvParts.map(p => `${p.label} ${formatPower(p.w)}`).join(' · ')}</p>
            )}
        </>
    );

    function flowSvg(): React.JSX.Element {
        return (
            <svg
                viewBox="0 0 320 320"
                className="flow"
                role="img"
                aria-label={t('Energy flow')}
            >
                <Line
                    node={NODES.pv}
                    power={flow.pv ?? 0}
                    direction="in"
                />
                <Line
                    node={NODES.grid}
                    power={gridPower}
                    direction={gridIn ? 'in' : 'out'}
                />
                <Line
                    node={NODES.battery}
                    power={batPower}
                    direction={batOut ? 'in' : 'out'}
                />
                <Line
                    node={NODES.home}
                    power={flow.home ?? 0}
                    direction="out"
                />
                {hasCar && (
                    <Line
                        node={NODES.car}
                        power={flow.car ?? 0}
                        direction="out"
                    />
                )}
                <circle
                    cx={HUB.x}
                    cy={HUB.y}
                    r={5}
                    className="flow__hub"
                />
                {nodes.map(n => (
                    <g
                        key={n.key}
                        className={`flow__node flow__node--${n.key}${onSelect ? ' flow__node--link' : ''}`}
                        {...(onSelect
                            ? {
                                  role: 'button',
                                  tabIndex: 0,
                                  'aria-label': `${n.label} ${values[n.key].value}: ${NODE_TITLES[n.key]}`,
                                  onClick: () => onSelect(n.key as 'pv'),
                                  onKeyDown: (e: React.KeyboardEvent) => {
                                      if (e.key === 'Enter' || e.key === ' ') {
                                          e.preventDefault();
                                          onSelect(n.key as 'pv');
                                      }
                                  },
                              }
                            : {})}
                    >
                        {onSelect && <title>{NODE_TITLES[n.key]}</title>}
                        <circle
                            cx={n.x}
                            cy={n.y}
                            r={R}
                        />
                        <text
                            x={n.x}
                            y={n.y - 12}
                            className="flow__icon"
                        >
                            {n.icon}
                        </text>
                        <text
                            x={n.x}
                            y={n.y + 8}
                            className="flow__value"
                        >
                            {values[n.key].value}
                        </text>
                        <FitText
                            x={n.x}
                            y={n.y + 22}
                            className="flow__label"
                            max={LABEL_MAX}
                            text={values[n.key].sub ?? n.label}
                        />
                    </g>
                ))}
            </svg>
        );
    }
}
