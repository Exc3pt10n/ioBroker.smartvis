import { t } from '../../../src/shared/i18n';
import { useEffect, useRef, useState } from 'react';
import type {
    SvCamera,
    SvCameraSetting,
    SvCameraVideo,
    SvSecurityStation,
    SvStateRef,
} from '../../../src/shared/protocol';
import {
    cameraEvents,
    cameraInfo,
    eventTime,
    liveStartTimeout,
    liveStreamUrl,
    shortEventTime,
    signalText,
    stationAlarm,
    stopOnClose,
    talkInfo,
    videoInfo,
    zoomFactors,
    type CameraEvent,
} from '../cameras';
import { connection, useConnection } from '../connection';
import { webUrl } from '../web';
import { SelectState } from '../views/DeviceDetail';
import { Icon } from './Icon';
import { Sheet } from './Sheet';
import { Slider } from './Slider';
import { Toggle } from './Toggle';
import { showToast } from './Toast';

/** How often a tile loads the current frame anew (Frigate) */
const FRAME_REFRESH_MS = 10_000;
/** After a failed load (web extension missing, Frigate away) less often */
const FRAME_RETRY_MS = 60_000;

/**
 * A current frame, loaded anew every `FRAME_REFRESH_MS` while the page is visible. The new one replaces the old
 * only once it has loaded, so the tile does not flicker; `src` stays undefined as long as none could be loaded.
 */
function useCurrentFrame(url: string | undefined): { src?: string; ts?: number } {
    const [frame, setFrame] = useState<{ url?: string; src?: string; ts?: number }>({});
    useEffect(() => {
        if (!url) {
            return;
        }
        let stopped = false;
        let timer: number | undefined;
        const schedule = (ms: number): void => {
            if (!stopped) {
                timer = window.setTimeout(load, ms);
            }
        };
        function load(): void {
            if (document.hidden) {
                schedule(FRAME_REFRESH_MS);
                return;
            }
            const ts = Date.now();
            const next = `${url}${url!.includes('?') ? '&' : '?'}t=${ts}`;
            const img = new Image();
            img.onload = () => {
                if (!stopped) {
                    setFrame({ url, src: next, ts });
                }
                schedule(FRAME_REFRESH_MS);
            };
            img.onerror = () => schedule(FRAME_RETRY_MS);
            img.src = next;
        }
        load();
        return () => {
            stopped = true;
            window.clearTimeout(timer);
        };
    }, [url]);
    // A frame of another address (camera switched off, other camera) does not count
    return url && frame.url === url ? frame : {};
}

/** Ereignisbild mit Platzhalter, falls (noch) keines vorhanden ist oder das Laden scheitert; dann ggf. `fallback` */
export function CameraImage({
    src,
    fallback,
    alt,
    className,
    onFail,
}: {
    src?: string;
    fallback?: string;
    alt: string;
    className: string;
    onFail?: () => void;
}): React.JSX.Element {
    const [failed, setFailed] = useState<string | undefined>();
    if (src && failed === src && fallback && fallback !== src) {
        return (
            <CameraImage
                src={fallback}
                alt={alt}
                className={className}
            />
        );
    }
    if (!src || failed === src) {
        return (
            <div
                className={`${className} camera__placeholder`}
                role="img"
                aria-label={`${alt}: ${t('no picture')}`}
            >
                📷
            </div>
        );
    }
    return (
        <img
            className={className}
            src={src}
            alt={alt}
            loading="lazy"
            onError={() => {
                setFailed(src);
                onFail?.();
            }}
        />
    );
}

