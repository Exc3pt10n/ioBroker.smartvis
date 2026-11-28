import * as utils from '@iobroker/adapter-core';
import { join } from 'node:path';
import { CameraSnapshots, fetchFrame } from './lib/cameraSnapshots';
import { buildDiagnosis } from './lib/diagnosis';
import { discover, type DiscoveryResult } from './lib/discovery';
import { historyOptions, holdGaps, toPoints } from './lib/history';
import { invertNumber, presentStates, presentValue, type InvertMap } from './lib/invert';
import {
    applyClientAction,
    clientInfo,
    emptyStore,
    overridesFor,
    parseStore,
    registerClient,
    withOverrides,
} from './lib/clientOverrides';
import { applyEdit, applyOverrides } from './lib/overrides';
import { SmartVisServer } from './lib/server';
import { rediscoverDelayMs } from './lib/timers';
import { WebComponentGateway } from './lib/webComponentGateway';
import { componentFiles, parseManifest, type WcCatalogEntry } from './lib/webComponents';
import { type SvLanguage, setLanguage, t, toLanguage } from './shared/i18n';
import type {
    SvClientAction,
    SvEdit,
    SvHistoryRange,
    SvModel,
    SvOverrideStore,
    SvStateValue,
    ioBrokerValue,
} from './shared/protocol';

/** Datei im ioBroker-Dateispeicher der Instanz (Teil von Backups) */
const OVERRIDES_FILE = 'overrides.json';

/** Leere Zuordnung, solange noch keine Erkennung gelaufen ist */
const NO_INVERTED: InvertMap = new Map();

class SmartVis extends utils.Adapter {
    private server?: SmartVisServer;
    private discovery?: DiscoveryResult;
    private snapshots?: CameraSnapshots;
    /** Anpassungen je Endgerät (overrides.json) */
    private store: SvOverrideStore = emptyStore();
    /** Änderungen nacheinander ausführen */
    private saveQueue: Promise<void> = Promise.resolve();
    private states: Record<string, SvStateValue | null> = {};
    private subscribed = new Set<string>();
    private rediscoverTimer?: ioBroker.Timeout;
    /** Sprache der Oberfläche und der erzeugten Namen */
    private uiLanguage: SvLanguage = 'en';
    /** Web-Components anderer Adapter (nur wenn in der Instanz erlaubt) */
    private gateway?: WebComponentGateway;

    public constructor(options: Partial<utils.AdapterOptions> = {}) {
        super({ ...options, name: 'smartvis' });
        this.on('ready', this.onReady.bind(this));
        this.on('stateChange', this.onStateChange.bind(this));
        this.on('objectChange', this.onObjectChange.bind(this));
        this.on('unload', this.onUnload.bind(this));
    }

    private async onReady(): Promise<void> {
        this.uiLanguage = await this.resolveLanguage();
        setLanguage(this.uiLanguage);
        await this.loadOverrides();
        await this.removeEventFiles();
        this.snapshots = new CameraSnapshots(
            this.namespace,
            {
                read: async (meta, path) => {
                    try {
                        const { file } = await this.readFileAsync(meta, path);
                        return Buffer.isBuffer(file) ? file : Buffer.from(file);
                    } catch {
                        return null;
                    }
                },
                write: (meta, path, data) => this.writeFileAsync(meta, path, data),
            },
            fetchFrame,
            () => this.server?.publishModels(false),
            message => this.log.debug(message),
            this,
        );
        await this.snapshots.load();
        if (this.config.webComponents === true) {
            this.gateway = this.createGateway();
        }
        await this.runDiscovery();

        this.server = new SmartVisServer(
            {
                port: Number(this.config.port) || 8099,
                bind: this.config.bind || '0.0.0.0',
                wwwDir: join(__dirname, '..', 'www'),
                version: this.version || '0.0.0',
            },
            {
                getModel: clientId => this.modelFor(clientId),
                hello: (clientId, name) => this.queue(() => this.registerClient(clientId, name)),
                client: (clientId, request) => this.queue(() => this.clientAction(clientId, request)),
                getStates: () => presentStates(this.states, this.inverted()),
                setState: (id, val) => this.writeState(id, val),
                edit: (clientId, edit) => this.queue(() => this.applyAndSave(clientId, edit)),
                history: (id, range) => this.readHistory(id, range),
                file: path => this.readCameraFile(path),
                ...(this.gateway && {
                    webComponents: {
                        gateway: this.gateway,
                        adapterFile: (adapter, path) => this.readAdapterFile(adapter, path),
                        esmFile: name => esmFile(name),
                    },
                }),
                diagnose: () => {
                    if (!this.discovery) {
                        throw new Error(t('Discovery is still running'));
                    }
                    return buildDiagnosis(this.discovery, this.uiLanguage);
                },
                onClientCountChange: count =>
                    void this.setState('info.clients', count, true).catch(e =>
                        this.log.warn(`Client count could not be set: ${(e as Error).message}`),
                    ),
                log: this.log,
            },
            this,
        );

        try {
            await this.server.start();
            this.log.info(
                `SmartVis is running on http://${this.config.bind || '0.0.0.0'}:${this.config.port}${
                    this.config.allowEdit === false ? ' (edit mode disabled)' : ''
                }`,
            );
        } catch (e) {
            this.log.error(`Web server could not be started: ${(e as Error).message}`);
            this.terminate?.(utils.EXIT_CODES.ADAPTER_REQUESTED_TERMINATION);
            return;
        }

        // Objektänderungen → Neu-Erkennung (entprellt)
        await this.subscribeForeignObjectsAsync('*');
    }

