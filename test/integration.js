const path = require('node:path');
const { expect } = require('chai');
const { readFileSync } = require('node:fs');
const { tests } = require('@iobroker/testing');

const fixture = name => JSON.parse(readFileSync(path.join(__dirname, 'fixtures', `${name}.json`), 'utf8'));

/** Absender der Nachrichten: die Instanz, die der Harness für sendTo anlegt (an Stelle von web) */
const SENDER = 'system.adapter.test.0';
const TARGET = 'system.adapter.smartvis.0';
let nextMessageId = 100_000;
let nextSocket = 1;

/**
 * Eine App, verbunden wie über den Socket von web: clientSubscribe und sendTo an die Instanz, deren Antworten
 * und Instanz-Nachrichten ("im") kommen in der Messagebox des Absenders an. Die Abos verwaltet js-controller
 * in der Instanz (uiClientSubscribe), wie bei einer echten Verbindung über web.
 */
function webApp(harness) {
    const sid = `socket-${nextSocket++}`;
    const replies = new Map();
    /** Pushes an diese Verbindung (model, states) */
    const pushes = [];
    const waiting = new Set();
    /** Geheimnis der Sitzung aus dem Willkommen: Anpassungen gelten deren Endgerät */
    let token;
    // Für Messageboxen meldet der Harness die Nachricht selbst (command, message, callback) statt eines States
    const onState = (id, msg) => {
        if (id !== `messagebox.${SENDER}` || !msg) {
            return;
        }
        if (msg.command === 'im' && msg.message?.s === sid) {
            pushes.push(msg.message.d);
            waiting.forEach(check => check());
        } else if (msg.callback?.ack && replies.has(msg.callback.id)) {
            replies.get(msg.callback.id)(msg.message);
            replies.delete(msg.callback.id);
        }
    };
    harness.on('stateChange', onState);

    function push(command, message, withAnswer, timeout = 10000) {
        const id = nextMessageId++;
        const callback = withAnswer ? { message, id, ack: false, time: Date.now() } : undefined;
        harness.dbConnection.pushMessage(TARGET, { command, message, from: SENDER, callback }, () => undefined);
        if (!withAnswer) {
            return Promise.resolve();
        }
        return new Promise((resolve, reject) => {
            const timer = setTimeout(() => {
                replies.delete(id);
                reject(new Error(`No answer to ${command}`));
            }, timeout);
            replies.set(id, answer => {
                clearTimeout(timer);
                resolve(answer);
            });
        });
    }

    return {
        pushes,
        /** Anmelden wie die App; wiederholt, bis die Instanz ihre Nachrichten empfängt */
        async subscribe(data) {
            const until = Date.now() + 30000;
            for (;;) {
                try {
                    const welcome = await push('clientSubscribe', { type: 'smartvis', sid, data }, true, 5000);
                    token = welcome?.token ?? token;
                    return welcome;
                } catch (e) {
                    if (Date.now() > until) {
                        throw e;
                    }
                }
            }
        },
        request: (command, message = {}) =>
            push(command, command === 'edit' || command === 'client' ? { token, ...message } : message, true),
        /** Socket getrennt: web meldet das der Instanz */
        async close() {
            await push('clientUnsubscribe', { type: ['smartvis'], sid, reason: 'disconnect' }, false);
            harness.removeListener('stateChange', onState);
        },
        /** Letzter Push dieser Art */
        last: t => [...pushes].reverse().find(p => p.t === t),
        /** Wartet, bis ein Push die Bedingung erfüllt */
        waitFor(match, timeout = 10000) {
            return new Promise((resolve, reject) => {
                const check = () => {
                    const found = pushes.find(match);
                    if (found) {
                        waiting.delete(check);
                        clearTimeout(timer);
                        resolve(found);
                    }
                };
                const timer = setTimeout(() => {
                    waiting.delete(check);
                    reject(new Error('Expected push did not arrive'));
                }, timeout);
                waiting.add(check);
                check();
            });
        },
    };
}

