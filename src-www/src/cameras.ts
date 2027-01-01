import { locale, t } from '../../src/shared/i18n';
import type {
    SvCamera,
    SvCameraVideo,
    SvModel,
    SvSecurityStation,
    SvStateRef,
    SvStateValue,
} from '../../src/shared/protocol';
import { fileUrl } from './web';

type States = Record<string, SvStateValue | null>;

/** Nicht leerer Text eines States */
function text(ref: SvStateRef | undefined, states: States): string | undefined {
    const val = ref ? states[ref.id]?.val : undefined;
    return typeof val === 'string' && val.trim() ? val.trim() : undefined;
}

/** Zeitpunkt (ms) aus einem State, 0 oder leer = keiner */
function time(ref: SvStateRef | undefined, states: States): number | undefined {
    const val = ref ? Number(states[ref.id]?.val) : NaN;
    return Number.isFinite(val) && val > 0 ? val : undefined;
}

/** Detected: true, or a count above 0 (Frigate counts the persons, cars … it sees) */
function on(ref: SvStateRef | undefined, states: States): boolean {
    const val = ref ? states[ref.id]?.val : undefined;
    return val === true || (typeof val === 'number' && val > 0);
}

export interface CameraInfo {
    /** Standbild aus dem letzten Livestream (URL mit Zeitstempel gegen Zwischenspeichern) oder undefined */
    image?: string;
    /** Zeitpunkt des Standbilds */
    snapshotTs?: number;
    /** Zeitpunkt des letzten Ereignisses (neues Ereignisbild von eufy) */
    imageTs?: number;
    /** Zeitpunkt der letzten Erkennung; ohne eigene Zeitpunkte des Adapters der des Ereignisbilds */
    eventTs?: number;
    /** Kamera ausgeschaltet (Privatmodus) */
    disabled: boolean;
    online: boolean;
    /** Status in Worten, wenn nicht "Online" */
    status?: string;
    /** Gerade erkannt: Person, Bewegung … */
    events: string[];
    battery?: number;
    /** Signalstärke in dBm */
    signal?: number;
    /** Livestream-Seite (nur während der Stream läuft) */
    liveUrl?: string;
    /** Stream läuft laut Adapter (undefined: der Adapter meldet das nicht) */
    liveActive?: boolean;
    /** Fehlermeldung des Adapters zum Livestream */
    liveError?: string;
    /** Zeitpunkt der Fehlermeldung (eine Meldung vom vorigen Versuch zählt nicht) */
    liveErrorTs?: number;
}

export function cameraInfo(camera: SvCamera, states: States): CameraInfo {
    const pic = camera.picture ? states[camera.picture.id] : undefined;
    const picText = typeof pic?.val === 'string' ? pic.val : undefined;
    const path = picText?.startsWith('/files/') ? picText : undefined;
    // Frigate: the picture itself in the state
    const inline = picText?.startsWith('data:image/') ? picText : undefined;
    const statusVal = camera.status ? states[camera.status.id]?.val : undefined;
    const statusLabel =
        statusVal !== undefined && statusVal !== null
            ? (camera.status?.states?.[String(statusVal)] ?? String(statusVal))
            : undefined;
    const disabled = camera.enabled ? states[camera.enabled.id]?.val === false : statusVal === 2;
    // eusec: Status als Zahl (1 Online, 2 manuell aus …); eufy-next: erreichbar ja/nein
    const online =
        statusVal === undefined || statusVal === null
            ? true
            : typeof statusVal === 'boolean'
              ? statusVal
              : statusVal === 1 || statusVal === 2;
    const events = [
        on(camera.ring, states) && t('Doorbell'),
        on(camera.person, states) && (text(camera.personName, states) ?? t('Person')),
        on(camera.pet, states) && t('Pet'),
        on(camera.crying, states) && t('Crying'),
        on(camera.vehicle, states) && t('Vehicle'),
        on(camera.sound, states) && t('Sound'),
        !on(camera.person, states) && !on(camera.pet, states) && on(camera.motion, states) && t('Motion'),
    ].filter((e): e is string => !!e);
    const battery = camera.battery ? Number(states[camera.battery.id]?.val) : NaN;
    const signal = camera.signal ? states[camera.signal.id]?.val : undefined;
    const live = camera.liveUrl ? states[camera.liveUrl.id]?.val : undefined;
    const liveError = text(camera.liveError, states);
    const imageTs = path || inline ? pic?.ts : undefined;
    return {
        // Die Ereignisbilder von eufy kommen seit 2026 falsch entschlüsselt (Streifen) – nur deren Zeitpunkt zählt
        image: camera.snapshot
            ? `${fileUrl(camera.snapshot.url)}?v=${camera.snapshot.ts}`
            : camera.pictureUsable && path
              ? `${fileUrl(path)}?v=${pic?.ts ?? 0}`
              : camera.pictureUsable
                ? inline
                : undefined,
        snapshotTs: camera.snapshot?.ts,
        imageTs,
        eventTs: camera.eventTimes
            ? camera.eventTimes.reduce<number | undefined>((max, r) => {
                  const ts = time(r, states);
                  return ts !== undefined && ts > (max ?? 0) ? ts : max;
              }, undefined)
            : imageTs,
        disabled,
        online,
        status: disabled
            ? t('Switched off')
            : online
              ? undefined
              : typeof statusVal === 'boolean'
                ? t('Not reachable')
                : statusLabel || 'Offline',
        events,
        battery: Number.isFinite(battery) ? battery : undefined,
        // 0 oder fehlend = nicht gemessen
        signal: typeof signal === 'number' && Number.isFinite(signal) && signal !== 0 ? signal : undefined,
        liveUrl: typeof live === 'string' && /^https?:\/\//.test(live) ? live : undefined,
        ...(camera.liveActive && { liveActive: states[camera.liveActive.id]?.val === true }),
        ...(liveError && {
            liveError,
            liveErrorTs: camera.liveError ? states[camera.liveError.id]?.ts : undefined,
        }),
    };
}