    /** Eingestellte Sprache, ohne Einstellung die Systemsprache von ioBroker (Deutsch oder sonst Englisch) */
    private async resolveLanguage(): Promise<SvLanguage> {
        if (this.config.language === 'de' || this.config.language === 'en') {
            return this.config.language;
        }
        try {
            const config = await this.getForeignObjectAsync('system.config');
            return toLanguage((config?.common as { language?: string } | undefined)?.language);
        } catch {
            return 'en';
        }
    }

    private async runDiscovery(): Promise<void> {
        const started = Date.now();
        const objects = await this.loadObjects();

        this.discovery = discover(objects, {
            language: this.uiLanguage,
            ignoreAdapters: [this.name, ...(this.config.ignoreAdapters || '').split(',')],
        });

        this.snapshots?.setCameras(this.discovery.model.cameras ?? []);
        await this.syncSubscriptions(this.discovery.stateIds);
        if (this.gateway) {
            await this.loadWebComponents();
        }

        const { devices, rooms } = this.discovery.model;
        const withoutRoom = devices.filter(d => !d.roomId).length;
        this.log.info(
            `Discovery: ${devices.length} devices, ${rooms.length} rooms, ${withoutRoom} without room (${Date.now() - started} ms)`,
        );
        await this.setStateAsync('info.devices', devices.length, true);
        this.updateModel(true);
    }

    /** Umgekehrt laufende States der aktuellen Erkennung */
    private inverted(): InvertMap {
        return this.discovery?.inverted ?? NO_INVERTED;
    }

    private updateModel(withStates: boolean): void {
        if (!this.discovery) {
            return;
        }
        this.server?.publishModels(withStates);
    }

    /** Erkanntes Model mit den Anpassungen eines Endgeräts */
    private modelFor(clientId: string | undefined): SvModel {
        const model = applyOverrides(
            this.discovery!.model,
            overridesFor(this.store, clientId),
            this.config.allowEdit !== false,
        );
        const cameras = model.cameras?.map(c => {
            const snapshot = this.snapshots?.snapshot(c.id);
            return snapshot ? { ...c, snapshot } : c;
        });
        return {
            ...model,
            ...(cameras && { cameras }),
            language: this.uiLanguage,
            client: clientInfo(this.store, clientId),
            ...(this.gateway && { webComponents: this.gateway.components() }),
        };
    }

    /** Socket-Nachbildung für Web-Components: Zugriff auf ioBroker, geprüft je Karte im Gateway */
    private createGateway(): WebComponentGateway {
        return new WebComponentGateway(
            {
                getState: id => this.getForeignStateAsync(id),
                setState: async (id, val, ack) => {
                    await this.setForeignStateAsync(id, val, ack);
                },
                getObject: id => this.getForeignObjectAsync(id),
                objectView: async (type, start, end) => {
                    const view = await this.getObjectViewAsync('system', type as 'state', {
                        startkey: start,
                        endkey: end,
                    });
                    const result: Record<string, ioBroker.Object> = {};
                    for (const row of view?.rows || []) {
                        if (row.value) {
                            result[row.id] = row.value;
                        }
                    }
                    return result;
                },
                sendTo: (instance, command, data, timeout) =>
                    this.sendToAsync(instance, command, data as ioBroker.MessagePayload, { timeout }),
                subscribeState: async id => {
                    if (!this.subscribed.has(id)) {
                        await this.subscribeForeignStatesAsync(id);
                    }
                },
                unsubscribeState: async id => {
                    if (!this.subscribed.has(id)) {
                        await this.unsubscribeForeignStatesAsync(id);
                    }
                },
                defaultHistory: async () => {
                    const config = await this.getForeignObjectAsync('system.config');
                    const instance = (config?.common as { defaultHistory?: unknown } | undefined)?.defaultHistory;
                    return typeof instance === 'string' && instance ? instance : undefined;
                },
            },
            {
                widgets: clientId => overridesFor(this.store, clientId).ui?.widgets || [],
                canEdit: () => this.config.allowEdit !== false,
                language: () => this.uiLanguage,
            },
        );
    }

