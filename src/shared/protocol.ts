import type { SvLanguage } from './i18n';

/**
 * Gemeinsame Typen für Backend (Adapter) und Frontend (PWA).
 * Änderungen hier betreffen beide Seiten – PROTOCOL_VERSION erhöhen, wenn inkompatibel.
 */

export const PROTOCOL_VERSION = 3;

/** Woher stammt eine Raumzuordnung? enum = ioBroker-Aufzählung, adapter = z. B. Hue-Raum, name = aus dem Gerätenamen */
export type RoomSource = 'enum' | 'adapter' | 'name';

export interface SvRoom {
    /** enum-ID (z. B. "enum.rooms.living"), generiert ("auto.wohnzimmer") oder selbst angelegt ("custom.…") */
    id: string;
    name: string;
    source: RoomSource | 'custom';
    /** Vom Nutzer ausgeblendet (nur im Bearbeiten-Modus sichtbar) */
    hidden?: boolean;
    /** Name vor einer Umbenennung durch den Nutzer */
    originalName?: string;
    /** Vom Nutzer gewähltes Symbol (Emoji); ohne: automatisch aus dem Namen */
    icon?: string;
    /**
     * Hue-Zone über mehrere Räume (z. B. "Erdgeschoss"): eigener Eintrag unter "Zonen". Ihre Lampen bleiben in
     * ihren Räumen; members nennt sie, im Raum selbst steht nur der Zonen-Schalter.
     */
    kind?: 'zone';
    /** Geräte-IDs der Lampen einer Zone */
    members?: string[];
    /** Vom Nutzer gewählte Quelle für die Temperatur in der Raumübersicht (State-ID) */
    temperatureState?: string;
    /** Vom Nutzer gewählte Quelle für die Luftfeuchtigkeit in der Raumübersicht (State-ID) */
    humidityState?: string;
    /** Vom Nutzer gewählte Quelle für den CO₂-Wert in der Raumübersicht (State-ID) */
    co2State?: string;
}

/** Wo der Verlauf eines Werts aufgezeichnet wird */
export interface SvHistoryRef {
    /** History-Instanz, z. B. "sql.0" */
    instance: string;
    /** Aufgezeichneter State – kann vom angezeigten abweichen (z. B. GridPwPurchase in kW statt GridPwPurchaseWb in W) */
    id: string;
    unit?: string;
}

export type SvHistoryRange = '6h' | '24h' | '7d';

export interface SvStateRef {
    /** Name der Rolle innerhalb des Geräts laut type-detector, z. B. "SET", "ACTUAL", "UNREACH" */
    name: string;
    /** ioBroker State-ID */
    id: string;
    type?: string;
    role?: string;
    unit?: string;
    min?: number;
    max?: number;
    /** Schrittweite (common.step), z. B. 1 bei Klimageräten */
    step?: number;
    /** Werteliste: Wert → Beschriftung (z. B. Betriebsart) */
    states?: Record<string, string>;
    /**
     * Wert → feste Kennung, wenn der Adapter Zahlen statt Namen liefert (z. B. toshiba-ac ab 0.2.0: Betriebsart
     * 3 → "HEAT"); ohne Eintrag ist der Wert selbst die Kennung
     */
    codes?: Record<string, string>;
    write: boolean;
    /** Nur Anzeige-Indikator (Batterie, Erreichbarkeit …) */
    indicator?: boolean;
    /**
     * Energiefluss aus dem negativen Teil eines vorzeichenbehafteten Werts, z. B. Entladen aus der Batterieleistung
     * (+ laden, − entladen) – derselbe State wie das Laden, mit umgekehrtem Vorzeichen gelesen
     */
    negate?: boolean;
    /** Verlauf vorhanden (sql/history/influxdb) */
    history?: SvHistoryRef;
}

export interface SvDevice {
    /** ID des Kanals/Geräts, aus dem das Gerät erkannt wurde – stabil, dient als Schlüssel für Overrides */
    id: string;
    name: string;
    /** Gerätetyp laut type-detector (light, dimmer, blind, thermostat, window, …) */
    type: string;
    roomId: string | null;
    roomSource: RoomSource | null;
    /** Quell-Adapter, z. B. "hm-rpc", "hue" */
    adapter: string;
    states: SvStateRef[];
    /**
     * Gruppe mehrerer Lampen (z. B. Hue-Raum "Alle Lichter"): Geräte-IDs der Lampen.
     * Wird nicht zusätzlich als Licht gezählt, wenn ihre Lampen selbst angezeigt werden.
     */
    groupOf?: string[];
    /** Vom Nutzer ausgeblendet (nur im Bearbeiten-Modus sichtbar) */
    hidden?: boolean;
    favorite?: boolean;
    /** Position in den Favoriten */
    favoriteOrder?: number;
    /** Name/Raum laut Erkennung, falls der Nutzer sie geändert hat */
    originalName?: string;
    originalRoomId?: string | null;
    /** Größe der Kachel im Raster (ohne Angabe 1x1), siehe tileGrid.ts */
    size?: SvTileSize;
}

/** Leistungsflüsse eines Energiesystems (je Richtung ein State, Werte ≥ 0) */
export interface SvEnergyFlows {
    pv?: SvStateRef;
    home?: SvStateRef;
    gridImport?: SvStateRef;
    gridExport?: SvStateRef;
    batteryCharge?: SvStateRef;
    batteryDischarge?: SvStateRef;
}