/** Station mit ausgelöstem Alarm? */
/**
 * Signalstärke als Text: negative Werte sind dBm (mit Einschätzung), andere Werte meldet die Kamera in eigener
 * Skala – dann nur der Wert
 */
export function signalText(value: number): string {
    return value < 0 ? `${value} dBm (${signalQuality(value)})` : String(value);
}

/** Signalstärke in Worten (WLAN-Richtwerte: ab −60 dBm gut, ab −70 dBm mittel, darunter schwach) */
export function signalQuality(dbm: number): string {
    if (dbm >= -60) {
        return t('strong signal');
    }
    return dbm >= -70 ? t('medium signal') : t('weak signal');
}

export function stationAlarm(station: SvSecurityStation, states: States): boolean {
    return on(station.alarm, states);
}

/** "heute 14:32", "gestern 08:15" oder "Mo., 12.11. 09:00" */
export function eventTime(ts: number, now = Date.now()): string {
    const d = new Date(ts);
    const today = new Date(now);
    const time = d.toLocaleTimeString(locale(), { hour: '2-digit', minute: '2-digit' });
    const startOfToday = new Date(today.getFullYear(), today.getMonth(), today.getDate()).getTime();
    if (ts >= startOfToday) {
        return t('today {time}', { time });
    }
    if (ts >= startOfToday - 86_400_000) {
        return t('yesterday {time}', { time });
    }
    return `${d.toLocaleDateString(locale(), { weekday: 'short', day: '2-digit', month: '2-digit' })} ${time}`;
}

/** Kurzform für Kacheln: "19:35" (heute), "gestern", sonst Wochentag */
export function shortEventTime(ts: number, now = Date.now()): string {
    const d = new Date(ts);
    const today = new Date(now);
    const startOfToday = new Date(today.getFullYear(), today.getMonth(), today.getDate()).getTime();
    if (ts >= startOfToday) {
        return d.toLocaleTimeString(locale(), { hour: '2-digit', minute: '2-digit' });
    }
    if (ts >= startOfToday - 86_400_000) {
        return t('yesterday');
    }
    return d.toLocaleDateString(locale(), { weekday: 'short' });
}

/**
 * Livestream-Seite von go2rtc mit Ton: WebRTC (Standard) überträgt den AAC-Ton der eufy-Kameras nicht,
 * MSE und HLS schon – daher diese zuerst, WebRTC als Rückfall.
 */
export function liveStreamUrl(url: string): string {
    if (!/\/stream\.html/.test(url) || /[?&]mode=/.test(url)) {
        return url;
    }
    return `${url}${url.includes('?') ? '&' : '?'}mode=mse,hls,webrtc`;
}

const KIND_LABELS: Record<string, string> = {
    person: t('Person'),
    pet: t('Pet'),
    motion: t('Motion'),
    sound: t('Sound'),
    crying: t('Crying'),
};

/** "Person · Bewegung" bzw. "Ereignis" */
export function eventLabel(kinds: string[]): string {
    return kinds.length ? kinds.map(k => KIND_LABELS[k] ?? k).join(' · ') : t('Event');
}

/** Jüngste Kamera-Erkennung (laufend oder Ereignis jünger als maxAgeMs) */
export function recentDetections(
    model: SvModel,
    states: States,
    now: number,
    maxAgeMs = 10 * 60_000,
): { cameraId: string; ts: number; events: string[] }[] {
    return (model.cameras || [])
        .map(c => {
            const info = cameraInfo(c, states);
            return { cameraId: c.id, ts: info.eventTs ?? 0, events: info.events, disabled: info.disabled };
        })
        .filter(x => !x.disabled && (x.events.length > 0 || (x.ts && now - x.ts <= maxAgeMs)))
        .sort((a, b) => b.ts - a.ts)
        .map(({ cameraId, ts, events }) => ({ cameraId, ts, events }));
}

/** So lange darf der Start eines Livestreams dauern (Akku-Kameras wecken, Verbindung über die HomeBase) */
const LIVE_START_TIMEOUT_MS = 45_000;
/**
 * eufy-next startet einen Stream ohne Antwort selbst ein zweites Mal (je Versuch bis 27 s auf das erste Bild und bis
 * 20 s auf den Player) und meldet erst danach in livestream.error, dass es nicht geklappt hat.
 */
