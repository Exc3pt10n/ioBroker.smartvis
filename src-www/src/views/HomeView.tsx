import { locale, t, tn } from '../../../src/shared/i18n';
import { useState } from 'react';
import type { SvDevice, SvStateRef } from '../../../src/shared/protocol';
import { connection, useConnection } from '../connection';
import {
    formatValue,
    groupByRoom,
    isActive,
    isCoveredGroup,
    isPlaying,
    stateCode,
    switchState,
    valueState,
    warnings,
} from '../device';
import { formatPower, kwh, minutes, snapshot, wallboxSnapshot } from '../energy';
import { autoStateInfo } from '../shutters';
import { DeviceTile, acSummary, mediaSummary } from '../components/DeviceTile';
import { StatusCard } from '../components/StatusCard';
import { showToast } from '../components/Toast';
import { useAddTile, useOpenDetail } from '../detail';
import { SortableGrid } from '../components/SortableGrid';
import { CustomSections, type SectionDef } from '../components/CustomSections';
import { EditBanner, EditButton, EditTip } from '../components/EditButton';
import { favoriteItems, isAction, isTile, useEditing, visibleDevices } from '../editing';
import { deviceTileSize } from '../tileSizes';
import { WebComponentTile } from '../components/WebComponentTile';
import { ActionTile } from '../components/ActionTile';
import { AddTileButton } from './TileSheets';
import { WarningsCard, WeatherCard } from '../components/WeatherCard';
import { Icon, iconForType } from '../components/Icon';
import { CameraSheet, RecentDetectionsCard } from '../components/Cameras';
import { eventLabel } from '../cameras';
import { activeAlarms, primaryStation, recentDetections, securityMode, useNow } from '../security';
import { activeWarnings } from '../weather';
import { EnergyFlow, FlowStatus } from '../components/EnergyFlow';
import { ForecastCard } from '../components/ForecastCard';
import { switchLights } from '../lightActions';
import { DASHBOARD_QUERY, useMediaQuery } from '../media';
import { motionAllowed } from '../motion';
import { lowBatteries, onlyBatteryWarning } from '../battery';
import { BatteryList } from '../components/BatteryList';

const LIGHT_TYPES = ['light', 'dimmer', 'ct', 'hue', 'rgb', 'rgbSingle', 'rgbwSingle', 'cie'];
const OPENING_TYPES = ['window', 'windowTilt', 'door'];
/** Erkennungen (Anzeige "Person", "Bewegung" …) → Schlüssel für eventLabel */
const KIND_KEYS: Record<string, string> = {
    [t('Person')]: 'person',
    [t('Pet')]: 'pet',
    [t('Motion')]: 'motion',
    [t('Sound')]: 'sound',
    [t('Crying')]: 'crying',
};

/** Wichtigkeit der Kennzahlen (kleiner = weiter vorn) */
const KPI_ORDER = [
    'security',
    'open',
    'pv',
    'soc',
    'home',
    'car',
    'lights',
    'climate',
    'playing',
    'sun',
    'forecast',
    'forecast2',
    'holiday',
];

function kpiRank(key: string): number {
    const k = key.startsWith('car') ? 'car' : key;
    const i = KPI_ORDER.indexOf(k);
    return i < 0 ? KPI_ORDER.length : i;
}

/** Sichtbare Kennzahlen, bevor "+N weitere" kommt (Handy zwei Reihen, Desktop zwei Reihen à sechs) */
const KPI_LIMIT_PHONE = 6;
const KPI_LIMIT_DESK = 12;
/** "+N weitere" aufgeklappt (für die Sitzung gemerkt) */
let kpisExpanded = false;