/** Energiemengen eines Zeitraums (z. B. heute) */
export interface SvEnergyTotals {
    pv?: SvStateRef;
    home?: SvStateRef;
    gridImport?: SvStateRef;
    gridExport?: SvStateRef;
    batteryCharge?: SvStateRef;
    batteryDischarge?: SvStateRef;
    autarky?: SvStateRef;
    selfConsumption?: SvStateRef;
    /** Eigenversorgung (Verbrauch ohne Netzbezug) */
    selfSupply?: SvStateRef;
}

/** Energiezähler eines Zeitraums (Heute, Gestern, Monat, Vormonat … Gesamt) */
export interface SvEnergyPeriod {
    /** z. B. "day", "day.previous", "total" */
    key: string;
    /** Zeitraumart für die Auswahl, z. B. day | week | month | quarter | halfyear | year | total */
    group: string;
    /** Bezeichnung der Zeitraumart für die Auswahl, z. B. "Woche" */
    groupLabel?: string;
    /** Anzeige, z. B. "Heute", "Vormonat" */
    label: string;
    /** Zeitraum-Kennung des Adapters (z. B. "2026-11"), falls vorhanden */
    periodKey?: SvStateRef;
    totals: SvEnergyTotals;
}

/** PV-Prognose einer Anlage bzw. der Summe (Adapter pvforecast) */
export interface SvPvForecastValues {
    name: string;
    /** Prognostizierte Leistung jetzt */
    powerNow?: SvStateRef;
    /** Energie heute bis jetzt */
    energyNow?: SvStateRef;
    /** Energie von jetzt bis Tagesende */
    energyRemaining?: SvStateRef;
    energyToday?: SvStateRef;
    energyTomorrow?: SvStateRef;
    installed?: SvStateRef;
}

export interface SvPvForecast {
    id: string;
    name: string;
    adapter: string;
    summary: SvPvForecastValues;
    plants: SvPvForecastValues[];
    /** Verlauf als JSON-String: [{ t: ms, y: Leistung }] in der Einheit von summary.powerNow */
    curve?: SvStateRef;
    lastUpdated?: SvStateRef;
}

export interface SvEnergySystem {
    /** Instanz-ID, z. B. "qhome-ess-hyb-g2.0" */
    id: string;
    name: string;
    adapter: string;
    flows: SvEnergyFlows;
    /** Name des Netz-Knotens, wenn es nicht das öffentliche Netz ist (z. B. Landstrom eines Boots); übersetzt */
    gridName?: string;
    /** Aufteilung der PV-Leistung auf mehrere Erzeuger (z. B. Q.HOME + zweiter Wechselrichter); Name im Ref */
    pvParts?: SvStateRef[];
    battery?: {
        soc?: SvStateRef;
        /** Restlaufzeit bis voll/leer */
        remaining?: SvStateRef;
    };
    today?: SvEnergyTotals;
    /** Alle Zählerzeiträume (Heute zuerst) */
    periods?: SvEnergyPeriod[];
    /** Verbindung zum Gerät (true = verbunden) */
    connected?: SvStateRef;
}

/** Wallbox (Ladestation) */
export interface SvWallbox {
    /** Instanz-ID, z. B. "kecontact.0" */
    id: string;
    name: string;
    adapter: string;
    /** Aktuelle Ladeleistung (Einheit im State, z. B. mW bei Keba) */
    power?: SvStateRef;
    /** Ladezustand der Wallbox, normalisiert über statusMap */
    status?: SvStateRef;
    statusMap?: Record<string, SvWallboxStatus>;
    /** Steckerzustand; Werte in vehiclePluggedValues = Fahrzeug verbunden */
    plug?: SvStateRef;
    vehiclePluggedValues?: number[];
    /**
     * Eingestellter Ladestrom (Limit), z. B. in mA. Wallboxen ohne Energiezähler (KEBA Deutschland-Edition)
     * melden keine Leistung – die App schätzt sie dann aus Strom × 230 V × Phasen.
     */
    current?: SvStateRef;
    /** Hardware-Maximum des Ladestroms */
    currentMax?: SvStateRef;
    /** Phasen, mit denen gerade geladen wird (falls gemessen) */
    phases?: SvStateRef;
    /** Konfigurierte Phasenzahl (Schätzung bei Wallboxen ohne Zähler) */
    configuredPhases?: SvStateRef;
    /** PV-Überschuss, mit dem die Ladeautomatik rechnet (W; negativ = kein Überschuss) */
    surplus?: SvStateRef;
    /** Weitere Einstellungen (Ladeautomatik, Batteriespeicher, Ziel-Ladung) */
    settings?: SvWallboxSetting[];
    /** Datenpunkt-Name des Fahrzeug-SoC (leer = Ziel-Ladung nicht möglich) */
    vehicleSoCSource?: SvStateRef;
    /** Schalter: Laden nach PV-Überschuss */
    pvAutomatic?: SvStateRef;
    /** Schalter: Laden pausieren */
    pause?: SvStateRef;
    connected?: SvStateRef;
}

/** Einstellbarer Wert einer Wallbox (z. B. der Ladeautomatik des Adapters) */
export interface SvWallboxSetting {
    key: string;
    label: string;
    hint?: string;
    group: string;
    state: SvStateRef;
    kind: 'switch' | 'number' | 'select';
    /** Anzeige-Einheit (z. B. "A", auch wenn der State mA speichert) */
    unit?: string;
    /** Faktor State → Anzeige (z. B. 0.001 für mA → A) */
    scale?: number;
    min?: number;
    max?: number;
    step?: number;
    options?: { value: number; label: string }[];
    /** Bedeutung des Werts 0 (z. B. "keine Begrenzung") */
    zeroLabel?: string;
    /** Nur wirksam, wenn der SoC-Datenpunkt des Fahrzeugs im Adapter gesetzt ist */
    needsVehicleSoC?: boolean;
}