/** Kachel mit letztem Ereignisbild, Name und Status; Antippen öffnet die Kamera */
export function CameraTile({ camera, onOpen }: { camera: SvCamera; onOpen: () => void }): React.JSX.Element {
    const { states } = useConnection();
    const info = cameraInfo(camera, states);
    const frame = useCurrentFrame(
        camera.frameUrl && !info.disabled ? `${webUrl(camera.frameUrl)}?height=360` : undefined,
    );
    const badge = info.status ?? (info.events.length ? info.events.join(' · ') : undefined);
    const ts = frame.ts ?? info.imageTs;
    return (
        <button
            type="button"
            className={`camera${info.disabled || !info.online ? ' camera--off' : ''}${info.events.length ? ' camera--event' : ''}`}
            onClick={onOpen}
            aria-label={`${camera.name}${badge ? `, ${badge}` : ''}`}
        >
            <CameraImage
                className="camera__img"
                src={info.disabled ? undefined : (frame.src ?? info.image)}
                alt={camera.name}
            />
            {badge && (
                <span className={`camera__badge${info.events.length && !info.status ? ' camera__badge--event' : ''}`}>
                    {badge}
                </span>
            )}
            <span className="camera__bar">
                <span className="camera__name">{camera.name}</span>
                {ts && !info.disabled && (
                    <span
                        className="camera__time"
                        title={t(camera.pictureUsable || frame.ts ? 'Picture from {time}' : 'Last event {time}', {
                            time: eventTime(ts),
                        })}
                    >
                        {shortEventTime(ts)}
                    </span>
                )}
            </span>
        </button>
    );
}

/** Kameras als Raster; die Detailansicht öffnet sich als Sheet */
export function CameraGrid({ cameras }: { cameras: SvCamera[] }): React.JSX.Element {
    const [open, setOpen] = useState<string | undefined>();
    const camera = cameras.find(c => c.id === open);
    return (
        <>
            <div className="cameras">
                {cameras.map(c => (
                    <CameraTile
                        key={c.id}
                        camera={c}
                        onOpen={() => setOpen(c.id)}
                    />
                ))}
            </div>
            {camera && (
                <CameraSheet
                    camera={camera}
                    onClose={() => setOpen(undefined)}
                />
            )}
        </>
    );
}

/** Sicherheitsmodus einer Station (Zuhause, Abwesend …) und Alarm */
export function StationRow({ station }: { station: SvSecurityStation }): React.JSX.Element | null {
    const { states } = useConnection();
    if (!station.guardMode) {
        return null;
    }
    return (
        <div className={`camera__station${stationAlarm(station, states) ? ' camera__station--alarm' : ''}`}>
            {station.guardMode.write ? (
                <SelectState
                    state={station.guardMode}
                    label={`🛡️ ${station.name}`}
                />
            ) : (
                <span>
                    🛡️ {station.name}: {station.guardMode.states?.[String(states[station.guardMode.id]?.val)] ?? '–'}
                </span>
            )}
        </div>
    );
}

/**
 * Detailansicht einer Kamera: großes Ereignisbild, Status, Livestream (go2rtc-Seite des eusec-Adapters),
 * Kamera an/aus, Licht und Schwenken. Ein gestarteter Stream wird beim Schließen beendet (Akku schonen), wenn der
 * Adapter das ohne Zuschauer nicht selbst tut.
 */
/** Danach sagt die Ansicht, dass der Start noch dauern kann */
const LIVE_SLOW_MS = 20_000;
/** Uhren von Browser und ioBroker-Host gehen selten genau gleich */
const CLOCK_TOLERANCE_MS = 2000;