export function HomeView({ onNavigate }: { onNavigate: (path: string) => void }): React.JSX.Element {
    const { model, states } = useConnection();
    const { editing } = useEditing();
    const addTile = useAddTile();
    const dashboard = useMediaQuery(DASHBOARD_QUERY);
    const phone = useMediaQuery('(max-width: 899px)');
    const now = useNow(30_000);
    const [showAllKpis, setShowAllKpis] = useState(kpisExpanded);
    // Kamera-Ansicht aus "Gerade erkannt": hier statt in der Karte, damit sie offen bleibt, wenn die Karte verschwindet
    const [openCamera, setOpenCamera] = useState<string | undefined>();
    if (!model) {
        return <p className="empty">{t('Loading devices …')}</p>;
    }
    const roomName = (id: string | null): string | undefined => model.rooms.find(r => r.id === id)?.name;
    // Statuslisten zeigen nie ausgeblendete Geräte
    const devices = visibleDevices(model, false);
    const favs = favoriteItems(model, editing);

    // Medien, die gerade abspielen (z. B. Echos)
    const playing = devices.filter(
        d =>
            (d.type === 'media' || d.type === 'mediaPlayer') &&
            isPlaying(
                states,
                d.states.find(s => s.name === 'STATE'),
            ),
    );
    // Gruppen ("Alle Lichter") nicht zusätzlich zu ihren Lampen zählen
    const visibleIds = new Set(devices.map(d => d.id));
    const lightsOn = devices.filter(
        d => LIGHT_TYPES.includes(d.type) && !isCoveredGroup(d, visibleIds) && isActive(d, states),
    );
    // Eingeschaltete Klimageräte (Ein/Aus = POWER)
    const climateOn = devices.filter(d => d.type === 'airCondition' && isActive(d, states));
    // Symbol nach Betriebsart: alle heizen 🔥, alle kühlen ❄️, sonst neutral 🌡️
    const climateModes = new Set(
        climateOn.map(d => {
            const mode = d.states.find(st => st.name === 'MODE');
            return mode ? stateCode(mode, states[mode.id]?.val) : '';
        }),
    );
    const climateIcon =
        climateModes.size === 1 && climateModes.has('HEAT')
            ? '🔥'
            : climateModes.size === 1 && climateModes.has('COOL')
              ? '❄️'
              : '🌡️';
    const open = devices.filter(d => OPENING_TYPES.includes(d.type) && isActive(d, states));
    // Störungen ohne schwache Batterien – die haben einen eigenen Bereich
    const problems = devices.filter(d => {
        const w = warnings(d, states);
        return w.length > 0 && !onlyBatteryWarning(w);
    });
    const weakBatteries = lowBatteries(model.batteries, states);
    const withoutRoom = devices.filter(d => !d.roomId).length;
    const hintHidden = !!model.ui?.hideNoRoomHint;
    const energy = model.energy[0] ? snapshot(model.energy[0], states, model.wallboxes) : undefined;
    const pv = model.pvForecast[0];
    const forecastToday = pv ? kwh(pv.summary.energyToday, states) : undefined;
    const forecastTomorrow = pv ? kwh(pv.summary.energyTomorrow, states) : undefined;
    const autoShutters = model.shutterControl.flatMap(sc => sc.shutters);
    const sunProtected = autoShutters.filter(
        s => s.autoState && ['sunProtect', 'manu_sunProtect'].includes(String(states[s.autoState.id]?.val)),
    ).length;
    const shutterAlarm = autoShutters
        .map(s => (s.autoState ? String(states[s.autoState.id]?.val) : ''))
        .find(v => ['wind1', 'wind2', 'rain', 'frost', 'fire'].includes(v));
    const holiday = model.shutterControl.some(sc => sc.holiday && states[sc.holiday.value.id]?.val === true);
    const charging = model.wallboxes.map(w => wallboxSnapshot(w, states)).filter(w => w.status === 'charging');

    // Kennzahlen: auf dem Handy als wischbare Reihe, auf dem Desktop als Kacheln
    const fmtKwh = (v: number | undefined): string =>
        v === undefined ? '–' : `${v.toLocaleString(locale(), { maximumFractionDigits: 0 })} kWh`;
    const toEnergy = (): void => onNavigate('energy');
    const toShutters = (): void => onNavigate('shutters');
    // Statuskennzahlen springen zur passenden Liste weiter unten
    const jump =
        (section: string): (() => void) =>
        () =>
            document
                .getElementById(`home-${section}`)
                ?.scrollIntoView({ behavior: motionAllowed() ? 'smooth' : 'auto', block: 'start' });
    // Sicherheit: Modus der Stationen, Alarme, jüngste Kamera-Erkennung
    const hasSecurity = !!model.cameras?.length || !!model.securityStations?.length;
    const alarms = hasSecurity ? activeAlarms(model, states, devices) : [];
    // Kennzahl: Modus der Hauptstation (z. B. HomeBase) – Innenkameras mit eigener Station weichen oft ab
    const primary = primaryStation(model);
    const mode = securityMode(primary ? [primary] : [], states);
    const detections = recentDetections(model, states, now);
    const latestDetection = detections[0] && {
        kinds: detections[0].events.length ? detections[0].events.map(e => KIND_KEYS[e] ?? e) : [],
        camera: model.cameras?.find(c => c.id === detections[0].cameraId)?.name ?? '',
    };
    const kpiCandidates: (Kpi | false)[] = [
        energy?.pv !== undefined && {
            key: 'pv',
            icon: 'sun',
            value: formatPower(energy.pv),
            label: t('PV now'),
            onClick: toEnergy,
        },
        energy?.soc !== undefined && {
            key: 'soc',
            icon: 'battery',
            value: `${Math.round(energy.soc)} %`,
            label: t('Battery'),
            onClick: toEnergy,
        },
        energy?.home !== undefined && {
            key: 'home',
            icon: 'home',
            value: formatPower(energy.home),
            label: t('Consumption'),
            onClick: toEnergy,
        },
        ...charging.map((w, i) => ({
            key: `car${i}`,
            icon: 'car',
            value: formatPower(w.power),
            label: t('Wallbox charging'),
            onClick: toEnergy,
        })),
        forecastToday !== undefined && {
            key: 'forecast',
            icon: 'chart',
            value: fmtKwh(forecastToday),
            label: t('PV today'),
            onClick: toEnergy,
        },
        forecastTomorrow !== undefined && {
            key: 'forecast2',
            icon: 'chart',
            value: fmtKwh(forecastTomorrow),
            label: t('PV tomorrow'),
            onClick: toEnergy,
        },
        lightsOn.length > 0 && {
            key: 'lights',
            icon: 'light',
            value: String(lightsOn.length),
            label: lightsOn.length === 1 ? t('light on') : t('lights on'),
            onClick: lightsOn.length ? jump('lights') : undefined,
        },
        climateOn.length > 0 && {
            key: 'climate',
            icon: climateIcon === '❄️' ? 'snow' : 'flame',
            value: String(climateOn.length),
            label: t('climate on'),
            onClick: jump('climate'),
        },
        open.length > 0 && {
            key: 'open',
            icon: 'window',
            value: String(open.length),
            label: t('open'),
            onClick: open.length ? jump('open') : undefined,
        },
        playing.length > 0 && {
            key: 'playing',
            icon: 'media',
            value: String(playing.length),
            label: t('playing'),
            onClick: jump('playing'),
        },
        sunProtected > 0 && {
            key: 'sun',
            icon: 'sunProtect',
            value: String(sunProtected),
            label: t('Sun protection'),
            onClick: toShutters,
        },
        !!shutterAlarm && {
            key: 'alarm',
            icon: 'warning',
            value: autoStateInfo(shutterAlarm)?.label || shutterAlarm,
            label: t('Blinds'),
            onClick: toShutters,
            warn: true,
        },
        holiday && { key: 'holiday', icon: 'calendar', value: 'aktiv', label: 'Urlaubszeiten', onClick: toShutters },
        weakBatteries.length > 0 && {
            key: 'batteries',
            icon: 'batteryLow',
            value: String(weakBatteries.length),
            label: weakBatteries.length === 1 ? t('battery low') : t('batteries low'),
            onClick: jump('batteries'),
            warn: true,
        },
        hasSecurity && {
            key: 'security',
            icon: alarms.length ? 'warning' : 'shield',
            // Beschriftung "Modus …" – "Zuhause" allein wäre mit dem Seitentitel zu verwechseln
            value: alarms.length ? t('Alarm') : mode.label !== '–' ? mode.label : t('Security'),
            label: alarms.length
                ? alarms[0]
                : latestDetection
                  ? `${t('Mode')} · ${eventLabel(latestDetection.kinds)} ${latestDetection.camera}`
                  : t('Security mode'),
            onClick: () => onNavigate('security'),
            warn: alarms.length > 0,
        },
        problems.length > 0 && {
            key: 'problems',
            icon: 'warning',
            value: String(problems.length),
            label: problems.length === 1 ? t('fault') : t('faults'),
            onClick: jump('problems'),
            warn: true,
        },
    ];
    // Warnungen zuerst, dann nach Wichtigkeit; Nullwerte (0 Lichter, 0 offen) entfallen oben schon
    const kpis = kpiCandidates
        .filter((k): k is Kpi => !!k)
        .sort((a, b) => Number(!!b.warn) - Number(!!a.warn) || kpiRank(a.key) - kpiRank(b.key));
    const main = model.energy[0];
    // Bereiche ohne aktuellen Inhalt: im Bearbeiten-Modus mit Hinweis zeigen (zum Anordnen/Ausblenden)
    const placeholder = (text: string): React.ReactNode =>
        editing ? <p className="csec__placeholder">{text}</p> : null;

    // Kennzahlen, Wetter usw. – auf dem Handy eine gemeinsam sortierbare Liste,
    // auf dem Desktop Kennzahlen als Leiste oben und die Karten in der linken Spalte
    // Mit "+N weitere" als letzter Kachel: eine Kachel weniger, damit die Reihen voll bleiben
    const kpiMax = dashboard ? KPI_LIMIT_DESK : KPI_LIMIT_PHONE;
    const kpiLimit = kpis.length > kpiMax ? kpiMax - 1 : kpiMax;
    const kpiSections: SectionDef[] = [
        {
            key: 'kpis',
            label: t('Key figures'),
            node: (
                <div
                    className="kpis"
                    role="list"
                    aria-label={t('Key figures')}
                >
                    {(showAllKpis ? kpis : kpis.slice(0, kpiLimit)).map(k => (
                        <KpiTile
                            key={k.key}
                            kpi={k}
                        />
                    ))}
                    {kpis.length > kpiLimit && (
                        <div role="listitem">
                            <button
                                type="button"
                                className="kpi kpi--more"
                                aria-expanded={showAllKpis}
                                onClick={() => {
                                    kpisExpanded = !showAllKpis;
                                    setShowAllKpis(!showAllKpis);
                                }}
                            >
                                <span className="kpi__value">
                                    {showAllKpis ? t('Less') : `+${kpis.length - kpiLimit}`}
                                </span>
                                <span className="kpi__label">{showAllKpis ? t('collapse') : t('more')}</span>
                            </button>
                        </div>
                    )}
                </div>
            ),
        },
    ];
    // Wetter: eigene Station zuerst, ein Wetterdienst liefert Wetterlage und Vorhersage
    const stations = model.weather.filter(w => w.source !== 'service');
    const weatherService =
        model.weather.find(w => w.source === 'service' && w.forecast?.length) ??
        model.weather.find(w => w.source === 'service');
    const weatherMain = stations[0] ?? weatherService;
    // Ohne Wetterquelle: Karte nur, solange eine Warnung aktiv ist
    const warningsOnly = !weatherMain && activeWarnings(model.weatherWarnings ?? [], states).length > 0;
    const overviewSections: SectionDef[] = [
        {
            key: 'weather',
            label: t('Weather'),
            node: weatherMain ? (
                <WeatherCard
                    weather={weatherMain}
                    extra={stations.filter(w => w !== weatherMain)}
                    service={weatherService}
                    warnings={model.weatherWarnings}
                    compact={phone}
                />
            ) : warningsOnly ? (
                <WarningsCard warnings={model.weatherWarnings ?? []} />
            ) : null,
        },
        {
            key: 'energy',
            label: t('Energy flow'),
            // Auch auf dem Handy: je Endgerät ein-/ausblendbar wie jeder andere Bereich
            node: energy ? (
                <section className="card home__energy">
                    <div className="card__head">
                        <h2 className="subtitle">⚡ {t('Energy')}</h2>
                        <button
                            type="button"
                            className="linkbtn"
                            onClick={toEnergy}
                        >
                            {t('Details')} ›
                        </button>
                    </div>
                    <FlowStatus
                        flow={energy}
                        remainingMin={minutes(model.energy[0]?.battery?.remaining, states)}
                    />
                    <EnergyFlow flow={energy} />
                </section>
            ) : null,
        },
        ...model.pvForecast.map(p => ({
            key: `forecast-${p.id}`,
            label: t('PV forecast'),
            note: t('desktop only'),
            node: dashboard ? (
                <ForecastCard
                    pv={p}
                    actualPvW={energy?.pv}
                    producedTodayKwh={main?.today?.pv ? kwh(main.today.pv, states) : undefined}
                    actualRef={main?.flows.pv}
                />
            ) : null,
        })),
    ];

    const mainSections: SectionDef[] = [
        {
            key: 'favorites',
            label: t('Favorites'),
            // Ohne Favoriten nur im Bearbeiten-Modus (mit Hinweis, wie man welche anlegt)
            node:
                favs.length || editing ? (
                    <section>
                        <h2 className="subtitle">⭐ {t('Favorites')}</h2>
                        {favs.length === 0 && (
                            <p className="hint hint--static">
                                {t('No favorites yet – open a device and mark it with ☆.')}
                            </p>
                        )}
                        {(favs.length > 0 || editing) && (
                            <SortableGrid
                                items={favs}
                                getId={d => d.id}
                                kind="favoriteOrder"
                                tileSize={item =>
                                    isAction(item) ? '1x1' : isTile(item) ? item.size : deviceTileSize(item)
                                }
                                render={(item, ids) =>
                                    isAction(item) ? (
                                        <ActionTile
                                            key={item.id}
                                            action={item}
                                            reorder={{ ids, kind: 'favoriteOrder' }}
                                        />
                                    ) : isTile(item) ? (
                                        <WebComponentTile
                                            key={item.id}
                                            tile={item}
                                            reorder={{ ids, kind: 'favoriteOrder' }}
                                        />
                                    ) : (
                                        <DeviceTile
                                            key={item.id}
                                            device={item}
                                            showRoom={roomName(item.roomId)}
                                            reorder={{ ids, kind: 'favoriteOrder' }}
                                        />
                                    )
                                }
                                after={editing ? <AddTileButton onClick={() => addTile({})} /> : undefined}
                            />
                        )}
                    </section>
                ) : null,
        },
        {
            key: 'playing',
            label: t('Now playing'),
            node: playing.length ? (
                <PlayingCard
                    devices={playing}
                    roomName={roomName}
                />
            ) : (
                placeholder(t('Appears as soon as a player is playing.'))
            ),
        },
        {
            key: 'lights',
            label: t('Lights switched on'),
            node: lightsOn.length ? (
                <LightsSection
                    lights={lightsOn}
                    onNavigate={onNavigate}
                />
            ) : (
                placeholder(t('Appears as soon as a light is on.'))
            ),
        },
        {
            key: 'climate',
            label: t('Climate active'),
            node: climateOn.length ? (
                <ClimateCard
                    icon={climateIcon}
                    devices={climateOn}
                    roomName={roomName}
                />
            ) : (
                placeholder(t('Appears as soon as a climate device is switched on.'))
            ),
        },
        {
            key: 'open',
            label: t('Open windows & doors'),
            node: open.length ? (
                <OpenCard
                    devices={open}
                    roomName={roomName}
                />
            ) : (
                placeholder(t('Appears as soon as a window or door is open.'))
            ),
        },
        {
            key: 'problems',
            label: t('Faults'),
            node: problems.length ? (
                <ProblemsCard
                    devices={problems}
                    roomName={roomName}
                />
            ) : (
                placeholder(t('Appears for unreachable or faulty devices.'))
            ),
        },
        {
            key: 'batteries',
            label: t('Battery low'),
            node: weakBatteries.length ? (
                <StatusCard
                    id="home-batteries"
                    title={`🪫 ${tn(weakBatteries.length, '{n} battery low', '{n} batteries low')}`}
                >
                    <BatteryList
                        items={weakBatteries}
                        rooms={model.rooms}
                        states={states}
                    />
                </StatusCard>
            ) : (
                placeholder(t('Appears as soon as a battery is low (reported by the device or at most 20 %).'))
            ),
        },
        {
            key: 'detections',
            label: t('Just detected (cameras)'),
            node: detections.length ? (
                <RecentDetectionsCard
                    detections={detections}
                    cameras={model.cameras || []}
                    onOpen={setOpenCamera}
                />
            ) : (
                placeholder(t('Appears when a camera detects something (event picture up to 10 minutes old).'))
            ),
        },
    ];
    // Reihenfolge nach Dringlichkeit (gilt, solange keine eigene Anordnung gespeichert ist):
    // Frische Kamera-Erkennung vor dem Wetter; dann Offenes und Laufendes; Batterien/Störungen zuletzt
    const pick = (list: SectionDef[], keys: string[]): SectionDef[] =>
        keys.flatMap(k => list.filter(x => x.key === k || (k === 'forecast' && x.key.startsWith('forecast-'))));
    const allSections = [...overviewSections, ...mainSections];
    const overviewOrdered = pick(allSections, ['detections', 'weather', 'energy', 'forecast']);
    const mainOrdered = pick(allSections, [
        'favorites',
        'open',
        'lights',
        'climate',
        'playing',
        'problems',
        'batteries',
    ]);
    // Standardbreiten im Desktop-Raster: Übersichtskarten und kurze Listen je ein Drittel
    const thirds = new Set([
        'weather',
        'energy',
        'playing',
        'climate',
        'open',
        'problems',
        'batteries',
        'detections',
        'lights',
    ]);
    const deskOrder = [
        'detections',
        'weather',
        'energy',
        'forecast',
        'favorites',
        'open',
        'lights',
        'climate',
        'playing',
        'problems',
        'batteries',
    ];
    const deskSections: SectionDef[] = [...overviewSections, ...mainSections]
        .map(sec => ({
            ...sec,
            width: thirds.has(sec.key) || sec.key.startsWith('forecast-') ? ('third' as const) : ('full' as const),
        }))
        .sort(
            (x, y) =>
                deskOrder.indexOf(x.key.startsWith('forecast-') ? 'forecast' : x.key) -
                deskOrder.indexOf(y.key.startsWith('forecast-') ? 'forecast' : y.key),
        );
    const allQuiet =
        !editing && lightsOn.length + climateOn.length + open.length + problems.length + weakBatteries.length === 0;

    const hint = (
        <>
            {withoutRoom > 0 && !hintHidden && (
                // Verwaltungshinweis: dezent am Ende der Seite, nicht zwischen den Inhalten
                <div className="hint-row hint-row--subtle">
                    <button
                        type="button"
                        className="hint"
                        onClick={() => onNavigate('rooms/_none')}
                    >
                        {tn(
                            withoutRoom,
                            '{n} device without room – tap to view',
                            '{n} devices without room – tap to view',
                        )}
                    </button>
                    {model.editable && (
                        <button
                            type="button"
                            className="iconbtn hint-row__close"
                            aria-label={t('Hide hint')}
                            title={t('Hide hint')}
                            onClick={() => connection.edit({ kind: 'ui', patch: { hideNoRoomHint: true } })}
                        >
                            ✕
                        </button>
                    )}
                </div>
            )}
            {withoutRoom > 0 && hintHidden && editing && (
                <button
                    type="button"
                    className="linkbtn"
                    onClick={() => connection.edit({ kind: 'ui', patch: { hideNoRoomHint: null } })}
                >
                    {tn(
                        withoutRoom,
                        'Show the hint “{n} device without room” again',
                        'Show the hint “{n} devices without room” again',
                    )}
                </button>
            )}
        </>
    );

    const openedCamera = model.cameras?.find(c => c.id === openCamera);
    const cameraSheet = openedCamera && (
        <CameraSheet
            camera={openedCamera}
            onClose={() => setOpenCamera(undefined)}
        />
    );

    return (
        <>
            <div className="titlebar titlebar--split">
                <h1 className="title">{t('My home')}</h1>
                <EditButton />
            </div>
            <EditBanner
                text={t('Drag sections and favorites by the handle ⠿, hide or show sections, tap a tile to adjust it')}
            />
            <EditTip />
            {dashboard ? (
                // Desktop: Kennzahlen als Leiste, darunter ein Raster mit frei wählbarer Breite je Karte
                <div className="home home--dashboard">
                    <div className="home__kpis">
                        <CustomSections
                            view="home.top"
                            sections={kpiSections}
                        />
                    </div>
                    <CustomSections
                        view="home.desk"
                        grid
                        className="csecs home__desk"
                        sections={deskSections}
                    />
                    {allQuiet && <p className="empty">{t('All quiet – no lights on, everything closed.')}</p>}
                    {hint}
                </div>
            ) : (
                <div className="home">
                    <div className="home__overview">
                        <CustomSections
                            view="home.overview"
                            className="csecs csecs--stack"
                            sections={[...kpiSections, ...overviewOrdered]}
                        />
                    </div>
                    <div className="home__main">
                        <CustomSections
                            view="home.main"
                            className="csecs home__sections"
                            sections={mainOrdered}
                        />
                        {allQuiet && <p className="empty">{t('All quiet – no lights on, everything closed.')}</p>}
                    </div>
                    <div className="home__hint">{hint}</div>
                </div>
            )}
            {cameraSheet}
        </>
    );
}