async function readState(harness, id) {
    return new Promise((resolve, reject) => harness.states.getState(id, (err, s) => (err ? reject(err) : resolve(s))));
}

/** Wert eines States, sobald er den erwarteten erreicht (oder nach 5 s der letzte) */
async function settledValue(harness, id, expected) {
    let val;
    for (let i = 0; i < 50; i++) {
        val = (await readState(harness, id))?.val;
        if (val === expected) {
            break;
        }
        await new Promise(r => setTimeout(r, 100));
    }
    return val;
}

// Startet den Adapter in einer echten js-controller-Testinstanz
tests.integration(path.join(__dirname, '..'), {
    // Stabile js-controller-Version statt der nächtlichen Entwicklungsversion ("dev"):
    // entspricht den echten Installationen und bricht nicht bei fehlerhaften Nightly-Builds
    controllerVersion: 'latest',
    defineAdditionalTests({ suite }) {
        suite('Erkennung mit echten Objekten', getHarness => {
            it('liest Geräte, Kanäle, Aufzählungen und Instanz-Konfigurationen aus der Datenbank', async function () {
                this.timeout(90000);
                const harness = getHarness();
                await harness.changeAdapterConfig('smartvis', { native: { ignoreAdapters: 'admin' } });

                // Auszüge aus einem echten Objektbaum: Wetterstation + CCU-Variablen, shuttercontrol, KEBA
                const objects = { ...fixture('hmip-weather'), ...fixture('shuttercontrol'), ...fixture('kecontact') };
                // Instanz ist aktiv, läuft aber auf einem anderen Host – der Controller startet sie hier nicht.
                // (Deaktivierte Instanzen blendet SmartVis aus, siehe unten.)
                objects['system.adapter.shuttercontrol.0'].common.enabled = true;
                objects['system.adapter.shuttercontrol.0'].common.host = 'anderer-host';
                // Homematic-Dimmer (Gerät → Kanal → State) in einem Raum aus enum.rooms
                Object.assign(objects, {
                    'hm-rpc.0.DIM1': { type: 'device', common: { name: 'Deckenlicht' }, native: { TYPE: 'HmIP-BDT' } },
                    'hm-rpc.0.DIM1.4': {
                        type: 'channel',
                        common: { name: 'Deckenlicht:4' },
                        native: { TYPE: 'DIMMER_VIRTUAL_RECEIVER' },
                    },
                    'hm-rpc.0.DIM1.3': {
                        type: 'channel',
                        common: { name: 'Deckenlicht:3' },
                        native: { TYPE: 'DIMMER_TRANSMITTER' },
                    },
                    'hm-rpc.0.DIM1.4.LEVEL': {
                        type: 'state',
                        common: {
                            name: 'LEVEL',
                            role: 'level.dimmer',
                            type: 'number',
                            read: true,
                            write: true,
                            min: 0,
                            max: 100,
                            unit: '%',
                        },
                        native: {},
                    },
                    'enum.rooms.living': {
                        type: 'enum',
                        common: { name: 'Wohnzimmer', members: ['hm-rpc.0.DIM1.4'] },
                        native: {},
                    },
                    // Zweite, in ioBroker deaktivierte Homematic-Instanz: ihre Geräte zeigt SmartVis nicht an
                    'system.adapter.hm-rpc.1': {
                        type: 'instance',
                        common: {
                            name: 'hm-rpc',
                            title: 'Homematic',
                            enabled: false,
                            mode: 'daemon',
                            host: 'anderer-host',
                        },
                        native: {},
                    },
                    'hm-rpc.1.DIM2': { type: 'device', common: { name: 'Stehlampe' }, native: { TYPE: 'HmIP-BDT' } },
                    'hm-rpc.1.DIM2.4': {
                        type: 'channel',
                        common: { name: 'Stehlampe:4' },
                        native: { TYPE: 'DIMMER_VIRTUAL_RECEIVER' },
                    },
                    'hm-rpc.1.DIM2.4.LEVEL': {
                        type: 'state',
                        common: {
                            name: 'LEVEL',
                            role: 'level.dimmer',
                            type: 'number',
                            read: true,
                            write: true,
                            min: 0,
                            max: 100,
                            unit: '%',
                        },
                        native: {},
                    },
                });
                // eufy-Kamera (eusec): Ereignisbild liegt im ioBroker-Dateispeicher, Pfad steht in picture_url
                const cam = 'eusec.0.S1.cameras.C1';
                Object.assign(objects, {
                    'eusec.0': { type: 'meta', common: { name: 'Dateiablage', type: 'meta.user' }, native: {} },
                    'eusec.0.S1': { type: 'device', common: { name: 'HomeBase' }, native: {} },
                    [cam]: { type: 'device', common: { name: 'Garten' }, native: {} },
                    [`${cam}.picture_url`]: {
                        type: 'state',
                        common: { name: 'Picture URL', role: 'url', type: 'string', read: true, write: false },
                        native: {},
                    },
                    [`${cam}.motion_detected`]: {
                        type: 'state',
                        common: { name: 'Motion', role: 'sensor.motion', type: 'boolean', read: true, write: false },
                        native: {},
                    },
                });
                // eufy-Kamera (eufy-next): brauchbares Ereignisbild unter snapshot.url
                const next = 'eufy-next.0.T8142N0000000011';
                Object.assign(objects, {
                    'eufy-next.0': { type: 'meta', common: { name: 'eufy snapshots', type: 'meta.user' }, native: {} },
                    [next]: {
                        type: 'device',
                        common: { name: 'Einfahrt' },
                        native: { model: 'T8142', codec: 'camera' },
                    },
                    [`${next}.camera`]: { type: 'channel', common: { name: 'Camera' }, native: {} },
                    [`${next}.snapshot.url`]: {
                        type: 'state',
                        common: { name: 'Snapshot URL', role: 'url', type: 'string', read: true, write: false },
                        native: {},
                    },
                });
                for (const [id, obj] of Object.entries(objects)) {
                    await harness.objects.setObjectAsync(id, { ...obj, _id: id });
                }
                const nextPicture = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 9, 9, 9, 9]);
                await new Promise((resolve, reject) =>
                    harness.objects.writeFile('eufy-next.0', 'T8142N0000000011/snapshot.jpg', nextPicture, err =>
                        err ? reject(err) : resolve(),
                    ),
                );
                await new Promise((resolve, reject) =>
                    harness.states.setState(
                        `${next}.snapshot.url`,
                        { val: '/files/eufy-next.0/T8142N0000000011/snapshot.jpg', ack: true },
                        err => (err ? reject(err) : resolve()),
                    ),
                );
                const picture = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 4]);
                await new Promise((resolve, reject) =>
                    harness.objects.writeFile('eusec.0', 'S1/last_event/C1.jpg', picture, err =>
                        err ? reject(err) : resolve(),
                    ),
                );
                await new Promise((resolve, reject) =>
                    harness.states.setState(
                        `${cam}.picture_url`,
                        { val: '/files/eusec.0/S1/last_event/C1.jpg', ack: true },
                        err => (err ? reject(err) : resolve()),
                    ),
                );

                // Standbild aus einem früheren Livestream (von SmartVis gespeichert)
                await harness.objects.setObjectAsync('smartvis.0', {
                    _id: 'smartvis.0',
                    type: 'meta',
                    common: { name: 'SmartVis', type: 'meta.user' },
                    native: {},
                });
                const still = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(16, 7)]);
                for (const [path, data] of [
                    ['snapshots/C1.jpg', still],
                    ['snapshots/index.json', JSON.stringify({ [cam]: 1_700_000_000_000 })],
                ]) {
                    await new Promise((resolve, reject) =>
                        harness.objects.writeFile('smartvis.0', path, data, err => (err ? reject(err) : resolve())),
                    );
                }

                await harness.startAdapterAndWait();
                const app = webApp(harness);
                const welcome = await app.subscribe(null);
                expect(welcome).to.include({ accepted: true, protocol: 3 });
                expect(welcome.heartbeat).to.be.a('number');
                const { model } = welcome;
                expect(await settledValue(harness, 'smartvis.0.info.clients', 1)).to.equal(1);

                // Kamerabild: das gespeicherte Standbild (die Datei liefert web unter /smartvis.0/snapshots/C1.jpg aus)
                expect(model.cameras.map(c => c.name).sort()).to.deep.equal(['Einfahrt', 'Garten']);
                expect(model.cameras.find(c => c.name === 'Garten').snapshot).to.deep.equal({
                    url: '/files/smartvis.0/snapshots/C1.jpg',
                    ts: 1_700_000_000_000,
                });
                // eufy-next: Ereignisbild des Adapters ist brauchbar
                const einfahrt = model.cameras.find(c => c.name === 'Einfahrt');
                expect(einfahrt.pictureUsable).to.equal(true);
                expect(welcome.states[einfahrt.picture.id].val).to.equal(
                    '/files/eufy-next.0/T8142N0000000011/snapshot.jpg',
                );

                // Verlauf nur für aufgezeichnete States – sonst Fehler statt Datenbankabfrage
                const history = await app.request('history', { id: 'hm-rpc.0.DIM1.4.LEVEL', range: '24h' });
                // Sprache der Testinstanz: Systemsprache (englisch)
                expect(history.error).to.match(/No history/);

                // Diagnose der Erkennung (Mehr → Erkennung)
                const { report } = await app.request('diagnose');
                expect(report.adapters.find(a => a.adapter === 'hm-rpc')?.devices).to.be.greaterThan(0);
                expect(report.unmatched).to.be.an('array');

                // Schalten: nur freigegebene States; die Bestätigung kommt als Push
                expect((await app.request('set', { id: 'system.adapter.admin.0.alive', val: false })).error).to.match(
                    /not released/,
                );
                expect(await app.request('set', { id: 'hm-rpc.0.DIM1.4.LEVEL', val: 40 })).to.deep.equal({});
                const level = await readState(harness, 'hm-rpc.0.DIM1.4.LEVEL');
                expect(level).to.include({ val: 40, ack: false });
                await app.waitFor(p => p.t === 'states' && p.states['hm-rpc.0.DIM1.4.LEVEL']?.val === 40);

                // Lebenszeichen einer bekannten Sitzung beantwortet js-controller selbst: Bestätigung ohne Willkommen
                const beat = await app.subscribe({ known: true });
                expect(beat?.error).to.equal(undefined);
                expect(beat?.model).to.equal(undefined);
                expect((await readState(harness, 'smartvis.0.info.clients'))?.val).to.equal(1);

                // Socket getrennt: Sitzung beendet
                await app.close();
                expect(await settledValue(harness, 'smartvis.0.info.clients', 0)).to.equal(0);

                const dimmer = model.devices.find(d => d.id === 'hm-rpc.0.DIM1.4');
                expect(dimmer, 'Homematic-Dimmer erkannt').to.exist;
                expect(dimmer.roomId).to.equal('enum.rooms.living');
                expect(model.weather.map(w => w.model)).to.include('HmIP-SWO-PL');
                expect(model.wallboxes).to.have.length(1);
                expect(model.shutterControl, 'shuttercontrol erkannt').to.have.length(1);
                expect(model.shutterControl[0].shutters).to.have.length(13);
                expect(
                    model.devices.some(d => d.id.startsWith('hm-rpc.1.')),
                    'Geräte deaktivierter Instanzen ausgeblendet',
                ).to.equal(false);
                expect(model.system.instances.find(i => i.id === 'hm-rpc.1')?.paused).to.equal(true);
            });
        });

        // Hinweis: Der Harness startet den Adapter je suite nur einmal zuverlässig – daher je Szenario eine suite.
        suite('Bearbeiten-Modus: laden und speichern', getHarness => {
            it('lädt vorhandene Anpassungen und speichert neue im Dateispeicher', async function () {
                this.timeout(60000);
                const harness = getHarness();
                await harness.changeAdapterConfig('smartvis', { native: { allowEdit: true } });

                // Vorhandene Anpassung vor dem Start in den Dateispeicher der Instanz legen
                await harness.objects.setObjectAsync('smartvis.0', {
                    type: 'meta',
                    common: { name: 'SmartVis', type: 'meta.user' },
                    native: {},
                });
                const existing = {
                    version: 1,
                    devices: {},
                    rooms: { 'custom.vorhanden': { name: 'Vorhanden', custom: true } },
                };
                await harness.objects.writeFileAsync('smartvis.0', 'overrides.json', JSON.stringify(existing));

                await harness.startAdapterAndWait();
                // Ohne Geräte-Kennung: gemeinsame Ausgangsbasis
                const app = webApp(harness);
                const { model } = await app.subscribe(null);
                expect(model.editable).to.equal(true);
                expect(model.rooms.map(r => r.name)).to.include('Vorhanden');

                // Zwei Änderungen direkt hintereinander – keine darf verloren gehen
                const replies = await Promise.all([
                    app.request('edit', { edit: { kind: 'createRoom', name: 'Werkstatt' } }),
                    app.request('edit', { edit: { kind: 'room', id: 'custom.vorhanden', patch: { hidden: true } } }),
                ]);
                expect(replies).to.deep.equal([{}, {}]);
                // Das neue Model kommt vor der Antwort
                const second = app.last('model').model;
                expect(second.rooms.map(r => r.name)).to.include.members(['Vorhanden', 'Werkstatt']);
                expect(second.rooms.find(r => r.id === 'custom.vorhanden').hidden).to.equal(true);
                await app.close();

                // Ohne Geräte-Kennung landen Änderungen in der gemeinsamen Ausgangsbasis (Format 2)
                let saved = JSON.parse(
                    (await harness.objects.readFile('smartvis.0', 'overrides.json')).file.toString(),
                );
                expect(saved.version).to.equal(2);
                expect(saved.shared.rooms).to.deep.equal({
                    'custom.vorhanden': { name: 'Vorhanden', custom: true, hidden: true },
                    'custom.werkstatt': { name: 'Werkstatt', custom: true },
                });

                // Ein Endgerät startet mit einer Kopie der Ausgangsbasis und hat danach eigene Anpassungen
                const clientId = 'testgeraet-0001';
                const phone = webApp(harness);
                const phoneModel = (await phone.subscribe({ clientId, name: 'Testgerät' })).model;
                expect(phoneModel.client).to.include({ id: clientId, name: 'Testgerät' });
                expect(phoneModel.rooms.map(r => r.name)).to.include('Werkstatt');
                await phone.request('edit', { edit: { kind: 'deleteRoom', id: 'custom.werkstatt' } });
                expect(phone.last('model').model.rooms.map(r => r.name)).to.not.include('Werkstatt');

                // Zurücksetzen: dieses Gerät wieder ohne Anpassungen
                await phone.request('client', { request: { action: 'reset' } });
                expect(phone.last('model').model.rooms.map(r => r.name)).to.not.include('Vorhanden');
                await phone.close();

                saved = JSON.parse((await harness.objects.readFile('smartvis.0', 'overrides.json')).file.toString());
                expect(saved.shared.rooms).to.have.keys('custom.vorhanden', 'custom.werkstatt');
                expect(saved.clients['testgeraet-0001'].name).to.equal('Testgerät');
                expect(saved.clients['testgeraet-0001'].overrides.rooms).to.deep.equal({});
            });
        });

        suite('Bearbeiten-Modus: deaktiviert', getHarness => {
            it('verweigert Anpassungen, wenn Bearbeiten in den Einstellungen aus ist', async function () {
                this.timeout(60000);
                const harness = getHarness();
                await harness.changeAdapterConfig('smartvis', { native: { allowEdit: false } });
                await harness.startAdapterAndWait();
                const app = webApp(harness);
                const { model } = await app.subscribe(null);
                expect(model.editable).to.equal(false);
                const answer = await app.request('edit', { edit: { kind: 'createRoom', name: 'Verboten' } });
                expect(answer.error).to.match(/disabled/);
                expect(app.last('model')).to.equal(undefined);
                await app.close();
            });
        });
    },
});