export function CameraSheet({ camera, onClose }: { camera: SvCamera; onClose: () => void }): React.JSX.Element {
    const { states, model } = useConnection();
    const info = cameraInfo(camera, states);
    const [live, setLive] = useState(false);
    const liveRef = useRef(false);
    // Frigate: live picture as MJPEG while the view is open (the connection ends with the <img>)
    const [mjpegFailed, setMjpegFailed] = useState(false);
    const mjpeg =
        camera.mjpegUrl && !info.disabled && !mjpegFailed ? `${webUrl(camera.mjpegUrl)}?height=540` : undefined;
    useEffect(() => {
        liveRef.current = live;
    }, [live]);

    // Beim Schließen: laufenden Stream beenden. Abhängig nur von der State-ID – das Kamera-Objekt ist nach
    // jedem neuen Model (z. B. nach einer Neu-Erkennung) ein anderes, das darf den Stream nicht beenden.
    const stopId = camera.liveStop?.id;
    // Seit wann der Player offen ist; undefined = (noch) nicht
    const watchedSince = useRef<number | undefined>(undefined);
    const cameraRef = useRef(camera);
    useEffect(() => {
        cameraRef.current = camera;
    }, [camera]);
    useEffect(
        () => () => {
            if (liveRef.current && stopId && stopOnClose(cameraRef.current, watchedSince.current, Date.now())) {
                connection.setState(stopId, true);
            }
        },
        [stopId],
    );

    // Stream bereit: Adresse vorhanden und – wenn der Adapter das meldet (eufy-next) – Stream wirklich aktiv. Sonst
    // lädt der Player zu früh (Akku-Kameras brauchen zum Aufwachen einige Sekunden) und zeigt nur "Error".
    const ready = !!info.liveUrl && info.liveActive !== false;
    // eusec beendet den Stream nach der eingestellten Höchstdauer (Standard 120 s) und löscht die Adresse
    const [sawReady, setSawReady] = useState(false);
    if (live && ready && !sawReady) {
        setSawReady(true);
    }
    const ended = live && sawReady && !ready;
    const watching = live && ready;
    useEffect(() => {
        watchedSince.current = watching ? Date.now() : undefined;
    }, [watching]);
    // Start ohne Erfolg: Fehlermeldung des Adapters oder nach einer Wartezeit kein aktiver Stream
    const [timedOut, setTimedOut] = useState(false);
    const [slow, setSlow] = useState(false);
    const startTimeout = liveStartTimeout(camera);
    const [attempt, setAttempt] = useState(0);
    const [startedAt, setStartedAt] = useState(0);
    useEffect(() => {
        if (!live || sawReady) {
            return;
        }
        const timer = window.setTimeout(() => setTimedOut(true), startTimeout);
        const slowTimer = window.setTimeout(() => setSlow(true), LIVE_SLOW_MS);
        return () => {
            window.clearTimeout(timer);
            window.clearTimeout(slowTimer);
        };
    }, [live, sawReady, attempt, startTimeout]);
    // Fehlermeldung nur, wenn sie zu diesem Versuch gehört (eufy-next leert sie erst kurz nach dem neuen Start)
    const startError =
        info.liveError && (info.liveErrorTs ?? 0) >= startedAt - CLOCK_TOLERANCE_MS ? info.liveError : undefined;
    const failed = live && !sawReady && (timedOut || (!!startError && info.liveActive === false));

    const startLive = (): void => {
        if (camera.liveStart) {
            connection.setState(camera.liveStart.id, true);
            setSawReady(false);
            setTimedOut(false);
            setSlow(false);
            setAttempt(n => n + 1);
            setStartedAt(Date.now());
            setLive(true);
        }
    };
    const stopLive = (): void => {
        if (camera.liveStop) {
            connection.setState(camera.liveStop.id, true);
        }
        setLive(false);
    };
    const room = model?.rooms.find(r => r.id === camera.roomId)?.name;
    const station = model?.securityStations?.find(s => s.id === camera.stationId);
    const ptz = camera.panLeft || camera.panRight || camera.tiltUp || camera.tiltDown;
    const talk = talkInfo(camera, states);
    const events = model ? cameraEvents(model, states).filter(e => e.cameraId === camera.id) : [];
    const press = (ref: typeof camera.panLeft): void => {
        if (ref) {
            connection.setState(ref.id, true);
        }
    };

    return (
        <Sheet
            title={camera.name}
            subtitle={[room, t('Camera')].filter(Boolean).join(' · ')}
            onClose={onClose}
        >
            <div className="camera__detail">
                {live ? (
                    ready && info.liveUrl ? (
                        <div className="camera__live">
                            <iframe
                                className="camera__frame"
                                src={liveStreamUrl(info.liveUrl)}
                                title={`${t('Livestream')} ${camera.name}`}
                                allow="autoplay; fullscreen"
                            />
                            <p className="detail__note">
                                {t('No sound? Tap the speaker in the video – the browser starts videos muted.')}
                            </p>
                            <a
                                className="linkbtn"
                                href={liveStreamUrl(info.liveUrl)}
                                target="_blank"
                                rel="noreferrer"
                            >
                                {t('Open livestream in a new window')} ↗
                            </a>
                        </div>
                    ) : (
                        <div className="camera__big camera__placeholder camera__waiting">
                            {failed ? (
                                <span>
                                    {t('The livestream did not start')}
                                    <small>
                                        {startError ||
                                            t(
                                                'The camera did not deliver a stream. Battery cameras sometimes do not wake up, or the stream is already running in the eufy app. Details are in the log of the camera adapter.',
                                            )}
                                    </small>
                                    <button
                                        type="button"
                                        className="action action--small camera__retry"
                                        onClick={startLive}
                                    >
                                        {t('Try again')}
                                    </button>
                                </span>
                            ) : ended ? (
                                <span>
                                    {t('Livestream ended')}
                                    <small>
                                        {camera.adapter === 'eusec'
                                            ? t(
                                                  'eusec limits the duration (setting “Max camera livestream duration”, default 120 s)',
                                              )
                                            : startError ||
                                              t('The adapter limits the duration to save the battery (default 120 s)')}
                                    </small>
                                    {camera.liveEndsUnwatched && !startError && (
                                        <small>
                                            {t(
                                                'If only the connection to the camera was interrupted, the picture comes back by itself after a few seconds.',
                                            )}
                                        </small>
                                    )}
                                </span>
                            ) : (
                                <span>
                                    {t('Starting stream …')}
                                    {slow && (
                                        <small>
                                            {t(
                                                'This can take a moment: battery cameras do not always wake up at once.',
                                            )}
                                        </small>
                                    )}
                                </span>
                            )}
                        </div>
                    )
                ) : mjpeg ? (
                    <CameraImage
                        className="camera__big"
                        src={mjpeg}
                        fallback={info.image}
                        onFail={() => setMjpegFailed(true)}
                        alt={t('Live picture of {name}', { name: camera.name })}
                    />
                ) : (
                    <CameraImage
                        className="camera__big"
                        src={info.disabled ? undefined : info.image}
                        alt={
                            camera.snapshot
                                ? t('Still image from the livestream of {name}', { name: camera.name })
                                : t('Last picture of {name}', { name: camera.name })
                        }
                    />
                )}
                <p className="detail__note">
                    {info.status
                        ? info.status
                        : info.events.length
                          ? t('Just detected: {events}', { events: info.events.join(', ') })
                          : mjpeg
                            ? t('Live picture')
                            : info.imageTs
                              ? t(camera.pictureUsable ? 'Picture from {time}' : 'Last event {time}', {
                                    time: eventTime(info.imageTs),
                                })
                              : camera.pictureUsable
                                ? t('No picture yet')
                                : t('No event yet')}
                    {info.battery !== undefined ? ` · 🔋 ${Math.round(info.battery)} %` : ''}
                    {info.signal !== undefined ? ` · 📶 ${signalText(info.signal)}` : ''}
                </p>
                {!live && !info.disabled && camera.liveStart && !camera.pictureUsable && (
                    <p className="detail__note">
                        {info.snapshotTs
                            ? t('Picture from the livestream {time}', { time: eventTime(info.snapshotTs) })
                            : t(
                                  'No picture yet: SmartVis saves a still image for the tile during the next livestream.',
                              )}
                    </p>
                )}
                <div className="detail__controls">
                    {camera.pictureRefresh?.write && !info.disabled && (
                        <div>
                            <button
                                type="button"
                                className="action"
                                onClick={() => {
                                    connection.setState(camera.pictureRefresh!.id, true);
                                    showToast(`${camera.name}: ${t('taking current picture …')}`);
                                }}
                            >
                                <Icon
                                    name="camera"
                                    size={18}
                                />{' '}
                                {t('Current picture')}
                            </button>
                            {info.battery !== undefined && (
                                <p className="detail__note">{t('Wakes the battery camera – use sparingly.')}</p>
                            )}
                        </div>
                    )}
                    {camera.liveStart && !info.disabled && (
                        <button
                            type="button"
                            className="action action--primary"
                            onClick={live && !ended ? stopLive : startLive}
                        >
                            <Icon
                                name={live && !ended ? 'stop' : 'play'}
                                size={18}
                            />{' '}
                            {ended ? t('Keep watching') : live ? t('Stop livestream') : t('Livestream')}
                        </button>
                    )}
                    {ptz && !info.disabled && (
                        <div
                            className="camera__ptz"
                            role="group"
                            aria-label={t('Pan camera')}
                        >
                            <button
                                type="button"
                                className="csec__btn camera__ptz-up"
                                disabled={!camera.tiltUp}
                                aria-label={t('Tilt up')}
                                onClick={() => press(camera.tiltUp)}
                            >
                                ▲
                            </button>
                            <button
                                type="button"
                                className="csec__btn camera__ptz-left"
                                disabled={!camera.panLeft}
                                aria-label={t('Pan left')}
                                onClick={() => press(camera.panLeft)}
                            >
                                ◀
                            </button>
                            <button
                                type="button"
                                className="csec__btn camera__ptz-right"
                                disabled={!camera.panRight}
                                aria-label={t('Pan right')}
                                onClick={() => press(camera.panRight)}
                            >
                                ▶
                            </button>
                            <button
                                type="button"
                                className="csec__btn camera__ptz-down"
                                disabled={!camera.tiltDown}
                                aria-label={t('Tilt down')}
                                onClick={() => press(camera.tiltDown)}
                            >
                                ▼
                            </button>
                        </div>
                    )}
                    {camera.zoom?.write && !info.disabled && <ZoomControl zoom={camera.zoom} />}
                    {talk && !info.disabled && (
                        <div>
                            {talk.secure && (
                                <a
                                    className="action camera__talk"
                                    href={talk.url}
                                    target="_blank"
                                    rel="noreferrer"
                                >
                                    🎙️ {t('Talk')} ↗
                                </a>
                            )}
                            <p className="detail__note">
                                {talk.secure
                                    ? t(
                                          'Opens a page that sends your microphone to the camera until you close it. Wakes the camera.',
                                      )
                                    : t(
                                          'Talking through the camera needs HTTPS: turn it on for the player in the settings of eufy-next.',
                                      )}
                            </p>
                        </div>
                    )}
                    {camera.enabled?.write && (
                        <Toggle
                            state={camera.enabled}
                            label={t('Camera switched on')}
                            hint={t('Off = privacy mode, no recordings')}
                        />
                    )}
                    {camera.light?.write && !info.disabled && (
                        <Toggle
                            state={camera.light}
                            label={t('Light')}
                        />
                    )}
                    {station?.guardMode && <StationRow station={station} />}
                </div>
                {(camera.recording || camera.clip) && (
                    <div className="camera__videos">
                        <h3 className="info__subtitle">{t('Videos')}</h3>
                        {camera.recording && (
                            <CameraVideo
                                video={camera.recording}
                                title={t('Recording of the last event')}
                                action={t('Load recording')}
                                busy={t('Loading recording …')}
                                disabled={info.disabled}
                            />
                        )}
                        {camera.clip && (
                            <CameraVideo
                                video={camera.clip}
                                title={t('Clip')}
                                action={t('Record clip')}
                                busy={t('Recording clip …')}
                                hint={
                                    info.battery !== undefined
                                        ? t('Wakes the battery camera – use sparingly.')
                                        : undefined
                                }
                                disabled={info.disabled}
                            />
                        )}
                    </div>
                )}
                {events.length > 0 && (
                    <div className="camera__videos">
                        <h3 className="info__subtitle">{t('Recent events')}</h3>
                        <CameraEvents events={events} />
                    </div>
                )}
                {camera.settings && camera.settings.length > 0 && <CameraSettings settings={camera.settings} />}
            </div>
        </Sheet>
    );
}