/** Raum und Zustand als Kurzinfo: "offen · Küche" */
function detailWithRoom(text: string, room: string | undefined): string {
    return [text, room].filter(Boolean).join(' · ');
}

/**
 * "Eingeschaltete Lichter": eine Zeile je Raum ("Ambiente · 11 an") mit "Aus", oben "Alle aus".
 * Keine Namenslisten – Antippen öffnet den Raum mit den einzelnen Lampen.
 */
function LightsSection({
    lights,
    onNavigate,
}: {
    lights: SvDevice[];
    onNavigate: (path: string) => void;
}): React.JSX.Element {
    const { model, states } = useConnection();
    const groups = groupByRoom(lights, model?.rooms || []);
    return (
        <StatusCard
            id="home-lights"
            title={`💡 ${tn(lights.length, '{n} light on', '{n} lights on')}`}
            action={
                groups.length > 1
                    ? { label: t('All off'), onClick: () => switchLights(lights, false, states) }
                    : undefined
            }
            rows={groups.map(g => ({
                key: g.roomId ?? '_none',
                icon: 'light',
                name: g.name,
                detail: g.devices.length === 1 ? g.devices[0].name : t('{n} on', { n: g.devices.length }),
                onOpen: () => onNavigate(`rooms/${g.roomId ? encodeURIComponent(g.roomId) : '_none'}`),
                action: {
                    label: t('Off'),
                    ariaLabel: `${g.name}: ${g.devices.length === 1 ? t('switch the light off') : t('switch all lights off')}`,
                    onClick: () => switchLights(g.devices, false, states, g.name),
                },
            }))}
        />
    );
}