export type SvWallboxStatus = 'starting' | 'notReady' | 'ready' | 'charging' | 'error' | 'interrupted';

/** Aktuelle Wetterdaten einer lokalen Wetterstation */
export interface SvWeather {
    /** Geräte-ID, z. B. "hm-rpc.0.00181BE98EF40A" */
    id: string;
    name: string;
    adapter: string;
    /** Gerätemodell, z. B. "HmIP-SWO-PL" */
    model?: string;
    temperature?: SvStateRef;
    humidity?: SvStateRef;
    windSpeed?: SvStateRef;
    /** Windrichtung in Grad (nur Modelle mit Windfahne) */
    windDirection?: SvStateRef;
    /** Schwellwert Wind überschritten (Sturmwarnung der Station) */
    windAlarm?: SvStateRef;
    raining?: SvStateRef;
    /** Niederschlag heute in mm (CCU-Systemvariable) */
    rainToday?: SvStateRef;
    rainYesterday?: SvStateRef;
    illumination?: SvStateRef;
    /** Sonnenschein-Schwelle überschritten = Sonne scheint gerade */
    sunshine?: SvStateRef;
    /** Sonnenscheindauer heute in Minuten (CCU-Systemvariable) */
    sunshineToday?: SvStateRef;
    unreach?: SvStateRef;
    lowBat?: SvStateRef;
    /** Zusätzliche Helligkeitssensoren (z. B. HmIP-SLO je Himmelsrichtung) */
    lightSensors?: SvLightSensor[];
    /** station: eigene Messwerte (Vorrang); service: Wetterdienst (Vorhersage, Wetterlage) */
    source?: 'station' | 'service';
    pressure?: SvStateRef;
    /** Wetterlage als Text des Dienstes (z. B. "leichter Regen") */
    conditionText?: SvStateRef;
    /** Symbol-Code des Dienstes bzw. Symbol-URL (siehe codeScheme) */
    conditionCode?: SvStateRef;
    /** owm: OpenWeatherMap ("10d"), twc: The Weather Company (0–47); sonst nur der Text */
    codeScheme?: 'owm' | 'twc';
    /** Tagesvorhersage, Tag 0 = heute */
    forecast?: SvForecastDay[];
}

export interface SvForecastDay {
    /** 0 = heute, 1 = morgen … */
    offset: number;
    tempMin?: SvStateRef;
    tempMax?: SvStateRef;
    conditionText?: SvStateRef;
    conditionCode?: SvStateRef;
    /** Niederschlag in mm */
    rain?: SvStateRef;
    /** Regenwahrscheinlichkeit in % */
    rainChance?: SvStateRef;
    windSpeed?: SvStateRef;
}

/** Kamera (eufy über ioBroker.eusec oder ioBroker.eufy-next) */
export interface SvCamera {
    id: string;
    name: string;
    adapter: string;
    roomId: string | null;
    /** Gerätemodell, z. B. "T8142" */
    model?: string;
    /** Pfad des letzten Ereignisbilds im ioBroker-Dateispeicher ("/files/eusec.0/…") – SmartVis liefert es unter demselben Pfad aus */
    picture?: SvStateRef;
    /**
     * Ereignisbild ist brauchbar und wird als Kachelbild gezeigt (eufy-next). Bei eusec nicht: dessen Bilder kommen
     * seit 2026 verstreift an, dort zählt nur das Standbild aus dem Livestream.
     */
    pictureUsable?: boolean;
    /** Taste "aktuelles Bild aufnehmen" (eufy-next: weckt Akku-Kameras) */
    pictureRefresh?: SvStateRef;
    /**
     * Aktuelles Bild über web, Pfad ab der Wurzel von web ("/frigate.0/cockpit/snapshot.jpg", Web-Erweiterung von
     * frigate). Die Apps laden es regelmäßig neu; scheitert das (Erweiterung nicht in dieser web-Instanz), bleibt
     * es beim Ereignisbild.
     */
    frameUrl?: string;
    /** Livebild als MJPEG über web, Pfad ab der Wurzel von web ("/frigate.0/cockpit/stream.mjpeg") */
    mjpegUrl?: string;
    /** Klingel gedrückt (Türklingel-Kameras) */
    ring?: SvStateRef;
    /** Fahrzeug erkannt */
    vehicle?: SvStateRef;
    motion?: SvStateRef;
    person?: SvStateRef;
    pet?: SvStateRef;
    sound?: SvStateRef;
    crying?: SvStateRef;
    /** Kamera eingeschaltet (aus = Privatmodus) */
    enabled?: SvStateRef;
    /** Verbindungsstatus mit Werteliste (Online, Offline …) */
    status?: SvStateRef;
    battery?: SvStateRef;
    /** Signalstärke in dBm (Akku-Kameras, wenn der Adapter sie meldet) */
    signal?: SvStateRef;
    /** Scheinwerfer/Licht der Kamera */
    light?: SvStateRef;
    liveStart?: SvStateRef;
    liveStop?: SvStateRef;
    /** Adresse der Livestream-Seite (nur gefüllt, solange der Stream läuft) */
    liveUrl?: SvStateRef;
    /** Stream läuft wirklich (eufy-next: livestream.active) – erst dann wird die Seite geladen */
    liveActive?: SvStateRef;
    /** Fehlermeldung beim Start des Streams, falls der Adapter eine liefert (eufy-next: livestream.error) */
    liveError?: SvStateRef;
    panLeft?: SvStateRef;
    panRight?: SvStateRef;
    tiltUp?: SvStateRef;
    tiltDown?: SvStateRef;
    /** Zoomfaktor, 1 = normal (eufy-next ≥ 0.15: zuletzt gesendeter Wert, die Kamera meldet ihren Zoom nicht) */
    zoom?: SvStateRef;
    /** Name der zuletzt erkannten Person, leer = unbekannt (eufy-next ≥ 0.17 mit HomeBase 3); gilt, solange `person` an ist */
    personName?: SvStateRef;
    /**
     * Zeitpunkte der letzten Ereignisse (ms, je Art ein State). Ohne sie gilt die Zeit des Ereignisbilds – die ändert
     * sich aber auch durch Standbilder ohne Ereignis (Livestream, "Aktuelles Bild").
     */
    eventTimes?: SvStateRef[];
    /** Der Adapter beendet einen Livestream ohne Zuschauer selbst (eufy-next ≥ 0.14) */
    liveEndsUnwatched?: boolean;
    /** Kurzer Clip aus dem Livestream (eufy-next ≥ 0.14) */
    clip?: SvCameraVideo;
    /** Aufnahme der Kamera vom letzten Ereignis (eufy-next ≥ 0.16, HomeBase 2/3) */
    recording?: SvCameraVideo;
    /** Seite, die das Mikrofon des Browsers an die Kamera sendet, solange sie offen ist (eufy-next ≥ 0.17, Option) */
    talkUrl?: SvStateRef;
    /** Station mit Sicherheitsmodus, zu der die Kamera gehört */
    stationId?: string;
    /** Einstellungen der Kamera (nur, was das Gerät anbietet), Wertelisten auf Deutsch */
    settings?: SvCameraSetting[];
    /** Standbild aus dem letzten Livestream (von SmartVis gespeichert) – Bild der Kachel */
    snapshot?: { url: string; ts: number };
}