/** Zoomfaktor; zeigt den zuletzt gesendeten, die Kamera meldet ihren nicht */
function ZoomControl({ zoom }: { zoom: SvStateRef }): React.JSX.Element {
    const { states } = useConnection();
    const current = Number(states[zoom.id]?.val);
    return (
        <div
            className="segmented camera__zoom"
            role="group"
            aria-label={t('Zoom')}
        >
            {zoomFactors(zoom).map(f => (
                <button
                    key={f}
                    type="button"
                    aria-label={t('Zoom {n}×', { n: f })}
                    aria-pressed={current === f}
                    className={current === f ? 'segmented--active' : ''}
                    onClick={() => connection.setState(zoom.id, f)}
                >
                    {f}×
                </button>
            ))}
        </div>
    );
}

/** Aufnahme der Kamera oder Clip: Taste, Fortschritt, Fehler und das letzte Video */
function CameraVideo({
    video,
    title,
    action,
    busy,
    hint,
    disabled,
}: {
    video: SvCameraVideo;
    title: string;
    action: string;
    busy: string;
    hint?: string;
    disabled: boolean;
}): React.JSX.Element | null {
    const { states } = useConnection();
    const info = videoInfo(video, states);
    const [failed, setFailed] = useState<string | undefined>();
    if (disabled && !info.src) {
        return null;
    }
    return (
        <div className="camera__video">
            {!disabled && (
                <button
                    type="button"
                    className="action"
                    disabled={info.busy}
                    onClick={() => connection.setState(video.start.id, true)}
                >
                    {info.busy ? busy : action}
                </button>
            )}
            {hint && !disabled && <p className="detail__note">{hint}</p>}
            {info.error && !info.busy && (
                <p
                    className="detail__note"
                    role="alert"
                >
                    {t('That did not work: {error}', { error: info.error })}
                </p>
            )}
            {info.src && (
                <>
                    {failed === info.src ? (
                        <p className="detail__note">
                            {t('This browser cannot play the video (the camera may record in H.265).')}
                        </p>
                    ) : (
                        <video
                            key={info.src}
                            className="camera__big"
                            src={info.src}
                            controls
                            playsInline
                            preload="metadata"
                            aria-label={title}
                            onError={() => setFailed(info.src)}
                        />
                    )}
                    <p className="detail__note">
                        {title}
                        {info.ts ? ` · ${eventTime(info.ts)}` : ''}
                        <a
                            className="linkbtn"
                            href={info.src}
                            target="_blank"
                            rel="noreferrer"
                        >
                            {t('Open video')} ↗
                        </a>
                    </p>
                </>
            )}
        </div>
    );
}