/** Gerät ausschalten (Klima, Medien) mit "Rückgängig" */
function turnOff(device: SvDevice, ref: SvStateRef, value: boolean, undo: boolean | undefined): void {
    connection.setState(ref.id, value);
    showToast(
        `${device.name} ${value ? t('paused') : t('switched off')}`,
        undo === undefined ? undefined : () => connection.setState(ref.id, undo),
    );
}

/** "Klima aktiv": Gerät, Betriebsart und Raum, Schnellaktion "Aus" */
function ClimateCard({
    icon,
    devices,
    roomName,
}: {
    icon: string;
    devices: SvDevice[];
    roomName: (id: string | null) => string | undefined;
}): React.JSX.Element {
    const { states } = useConnection();
    const openDetail = useOpenDetail();
    const off = (d: SvDevice): void => {
        const sw = switchState(d);
        if (sw) {
            turnOff(d, sw, false, true);
        }
    };
    return (
        <StatusCard
            id="home-climate"
            title={`${icon} ${tn(devices.length, '{n} climate device on', '{n} climate devices on')}`}
            action={devices.length > 1 ? { label: t('All off'), onClick: () => devices.forEach(off) } : undefined}
            rows={devices.map(d => ({
                key: d.id,
                icon: iconForType(d.type),
                name: d.name,
                detail: detailWithRoom(acSummary(d, states), roomName(d.roomId)),
                onOpen: () => openDetail(d.id),
                action: switchState(d)
                    ? { label: t('Off'), ariaLabel: t('Switch {name} off', { name: d.name }), onClick: () => off(d) }
                    : undefined,
            }))}
        />
    );
}