/** Video einer Kamera, das der Adapter auf Tastendruck im ioBroker-Dateispeicher ablegt (jeweils nur das letzte) */
export interface SvCameraVideo {
    /** Taste: aufnehmen bzw. laden */
    start: SvStateRef;
    /** Auftrag läuft */
    busy?: SvStateRef;
    /** Pfad im ioBroker-Dateispeicher ("/files/eufy-next.0/…/clip.mp4") */
    url: SvStateRef;
    /** Zeitpunkt (ms), an dem das Video fertig war */
    updated?: SvStateRef;
    /** Zeitpunkt des Ereignisses, das die Aufnahme zeigt (ms) */
    eventTime?: SvStateRef;
    /** Warum der letzte Auftrag scheiterte, sonst leer */
    error?: SvStateRef;
}

/** Einstellung einer Kamera (Schalter, Auswahl oder Zahl) */
export interface SvCameraSetting {
    /** Gruppe in der Kamera-Ansicht */
    group: 'detection' | 'recording' | 'picture' | 'notifications';
    label: string;
    /** Kurze Erklärung unter der Einstellung */
    hint?: string;
    state: SvStateRef;
    /** Nur zeigen, wenn dieser State den Wert hat (z. B. Empfindlichkeit nur bei eingeschalteter Erkennung) */
    requires?: { id: string; value: boolean | number | string };
}

/** Sicherheitsstation (z. B. eufy HomeBase oder eine Innenkamera als eigene Station) */
export interface SvSecurityStation {
    id: string;
    name: string;
    adapter: string;
    /** Gewünschter Modus (schreibbar), Werteliste auf Deutsch */
    guardMode?: SvStateRef;
    /** Tatsächlicher Modus */
    currentMode?: SvStateRef;
    alarm?: SvStateRef;
    connected?: SvStateRef;
}

/** Amtliche Warnung (DWD), ein Platz des Adapters; aktiv, solange headline gefüllt ist */
export interface SvWeatherWarning {
    id: string;
    adapter: string;
    headline: SvStateRef;
    /** DWD-Stufe: 1–2 Wetterwarnung (gelb), 3 markant (orange), 4 Unwetter (rot), 5 extrem (violett) */
    level?: SvStateRef;
    begin?: SvStateRef;
    end?: SvStateRef;
    description?: SvStateRef;
    instruction?: SvStateRef;
}

export interface SvLightSensor {
    /** Anzeigename, z. B. "Osten" */
    name: string;
    /** Aktuelle Helligkeit in Lux */
    current?: SvStateRef;
    /** Mittelwert der letzten Minuten in Lux */
    average?: SvStateRef;
    unreach?: SvStateRef;
}

/** Schalter, dessen Anzeige- und Schreib-State verschieden sein können (z. B. gespiegelte Trigger-Datenpunkte) */
export interface SvSwitch {
    /** Angezeigter Zustand */
    value: SvStateRef;
    /** Wohin geschrieben wird (Quell-Datenpunkt, falls konfiguriert, sonst value) */
    write: SvStateRef;
}

export type SvShutterArea = 'living' | 'sleep' | 'children';

export interface SvShutterAreaInfo {
    key: SvShutterArea;
    label: string;
    /** Automatik des Bereichs ein/aus */
    auto?: SvSwitch;
    open?: SvStateRef;
    close?: SvStateRef;
    sunProtect?: SvStateRef;
    /** Nächste Fahrzeiten (Text, z. B. "07:30") */
    upTime?: SvStateRef;
    downTime?: SvStateRef;
}

/** Ein von der Rollladen-Automatik gesteuerter Rollladen */
export interface SvAutoShutter {
    name: string;
    /** Zugehöriger Level-State (verknüpft mit der Rollladen-Kachel) */
    level?: SvStateRef;
    area?: SvShutterArea;
    heightUp: number;
    heightDown: number;
    enabled: boolean;
    autoUp?: SvStateRef;
    autoDown?: SvStateRef;
    autoSun?: SvStateRef;
    /** Aktueller Automatik-Status (up, down, sunProtect, Manu_Mode …) */
    autoState?: SvStateRef;
}

