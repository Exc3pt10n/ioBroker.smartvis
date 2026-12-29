import * as utils from '@iobroker/adapter-core';
import { CameraSnapshots, fetchFrame } from './lib/cameraSnapshots';
import { buildDiagnosis } from './lib/diagnosis';
import { discover, type DiscoveryResult } from './lib/discovery';
import { historyOptions, holdGaps, toPoints } from './lib/history';
import { invertNumber, presentStates, presentValue, type InvertMap } from './lib/invert';
import {
    actionStateIds,
    applyClientAction,
    clientInfo,
    emptyStore,
    overridesFor,
    parseStore,
    registerClient,
    withOverrides,
} from './lib/clientOverrides';
import { applyEdit, applyOverrides } from './lib/overrides';
import { migrateStoreIds } from './lib/idMigration';
import { SmartVisHub } from './lib/hub';
import { requirementWarnings } from './lib/requirements';
import { Debounce, REDISCOVER_MAX_WAIT_MS, rediscoverDelayMs } from './lib/timers';
import { type SubscribeInfo, WebClients } from './lib/webClients';
import { type SvLanguage, setLanguage, t, toLanguage } from './shared/i18n';
import type {
    SvClientAction,
    SvEdit,
    SvHistoryRange,
    SvModel,
    SvOverrideStore,
    SvStateValue,
    SvSubscribeAnswer,
    ioBrokerValue,
} from './shared/protocol';

/** Datei im ioBroker-Dateispeicher der Instanz (Teil von Backups) */
const OVERRIDES_FILE = 'overrides.json';

/** Leere Zuordnung, solange noch keine Erkennung gelaufen ist */
const NO_INVERTED: InvertMap = new Map();

class SmartVis extends utils.Adapter {
    /** Angemeldete Apps; sie sind über den Socket des web-Adapters verbunden */
    private hub?: SmartVisHub;
    private webClients?: WebClients;
    /** Erfüllt nach der ersten Erkennung: erst dann bekommen Apps ein Model */
    private readonly started: Promise<void>;
    private markStarted: () => void = () => undefined;
    private discovery?: DiscoveryResult;
    private snapshots?: CameraSnapshots;
    /** Anpassungen je Endgerät (overrides.json) */
    private store: SvOverrideStore = emptyStore();
    /** Änderungen nacheinander ausführen */
    private saveQueue: Promise<void> = Promise.resolve();
    private states: Record<string, SvStateValue | null> = {};
    private subscribed = new Set<string>();
    /** Neu-Erkennung nach Objektänderungen: entprellt, aber spätestens nach REDISCOVER_MAX_WAIT_MS */
    private readonly rediscover = new Debounce(this, () => {
        this.runDiscovery().catch(e => this.log.error(`Discovery failed: ${(e as Error).message}`));
    });
    /** Sprache der Oberfläche und der erzeugten Namen */
    private uiLanguage: SvLanguage = 'en';

    public constructor(options: Partial<utils.AdapterOptions> = {}) {
        // Abos der Apps (clientSubscribe über web) verwaltet js-controller, samt Lebenszeichen und Abmeldung
        super({
            ...options,
            name: 'smartvis',
            uiClientSubscribe: info => this.onClientSubscribe(info),
            uiClientUnsubscribe: info => this.webClients?.unsubscribe(info),
        });
        this.started = new Promise(resolve => (this.markStarted = resolve));
        this.on('ready', this.onReady.bind(this));
        this.on('stateChange', this.onStateChange.bind(this));
        this.on('objectChange', this.onObjectChange.bind(this));
        this.on('message', this.onMessage.bind(this));
        this.on('unload', this.onUnload.bind(this));
    }

    private async onReady(): Promise<void> {
        this.uiLanguage = await this.resolveLanguage();
        setLanguage(this.uiLanguage);
        this.hub = new SmartVisHub(
            { version: this.version || '0.0.0' },
            {
                getModel: clientId => this.modelFor(clientId),
                hello: (clientId, name) => this.queue(() => this.registerClient(clientId, name)),
                client: (clientId, request) => this.queue(() => this.clientAction(clientId, request)),
                getStates: () => presentStates(this.states, this.inverted()),
                setState: (id, val, user, ack) => this.writeState(id, val, user, ack),
                edit: (clientId, edit) => this.queue(() => this.applyAndSave(clientId, edit)),
                history: (id, range) => this.readHistory(id, range),
                diagnose: () => {
                    if (!this.discovery) {
                        throw new Error(t('Discovery is still running'));
                    }
                    return buildDiagnosis(this.discovery, this.uiLanguage);
                },
                mayManage: user => this.isAdministrator(user),
                onClientCountChange: count =>
                    void this.setState('info.clients', count, true).catch(e =>
                        this.log.warn(`Client count could not be set: ${(e as Error).message}`),
                    ),
                log: this.log,
            },
            this,
        );
        this.webClients = new WebClients(this, this.hub);
        // Nach einem Neustart ist niemand angemeldet: die Apps melden sich mit dem nächsten Lebenszeichen wieder
        await this.setState('info.clients', 0, true);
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
            () => this.hub?.publishModels(false),
            message => this.log.debug(message),
            this,
        );
        await this.snapshots.load();
        try {
            await this.runDiscovery();
        } catch (e) {
            // Die Apps bekommen eine Fehlermeldung statt ewig zu warten; Objektänderungen versuchen es auch neu
            this.log.error(`Discovery failed: ${(e as Error).message} - next try in 1 minute`);
            this.rediscover.trigger(60_000, REDISCOVER_MAX_WAIT_MS);
        }
        await this.checkRequirements();

