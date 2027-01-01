import { expect } from 'chai';
import { discover } from '../discovery';
import { eufyNext017Tree, eufyNextTree } from '../fixtures/eufyNext';

describe('profile: eufy-next (eufy v6 cloud)', () => {
    const tree = eufyNextTree();
    tree.room('outside', 'Eingang', ['eufy-next.0.T8142N0000000011']);
    const r = discover(tree.objects, { language: 'de', ignoreAdapters: [] });
    const cameras = r.model.cameras ?? [];
    const cam = (name: string): (typeof cameras)[number] => cameras.find(c => c.name === name)!;

    it('erkennt die Kameras – ohne Störkacheln aus den Kanälen der Fähigkeiten', () => {
        expect(cameras.map(c => c.name)).to.deep.equal(['Eingangstür', 'Garten', 'Wohnzimmer']);
        expect(r.model.devices).to.have.length(0);
    });

    it('übernimmt Ereignisbild (brauchbar), Erkennung, Status, Licht und Schwenken', () => {
        const garden = cam('Garten');
        expect(garden.picture?.id).to.equal(`${garden.id}.snapshot.url`);
        expect(garden.pictureUsable).to.equal(true);
        expect(garden.pictureRefresh?.id).to.equal(`${garden.id}.snapshot.refreshLive`);
        expect(garden.motion?.id).to.equal(`${garden.id}.events.motion.triggered`);
        expect(garden.person?.id).to.equal(`${garden.id}.events.personDetected.triggered`);
        expect(garden.status?.id).to.equal(`${garden.id}.info.available`);
        expect(garden.battery?.id).to.equal(`${garden.id}.battery.level`);
        expect(garden.light?.write).to.equal(true);
        expect(garden.liveStart?.id).to.equal(`${garden.id}.livestream.start`);
        expect(garden.liveStop?.id).to.equal(`${garden.id}.livestream.stop`);
        expect(garden.liveUrl?.id).to.equal(`${garden.id}.livestream.url`);
        // Stream erst anzeigen, wenn er wirklich läuft; eine Fehlermeldung gibt es (noch) nicht
        expect(garden.liveActive?.id).to.equal(`${garden.id}.livestream.active`);
        expect(garden.liveError).to.equal(undefined);
        expect(r.writableIds.has(garden.liveStart!.id)).to.equal(true);
        // Werte, die die App für den Livestream braucht, müssen abonniert sein
        expect(r.stateIds).to.include.members([garden.liveUrl!.id, garden.liveActive!.id]);
        expect(r.writableIds.has(`${garden.id}.livestream.rtsp`)).to.equal(false);
        expect(garden.model).to.equal('T8142');
        const living = cam('Wohnzimmer');
        expect(living.tiltUp?.id).to.equal(`${living.id}.ptz.up`);
        expect(living.crying?.id).to.match(/cryingDetected\.triggered$/);
        expect(r.writableIds.has(garden.pictureRefresh!.id)).to.equal(true);
    });

    it('ordnet Kameras ihrer Station zu: eigene Station bzw. die einzige HomeBase', () => {
        expect(cam('Wohnzimmer').stationId).to.equal('eufy-next.0.T8410P0000000021');
        expect(cam('Garten').stationId).to.equal('eufy-next.0.T8010N0000000001');
    });

    it('Sicherheitsmodus auf Deutsch und schreibbar, Alarm aus dem Ereignis', () => {
        const base = r.model.securityStations?.find(s => s.name === 'HomeBase');
        expect(base?.guardMode?.states?.['0']).to.equal('Abwesend');
        expect(base?.guardMode?.states?.['1']).to.equal('Zuhause');
        expect(base?.guardMode?.states?.['63']).to.equal('Deaktiviert');
        expect(base?.alarm?.id).to.equal(`${base!.id}.events.alarm.triggered`);
        expect(r.writableIds.has(base!.guardMode!.id)).to.equal(true);
        expect(r.model.securityStations?.map(s => s.name).sort()).to.deep.equal(['HomeBase', 'Wohnzimmer']);
    });

    it('Einstellungen auf Deutsch, auch Text-Wertelisten mit Abhängigkeit', () => {
        const garden = cam('Garten');
        const setting = (key: string): NonNullable<typeof garden.settings>[number] | undefined =>
            garden.settings?.find(s => s.state.id === `${garden.id}.${key}`);
        expect(setting('camera.nightVision')?.state.states).to.deep.equal({
            0: 'Aus',
            1: 'Infrarot (schwarz-weiß)',
            2: 'Farbe',
        });
        // Energiemodus nur als Index ohne Werteliste, Befehle ohne gemeldeten Wert: nicht anbieten
        expect(setting('battery.workingMode')).to.equal(undefined);
        expect(setting('camera.setPrivacy')).to.equal(undefined);
        expect(garden.vehicle?.id).to.equal(`${garden.id}.events.vehicleDetected.triggered`);
        expect(setting('motion.detectionEnabled')?.group).to.equal('detection');
        expect(setting('light.brightness')?.state.write).to.equal(true);
        expect(r.writableIds.has(setting('camera.statusLed')!.state.id)).to.equal(true);
    });

    it('eufy-next 0.10: neue Werte je Produkt aus common.states, auf Deutsch; entfallene Datenpunkte fehlen einfach', () => {
        const objects = eufyNextTree().objects;
        const garden = 'eufy-next.0.T8142N0000000011';
        const living = 'eufy-next.0.T8410P0000000021';
        const state = (id: string, states: Record<string, string>, read = true): void => {
            objects[id] = {
                _id: id,
                type: 'state',
                common: { name: id.split('.').pop()!, type: 'number', role: 'level', read, write: true, states },
                native: {},
            };
        };
        const notification = { 0: 'Most Efficient', 1: 'Full Effect', 2: 'Include Thumbnail' };
        state(`${garden}.camera.nightVision`, { 100: 'Off', 102: 'Infrared', 103: 'Spotlights' });
        state(`${garden}.camera.streamingQuality`, { 0: 'Auto', 8: 'Low', 9: 'Medium', 10: 'High' });
        state(`${garden}.camera.recordingQuality`, { 2: 'Full HD(1080P)', 5: '2K HD' });
        state(`${garden}.battery.workingMode`, {
            0: 'OPTIMAL_BATTERY_LIFE',
            1: 'OPTIMAL_SURVEILLANCE',
            3: 'CUSTOMIZE_RECORDING',
        });
        // Meldet die Kamera den Wert nicht, gibt es nur den Befehl "set…"
        state(`${garden}.camera.setNotificationStyle`, notification, false);
        state(`${living}.camera.nightVision`, { 100: 'Off', 101: 'Infrared On', 102: 'Infrared' });
        state(`${living}.camera.notificationStyle`, notification);
        state(`${living}.camera.streamingQuality`, { 0: 'Auto', 8: 'Low', 9: 'Middle', 10: 'Hight' });

        const res = discover(objects, { language: 'de', ignoreAdapters: [] });
        const values = (id: string, key: string): Record<string, string> | undefined =>
            res.model.cameras!.find(c => c.id === id)!.settings?.find(s => s.state.id === `${id}.${key}`)?.state.states;
        const quality = { 0: 'Automatik', 8: 'Niedrig', 9: 'Mittel', 10: 'Hoch' };
        expect(values(garden, 'camera.nightVision')).to.deep.equal({
            100: 'Aus',
            102: 'Infrarot (schwarz-weiß)',
            103: 'Scheinwerfer (Farbe)',
        });
        expect(values(garden, 'camera.streamingQuality')).to.deep.equal(quality);
        expect(values(garden, 'camera.recordingQuality')).to.deep.equal({ 2: 'Full HD (1080p)', 5: '2K HD' });
        expect(values(garden, 'battery.workingMode')).to.deep.equal({
            0: 'Lange Akkulaufzeit',
            1: 'Beste Überwachung',
            3: 'Benutzerdefiniert',
        });
        expect(values(garden, 'camera.notificationStyle')).to.equal(undefined);
        expect(values(garden, 'camera.setNotificationStyle')).to.equal(undefined);
        expect(values(garden, 'camera.antiTheftDetection')).to.equal(undefined);
        expect(values(living, 'camera.nightVision')).to.deep.equal({
            100: 'Aus',
            101: 'Infrarot ein',
            102: 'Infrarot (schwarz-weiß)',
        });
        expect(values(living, 'camera.notificationStyle')).to.deep.equal({
            0: 'Nur Text (schnell)',
            1: 'Erst Text, dann Bild',
            2: 'Mit Vorschaubild',
        });
        expect(values(living, 'camera.streamingQuality')).to.deep.equal(quality);
    });

    it('zählt die Akkus der Außenkameras mit fest eingebautem Akku', () => {
        const batteries = r.model.batteries ?? [];
        const garden = batteries.find(b => b.name === 'Garten');
        expect(garden?.batteryType).to.equal('fester Akku');
        // Ladestand, nicht der Akkuzustand (beide mit Rolle value.battery)
        expect(garden?.level?.id).to.match(/\.battery\.level$/);
        expect(batteries.map(b => b.name)).to.not.include('Wohnzimmer');
    });

    it('eufy-next 0.7: Licht über light.spotlightEnabled, Signalstärke der Akku-Kameras aus link.rssi oder camera.wifiRssi', () => {
        const next = eufyNextTree();
        const objects = next.objects;
        const garden = 'eufy-next.0.T8142N0000000011';
        const living = 'eufy-next.0.T8410P0000000021';
        const state = (id: string, common: Partial<ioBroker.StateCommon>): void => {
            objects[id] = {
                _id: id,
                type: 'state',
                common: { name: id.split('.').pop()!, read: true, write: false, ...common },
                native: {},
            } as ioBroker.Object;
        };
        // Ab 0.7 ist light.isOn nur noch lesbar, geschaltet wird über spotlightEnabled
        state(`${garden}.light.isOn`, { type: 'boolean', role: 'indicator' });
        state(`${garden}.light.spotlightEnabled`, { type: 'boolean', role: 'switch', write: true });
        objects[`${garden}.link`] = {
            _id: `${garden}.link`,
            type: 'channel',
            common: { name: 'Link' },
            native: {},
        };
        state(`${garden}.link.rssi`, { type: 'number', role: 'value', unit: 'dBm' });
        // Kamera mit Netzteil: keine Signalstärke, auch wenn sie gemeldet wird
        state(`${living}.link.rssi`, { type: 'number', role: 'value', unit: 'dBm' });
        const res = discover(objects, { language: 'de', ignoreAdapters: [] });
        const found = (id: string): (typeof cameras)[number] => res.model.cameras!.find(c => c.id === id)!;
        expect(found(garden).light?.id).to.equal(`${garden}.light.spotlightEnabled`);
        expect(found(garden).light?.write).to.equal(true);
        expect(res.writableIds.has(`${garden}.light.spotlightEnabled`)).to.equal(true);
        expect(found(garden).signal?.id).to.equal(`${garden}.link.rssi`);
        expect(res.stateIds).to.include(`${garden}.link.rssi`);
        expect(found(living).signal).to.equal(undefined);
        // Ohne link.rssi: das WLAN-Signal der Kamera (camera.wifiRssi, in den Testdaten mit dBm)
        delete objects[`${garden}.link.rssi`];
        const wifi = discover(objects, { language: 'de', ignoreAdapters: [] });
        expect(wifi.model.cameras!.find(c => c.id === garden)!.signal?.id).to.equal(`${garden}.camera.wifiRssi`);
        // Ältere Versionen: weiter light.isOn; Signalstärke aus camera.wifiRssi, Kameras mit Netzteil ohne
        expect(cam('Garten').light?.id).to.equal(`${cam('Garten').id}.light.isOn`);
        expect(cam('Garten').signal?.id).to.equal(`${cam('Garten').id}.camera.wifiRssi`);
        expect(cam('Wohnzimmer').signal).to.equal(undefined);
    });

    it('eufy-next 0.17: Clip, Aufnahme, Zoom, Gegensprechen, Personenname und Ereignisliste', () => {
        const res = discover(eufyNext017Tree().objects, { language: 'de', ignoreAdapters: [] });
        const found = (name: string): (typeof cameras)[number] => res.model.cameras!.find(c => c.name === name)!;
        const garden = found('Garten');
        const living = found('Wohnzimmer');
        expect(res.model.devices).to.have.length(0);
        expect(garden.liveEndsUnwatched).to.equal(true);
        expect(garden.clip?.start.id).to.equal(`${garden.id}.clip.record`);
        expect(garden.recording?.start.id).to.equal(`${garden.id}.recording.load`);
        expect(garden.zoom).to.equal(undefined);
        expect(living.recording).to.equal(undefined);
        expect(living.zoom?.id).to.equal(`${living.id}.ptz.zoom`);
        for (const id of [garden.clip!.start.id, garden.recording!.start.id, living.zoom!.id]) {
            expect(res.writableIds.has(id), id).to.equal(true);
        }
        // Alles Angezeigte muss abonniert sein, sonst kommt es nie in der App an
        expect(res.stateIds).to.include.members([
            'eufy-next.0.info.recentEvents',
            `${garden.id}.clip.recording`,
            `${garden.id}.clip.url`,
            `${garden.id}.clip.updated`,
            `${garden.id}.clip.error`,
            `${garden.id}.recording.loading`,
            `${garden.id}.recording.eventTime`,
            `${garden.id}.speaker.talkUrl`,
            `${garden.id}.events.personDetected.personName`,
            `${garden.id}.events.motion.lastTriggered`,
            `${living.id}.ptz.zoom`,
        ]);
        expect(res.writableIds.has(`${garden.id}.speaker.play`)).to.equal(false);
        expect(res.writableIds.has('eufy-next.0.info.recentEvents')).to.equal(false);
        expect(res.model.cameraEvents?.map(r2 => r2.id)).to.deep.equal(['eufy-next.0.info.recentEvents']);
        // Ältere Versionen: nichts davon
        expect(r.model.cameraEvents).to.equal(undefined);
        expect(cam('Garten').clip).to.equal(undefined);
        expect(cam('Garten').liveEndsUnwatched).to.equal(undefined);
    });
});