/** So viele Ereignisse zeigt die Liste zuerst */
const EVENTS_SHOWN = 6;

/**
 * Letzte Ereignisse mit Bild; Antippen vergrößert das Bild. `onOpen`: führt von dort zur Kamera (Liste aller Kameras).
 */
export function CameraEvents({
    events,
    onOpen,
}: {
    events: CameraEvent[];
    onOpen?: (cameraId: string) => void;
}): React.JSX.Element {
    const [all, setAll] = useState(false);
    const [selected, setSelected] = useState<string | undefined>();
    const list = all ? events : events.slice(0, EVENTS_SHOWN);
    return (
        <>
            <ul className="camera__events">
                {list.map(e => {
                    const big = selected === e.key;
                    const cameraId = e.cameraId;
                    return (
                        <li
                            key={e.key}
                            className={big ? 'camera__event camera__event--big' : 'camera__event'}
                        >
                            <button
                                type="button"
                                className="camera__eventbtn"
                                aria-expanded={big}
                                onClick={() => setSelected(big ? undefined : e.key)}
                            >
                                <CameraImage
                                    className="camera__eventimg"
                                    src={e.image}
                                    alt={`${e.label} ${e.name}`}
                                />
                                <span className="camera__eventtext">
                                    <strong>{e.label}</strong>
                                    <small>{[onOpen && e.name, eventTime(e.ts)].filter(Boolean).join(' · ')}</small>
                                </span>
                            </button>
                            {big && onOpen && cameraId && (
                                <button
                                    type="button"
                                    className="action action--small"
                                    onClick={() => onOpen(cameraId)}
                                >
                                    {t('Open camera')}
                                </button>
                            )}
                        </li>
                    );
                })}
            </ul>
            {events.length > EVENTS_SHOWN && (
                <button
                    type="button"
                    className="linkbtn"
                    onClick={() => setAll(!all)}
                >
                    {all ? t('Show fewer') : t('Show all {n}', { n: events.length })}
                </button>
            )}
        </>
    );
}