        this.markStarted();
        this.log.info(
            `SmartVis is ready: open /smartvis/ on the web adapter${
                this.config.allowEdit === false ? ' (edit mode disabled)' : ''
            }`,
        );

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
            energy: {
                name: this.config.energyName,
                pv: this.config.energyPv,
                gridImport: this.config.energyGridImport,
                gridExport: this.config.energyGridExport,
                batteryCharge: this.config.energyBatteryCharge,
                batteryDischarge: this.config.energyBatteryDischarge,
                soc: this.config.energyBatterySoc,
                home: this.config.energyHome,
                dayPv: this.config.energyDayPv,
                dayHome: this.config.energyDayHome,
                dayGridImport: this.config.energyDayGridImport,
                dayGridExport: this.config.energyDayGridExport,
                dayBatteryCharge: this.config.energyDayBatteryCharge,
                dayBatteryDischarge: this.config.energyDayBatteryDischarge,
                totalPv: this.config.energyTotalPv,
                totalHome: this.config.energyTotalHome,
                totalGridImport: this.config.energyTotalGridImport,
                totalGridExport: this.config.energyTotalGridExport,
                totalBatteryCharge: this.config.energyTotalBatteryCharge,
                totalBatteryDischarge: this.config.energyTotalBatteryDischarge,
            },
        });

        this.snapshots?.setCameras(this.discovery.model.cameras ?? []);
        await this.syncSubscriptions(this.discovery.stateIds);

        const { devices, rooms } = this.discovery.model;
        const withoutRoom = devices.filter(d => !d.roomId).length;
        this.log.info(
            `Discovery: ${devices.length} devices, ${rooms.length} rooms, ${withoutRoom} without room (${Date.now() - started} ms)`,
        );
        await this.setStateAsync('info.devices', devices.length, true);
        // Adapter, die ihre IDs umschreiben (z. B. philips-hue 0.2.0: "Küche" → "Kueche"): Anpassungen mitnehmen
        await this.queue(() => this.migrateOverrideIds(new Set(devices.map(d => d.id)))).catch(e =>
            this.log.warn(`Customizations could not be moved to new object ids: ${(e as Error).message}`),
        );
        this.updateModel(true);
    }

    private async migrateOverrideIds(known: ReadonlySet<string>): Promise<void> {
        const { store, moved } = migrateStoreIds(this.store, known);
        if (moved) {
            await this.save(store);
            this.log.info(`Customizations of ${moved} device(s) moved to their new object ids`);
        }
    }

    /** Umgekehrt laufende States der aktuellen Erkennung */
    private inverted(): InvertMap {
        return this.discovery?.inverted ?? NO_INVERTED;
    }

    private updateModel(withStates: boolean): void {
        if (!this.discovery) {
            return;
        }
        this.hub?.publishModels(withStates);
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
        // Web-Components anderer Adapter nur, wenn in der Instanz erlaubt; gespeicherte Kacheln bleiben erhalten
        const { tiles, ...rest } = model;
        const webComponents = this.config.webComponents === true;
        return {
            ...rest,
            ...(cameras && { cameras }),
            ...(webComponents && { webComponents, ...(tiles && { tiles }) }),
            language: this.uiLanguage,
            client: clientInfo(this.store, clientId),
        };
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
            this.hub?.publishModels(false);
        }
    }

    private async applyAndSave(clientId: string | undefined, edit: SvEdit): Promise<void> {
        if (this.config.allowEdit === false) {
            throw new Error(t('Editing is disabled in the adapter settings'));
        }
        if (edit.kind === 'createTile' && this.config.webComponents !== true) {
            throw new Error(t('Web components of other adapters are not allowed in the instance settings.'));
        }
        const next = withOverrides(this.store, clientId, applyEdit(overridesFor(this.store, clientId), edit));
        await this.save(next);
        // Nur dieses Gerät sieht die Änderung (ohne Kennung: alle ohne Kennung)
        this.hub?.publishModels(false, clientId);
    }

    private async clientAction(clientId: string | undefined, request: SvClientAction): Promise<void> {
        if (this.config.allowEdit === false) {
            throw new Error(t('Editing is disabled in the adapter settings'));
        }
        await this.save(applyClientAction(this.store, clientId, request));
        this.log.info(`Customizations: ${request.action}${clientId ? ` (${this.store.clients[clientId]?.name})` : ''}`);
        this.hub?.publishModels(false);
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
                await this.unsubscribeForeignStatesAsync(id);
                delete this.states[id];
            }
        }
        const added = ids.filter(id => !this.subscribed.has(id));
        for (const id of added) {
            await this.subscribeForeignStatesAsync(id);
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
     * Freigegebene States der Erkennung sowie die Datenpunkte selbst angelegter Aktions-Kacheln.
     * Mit user (Benutzer der Verbindung zu web) prüft js-controller dessen Rechte, wie bei jedem Schreiben über web.
     */
    private async writeState(id: string, val: ioBrokerValue, user?: string, ack?: boolean): Promise<void> {
        if (!this.discovery?.writableIds.has(id) && !actionStateIds(this.store).has(id)) {
            throw new Error(t('State {id} is not released', { id }));
        }
        await this.setForeignStateAsync(
            id,
            invertNumber(val, this.inverted().get(id)),
            ack === true,
            user ? { user } : {},
        );
    }

    /** Neue App über den Socket von web; vor der ersten Erkennung wartet sie */
    private async onClientSubscribe(info: SubscribeInfo): Promise<SvSubscribeAnswer> {
        await this.started;
        if (!this.discovery) {
            return { accepted: false, error: t('The detection of the devices failed, see the log of the instance') };
        }
        return this.webClients ? this.webClients.subscribe(info) : { accepted: false, error: 'SmartVis is not ready' };
    }

    /**
     * Darf der Benutzer die Anpassungen anderer Endgeräte ändern: nur Administratoren. Ohne Benutzer (web < 9.1.13
     * oder js-controller < 7.2.5) gibt es nichts zu prüfen – wie vor 0.20; das Log weist beim Start darauf hin.
     */
    private async isAdministrator(user: string | undefined): Promise<boolean> {
        if (!user || user === 'system.user.admin') {
            return true;
        }
        const group = await this.getForeignObjectAsync('system.group.administrator');
        const members = (group?.common as { members?: unknown } | undefined)?.members;
        return Array.isArray(members) && members.includes(user);
    }

    /** web und js-controller zu alt für Benutzerrechte bzw. React-Web-Components: Hinweis im Log */
    private async checkRequirements(): Promise<void> {
        try {
            const instances = await this.getForeignObjectsAsync('system.adapter.web.*', 'instance');
            const webs = Object.values(instances)
                .filter(o => /^system\.adapter\.web\.\d+$/.test(o._id) && o.common.enabled)
                .map(o => ({ id: o._id.replace('system.adapter.', ''), version: o.common.version }));
            const host = await this.getForeignObjectAsync(`system.host.${this.host}`);
            const controller = (host?.common as { installedVersion?: string } | undefined)?.installedVersion;
            requirementWarnings(webs, controller, this.config.webComponents === true).forEach(w => this.log.warn(w));
        } catch (e) {
            this.log.debug(`Versions of web and js-controller unknown: ${(e as Error).message}`);
        }
    }

    /** Anfragen der App über den web-Adapter; vor der ersten Erkennung warten sie */
    private onMessage(obj: ioBroker.Message): void {
        if (!obj?.command) {
            return;
        }
        void this.started.then(() => {
            if (!this.discovery) {
                if (obj.callback) {
                    const error = t('The detection of the devices failed, see the log of the instance');
                    this.sendTo(obj.from, obj.command, { error }, obj.callback);
                }
                return;
            }
            if (!this.webClients?.handle(obj) && obj.callback) {
                this.sendTo(obj.from, obj.command, { error: `Unknown command "${obj.command}"` }, obj.callback);
            }
        });
    }

    private onStateChange(id: string, state: ioBroker.State | null | undefined): void {
        if (!this.subscribed.has(id)) {
            return;
        }
        const value = toValue(state);
        this.states[id] = value;
        this.snapshots?.onState(id, value);
        this.hub?.queueState(id, presentValue(id, value, this.inverted()));
    }

    private onObjectChange(id: string): void {
        // Eigene Objekte und System-Objekte ignorieren – außer Instanz-Konfigurationen (z. B. shuttercontrol)
        const isInstanceConfig = /^system\.adapter\.[^.]+\.\d+$/.test(id);
        if (id.startsWith(`${this.namespace}.`) || (id.startsWith('system.') && !isInstanceConfig)) {
            return;
        }
        this.rediscover.trigger(rediscoverDelayMs(this.config.rediscoverDelay), REDISCOVER_MAX_WAIT_MS);
    }

    private onUnload(callback: () => void): void {
        try {
            this.snapshots?.stopAll();
            this.hub?.stop();
        } finally {
            callback();
        }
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
