import { expect } from 'chai';
import { discover } from '../discovery';

function obj(id: string, type: string, common: Record<string, unknown>): [string, ioBroker.Object] {
    return [
        id,
        { _id: id, type, common: { read: true, write: false, ...common }, native: {} } as unknown as ioBroker.Object,
    ];
}
const st = (id: string, valueType: string, role: string, write = false): [string, ioBroker.Object] =>
    obj(id, 'state', { name: id.split('.').pop(), type: valueType, role, write });

const I = 'frigate.0';
function camera(key: string): [string, ioBroker.Object][] {
    const id = `${I}.${key}`;
    return [
        obj(id, 'device', { name: `Camera ${key}` }),
        st(`${id}.motion`, 'boolean', 'indicator'),
        st(`${id}.person`, 'number', 'value'),
        st(`${id}.person_active`, 'number', 'value'),
        st(`${id}.person_snapshot`, 'string', 'text'),
        st(`${id}.enabled_state`, 'boolean', 'switch', true),
        st(`${id}.detect_state`, 'boolean', 'switch', true),
        st(`${id}.recordings_state`, 'boolean', 'switch', true),
        obj(`${id}.history`, 'channel', { name: 'Events history' }),
        st(`${id}.history.01.websnap`, 'string', 'text'),
        st(`${id}.remote.ptz`, 'string', 'text', true),
    ];
}
/** Instance object with the web extension switched on for webInstance (default of frigate 3.4.0: "*") */
function instance(native: Record<string, unknown> = { webInstance: '*' }): [string, ioBroker.Object] {
    const [id, o] = obj(`system.adapter.${I}`, 'instance', { name: 'frigate', webExtension: 'build/lib/web.js' });
    return [id, { ...o, native } as ioBroker.Object];
}
/** As on vitanova: four cameras, plus the channels of the whole instance */
const objects = Object.fromEntries([
    instance(),
    obj('system.adapter.web.0', 'instance', { name: 'web', enabled: true }),
    ...camera('cockpit'),
    ...camera('Mast'),
    ...camera('BigMast'),
    ...camera('inner'),
    st(`${I}.info.connection`, 'boolean', 'indicator.connected'),
    st(`${I}.available`, 'string', 'text'),
    obj(`${I}.camera_activity`, 'channel', { name: 'Camera activity' }),
    st(`${I}.camera_activity.cockpit.motion`, 'boolean', 'indicator'),
    obj(`${I}.events`, 'channel', { name: 'Events' }),
    st(`${I}.events.after.has_snapshot`, 'boolean', 'indicator'),
    st(`${I}.events.before.data.objects.person`, 'string', 'text'),
]) as Record<string, ioBroker.Object>;

describe('profile: frigate', () => {
    const result = discover(objects, { language: 'de', ignoreAdapters: [] });
    const cameras = result.model.cameras ?? [];
    const cockpit = cameras.find(c => c.id === `${I}.cockpit`)!;

    it('detects one camera per device and nothing else of the instance', () => {
        expect(cameras.map(c => c.name)).to.have.members(['BigMast', 'Cockpit', 'Inner', 'Mast']);
        expect(result.model.devices).to.have.length(0);
    });

    it('takes the person snapshot, the person count and the switch of the camera', () => {
        expect(cockpit.picture?.id).to.equal(`${I}.cockpit.person_snapshot`);
        expect(cockpit.pictureUsable).to.equal(true);
        expect(cockpit.person?.id).to.equal(`${I}.cockpit.person`);
        expect(cockpit.enabled?.id).to.equal(`${I}.cockpit.enabled_state`);
        expect(cockpit.status?.id).to.equal(`${I}.info.connection`);
        // Raw pixel motion is no event
        expect(cockpit.motion).to.equal(undefined);
        expect(result.stateIds).to.include.members([cockpit.picture!.id, cockpit.person!.id]);
    });

    it('shows the current frame and the live picture of the web extension', () => {
        expect(cockpit.frameUrl).to.equal('/frigate.0/cockpit/snapshot.jpg');
        expect(cockpit.mjpegUrl).to.equal('/frigate.0/cockpit/stream.mjpeg');
        // Own route of the extension
        const frame = (
            native: Record<string, unknown>,
            extra: [string, ioBroker.Object][] = [],
        ): string | undefined => {
            const changed = Object.fromEntries([...Object.entries(objects), instance(native), ...extra]);
            const cameras = discover(changed, { language: 'de', ignoreAdapters: [] }).model.cameras ?? [];
            return cameras.find(c => c.id === `${I}.cockpit`)?.frameUrl;
        };
        expect(frame({ webInstance: '*', route: '/nvr' })).to.equal('/nvr/cockpit/snapshot.jpg');
        expect(frame({ webInstance: 'web.0' })).to.equal('/frigate.0/cockpit/snapshot.jpg');
        // Extension switched off, or its web instance missing or disabled: no URL that answers 404
        expect(frame({ webInstance: '' })).to.equal(undefined);
        expect(frame({})).to.equal(undefined);
        expect(frame({ webInstance: 'web.1' })).to.equal(undefined);
        expect(
            frame({ webInstance: '*' }, [obj('system.adapter.web.0', 'instance', { name: 'web', enabled: false })]),
        ).to.equal(undefined);
        // An older version without the extension: only the event picture
        const { [`system.adapter.${I}`]: _instance, ...older } = objects;
        const old = discover(older, { language: 'de', ignoreAdapters: [] }).model.cameras ?? [];
        expect(old.find(c => c.id === `${I}.cockpit`)?.frameUrl).to.equal(undefined);
    });

    it('can be disabled via ignored adapters', () => {
        expect(discover(objects, { language: 'de', ignoreAdapters: ['frigate'] }).model.cameras ?? []).to.have.length(
            0,
        );
    });
});