/** Rollladen-Automatik (Adapter shuttercontrol) */
export interface SvShutterControl {
    id: string;
    name: string;
    adapter: string;
    openAll?: SvStateRef;
    closeAll?: SvStateRef;
    sunProtectAll?: SvStateRef;
    autoAll?: SvStateRef;
    holiday?: SvSwitch;
    schoolfree?: SvSwitch;
    areas: SvShutterAreaInfo[];
    shutters: SvAutoShutter[];
    sun: {
        sunrise?: SvStateRef;
        sunset?: SvStateRef;
        elevation?: SvStateRef;
        azimuth?: SvStateRef;
    };
}

/** Nutzer-Anpassungen; überleben Neu-Erkennungen (Schlüssel: stabile Objekt-IDs) */
export interface SvDeviceOverride {
    name?: string;
    /** Raum-ID oder null für "Ohne Raum" */
    roomId?: string | null;
    hidden?: boolean;
    favorite?: boolean;
    /** Position innerhalb des Raums */
    order?: number;
    /** Position innerhalb der Favoriten */
    favoriteOrder?: number;
    /** Größe der Kachel, z. B. "2x1" */
    size?: SvTileSize;
}

/** Größe einer Kachel im Raster: Spalten x Zeilen, je 1–4 (z. B. "2x1"); siehe src/shared/tileGrid.ts */
export type SvTileSize = `${number}x${number}`;

/** Werte der Einstellungen einer Web-Component (Namen laut Manifest) */
export type SvTileSettings = Record<string, string | number | boolean>;

/**
 * Kachel mit einer Web-Component eines anderen Adapters (common.webComponents, Vertrag `@iobroker/web-components`).
 * Liegt in einem Raum (Bereich "Kacheln") und/oder als Favorit auf der Startseite.
 */
export interface SvTileOverride {
    /** Adapter, der die Komponente mitbringt, z. B. "flow" */
    adapter: string;
    /** Name des Custom Elements laut Manifest, z. B. "flow-diagram" */
    tag: string;
    /** Eigener Name; ohne Angabe der Name der Komponente */
    name?: string;
    size: SvTileSize;
    /** Raum; ohne Angabe nur auf der Startseite (dann immer Favorit) */
    roomId?: string;
    favorite?: boolean;
    hidden?: boolean;
    /** Position im Raum */
    order?: number;
    /** Position in den Favoriten (gemeinsam mit den Geräten) */
    favoriteOrder?: number;
    settings?: SvTileSettings;
}

/** Web-Component-Kachel im Model */
export interface SvTile extends SvTileOverride {
    /** Stabile ID, beginnt mit "tile:" */
    id: string;
}

/**
 * Aktions-Kachel: schreibt beim Antippen einen festen Wert in einen frei gewählten Datenpunkt
 * (z. B. Taster, Skript-Trigger, Wake-on-LAN). Unabhängig vom aktuellen Wert beliebig oft auslösbar.
 */
export interface SvActionOverride {
    /** Beschriftung, z. B. "Heizung Boost" */
    name: string;
    /** Symbol (Emoji); ohne Angabe ⚡ */
    icon?: string;
    /** Datenpunkt, der geschrieben wird */
    state: string;
    /** fester Wert (boolean, Zahl oder Text) */
    value: string | number | boolean;
    /** Schreibbestätigung mitschicken (ack: true) – für Skripte, die sie verlangen */
    ack?: boolean;
    /** Vor dem Ausführen nachfragen (z. B. NAS herunterfahren) */
    confirm?: boolean;
    /** Raum; ohne Angabe nur auf der Startseite (dann immer Favorit) */
    roomId?: string;
    favorite?: boolean;
    hidden?: boolean;
    /** Position im Raum */
    order?: number;
    /** Position in den Favoriten (gemeinsam mit Geräten und Kacheln) */
    favoriteOrder?: number;
}

/** Aktions-Kachel im Model */
export interface SvAction extends SvActionOverride {
    /** Stabile ID, beginnt mit "action:" */
    id: string;
}

export interface SvRoomOverride {
    name?: string;
    /** Eigenes Symbol (Emoji) statt des automatisch gewählten */
    icon?: string;
    hidden?: boolean;
    order?: number;
    /** Vom Nutzer angelegter Raum */
    custom?: boolean;
    /** State-ID der Raumtemperatur; ohne Angabe die automatische Auswahl (Thermostat, Sensor …) */
    temperatureState?: string;
    /** State-ID der Luftfeuchtigkeit; ohne Angabe die automatische Auswahl */
    humidityState?: string;
    /** State-ID des CO₂-Werts (ppm); ohne Angabe die automatische Auswahl (value.co2) */
    co2State?: string;
}

/** Anzeige-Einstellungen der App (gelten für alle Geräte/Browser) */
export interface SvUiSettings {
    /** Hinweis "Geräte ohne Raum" auf der Startseite ausblenden */
    hideNoRoomHint?: boolean;
    /** Anordnung der Bereiche je Ansicht (z. B. "energy", "home.main") */
    views?: Record<string, SvViewLayout>;
}

/** Breite einer Karte im Desktop-Raster */
export type SvCardWidth = 'third' | 'half' | 'twothirds' | 'full';

export const CARD_WIDTHS: SvCardWidth[] = ['third', 'half', 'twothirds', 'full'];