/** "Offene Fenster & Türen": je Fenster/Tür mit Zustand und Raum */
function OpenCard({
    devices,
    roomName,
}: {
    devices: SvDevice[];
    roomName: (id: string | null) => string | undefined;
}): React.JSX.Element {
    const { states } = useConnection();
    const openDetail = useOpenDetail();
    return (
        <StatusCard
            id="home-open"
            title={`🪟 ${t('{n} open', { n: devices.length })}`}
            rows={devices.map(d => {
                const value = valueState(d);
                return {
                    key: d.id,
                    icon: iconForType(d.type),
                    name: d.name,
                    detail: detailWithRoom(
                        value ? formatValue(value, states[value.id]) : t('open'),
                        roomName(d.roomId),
                    ),
                    onOpen: () => openDetail(d.id),
                };
            })}
        />
    );
}

/** "Läuft gerade": Player mit Titel und Raum, Schnellaktion "Pause" */
function PlayingCard({
    devices,
    roomName,
}: {
    devices: SvDevice[];
    roomName: (id: string | null) => string | undefined;
}): React.JSX.Element {
    const { states } = useConnection();
    const openDetail = useOpenDetail();
    const pauseRef = (d: SvDevice): SvStateRef | undefined =>
        d.states.find(st => st.name === 'PAUSE' && st.write) ??
        d.states.find(st => st.name === 'STATE' && st.write && st.type === 'boolean');
    return (
        <StatusCard
            id="home-playing"
            title={`🎵 ${tn(devices.length, '{n} player playing', '{n} players playing')}`}
            rows={devices.map(d => {
                const ref = pauseRef(d);
                return {
                    key: d.id,
                    icon: iconForType(d.type),
                    name: d.name,
                    detail: detailWithRoom(mediaSummary(d, states).replace(/^▶ /, ''), roomName(d.roomId)),
                    onOpen: () => openDetail(d.id),
                    action: ref
                        ? {
                              label: t('Pause'),
                              ariaLabel: t('Pause {name}', { name: d.name }),
                              onClick: () =>
                                  ref.name === 'PAUSE'
                                      ? turnOff(d, ref, true, undefined)
                                      : turnOff(d, ref, false, true),
                          }
                        : undefined,
                };
            })}
        />
    );
}

