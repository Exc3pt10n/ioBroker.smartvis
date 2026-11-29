import type { SvCamera, SvStateRef } from '../../shared/protocol';
import { getName } from '../names';
import { ref, type AdapterProfile } from './types';

/** Camera names the web extension passes on to Frigate (anything else it rejects) */
const CAMERA_NAME = /^[A-Za-z0-9_-]+$/;

/**
 * Frigate NVR (adapter frigate): one device per camera, `frigate.0.<camera>`, with the states Frigate publishes
 * over MQTT. `motion` is a boolean, the objects (`person`, `car`, `dog` …) are counts of what the camera sees
 * now, `<object>_snapshot` is the last picture of that object as a data URL (`data:image/jpeg;base64,…`).
 * `enabled_state` switches the camera off and on in Frigate. The instance has many more states (event history,
 * reviews, statistics), so it is claimed and nothing of it becomes a device.
 *
 * `motion` is left out: it is Frigate's raw pixel motion, which only starts the object detection and is on most
 * of the time outdoors (rain, shadows, water). Like Frigate itself, SmartVis reports the detected objects.
 *
 * From version 3.4.0 the adapter brings a web extension: in the web instance of its setting `webInstance` it
 * serves `/<route><camera>/snapshot.jpg` (the current frame, Frigate's `latest.jpg`) and
 * `/<route><camera>/stream.mjpeg` (the live picture), logged in to Frigate itself. The apps show the current
 * frame on the tile and the live picture in the camera view; without the extension in their web instance they
 * keep the event picture.
 */
export const frigateProfile: AdapterProfile = {
    adapter: 'frigate',
    claimsInstance: true,
    detect(instance, objects, lang) {
        const cameras: SvCamera[] = [];
        const depth = instance.split('.').length;
        const connected = ref(objects, `${instance}.info.connection`, 'Reachable');
        const route = webRoute(objects[`system.adapter.${instance}`], instance, objects);
        for (const id of Object.keys(objects).sort()) {
            if (!id.startsWith(`${instance}.`) || id.split('.').length !== depth + 1) {
                continue;
            }
            const s = (key: string, label: string): SvStateRef | undefined => ref(objects, `${id}.${key}`, label);
            const enabled = s('enabled_state', 'Camera on');
            if (!objects[`${id}.motion`] || (!enabled && !objects[`${id}.detect_state`])) {
                continue;
            }
            const picture =
                s('person_snapshot', 'Event picture') ??
                Object.keys(objects)
                    .filter(
                        key =>
                            key.startsWith(`${id}.`) &&
                            key.endsWith('_snapshot') &&
                            key.split('.').length === depth + 2,
                    )
                    .sort()
                    .map(key => ref(objects, key, 'Event picture'))
                    .find(Boolean);
            const key = id.split('.')[depth];
            cameras.push({
                id,
                name: cameraName(getName(objects[id], lang), key),
                adapter: 'frigate',
                roomId: null,
                picture,
                pictureUsable: !!picture,
                person: s('person', 'Person'),
                vehicle: s('car', 'Vehicle'),
                pet: s('dog', 'Pet') ?? s('cat', 'Pet'),
                enabled,
                status: connected,
                ...(route &&
                    CAMERA_NAME.test(key) && {
                        frameUrl: `/${route}${key}/snapshot.jpg`,
                        mjpegUrl: `/${route}${key}/stream.mjpeg`,
                    }),
            });
        }
        return cameras.length ? { cameras } : null;
    },
};

/**
 * Path of the web extension below the root of web ("frigate.0/"), if the installed version has one and it is
 * switched on: `native.webInstance` is "*" (every web instance) or one web instance, which must exist and be
 * enabled. Empty means the extension is off; the tiles would otherwise ask for a picture that is not there.
 */
function webRoute(
    obj: ioBroker.Object | undefined,
    instance: string,
    objects: Record<string, ioBroker.Object>,
): string | undefined {
    if (obj?.type !== 'instance' || !(obj.common as { webExtension?: string }).webExtension) {
        return undefined;
    }
    const web = (obj.native as { webInstance?: unknown }).webInstance;
    const enabled = (id: string): boolean =>
        objects[id]?.type === 'instance' && (objects[id].common as { enabled?: boolean }).enabled !== false;
    const running =
        web === '*'
            ? Object.keys(objects).some(id => /^system\.adapter\.web\.\d+$/.test(id) && enabled(id))
            : typeof web === 'string' && /^web\.\d+$/.test(web) && enabled(`system.adapter.${web}`);
    if (!running) {
        return undefined;
    }
    const own = (obj.native as { route?: unknown }).route;
    const route = (typeof own === 'string' && own ? own : `${instance}/`).replace(/^\/+/, '');
    return route.endsWith('/') ? route : `${route}/`;
}

/** The adapter names the devices "Camera <key>": the key alone, capitalized, is the better name */
function cameraName(name: string | undefined, key: string): string {
    const plain = !name || name.toLowerCase() === `camera ${key.toLowerCase()}` ? key : name;
    return plain.charAt(0).toUpperCase() + plain.slice(1);
}
