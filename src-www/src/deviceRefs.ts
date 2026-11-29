import type { SvDevice, SvStateRef, SvStateValue } from '../../src/shared/protocol';

/** Datenpunkte eines Geräts nach Rolle – gemeinsam für Detailansicht und große Kacheln */

export type States = Record<string, SvStateValue | null>;

export function find(
    device: SvDevice,
    names: string[],
    opts: { write?: boolean; type?: string } = {},
): SvStateRef | undefined {
    for (const n of names) {
        const s = device.states.find(
            st =>
                st.name === n &&
                (opts.write === undefined || st.write === opts.write) &&
                (!opts.type || st.type === opts.type),
        );
        if (s) {
            return s;
        }
    }
    return undefined;
}

export function num(states: States, ref: SvStateRef | undefined): number | undefined {
    const v = ref ? states[ref.id]?.val : undefined;
    const n = Number(v);
    return v === null || v === undefined || v === '' || !Number.isFinite(n) ? undefined : n;
}

export const pending = (states: States, ref: SvStateRef | undefined): boolean => !!ref && states[ref.id]?.ack === false;

export interface LightRefs {
    onOff?: SvStateRef;
    onActual?: SvStateRef;
    level?: SvStateRef;
    ct?: SvStateRef;
    hue?: SvStateRef;
    sat?: SvStateRef;
    /** Farbe als Hex-Wert "#RRGGBB" (z. B. hue-v2, zigbee) */
    rgb?: SvStateRef;
    red?: SvStateRef;
    green?: SvStateRef;
    blue?: SvStateRef;
    /** Farbmodus der Lampe (ct = Weiß, hs/xy = Farbe) */
    colorMode?: SvStateRef;
}
export interface BlindRefs {
    set?: SvStateRef;
    actual?: SvStateRef;
    stop?: SvStateRef;
}
export interface ThermostatRefs {
    set?: SvStateRef;
    actual?: SvStateRef;
    humidity?: SvStateRef;
    boost?: SvStateRef;
}

export function lightRefs(device: SvDevice): LightRefs {
    return {
        onOff: find(device, ['ON', 'ON_SET', 'SET'], { write: true, type: 'boolean' }),
        onActual: find(device, ['ON_ACTUAL']),
        level:
            find(device, ['DIMMER', 'BRIGHTNESS'], { write: true }) ||
            (device.type === 'dimmer' ? find(device, ['SET'], { write: true, type: 'number' }) : undefined),
        ct: find(device, ['TEMPERATURE'], { write: true }),
        hue: find(device, ['HUE'], { write: true }),
        sat: find(device, ['SATURATION'], { write: true }),
        rgb: find(device, ['RGB'], { write: true, type: 'string' }),
        red: find(device, ['RED'], { write: true }),
        green: find(device, ['GREEN'], { write: true }),
        blue: find(device, ['BLUE'], { write: true }),
        colorMode: find(device, ['COLORMODE']),
    };
}

export interface MediaRefs {
    state?: SvStateRef;
    play?: SvStateRef;
    pause?: SvStateRef;
    stop?: SvStateRef;
    next?: SvStateRef;
    prev?: SvStateRef;
    shuffle?: SvStateRef;
    repeat?: SvStateRef;
    artist?: SvStateRef;
    album?: SvStateRef;
    title?: SvStateRef;
    cover?: SvStateRef;
    duration?: SvStateRef;
    elapsed?: SvStateRef;
    volume?: SvStateRef;
    volumeActual?: SvStateRef;
    mute?: SvStateRef;
    connected?: SvStateRef;
}

export function mediaRefs(device: SvDevice): MediaRefs {
    return {
        state: find(device, ['STATE']),
        play: find(device, ['PLAY'], { write: true }),
        pause: find(device, ['PAUSE'], { write: true }),
        stop: find(device, ['STOP'], { write: true }),
        next: find(device, ['NEXT'], { write: true }),
        prev: find(device, ['PREV'], { write: true }),
        shuffle: find(device, ['SHUFFLE'], { write: true }),
        repeat: find(device, ['REPEAT'], { write: true }),
        artist: find(device, ['ARTIST']),
        album: find(device, ['ALBUM']),
        title: find(device, ['TITLE']),
        cover: find(device, ['COVER']),
        duration: find(device, ['DURATION']),
        elapsed: find(device, ['ELAPSED']),
        volume: find(device, ['VOLUME'], { write: true }),
        volumeActual: find(device, ['VOLUME_ACTUAL']),
        mute: find(device, ['MUTE']),
        connected: find(device, ['CONNECTED']),
    };
}

export function blindRefs(device: SvDevice): BlindRefs {
    return {
        set: find(device, ['SET'], { write: true }),
        actual: find(device, ['ACTUAL']),
        stop: find(device, ['STOP'], { write: true }),
    };
}

export function thermostatRefs(device: SvDevice): ThermostatRefs {
    return {
        set: find(device, ['SET', 'SET_HEATING'], { write: true }),
        actual: find(device, ['ACTUAL']),
        humidity: find(device, ['HUMIDITY']),
        boost: find(device, ['BOOST'], { write: true, type: 'boolean' }),
    };
}