const LIVE_START_TIMEOUT_RETRY_MS = 100_000;
/** So lange muss der Player offen gewesen sein, damit der Adapter ihn sicher als Zuschauer gezählt hat (alle 3 s) */
const LIVE_COUNTED_MS = 8_000;

export function liveStartTimeout(camera: SvCamera): number {
    return camera.liveError ? LIVE_START_TIMEOUT_RETRY_MS : LIVE_START_TIMEOUT_MS;
}

/**
 * Muss SmartVis den Stream beim Schließen der Ansicht beenden? Nicht, wenn der Adapter das ohne Zuschauer selbst tut –
 * ein Stopp träfe auch die, die auf anderen Geräten noch zusehen. Einen Stream, den noch kein Player geöffnet hatte,
 * ließe der Adapter aber bis zur Höchstdauer laufen.
 *
 * @param camera die Kamera
 * @param watchedSince seit wann der Player offen ist (ms), undefined = (noch) nicht
 * @param now aktuelle Zeit (ms)
 */
export function stopOnClose(camera: SvCamera, watchedSince: number | undefined, now: number): boolean {
    return !camera.liveEndsUnwatched || watchedSince === undefined || now - watchedSince < LIVE_COUNTED_MS;
}

/** Wählbare Zoomfaktoren; die Kamera nennt ihren größten nicht, nur ein `max` des Datenpunkts begrenzt sie */
export function zoomFactors(zoom: SvStateRef): number[] {
    return [1, 2, 4, 8].filter(f => zoom.max === undefined || f <= zoom.max);
}

export interface CameraVideoInfo {
    busy: boolean;
    /** Adresse des Videos mit Zeitstempel gegen Zwischenspeichern */
    src?: string;
    /** Zeitpunkt des Ereignisses, sonst der Fertigstellung */
    ts?: number;
    error?: string;
}

export function videoInfo(video: SvCameraVideo, states: States): CameraVideoInfo {
    const path = text(video.url, states);
    const updated = time(video.updated, states);
    return {
        busy: on(video.busy, states),
        src: path?.startsWith('/files/') ? `${fileUrl(path)}?v=${updated ?? 0}` : undefined,
        ts: time(video.eventTime, states) ?? updated,
        error: text(video.error, states),
    };
}

/** Adresse der Seite zum Gegensprechen; `secure`: HTTPS, nur dann gibt der Browser das Mikrofon frei */
export function talkInfo(camera: SvCamera, states: States): { url: string; secure: boolean } | undefined {
    const url = text(camera.talkUrl, states);
    return url && /^https?:\/\//.test(url) ? { url, secure: url.startsWith('https:') } : undefined;
}

/** Ereignis aus der Liste des Adapters */
export interface CameraEvent {
    key: string;
    ts: number;
    /** undefined: Kamera wird nicht (mehr) erkannt */
    cameraId?: string;
    /** Name der Kamera */
    name: string;
    label: string;
    image?: string;
}

/** Kennungen des eufy-SDK */
const EVENT_LABELS: Record<string, string> = {
    motion: t('Motion'),
    personDetected: t('Person'),
    strangerDetected: t('Unknown person'),
    doorbellPress: t('Doorbell'),
    petDetection: t('Pet'),
    dogDetected: t('Pet'),
    vehicleDetected: t('Vehicle'),
    packageDelivered: t('Package delivered'),
    packageTaken: t('Package taken'),
    soundDetected: t('Sound'),
    cryingDetected: t('Crying'),
};

/** Letzte Ereignisse aller Kameras, neueste zuerst; Unlesbares fehlt einfach */
export function cameraEvents(model: SvModel, states: States): CameraEvent[] {
    return (model.cameraEvents || [])
        .flatMap(ref => {
            const instance = ref.id.split('.').slice(0, 2).join('.');
            let list: unknown;
            try {
                list = JSON.parse(text(ref, states) ?? '[]');
            } catch {
                return [];
            }
            return (Array.isArray(list) ? (list as unknown[]) : []).flatMap((entry): CameraEvent[] => {
                const e = (entry ?? {}) as Record<string, unknown>;
                if (typeof e.time !== 'number' || typeof e.device !== 'string' || typeof e.event !== 'string') {
                    return [];
                }
                const camera = model.cameras?.find(c => c.id === `${instance}.${e.device as string}`);
                return [
                    {
                        key: `${instance}.${e.device}.${e.time}.${e.event}`,
                        ts: e.time,
                        cameraId: camera?.id,
                        name: camera?.name ?? (typeof e.name === 'string' && e.name ? e.name : e.device),
                        label: EVENT_LABELS[e.event] ?? t('Event'),
                        image:
                            typeof e.image === 'string' && e.image.startsWith('/files/') ? fileUrl(e.image) : undefined,
                    },
                ];
            });
        })
        .sort((a, b) => b.ts - a.ts);
}