/** Reihenfolge, ausgeblendete Bereiche und Kartenbreiten einer Ansicht (Schlüssel der Bereiche) */
export interface SvViewLayout {
    order?: string[];
    hidden?: string[];
    widths?: Record<string, SvCardWidth>;
}

export interface SvOverrides {
    version: 1;
    devices: Record<string, SvDeviceOverride>;
    rooms: Record<string, SvRoomOverride>;
    /** Web-Component-Kacheln nach ID */
    tiles?: Record<string, SvTileOverride>;
    /** Aktions-Kacheln nach ID */
    actions?: Record<string, SvActionOverride>;
    ui?: SvUiSettings;
}

/** Ein Endgerät (Browser) mit eigenen Anpassungen */
export interface SvClientEntry {
    name: string;
    created: number;
    lastSeen: number;
    overrides: SvOverrides;
}

/** Gespeicherte Anpassungen aller Endgeräte (Datei overrides.json, Format 2) */
export interface SvOverrideStore {
    version: 2;
    /** Ausgangsbasis für neue Geräte (frühere gemeinsame Anpassungen) und für Clients ohne Kennung */
    shared: SvOverrides;
    clients: Record<string, SvClientEntry>;
}

/** Infos zum eigenen Endgerät und den anderen Geräten (für "Mehr → Anpassungen") */
export interface SvClientInfo {
    /** Eigene Kennung; fehlt bei Clients ohne Kennung (ältere App) */
    id?: string;
    name?: string;
    devices: { id: string; name: string; lastSeen: number }[];
}

/** Verwaltung der Endgeräte-Anpassungen */
export type SvClientAction =
    | { action: 'rename'; name: string }
    | { action: 'reset' }
    | { action: 'resetAll' }
    | { action: 'copyFrom'; id: string }
    | { action: 'remove'; id: string }
    /** Eigene Anpassungen als Ausgangsbasis für neue Endgeräte speichern */
    | { action: 'saveDefault' };

/**
 * Änderung aus dem Bearbeiten-Modus; null löscht ein Feld (zurück zur Erkennung).
 * Ausnahme roomId: null = "Ohne Raum", '' = zurück zum erkannten Raum.
 */
export type SvEdit =
    | { kind: 'device'; id: string; patch: { [K in keyof SvDeviceOverride]?: SvDeviceOverride[K] | null } }
    | { kind: 'room'; id: string; patch: { [K in keyof SvRoomOverride]?: SvRoomOverride[K] | null } }
    | { kind: 'deviceOrder'; ids: string[] }
    /** Reihenfolge der Favoriten: Geräte und Kacheln gemeinsam */
    | { kind: 'favoriteOrder'; ids: string[] }
    /** Web-Component-Kachel anlegen (die ID vergibt der Adapter) */
    | {
          kind: 'createTile';
          tile: Pick<SvTileOverride, 'adapter' | 'tag' | 'size' | 'name' | 'roomId' | 'favorite' | 'settings'>;
      }
    /** Web-Component-Kachel ändern; null löscht ein Feld (roomId: null = nur Startseite) */
    | {
          kind: 'tile';
          id: string;
          patch: {
              [K in 'name' | 'size' | 'roomId' | 'favorite' | 'hidden' | 'settings']?: SvTileOverride[K] | null;
          };
      }
    | { kind: 'deleteTile'; id: string }
    /** Aktions-Kachel anlegen (die ID vergibt der Adapter) */
    | {
          kind: 'createAction';
          action: Pick<
              SvActionOverride,
              'name' | 'icon' | 'state' | 'value' | 'ack' | 'confirm' | 'roomId' | 'favorite'
          >;
      }
    /** Aktions-Kachel ändern; null löscht ein Feld (roomId: null = nur Startseite) */
    | {
          kind: 'action';
          id: string;
          patch: {
              [K in 'name' | 'icon' | 'state' | 'value' | 'ack' | 'confirm' | 'roomId' | 'favorite' | 'hidden']?:
                  SvActionOverride[K] | null;
          };
      }
    | { kind: 'deleteAction'; id: string }
    /** Reihenfolge der Kacheln im Bereich "Kacheln" eines Raums */
    | { kind: 'tileOrder'; ids: string[] }
    | { kind: 'roomOrder'; ids: string[] }
    | { kind: 'createRoom'; name: string; /** Gerät gleich in den neuen Raum verschieben */ deviceId?: string }
    | { kind: 'deleteRoom'; id: string }
    | { kind: 'resetDevice'; id: string }
    | { kind: 'ui'; patch: { hideNoRoomHint?: boolean | null } }
    /** Bereiche einer Ansicht anordnen/ausblenden; null setzt zurück */
    | {
          kind: 'view';
          view: string;
          order?: string[] | null;
          hidden?: string[] | null;
          /** Breite einer Karte setzen (null = Standard); widths: null setzt alle zurück */
          width?: { key: string; width: SvCardWidth | null };
          widths?: null;
      };

/** Szene einer Hue-Gruppe (Knopf-State, wird mit true ausgelöst) */
export interface SvScene {
    name: string;
    state: SvStateRef;
    /** Smart Scene (Hue): wechselt selbst, z. B. "Natürliches Licht" über den Tag */
    smart?: boolean;
}

/** Zustand eines ioBroker-Hosts (js-controller) */
export interface SvHostStatus {
    /** z. B. "system.host.homeserver" */
    id: string;
    name: string;
    /** js-controller-Version */
    controllerVersion?: string;
    alive?: SvStateRef;
    /** CPU-Last des Controllers (% eines Kerns) */
    cpu?: SvStateRef;
    /** Belegter Arbeitsspeicher des Systems (%) */
    mem?: SvStateRef;
    memAvailable?: SvStateRef;
    load?: SvStateRef;
    uptime?: SvStateRef;
    diskFree?: SvStateRef;
    diskSize?: SvStateRef;
    /** Warnschwelle für belegten Speicherplatz (%) */
    diskWarning?: SvStateRef;
    nodeVersion?: SvStateRef;
    nodeNewest?: SvStateRef;
}