    /** Manifeste der Web-Components aller installierten Adapter (common.webComponents) */
    private async loadWebComponents(): Promise<void> {
        let instances: Record<string, ioBroker.Object> = {};
        try {
            instances = await this.getForeignObjectsAsync('system.adapter.*', 'instance');
        } catch (e) {
            this.log.warn(`Instances could not be read: ${(e as Error).message}`);
        }
        const entries: WcCatalogEntry[] = [];
        for (const { adapter, file } of componentFiles(instances)) {
            try {
                const { file: content } = await this.readFileAsync(`${adapter}.admin`, file);
                const entry = parseManifest(adapter, file, JSON.parse(content.toString()));
                if (entry) {
                    entries.push(entry);
                } else {
                    this.log.debug(`Web component ${adapter}/${file} has no usable manifest`);
                }
            } catch (e) {
                this.log.debug(`Web component ${adapter}/${file} could not be read: ${(e as Error).message}`);
            }
        }
        this.gateway?.setCatalog(entries);
        this.log.debug(`Web components: ${entries.map(e => `${e.info.adapter}/${e.info.tag}`).join(', ') || 'none'}`);
    }

    private async readAdapterFile(adapter: string, path: string): Promise<{ data: Buffer; mimeType?: string } | null> {
        try {
            const { file, mimeType } = await this.readFileAsync(`${adapter}.admin`, path);
            return { data: Buffer.isBuffer(file) ? file : Buffer.from(file), mimeType };
        } catch {
            return null;
        }
    }

    private async loadOverrides(): Promise<void> {
        // Meta-Objekt für den Dateispeicher der Instanz
        await this.setForeignObjectNotExistsAsync(this.namespace, {
            type: 'meta',
            common: { name: 'SmartVis', type: 'meta.user' },
            native: {},
        });
        try {
            if (await this.fileExistsAsync(this.namespace, OVERRIDES_FILE)) {
                const { file } = await this.readFileAsync(this.namespace, OVERRIDES_FILE);
                this.store = parseStore(file);
                const n = Object.keys(this.store.clients).length;
                this.log.info(`Customizations loaded (${n} ${n === 1 ? 'client' : 'clients'})`);
            }
        } catch (e) {
            this.log.warn(`Customizations could not be read: ${(e as Error).message}`);
        }
    }

    /**
     * Änderungen strikt nacheinander verarbeiten: jede baut auf dem gespeicherten Stand der vorherigen auf
     * (sonst gingen schnell aufeinanderfolgende Änderungen verloren).
     */
    private queue(task: () => Promise<void>): Promise<void> {
        const run = this.saveQueue.then(task);
        this.saveQueue = run.catch(() => undefined);
        return run;
    }

    /** Erst speichern, dann übernehmen: die App sieht nur, was wirklich gesichert ist */
    private async save(next: SvOverrideStore): Promise<void> {
        try {
            await this.writeFileAsync(this.namespace, OVERRIDES_FILE, JSON.stringify(next, null, 2));
        } catch (e) {
            this.log.error(`Customizations could not be saved: ${(e as Error).message}`);
            throw new Error(t('The change could not be saved'));
        }
        this.store = next;
    }

    private async registerClient(clientId: string, name: string | undefined): Promise<void> {
        const known = !!this.store.clients[clientId];
        const next = registerClient(this.store, clientId, name, Date.now());
        // "Zuletzt gesehen" höchstens stündlich speichern, neue Geräte sofort
        const last = this.store.clients[clientId]?.lastSeen ?? 0;
        if (!known || Date.now() - last > 3600_000) {
            await this.save(next);
        } else {
            this.store = next;
        }
        if (!known) {
            this.log.info(`New client registered: ${next.clients[clientId].name}`);
            // Geräteliste der anderen Clients aktualisieren
            this.server?.publishModels(false);
        }
    }