/** "Störungen": Gerät, Art der Störung und Raum */
function ProblemsCard({
    devices,
    roomName,
}: {
    devices: SvDevice[];
    roomName: (id: string | null) => string | undefined;
}): React.JSX.Element {
    const { states } = useConnection();
    const openDetail = useOpenDetail();
    return (
        <StatusCard
            id="home-problems"
            title={`⚠️ ${tn(devices.length, '{n} fault', '{n} faults')}`}
            rows={devices.map(d => ({
                key: d.id,
                icon: iconForType(d.type),
                tone: 'warn',
                name: d.name,
                detail: detailWithRoom([...new Set(warnings(d, states))].join(', '), roomName(d.roomId)),
                onOpen: () => openDetail(d.id),
            }))}
        />
    );
}

interface Kpi {
    key: string;
    icon: string;
    value: string;
    label: string;
    onClick?: (() => void) | undefined;
    warn?: boolean;
}

function KpiTile({ kpi }: { kpi: Kpi }): React.JSX.Element {
    const content = (
        <>
            <span
                className="kpi__icon"
                aria-hidden="true"
            >
                <Icon
                    name={kpi.icon}
                    size={16}
                />
            </span>
            <span className="kpi__value">{kpi.value}</span>
            <span className="kpi__label">{kpi.label}</span>
        </>
    );
    const className = `kpi${kpi.warn ? ' kpi--warn' : ''}`;
    return (
        <div role="listitem">
            {kpi.onClick ? (
                <button
                    type="button"
                    className={className}
                    onClick={kpi.onClick}
                >
                    {content}
                </button>
            ) : (
                <div className={className}>{content}</div>
            )}
        </div>
    );
}