/** Zustand einer Adapter-Instanz */
export interface SvInstanceStatus {
    /** z. B. "hue.0" */
    id: string;
    /** In ioBroker deaktiviert: SmartVis blendet die Objekte der Instanz aus */
    paused?: boolean;
    /** Adaptername, z. B. "hue" */
    adapter: string;
    title: string;
    version?: string;
    /** daemon | schedule | once | … */
    mode?: string;
    enabled: boolean;
    host?: string;
    /**
     * Kann als Web-Erweiterung in dieser web-Instanz laufen (z. B. "web.0", aus `native.webInstance`). Ob sie es
     * gerade tut, entscheidet `runsInWeb()` (src/shared/instances.ts) nach den Werten.
     */
    webInstance?: string;
    /** `<instance>.info.extension`, falls der Adapter ihn hat: true = läuft als Web-Erweiterung */
    extension?: SvStateRef;
    /** alive/connected der web-Instanz, für den Fall, dass sie als Web-Erweiterung läuft */
    webAlive?: SvStateRef;
    webConnected?: SvStateRef;
    /** Eigener Prozess */
    alive?: SvStateRef;
    /** Instanz ist mit dem Host verbunden */
    connected?: SvStateRef;
    /** Verbindung des Adapters zu seinem Gerät/Dienst (info.connection) */
    connection?: SvStateRef;
}

export interface SvSystemStatus {
    hosts: SvHostStatus[];
    instances: SvInstanceStatus[];
}

/** Hue-Raum oder -Zone mit ihren Szenen */
export interface SvSceneGroup {
    /** Kanal-ID der Gruppe (z. B. "hue.0.Esszimmer") */
    id: string;
    name: string;
    kind: 'room' | 'zone';
    /** Geräte-IDs der Lampen dieser Gruppe (inkl. der Gruppe selbst, falls als Kachel erkannt) */
    devices: string[];
    scenes: SvScene[];
    /** Name der gerade aktiven Szene (Text-State, leer = keine), z. B. hue-v2 "<Gruppe>.activeScene" */
    active?: SvStateRef;
}

/** Batteriebetriebenes Gerät (auch ohne eigene Kachel, z. B. Fensterkontakt oder Bewegungsmelder) */
export interface SvBattery {
    /** Objekt-ID des Geräts (device bzw. channel) */
    id: string;
    name: string;
    roomId: string | null;
    adapter: string;
    /** Ladestand in % (value.battery) */
    level?: SvStateRef;
    /** Batterie schwach (indicator.lowbat) */
    low?: SvStateRef;
    /** Batterieart, z. B. "2× AAA", "CR2032", "Akku" (aus dem Gerätemodell) */
    batteryType?: string;
    /** Erkannte Kachel dieses Geräts (für die Detailansicht) */
    deviceId?: string;
}

export interface SvModel {
    rooms: SvRoom[];
    devices: SvDevice[];
    /** Über Adapter-Profile erkannte Energiesysteme (PV, Speicher …) */
    energy: SvEnergySystem[];
    wallboxes: SvWallbox[];
    pvForecast: SvPvForecast[];
    /** Lokale Wetterstationen; die erste wird auf der Startseite angezeigt */
    weather: SvWeather[];
    shutterControl: SvShutterControl[];
    /** Hue-Szenen je Raum/Zone */
    scenes: SvSceneGroup[];
    /** Batteriebetriebene Geräte */
    batteries?: SvBattery[];
    /** Amtliche Wetterwarnungen (DWD) */
    weatherWarnings?: SvWeatherWarning[];
    /** Kameras und ihre Sicherheitsstationen */
    cameras?: SvCamera[];
    /**
     * Listen der letzten Kamera-Ereignisse, je Instanz ein State mit JSON, neueste zuerst (eufy-next ≥ 0.16):
     * `[{ time, device, name, event, image }]`; `device` ist der letzte Teil der Kamera-ID
     */
    cameraEvents?: SvStateRef[];
    /** Web-Component-Kacheln (ausgeblendete nur mit hidden markiert) */
    tiles?: SvTile[];
    /** Aktions-Kacheln (feste Schreibbefehle, ausgeblendete nur mit hidden markiert) */
    actions?: SvAction[];
    securityStations?: SvSecurityStation[];
    /** Zustand von ioBroker (Hosts, Instanzen) */
    system?: SvSystemStatus;
    /** Zeitpunkt der letzten Erkennung (ms) */
    generatedAt: number;
    /** Sprache der Oberfläche (Einstellung der Instanz, sonst Systemsprache von ioBroker) */
    language?: SvLanguage;
    /** Darf die App Anpassungen speichern? */
    editable: boolean;
    /** Anzeige-Einstellungen aus den Anpassungen */
    ui?: SvUiSettings;
    /** Eigenes Endgerät und andere Geräte mit eigenen Anpassungen */
    client?: SvClientInfo;
    /** Web-Components anderer Adapter erlaubt (Instanz-Einstellung); sonst fehlen die Kacheln (tiles) */
    webComponents?: boolean;
}

export interface SvStateValue {
    val: ioBrokerValue;
    ack: boolean;
    ts: number;
}

export type ioBrokerValue = string | number | boolean | null;

