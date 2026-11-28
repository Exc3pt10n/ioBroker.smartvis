import type { SvDevice, SvTileSize } from '../../src/shared/protocol';
import { blindRefs, lightRefs, mediaRefs, thermostatRefs } from './deviceRefs';

/** Was eine breite Gerätekachel direkt bedienen kann */
export type QuickKind = 'dimmer' | 'blind' | 'thermostat' | 'media';

const LIGHT_TYPES = ['light', 'dimmer', 'ct', 'hue', 'rgb', 'rgbSingle', 'rgbwSingle', 'cie'];

/** Schnellbedienung einer breiten Kachel; undefined = dieser Typ bekommt keine größere Kachel */
export function quickKind(device: SvDevice): QuickKind | undefined {
    if (LIGHT_TYPES.includes(device.type) && lightRefs(device).level) {
        return 'dimmer';
    }
    if (device.type === 'blind' && blindRefs(device).set) {
        return 'blind';
    }
    if (device.type === 'thermostat' && thermostatRefs(device).set) {
        return 'thermostat';
    }
    if (device.type === 'media' || device.type === 'mediaPlayer') {
        const refs = mediaRefs(device);
        if (refs.play || refs.pause || refs.next || refs.prev) {
            return 'media';
        }
    }
    return undefined;
}

/** Größen, die eine Gerätekachel haben kann: größer nur, wo die Kachel dann mehr zeigt */
export function deviceTileSizes(device: SvDevice): SvTileSize[] {
    return quickKind(device) ? ['1x1', '2x1'] : ['1x1'];
}

/** Größe im Raster: gespeicherte Größe, sofern der Gerätetyp sie (noch) hat */
export function deviceTileSize(device: SvDevice): SvTileSize | undefined {
    return device.size && deviceTileSizes(device).includes(device.size) ? device.size : undefined;
}
