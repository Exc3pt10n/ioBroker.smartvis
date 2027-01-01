import { expect } from 'chai';
import {
    cameraEvents,
    cameraInfo,
    liveStartTimeout,
    recentDetections,
    stopOnClose,
    talkInfo,
    videoInfo,
    zoomFactors,
} from '../../src-www/src/cameras';
import type { SvStateValue } from '../shared/protocol';
import { discover } from './discovery';
import { eufyNext017Tree, eufyNextTree } from './fixtures/eufyNext';

const garden = 'eufy-next.0.T8142N0000000012';
const now = 1_798_800_000_000;
const val = (v: SvStateValue['val'], ts = now): SvStateValue => ({ val: v, ack: true, ts });

describe('camera view (app)', () => {
    const { model } = discover(eufyNext017Tree().objects, { language: 'de', ignoreAdapters: [] });
    const old = discover(eufyNextTree().objects, { language: 'de', ignoreAdapters: [] }).model;
    const camera = model.cameras!.find(c => c.id === garden)!;
    const oldCamera = old.cameras!.find(c => c.id === garden)!;

    it('„Gerade erkannt“ richtet sich nach Ereignissen, nicht nach einem neuen Standbild', () => {
        const states: Record<string, SvStateValue> = {
            [`${garden}.snapshot.url`]: val('/files/eufy-next.0/x/snapshot.jpg', now - 1000),
            [`${garden}.events.motion.lastTriggered`]: val(now - 3_600_000),
        };
        expect(recentDetections(model, states, now)).to.deep.equal([]);
        expect(cameraInfo(camera, states).imageTs).to.equal(now - 1000);
        states[`${garden}.events.personDetected.lastTriggered`] = val(now - 60_000);
        expect(recentDetections(model, states, now)).to.deep.equal([
            { cameraId: garden, ts: now - 60_000, events: [] },
        ]);
    });

    it('ohne Ereigniszeiten des Adapters zählt weiter das Ereignisbild', () => {
        const c = { ...camera, eventTimes: undefined };
        const states = { [`${garden}.snapshot.url`]: val('/files/eufy-next.0/x/snapshot.jpg', now - 1000) };
        expect(recentDetections({ ...model, cameras: [c] }, states, now)).to.have.length(1);
    });

    it('nennt eine erkannte Person beim Namen', () => {
        const states = {
            [`${garden}.events.personDetected.triggered`]: val(true),
            [`${garden}.events.personDetected.personName`]: val('Anna'),
        };
        expect(cameraInfo(camera, states).events).to.deep.equal(['Anna']);
        states[`${garden}.events.personDetected.personName`] = val('');
        expect(cameraInfo(camera, states).events).to.deep.equal(['Person']);
    });

    it('stoppt den Stream beim Schließen nur, wenn der Adapter es nicht selbst tut', () => {
        expect(stopOnClose(camera, now - 60_000, now)).to.equal(false);
        // noch kein Player offen oder zu kurz, um vom Adapter gezählt zu sein
        expect(stopOnClose(camera, undefined, now)).to.equal(true);
        expect(stopOnClose(camera, now - 2000, now)).to.equal(true);
        expect(stopOnClose(oldCamera, now - 60_000, now)).to.equal(true);
    });

    it('wartet länger, wenn der Adapter Fehlstarts selbst meldet', () => {
        expect(liveStartTimeout(camera)).to.equal(100_000);
        expect(liveStartTimeout(oldCamera)).to.equal(45_000);
    });

    it('liest die Ereignisliste, neueste zuerst, und übergeht Unlesbares', () => {
        const id = 'eufy-next.0.info.recentEvents';
        const entry = (time: number, device: string, event: string, image = ''): object => ({
            time,
            device,
            name: 'Name in eufy',
            event,
            image,
        });
        const json = JSON.stringify([
            entry(1, 'T8142N0000000012', 'doorbellPress', '/files/eufy-next.0/T8142N0000000012/events/1.jpg'),
            entry(2, 'GONE', 'somethingNew', 'javascript:alert(1)'),
            { time: 'x' },
            null,
        ]);
        const events = cameraEvents(model, { [id]: val(json) });
        expect(events.map(e => [e.ts, e.name, e.label, e.cameraId])).to.deep.equal([
            [2, 'Name in eufy', 'Ereignis', undefined],
            [1, 'Garten', 'Klingel', garden],
        ]);
        expect(events[0].image).to.equal(undefined);
        expect(events[1].image).to.match(/eufy-next\.0\/T8142N0000000012\/events\/1\.jpg$/);
        expect(cameraEvents(model, { [id]: val('{kaputt') })).to.deep.equal([]);
        expect(cameraEvents(model, { [id]: val('{}') })).to.deep.equal([]);
        expect(cameraEvents(old, {})).to.deep.equal([]);
    });

    it('Video: Zeit des Ereignisses vor der Fertigstellung, neue Adresse je Video', () => {
        const base = `${garden}.recording`;
        const states = {
            [`${base}.url`]: val('/files/eufy-next.0/T8142N0000000012/recording.mp4'),
            [`${base}.updated`]: val(200),
            [`${base}.eventTime`]: val(100),
            [`${base}.error`]: val(''),
            [`${base}.loading`]: val(true),
        };
        const info = videoInfo(camera.recording!, states);
        expect(info).to.include({ busy: true, ts: 100, error: undefined });
        expect(info.src).to.match(/recording\.mp4\?v=200$/);
        expect(videoInfo(camera.clip!, {})).to.deep.equal({
            busy: false,
            src: undefined,
            ts: undefined,
            error: undefined,
        });
    });

    it('Gegensprechen nur mit HTTPS, Zoom bis zum größten Faktor', () => {
        const id = `${garden}.speaker.talkUrl`;
        expect(talkInfo(camera, {})).to.equal(undefined);
        expect(talkInfo(camera, { [id]: val('http://h/webrtc.html') })?.secure).to.equal(false);
        expect(talkInfo(camera, { [id]: val('https://h/webrtc.html') })?.secure).to.equal(true);
        const zoom = model.cameras!.find(c => c.zoom)!.zoom!;
        expect(zoomFactors(zoom)).to.deep.equal([1, 2, 4, 8]);
        expect(zoomFactors({ ...zoom, max: 3 })).to.deep.equal([1, 2]);
    });
});