/** Diagnose der Erkennung: je Adapter erkannte Geräte und Kanäle ohne Kachel */
export interface SvDiagnosis {
    generatedAt: number;
    adapters: SvDiagnosisAdapter[];
    /**
     * Kanäle/Geräte mit bedienbaren oder Mess-Datenpunkten, aus denen keine Kachel wurde (höchstens 300; die Zahl
     * aller steht in adapters[].unmatched)
     */
    unmatched: SvDiagnosisEntry[];
}

export interface SvDiagnosisAdapter {
    adapter: string;
    /** SmartVis kennt die Objektstruktur des Adapters (eigene Regeln/Profile) */
    supported: boolean;
    devices: number;
    unmatched: number;
}

export interface SvDiagnosisEntry {
    id: string;
    adapter: string;
    name: string;
    /** device oder channel */
    kind: string;
    /** no-match: keine passenden Rollen; filtered: Gerätetyp für diesen Adapter ausgeschlossen */
    reason: 'no-match' | 'filtered';
    states: SvDiagnosisState[];
}

/** Datenpunkt (relativ zum Kanal) – ohne Werte; für den anonymen Bericht geeignet */
export interface SvDiagnosisState {
    key: string;
    type?: string;
    role?: string;
    unit?: string;
    write?: boolean;
    /** Datenpunkt-Code des Herstellers (z. B. Tuya "switch_led") */
    code?: string;
}

/**
 * Die App läuft im web-Adapter (/smartvis/) und spricht über dessen Socket mit der Instanz:
 * - Anmeldung: clientSubscribe mit diesem Nachrichtentyp und SvHello; die Antwort ist SvSubscribeAnswer.
 *   Das Abo verwaltet js-controller: Lebenszeichen einer bekannten Anmeldung beantwortet es selbst (ohne Inhalt),
 *   bleiben sie aus oder trennt sich der Socket, meldet es die App beim Adapter ab.
 * - Pushes (ServerMessage): Instanz-Nachrichten ("im") dieses Typs, die web an genau diesen Socket zustellt
 * - Anfragen (SvRequest): sendTo an die Instanz, Befehl = t, Antwort SvReply
 */
export const SV_MESSAGE_TYPE = 'smartvis';

/** Anmeldung der App */
export interface SvHello {
    /** Stabile Geräte-Kennung (im Browser gespeichert); ohne: gemeinsame Ausgangsbasis */
    clientId?: string;
    /** Vorschlag für den Namen des Endgeräts */
    name?: string;
    /** Lebenszeichen einer App, die das Model schon hat: nur bestätigen, außer die Sitzung ist unbekannt */
    known?: boolean;
}

/** Antwort auf die Anmeldung */
export interface SvWelcome {
    protocol: number;
    version: string;
    /** Frist für Lebenszeichen in ms: kommt in dieser Zeit keines, beendet js-controller die Sitzung */
    heartbeat?: number;
    /** Geheimnis der Sitzung: kommt bei Anpassungen (edit, client) mit, damit sie diesem Endgerät gelten */
    token?: string;
    /** Fehlen bei einem Lebenszeichen einer bekannten Sitzung */
    model?: SvModel;
    states?: Record<string, SvStateValue | null>;
}

/** Antwort des Adapters auf clientSubscribe: Bestätigung für js-controller, dazu das Willkommen */
export type SvSubscribeAnswer = ({ accepted: true } & SvWelcome) | { accepted: false; error?: string };

/** Pushes Adapter → App */
export type ServerMessage =
    { t: 'model'; model: SvModel } | { t: 'states'; states: Record<string, SvStateValue | null> };

/** Anfragen App → Adapter; jede bekommt eine SvReply */
export type SvRequest =
    /** ack: Schreibbestätigung mitschicken (Standard false; Aktions-Kacheln können sie setzen) */
    | { t: 'set'; id: string; val: ioBrokerValue; ack?: boolean }
    /** token: aus dem Willkommen der Sitzung; die Änderung gilt deren Endgerät */
    | { t: 'edit'; token?: string; edit: SvEdit }
    /** Verwaltung der Endgeräte-Anpassungen */
    | { t: 'client'; token?: string; request: SvClientAction }
    | { t: 'history'; id: string; range: SvHistoryRange }
    /** Diagnose der Erkennung (Mehr → Erkennung) */
    | { t: 'diagnose' };

export interface SvReply {
    error?: string;
    /** Verlauf: Punkte [ts, wert] */
    points?: [number, number][];
    report?: SvDiagnosis;
}

/** Nur Entwicklungs-Server (npm run demo): alles über einen WebSocket unter ./ws */
export type DevClientMessage =
    | ({ t: 'hello' } & SvHello)
    | { t: 'req'; reqId: number; req: SvRequest }
    /** Socket-Ersatz für Web-Components in der Demo (an Stelle des Sockets von web) */
    | { t: 'socket'; reqId: number; op: DevSocketOp; args: unknown[] };

export type DevServerMessage =
    | ServerMessage
    | { t: 'welcome'; welcome: SvWelcome }
    | { t: 'reply'; reqId: number; reply: SvReply }
    | { t: 'socketReply'; reqId: number; result?: unknown; error?: string }
    /** Geänderter State, den eine Web-Component in der Demo abonniert hat */
    | { t: 'socketState'; id: string; state: unknown };

/** Was der Socket-Ersatz der Demo kann (Ausschnitt aus WebComponentSocket) */
export type DevSocketOp =
    | 'getState'
    | 'setState'
    | 'getObject'
    | 'getObjectView'
    | 'subscribeState'
    | 'unsubscribeState'
    | 'getHistory'
    | 'sendTo';