/** Ereignisliste aller Kameras; öffnet die Kamera als Sheet */
export function CameraEventList({
    events,
    cameras,
}: {
    events: CameraEvent[];
    cameras: SvCamera[];
}): React.JSX.Element {
    const [open, setOpen] = useState<string | undefined>();
    const camera = cameras.find(c => c.id === open);
    return (
        <>
            <CameraEvents
                events={events}
                onOpen={setOpen}
            />
            {camera && (
                <CameraSheet
                    camera={camera}
                    onClose={() => setOpen(undefined)}
                />
            )}
        </>
    );
}

const SETTING_GROUPS: { key: SvCameraSetting['group']; label: string }[] = [
    { key: 'detection', label: t('Detection') },
    { key: 'recording', label: t('Recording') },
    { key: 'picture', label: t('Picture & sound') },
    { key: 'notifications', label: t('Notifications') },
];

/** Einheiten der eusec-Datenpunkte lesbar ("sec" → "s") */
function unitText(unit: string | undefined): string {
    return unit === 'sec' ? 's' : (unit ?? '');
}

/**
 * Einstellungen der Kamera, je Gruppe aufklappbar (selten gebraucht, daher eingeklappt).
 * Untereinstellungen erscheinen nur, wenn sie gerade wirken (z. B. Empfindlichkeit bei eingeschalteter Erkennung).
 */