    private async applyAndSave(clientId: string | undefined, edit: SvEdit): Promise<void> {
        if (this.config.allowEdit === false) {
            throw new Error(t('Editing is disabled in the adapter settings'));
        }
        const next = withOverrides(this.store, clientId, applyEdit(overridesFor(this.store, clientId), edit));
        await this.save(next);
        // Nur dieses Gerät sieht die Änderung (ohne Kennung: alle ohne Kennung)
        this.server?.publishModels(false, clientId);
    }

    private async clientAction(clientId: string | undefined, request: SvClientAction): Promise<void> {
        if (this.config.allowEdit === false) {
            throw new Error(t('Editing is disabled in the adapter settings'));
        }
        await this.save(applyClientAction(this.store, clientId, request));
        this.log.info(`Customizations: ${request.action}${clientId ? ` (${this.store.clients[clientId]?.name})` : ''}`);
        this.server?.publishModels(false);
    }

    /**
     * Lädt alle für die Erkennung nötigen Objekte.
     * Achtung: getForeignObjects('*') ohne Typ liefert nur Objekte vom Typ "state" –
     * Geräte, Kanäle, Ordner, Aufzählungen und Instanzen müssen einzeln geholt werden.
     */
    private async loadObjects(): Promise<Record<string, ioBroker.Object>> {
        const types: { pattern: string; type: ioBroker.ObjectType }[] = [
            { pattern: '*', type: 'state' },
            { pattern: '*', type: 'channel' },
            { pattern: '*', type: 'device' },
            { pattern: '*', type: 'folder' },
            { pattern: 'enum.*', type: 'enum' },
            // Instanz-Konfigurationen (z. B. shuttercontrol: Zuordnung Rollladen → Level-State)
            { pattern: 'system.adapter.*', type: 'instance' },
            // Hosts (js-controller) für die Statuskarte
            { pattern: 'system.host.*', type: 'host' },
        ];
        const result: Record<string, ioBroker.Object> = {};
        for (const { pattern, type } of types) {
            try {
                Object.assign(result, await this.getForeignObjectsAsync(pattern, type as 'state'));
            } catch (e) {
                this.log.warn(`Objects of type ${type} could not be read: ${(e as Error).message}`);
            }
        }
        return result;
    }

    private async syncSubscriptions(ids: string[]): Promise<void> {
        const wanted = new Set(ids);
        for (const id of this.subscribed) {
            if (!wanted.has(id)) {
                // Von einer Web-Component weiter gebraucht: Abo behalten
                if (!this.gateway?.wantsState(id)) {
                    await this.unsubscribeForeignStatesAsync(id);
                }
                delete this.states[id];
            }
        }
        const added = ids.filter(id => !this.subscribed.has(id));
        for (const id of added) {
            if (!this.gateway?.wantsState(id)) {
                await this.subscribeForeignStatesAsync(id);
            }
        }
        this.subscribed = wanted;

        if (added.length) {
            const current = await this.getForeignStatesAsync(added);
            for (const id of added) {
                this.states[id] = toValue(current[id]);
                this.snapshots?.initial(id, this.states[id]);
            }
        }
    }

    /**
     * Ereignisbilder früherer Versionen (0.11–0.12: Ereignisprotokoll unter smartvis.<n>/events) entfernen –
     * das Protokoll gibt es nicht mehr, die Bilder belegen nur Platz
     */
    private async removeEventFiles(dir = 'events'): Promise<number> {
        let entries: ioBroker.ReadDirResult[];
        try {
            entries = await this.readDirAsync(this.namespace, dir);
        } catch {
            return 0; // nicht vorhanden
        }
        let removed = 0;
        for (const entry of entries) {
            const path = `${dir}/${entry.file}`;
            if (entry.isDir) {
                removed += await this.removeEventFiles(path);
            } else {
                await this.delFileAsync(this.namespace, path).then(
                    () => removed++,
                    () => undefined,
                );
            }
        }
        await this.delFileAsync(this.namespace, dir).catch(() => undefined);
        if (dir === 'events' && removed) {
            this.log.info(`Removed ${removed} stored files of the former camera event log`);
        }
        return removed;
    }