function CameraSettings({ settings }: { settings: SvCameraSetting[] }): React.JSX.Element {
    const { states } = useConnection();
    const active = (s: SvCameraSetting): boolean => {
        if (!s.requires) {
            return true;
        }
        const v = states[s.requires.id]?.val;
        const want = s.requires.value;
        return typeof want === 'boolean'
            ? v === want
            : typeof want === 'string'
              ? String(v) === want
              : Number(v) === want;
    };
    return (
        <div className="camera__settings">
            <h3 className="info__subtitle">{t('Settings')}</h3>
            {SETTING_GROUPS.map(g => {
                const list = settings.filter(s => s.group === g.key && active(s));
                if (!list.length) {
                    return null;
                }
                return (
                    <details
                        key={g.key}
                        className="camera__setgroup"
                    >
                        <summary>
                            {g.label}
                            <span className="group__count">{list.length}</span>
                        </summary>
                        <div className="camera__setlist">
                            {list.map(s => {
                                const ref = s.state;
                                if (ref.type === 'boolean') {
                                    return (
                                        <Toggle
                                            key={ref.id}
                                            state={ref}
                                            label={s.label}
                                            {...(s.hint && { hint: s.hint })}
                                            compact
                                        />
                                    );
                                }
                                if (ref.states && Object.keys(ref.states).length) {
                                    return (
                                        <div key={ref.id}>
                                            <SelectState
                                                state={ref}
                                                label={s.label}
                                            />
                                            {s.hint && <p className="camera__sethint">{s.hint}</p>}
                                        </div>
                                    );
                                }
                                const value = Number(states[ref.id]?.val);
                                return (
                                    <div key={ref.id}>
                                        <Slider
                                            label={s.label}
                                            value={Number.isFinite(value) ? value : undefined}
                                            min={ref.min ?? 0}
                                            max={ref.max ?? 100}
                                            step={ref.step ?? 1}
                                            pending={states[ref.id]?.ack === false}
                                            format={v =>
                                                `${Math.round(v)}${unitText(ref.unit) ? ` ${unitText(ref.unit)}` : ''}`
                                            }
                                            onCommit={v => connection.setState(ref.id, v)}
                                        />
                                        {s.hint && <p className="camera__sethint">{s.hint}</p>}
                                    </div>
                                );
                            })}
                        </div>
                    </details>
                );
            })}
        </div>
    );
}

/**
 * Startseite: Kameras mit laufender oder frischer Erkennung (Ereignisbild jünger als 10 Minuten).
 * Ohne aktuelles Ereignis erscheint nichts – die Kameras stehen im Bereich Sicherheit.
 * Die Detailansicht öffnet die Startseite selbst (onOpen): Die Karte verschwindet, wenn das Ereignisbild älter als
 * 10 Minuten wird – eine darin geöffnete Ansicht würde dann geschlossen und ein laufender Livestream beendet.
 */
export function RecentDetectionsCard({
    detections,
    cameras,
    onOpen,
}: {
    detections: { cameraId: string; ts: number; events: string[] }[];
    cameras: SvCamera[];
    onOpen: (cameraId: string) => void;
}): React.JSX.Element | null {
    const list = detections
        .map(d => ({ ...d, camera: cameras.find(c => c.id === d.cameraId) }))
        .filter((d): d is typeof d & { camera: SvCamera } => !!d.camera);
    if (!list.length) {
        return null;
    }
    return (
        <section
            className="card"
            aria-label={t('Just detected')}
        >
            <h2 className="subtitle">📷 {t('Just detected')}</h2>
            <div className="cameras">
                {list.map(d => (
                    <CameraTile
                        key={d.cameraId}
                        camera={d.camera}
                        onOpen={() => onOpen(d.cameraId)}
                    />
                ))}
            </div>
        </section>
    );
}