    /** Verlauf aus der History-Instanz (sql, history, influxdb) lesen – nur für erkannte, aufgezeichnete States */
    private async readHistory(id: string, range: SvHistoryRange): Promise<[number, number][]> {
        const instance = this.discovery?.historyIds.get(id);
        if (!instance) {
            throw new Error(t('No history for {id}', { id }));
        }
        const options = historyOptions(range) as { step: number; end: number };
        const response = (await this.sendToAsync(instance, 'getHistory', { id, options }, { timeout: 20_000 })) as
            { result?: unknown; error?: string } | undefined;
        if (!response) {
            throw new Error(t('{instance} does not respond', { instance }));
        }
        if (response.error) {
            throw new Error(String(response.error));
        }
        const flip = this.inverted().get(id);
        const points = holdGaps(toPoints(response.result), options.step, options.end);
        return flip ? points.map(([t, v]) => [t, invertNumber(v, flip) as number]) : points;
    }

    /**
     * Kamerabild aus dem ioBroker-Dateispeicher: von SmartVis gespeicherte Standbilder aus dem Livestream
     * ("/files/smartvis.0/snapshots/<Kamera>.jpg") und das aktuelle Ereignisbild von eufy-next – keine beliebigen Dateien.
     */
    private async readCameraFile(path: string): Promise<{ data: Buffer; mimeType?: string } | null> {
        // Standbilder aus dem Livestream (eusec: dessen Ereignisbilder sind seit 2026 unbrauchbar) und brauchbare
        // Ereignisbilder (eufy-next) – jeweils nur der Pfad, auf den die Kamera gerade verweist
        const allowed =
            !!this.snapshots?.hasPicture(path) ||
            (this.discovery?.model.cameras || []).some(
                c => c.pictureUsable && c.picture && this.states[c.picture.id]?.val === path,
            );
        const m = /^\/files\/([^/]+)\/(.+)$/.exec(path);
        if (!allowed || !m || m[2].split('/').includes('..')) {
            return null;
        }
        try {
            const { file, mimeType } = await this.readFileAsync(m[1], m[2]);
            return { data: Buffer.isBuffer(file) ? file : Buffer.from(file), mimeType };
        } catch {
            return null;
        }
    }

    private async writeState(id: string, val: ioBrokerValue): Promise<void> {
        if (!this.discovery?.writableIds.has(id)) {
            throw new Error(t('State {id} is not released', { id }));
        }
        await this.setForeignStateAsync(id, invertNumber(val, this.inverted().get(id)), false);
    }

    private onStateChange(id: string, state: ioBroker.State | null | undefined): void {
        this.gateway?.onState(id, state);
        if (!this.subscribed.has(id)) {
            return;
        }
        const value = toValue(state);
        this.states[id] = value;
        this.snapshots?.onState(id, value);
        this.server?.queueState(id, presentValue(id, value, this.inverted()));
    }

    private onObjectChange(id: string, obj: ioBroker.Object | null | undefined): void {
        this.gateway?.onObject(id, obj);
        // Eigene Objekte und System-Objekte ignorieren – außer Instanz-Konfigurationen (z. B. shuttercontrol)
        const isInstanceConfig = /^system\.adapter\.[^.]+\.\d+$/.test(id);
        if (id.startsWith(`${this.namespace}.`) || (id.startsWith('system.') && !isInstanceConfig)) {
            return;
        }
        if (this.rediscoverTimer) {
            this.clearTimeout(this.rediscoverTimer);
        }
        const delay = rediscoverDelayMs(this.config.rediscoverDelay);
        this.rediscoverTimer = this.setTimeout(() => {
            this.rediscoverTimer = undefined;
            this.runDiscovery().catch(e => this.log.error(`Discovery failed: ${(e as Error).message}`));
        }, delay);
    }

    private onUnload(callback: () => void): void {
        this.snapshots?.stopAll();
        Promise.resolve(this.server?.stop())
            .catch(() => undefined)
            .finally(() => callback());
    }
}

/** Lokaler Pfad des gemeinsamen React-Moduls aus dem Paket `@iobroker/web-components` */
function esmFile(name: string): string | undefined {
    try {
        return require.resolve(`@iobroker/web-components/esm/${name}`);
    } catch {
        return undefined;
    }
}

function toValue(state: ioBroker.State | null | undefined): SvStateValue | null {
    if (!state) {
        return null;
    }
    return { val: state.val, ack: state.ack, ts: state.ts };
}

if (require.main !== module) {
    module.exports = (options: Partial<utils.AdapterOptions> | undefined) => new SmartVis(options);
} else {
    (() => new SmartVis())();
}
