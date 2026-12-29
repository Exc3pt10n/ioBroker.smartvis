![Logo](../../admin/smartvis.svg)

# ioBroker.smartvis – Beschreibung auf Deutsch

> Englische Kurzfassung und Changelog: [README.md](../../README.md). Ältere Changelog-Einträge: [CHANGELOG_OLD.md](../../CHANGELOG_OLD.md).

[![Test](https://github.com/Exc3pt10n/ioBroker.SmartVis/actions/workflows/test-and-release.yml/badge.svg?branch=main)](https://github.com/Exc3pt10n/ioBroker.SmartVis/actions/workflows/test-and-release.yml)

Selbstkonfigurierende, **mobile-first** Visualisierung für ioBroker.
SmartVis erkennt Geräte und Räume automatisch und zeigt sie ohne manuelles Anlegen von Widgets als installierbare Web-App (PWA) an – auf dem Smartphone wie im Browser.

> **Status:** Version 0.x – im täglichen Einsatz und vollständig nutzbar. Bis Version 1.0 können sich Einstellungen und das Speicherformat noch ändern; solche Änderungen sind im [Changelog](../../README.md#changelog) als **Breaking** markiert und werden, wo möglich, automatisch übernommen.
> Die Erkennung ist an einer Installation mit Homematic (IP), Philips Hue (`hue`, `hue-v2` und `philips-hue`), QCells Q.HOME, KEBA, Toshiba-Klimageräten und Echo abgestimmt; für Shelly, Sonoff (Tasmota), Tuya, FRITZ!DECT, Zigbee, zigbee2mqtt und deCONZ gibt es eigene Regeln, die anhand der Objektstrukturen aus dem Quellcode dieser Adapter entwickelt und getestet sind (noch ohne Rückmeldungen echter Anlagen). Bei anderen Systemen können Geräte fehlen oder überzählig sein – sie lassen sich im Bearbeiten-Modus ausblenden. Unter **Mehr → Erkennung** zeigt SmartVis, welche Kanäle keine Kachel bekommen haben, und speichert einen anonymen Bericht (nur Adapter, Datenpunkt-Schlüssel und Rollen); als Anhang an ein Issue hilft er, die Erkennung zu verbessern.
> Die Oberfläche gibt es auf Deutsch und Englisch; sie folgt der Systemsprache von ioBroker (in den Instanz-Einstellungen änderbar).

## Funktionen

- Automatische Geräteerkennung über [`@iobroker/type-detector`](https://github.com/ioBroker/ioBroker.type-detector)
- Räume aus mehreren Quellen, gleichnamige Räume werden zusammengeführt:
  1. `enum.rooms` – z. B. die Räume der Homematic-CCU, wenn `hm-rega` sie synchronisiert
  2. Hue-Räume aus dem `hue`-, `hue-v2`- oder `philips-hue`-Adapter (Zonen werden bewusst nicht als Raum verwendet)
  3. Gerätenamen („Wohnzimmer Deckenlicht“ → Raum *Wohnzimmer*, Gerät *Deckenlicht*)
- **Bearbeiten-Modus** (✎ in Startseite, Raumliste und Räumen):
  - Geräte umbenennen, in einen anderen oder neuen Raum verschieben, ausblenden, als Favorit markieren; alles einzeln zurücksetzbar
  - Kacheln (Favoriten, Geräte im Raum) und Räume per Ziehen am Griff ⠿ anordnen – mit Maus und Finger; alternativ mit ← →
  - Alle Ansichten anpassbar: Bereiche bzw. Karten auf Startseite, Energie, Beschattung, Raumansicht (gilt für alle Räume) und „Mehr“ per Ziehen oder ↑ ↓ anordnen und aus-/einblenden; je Ansicht zurücksetzbar
  - Räume umbenennen, ausblenden, sortieren, selbst anlegen und wieder löschen
  - Favoriten oben auf der Startseite (auch per ☆ in der Detailansicht)
  - **Kachelgrößen:** Dimmer, Rollläden, Thermostate und Medien-Player lassen sich in den Anpassungen des Geräts breit machen (2 × 1). Die breite Kachel bedient das Gerät direkt: Helligkeit, Auf/Stopp/Zu, Solltemperatur ±, Wiedergabe. Auf dem Handy hat das Raster 2 Spalten, ab Tablet so viele wie passen; kleine Kacheln füllen Lücken neben großen
  - **Web-Components als Kacheln:** Adapter, die Web-Components mitbringen (`common.webComponents`, wie bei vis-2 und devices), erscheinen unter „Kachel hinzufügen“ (nach Adapter geordnet, mit Suche wie in devices) – im Raum (Bereich „Kacheln“) und bei den Favoriten der Startseite. Größe (bis 4 × 4), Name, Raum, Favorit und die Einstellungen der Komponente sind wählbar; ein Tipp im Bearbeiten-Modus öffnet sie wieder, dort lässt sich die Kachel auch löschen. Komponenten mit React brauchen web ≥ 9.2.0. Kacheln eines gelöschten Raums bleiben auf der Startseite
  - **Je Endgerät:** Jedes Handy, Tablet bzw. jeder Browser hat eigene Anpassungen (erkannt an einer im Browser gespeicherten Kennung). Neue Geräte starten mit den gemeinsamen Anpassungen aus der Zeit vor 0.2.0
  - Unter **Mehr → Anpassungen**: Gerät umbenennen, Anpassungen eines anderen Geräts übernehmen, die eigenen Anpassungen **als Standard für neue Geräte speichern** (nur Administratoren; bestehende Geräte behalten ihre Anpassungen), **dieses Gerät** oder **alle Geräte** auf den Ausgangszustand (automatische Erkennung) zurücksetzen, alte Geräte entfernen
  - **Raumklima je Raum wählbar:** In den Raumeinstellungen (Bearbeiten-Modus) lassen sich für Temperatur, Luftfeuchtigkeit und CO₂ (ppm) getrennt die Quellen aussuchen – z. B. der Raumklimasensor statt des Heizkörperthermostats. CO₂ erscheint in der Raumüberschrift, sobald der Raum einen Wert mit Rolle `value.co2` hat. Ohne Auswahl gilt weiter die Automatik (Thermostat, dann Sensor); liefert die gewählte Quelle keinen Wert, springt sie ebenfalls ein
  - Gespeichert im ioBroker-Dateispeicher (`smartvis.0/overrides.json`, Teil von Backups); Anpassungen hängen an stabilen Objekt-IDs und überleben Neu-Erkennungen
  - Im Admin abschaltbar („Bearbeiten-Modus erlauben“) – ohne Anmeldung im web-Adapter kann sonst jeder im Netz Anpassungen speichern
- **Detailansicht** je Gerät (Bottom-Sheet auf dem Handy, Dialog am Desktop; öffnet per ⋯-Knopf, langem Drücken oder Tap auf Geräte ohne Schaltfunktion; Zurück-Taste schließt):
  - Licht: Ein/Aus, Helligkeit, Farbtemperatur (Mired oder Kelvin), Farbe
  - Rollladen: Position, Auf/Stopp/Zu, Automatik aus shuttercontrol
  - Thermostat: Ist-/Solltemperatur, ± in 0,5-°C-Schritten, Slider, Boost
  - Alle übrigen Werte des Geräts; Slider senden erst beim Loslassen
- **PV-Prognose** aus `pvforecast`: heute/morgen erwartet, Rest des Tages, je Anlage (z. B. Ost/West), Abgleich mit der tatsächlichen Erzeugung, Tagesverlauf als Diagramm mit Istwert, Tooltip und Tabellenansicht
- **Wetter auf der Startseite** aus der lokalen Wetterstation (HmIP-SWO-PL/-PR/-B, HM-WDS100; Fallback Außensensor HmIP-STHO), dazu die Helligkeit der HmIP-SLO-Lichtsensoren je Himmelsrichtung: Temperatur, Wetterlage, Luftfeuchte, Wind, Regen und Sonnenscheindauer heute. Die Tageswerte stammen aus den Systemvariablen, die die CCU automatisch anlegt (`svHmIPRainCounterToday_…`, `svHmIPSunshineCounterToday_…`).
- **Beschattung** über [shuttercontrol](https://github.com/simatec/ioBroker.shuttercontrol):
  - Alle öffnen/schließen, Sonnenschutz, alle auf Automatik; Urlaub und Schulfrei schaltbar
  - Je Bereich (Wohnen, Schlafen, Kinder): Automatik ein/aus, öffnen/schließen/Sonnenschutz, nächste Fahrzeiten
  - Je Rollladen: Position, Automatik-Status, Automatik Auf/Ab/Sonne einzeln schaltbar, ▲/▼
  - Sonnenauf-/-untergang und Sonnenstand
  - Verknüpfung mit den Rollladen-Kacheln über die Instanz-Konfiguration: Status an der Kachel, Namen und fehlende Räume aus shuttercontrol
  - Sind Trigger-Datenpunkte konfiguriert (z. B. `triggerAutoLiving`, `HolidayDP`), schreibt SmartVis auf diese – shuttercontrol würde direkte Änderungen sonst wieder überschreiben
- **Weitere Geräte-Adapter** (die meistgenutzten laut ioBroker-Statistik), jeweils mit korrigierten Rollen, ausgeblendeten Hilfs-Datenpunkten und lesbaren Namen:
  - `shelly`: Relais, Dimmer, Rollläden (Ist-Position), Sensoren und Energiemesser (3EM als Summe); Eingänge, Gerätetemperatur und Schwellwerte erscheinen nicht als Kacheln; ohne Namen in der Shelly-App heißen Geräte nach dem Modell („Shelly Plus 1PM 1A2B“), mehrere Ausgänge werden durchnummeriert
  - `sonoff` (Tasmota): Mehrfach-Relais (POWER1–4) als einzelne Schalter, Rollläden ohne die Motor-Relais, Lampen mit Dimmer/Farbe, Sensoren
  - `tuya`: Zuordnung über die Datenpunkt-Codes (`switch_led`, `bright_value`, `percent_control`, `temp_set` …) – Lampen, Steckdosen(-leisten), Rollläden, Thermostate, Klima-, Tür- und Wassersensoren
  - `fritzdect`: Heizkörperthermostate (Soll/Ist, Boost), Steckdosen mit Messung, LED-Lampen (Helligkeit, Farbe, Farbtemperatur), Rollläden, Kontakte und Taster mit Klimawerten
  - `zigbee`, `zigbee2mqtt`, `deconz`: Rollläden/Markisen, Wassermelder, Fenster-/Türkontakte, Doppelschalter; Kindersicherung, Übergangszeiten u. ä. ausgeblendet
  - Allgemein: Geräte mit technischem Namen (z. B. „DVES_4E55F6“) heißen wie ihr smartName aus iot/Alexa; Mehrfach-Schalter werden zu einem Gerät je Ausgang; Kontakte mit „Tür“ im Namen sind Türen; umgekehrt laufende Rollladen-Positionen (deCONZ, FRITZ!DECT: 0 = offen) rechnet SmartVis beim Lesen, Schreiben und im Verlauf um
- **Wetterdienste** für die Wetterkarte: `openweathermap`, `weatherunderground` und `daswetter` (ab 4.x, Meteored) liefern Wetterlage mit Symbol und eine Vorhersage für heute und die nächsten vier Tage (Höchst-/Tiefstwert, Regen); ohne eigene Wetterstation zeigt die Karte auch die aktuellen Werte des Dienstes (Wind in km/h, °F in °C umgerechnet). Mit Station bleiben deren Messwerte maßgeblich, Regen und Sturm meldet weiterhin die Station
- **Amtliche Warnungen** des Deutschen Wetterdienstes (`dwd`): aktive Warnungen oben in der Wetterkarte, farbig nach Stufe (gelb, orange, rot, violett), antippen zeigt Beschreibung und Verhaltenshinweise
- **Bereich „Sicherheit“** (erscheint, sobald Kameras oder Sicherheitsstationen erkannt sind): Sicherheitsmodus für alle Stationen auf einmal (Zuhause · Abwesend · Aus, einzeln unter „Je Station einstellen“), ausgelöster Alarm als Banner, Kameras, Melder (Rauch, Wasser, CO), Fenster & Türen (offene zuerst) und Bewegungs- und Präsenzmelder – Bereiche wie überall sortier- und ausblendbar. Auf dem Handy steht „Sicherheit“ in der Navigationsleiste, „Beschattung“ ist dann unter „Mehr“ erreichbar. Auf der Startseite zeigt eine Kennzahl Modus und jüngste Erkennung; die Karte „Gerade erkannt“ erscheint nur bei laufender oder höchstens 10 Minuten alter Erkennung
- **Kameras mit [`eufy-next`](https://github.com/Exc3pt10n/ioBroker.eufy-next)** (eufy v6 cloud über das neue eufy-SDK, empfohlen): Kacheln mit dem letzten Ereignisbild des Adapters (`snapshot.url`, vom neuen SDK korrekt entschlüsselt) und dessen Zeit; Erkennung von Bewegung, Person, Haustier, Geräusch, Weinen und Klingel aus `events.*`, „Nicht erreichbar“ aus `info.available`. Die Detailansicht bietet „Aktuelles Bild“ (`snapshot.refreshLive`, weckt Akku-Kameras), Kamera an/aus, Licht (ab eufy-next 0.7.0 über `light.spotlightEnabled`), Schwenken, den Sicherheitsmodus der Station (`arming.mode`) und Einstellungen auf Deutsch (Erkennung, Energiemodus, Nachtsicht, Status-LED, Mikrofon, Lautsprecher …). Bei Akku-Kameras steht neben dem Ladestand die Signalstärke, wenn eufy-next sie meldet (`link.rssi` ab 0.7.0 oder das WLAN-Signal `camera.wifiRssi`; in dBm mit Einschätzung gut/mittel/schwach). Ab eufy-next 0.2.0 gibt es einen Livestream mit Ton über die go2rtc-Seite des Adapters (`livestream.start/stop/url`); er wird beim Schließen beendet, nach der Höchstdauer des Adapters bietet SmartVis „Weiter ansehen“. Kameras ohne eigene Station gehören zur HomeBase, wenn es genau eine gibt
- **Kameras mit [Frigate](https://frigate.video)** (Adapter `frigate`): je Kamera eine Kachel mit dem aktuellen Bild, alle 10 Sekunden neu, und in der Kameraansicht das Livebild. Beides kommt über die Web-Erweiterung von frigate ab Version 3.4.0 (`/frigate.0/<Kamera>/snapshot.jpg` und `stream.mjpeg`), die sich selbst bei Frigate anmeldet. Dafür muss frigate auf dem Host der web-Instanz installiert sein (bei mehreren Hosts ggf. zusätzlich, ohne Instanz), und in den Einstellungen von frigate muss diese web-Instanz gewählt sein. Ohne die Erweiterung zeigt die Kachel das Bild der zuletzt erkannten Person (`person_snapshot`, kommt als Bild im State) und dessen Zeit; „Person“, „Fahrzeug“ und „Haustier“ erscheinen, solange Frigate sie sieht (`person`, `car`, `dog`/`cat`). Kamera an/aus über `enabled_state`, „Nicht erreichbar“, wenn die Verbindung des Adapters fehlt. Frigates reine Bewegungserkennung (`motion`) zeigt SmartVis nicht als Ereignis – sie ist draußen fast immer an (Regen, Schatten, Wasser). Die vielen übrigen States des Adapters (Verlauf, Reviews, Statistik) werden keine Geräte
- **Alarmanlage** (Adapter [`alarm`](https://github.com/misanorot/ioBroker.alarm)): erscheint als Station im Bereich Sicherheit. Der Sicherheitsmodus wird über `use.list` gesetzt und gelesen: Zuhause = intern scharf, Abwesend = scharf, Deaktiviert; Nachtruhe und „Verzögert scharf“ (bis der Countdown abgelaufen ist) erscheinen als Zustand. Ein Einbruch (`status.burglar_alarm`) wird als Alarm gemeldet. Die Tasten, Kreis-Listen und Zonen-Schalter des Adapters werden keine Geräte
- **Kameras** (eufy Security über [`eusec`](https://github.com/bropat/ioBroker.eusec)): Kacheln im Bereich Sicherheit und im Raum mit einem Standbild aus dem letzten Livestream (SmartVis holt es über go2rtc, solange ein Livestream läuft – die Ereignisbilder von eufy kommen seit 2026 nur noch verstreift an) und der Zeit des letzten Ereignisses; erkannte Bewegung/Person ist hervorgehoben, ausgeschaltete und Offline-Kameras sind gekennzeichnet. Die Detailansicht zeigt das Bild groß und bietet Livestream (go2rtc-Seite des eusec-Adapters; der Stream wird beim Schließen beendet), Kamera an/aus, Licht, Schwenken der Innenkameras und den Sicherheitsmodus der Station. Die Standbilder speichert SmartVis unter `smartvis.0/snapshots` und liefert nur diese aus. Sirene und Neustart der Station sind bewusst nicht bedienbar
  - Livestream mit Ton: SmartVis öffnet die go2rtc-Seite mit MSE/HLS (WebRTC überträgt den AAC-Ton der eufy-Kameras nicht); startet der Browser stumm, den Lautsprecher im Video antippen. eusec beendet den Stream nach der eingestellten Höchstdauer („Max camera livestream duration“, Standard 120 s) – SmartVis zeigt das an und bietet „Weiter ansehen“
  - **Einstellungen** in der Kamera-Ansicht, je Gruppe aufklappbar und auf Deutsch – nur, was die Kamera anbietet: Erkennung (Bewegung an/aus, was erkannt wird, Empfindlichkeit, Verfolgen, Haustiere, Geräusche, Diebstahlwarnung), Aufnahme (Energiemodus, Clip-Länge, Pause bis zur nächsten Aufnahme, Ton, Daueraufnahme, Qualität), Bild & Ton (Nachtsicht, Lichthelligkeit, Spiegeln, Wasserzeichen, Status-LED, Mikrofon, Lautsprecher, Lautstärke, Schwenkgeschwindigkeit) und Benachrichtigungen. Untereinstellungen erscheinen nur, wenn sie wirken (z. B. Clip-Länge nur im Energiemodus „Benutzerdefiniert“). Nicht dabei: RTSP, NAS, Sprachausgabe und Bewegungszonen
- **Batterie-Übersicht** unter Mehr: alle batteriebetriebenen Geräte mit Ladestand bzw. „schwach“, schwache zuerst, mit Batterieart aus dem Gerätemodell (Tabelle aus der Gerätebibliothek von [Battery Notes](https://github.com/andrew-codechimp/HA-Battery-Notes), MIT-Lizenz)
- **Diagnose der Erkennung** unter Mehr → Erkennung: erkannte Geräte je Adapter, Kanäle ohne Kachel mit Grund und Datenpunkten, anonymer Bericht zum Teilen
- Adapterspezifische Regeln gegen Kachel-Rauschen: Homematic IP nur den ersten virtuellen Kanal je Ausgang (keine Wartungs-, Tasten-, Wochenprofil- oder Schwellwert-Kanäle), Hue ohne Sensoren, Smart Scenes, Entertainment-Bereiche und Altlasten der alten Objektstruktur, Alexa nur Player
- Läuft im ioBroker-**web-Adapter** (`/smartvis/`): Anmeldung, HTTPS und Benutzerrechte kommen von der web-Instanz; die App erhält nur erkannte States, Schreibzugriffe nur auf freigegebene States
- **Energie-Sicht** mit Energiefluss (PV, Haus, Batterie, Netz, Auto) und Tageswerten über Adapter-Profile:
  - [ioBroker.qhome-ess-hyb-g2](https://github.com/Exc3pt10n/ioBroker.qhome-ess-hyb-g2) (QCells Q.HOME+ ESS HYB-G2) – inkl. zusätzlicher PV-Erzeuger (`PvPwTotal`/`PvPwExt`) und aller Energiezähler (Tag, Monat, Quartal, Halbjahr, Jahr jeweils mit Vorperiode, Gesamt)
  - `victron-cerbo` (Victron-GX-Geräte wie Cerbo GX) in DC-Anlagen wie Booten und Campern: PV über Solarladeregler, Landstrom über ein DC-Ladegerät (im Energiefluss „Landstrom“ statt „Netz“), Batterie mit Ladezustand und Restlaufzeit, Verbrauch am DC-Bus (`Dc/System/Power` – enthält einen VE.Direct-Wechselrichter). Anlagen mit VE.Bus-Multi (Netz und AC-Verbraucher auf der AC-Seite) werden noch nicht angezeigt
  - `toshiba-ac` (Toshiba-Klimageräte): je Gerät eine Kachel „Klimaanlage“ im passenden Raum; Detailansicht mit Ein/Aus, Betriebsart, Solltemperatur (in ganzen Grad), Lüfterstufe und Lamellen, weitere Einstellungen (Sonderfunktion, Kaminmodus, Leistungsbegrenzung) als Auswahlfelder
  - `kecontact` (KEBA KeContact P20/P30): Status, Ladeleistung, PV-Überschuss, aktuelles Ladelimit (A und ≈ kW), PV-Überschussladen und Pause schaltbar, dazu die Einstellungen der Ladeautomatik (Phasen 1/3, zusätzlicher/maximaler Netzbezug, Ladestrom-Begrenzung, Batteriespeicher-Strategie und -Schwelle, Ziel-Ladung). Bei der Deutschland-Edition (ohne Energiezähler) wird die Ladeleistung wie im kecontact-Adapter aus Ladestrom × 230 V × Phasen geschätzt (Anzeige mit „≈“)
  - Ist eine Wallbox vorhanden, wird ihre Leistung aus dem Hausverbrauch des Speichers herausgerechnet (der Speicher misst am Netzanschluss)
  - **Manuelle Energiequellen** in den Instanz-Einstellungen (Abschnitt „Energie (manuell)“): Datenpunkt-IDs für PV-Leistung, Netzbezug, Einspeisung, Batterie-Laden/-Entladen, Ladezustand und Verbrauch eintragen – damit lassen sich auch Adapter ohne eigenes Profil nutzen (z. B. OpenDTU, Zendure, eigener MQTT-Zähler). Für beide Netzrichtungen und Laden/Entladen ist je ein eigener Datenpunkt nötig; aufgezeichnete Werte bekommen automatisch ihren Verlauf
  - **Manuelle Energiezähler** (Abschnitt „Energiezähler (manuell)“): Zählerstände in Wh oder kWh für heute und/oder gesamt je Art (PV, Verbrauch, Netzbezug, Einspeisung, Batterie laden/entladen). Gefüllte Zeiträume erscheinen als „Energie counters“ mit Auswahl; ohne Zählerdaten entfällt der Bereich ganz
- **Luftqualität ohne AQI:** Einzelne Messwerte – CO₂ (`value.co2`), Feinstaub (`value.pm25`, `pm10`, `pm1`), TVOC und VOC-Index (`value.voc_index`) – erscheinen als Kachel „Luftqualität“, auch mit generischer Rolle `state` über Name und Einheit (z. B. ESPHome, Zigbee2MQTT, Alias). Bei Temperatur-/Feuchtesensoren im selben Kanal (z. B. IKEA VINDSTYRKA) kommen Feinstaub und VOC-Index als zusätzliche Werte an die Gerätekachel
- **Erreichbarkeit** von Zigbee-Geräten: `available` (true = erreichbar) erscheint als Warnung „nicht erreichbar“, sobald der Adapter `false` meldet
- Neu-Erkennung bei Objektänderungen
- **Verläufe** aus `sql`, `history` oder `influxdb`: automatisch für alle aufgezeichneten Werte (Einstellung „Aufzeichnung aktiviert“ am Datenpunkt) – in der Detailansicht der Geräte, im Wetter-Verlauf (Link in der Wetterkarte) und in der Energie-Sicht; Zeiträume 6 Std./24 Std./7 Tage als Mittelwerte, mit Min./Ø/Max., Tooltip und Tabelle. Für die Q.HOME werden auch die aufgezeichneten kW-Varianten (`GridPwPurchase`, `GridPwFeedIn`) erkannt
- **Farbiges Licht** für Farblampen (Hue Color Ambiance über `hue`, `hue-v2` und `philips-hue`, Zigbee, Tasmota u. a.): „Weiß | Farbe“, Farbfelder, Farbton und Sättigung
- **Hue-Szenen**: die Szenen der Hue-Räume und -Zonen lassen sich in der Detailansicht jeder Hue-Lampe und in der Raumansicht (unter „Licht“) auslösen; interne Bridge-Szenen und doppelte Gruppen werden ausgeblendet. Mit `hue-v2` auch Smart Scenes wie „Natürliches Licht“ (mit ✨ gekennzeichnet)
- **Deaktivierte Instanzen**: Ist eine Adapter-Instanz in ioBroker deaktiviert, zeigt SmartVis ihre Geräte nicht an (ihre Werte aktualisieren sich ohnehin nicht mehr) – praktisch z. B. beim Umstieg von `hue` auf `hue-v2`
- **Hue-Zonen**: Zonen innerhalb eines Raums erscheinen als Kachel im Raum, Zonen über mehrere Räume als eigener Eintrag unter „Zonen“; die gerade aktive Szene ist markiert (bei hue-v2 über `activeScene`, Smart Scenes über ihren Schalter)
- **hue-v2 und philips-hue**: Lampen unter `lights`, Räume und Zonen unter `rooms`/`zones` mit Szenen (`scenes`) und Smart Scenes (`smartScenes`). Für die Zuordnung der Lampen zu den Räumen braucht SmartVis am Raum-/Zonen-Kanal `native.lights` (IDs der Lampen wie in `native.id` der Lampen-Kanäle); fehlt die Liste, funktionieren Raum und Szenen trotzdem, die Lampen stehen dann aber unter „Ohne Raum“. Bei `philips-hue` erscheinen außerdem die Bewegungs- und Präsenzmelder (mit Helligkeit und Batterie); Schalter, Automationen und die Gruppe „all“ bleiben ausgeblendet
- Der Hinweis „Geräte ohne Raum“ auf der Startseite lässt sich mit ✕ ausblenden (gilt für alle Geräte); im Bearbeiten-Modus wieder einblenden
- Startseite zeigt unter „Läuft gerade“ alle Medien-Player (z. B. Echos), die gerade abspielen
- Auf dem Desktop nutzt die Oberfläche die gesamte Fensterbreite: Die Startseite wird ab 1200 px zum Dashboard mit Spalten (Wetter · Favoriten und Status · Energiefluss und PV-Prognose), darüber Kennzahl-Kacheln (PV, Batterie, Verbrauch, Prognose, Lichter, offene Fenster …); auf dem Handy stehen die Kennzahlen als kompaktes Raster (alle gleichzeitig sichtbar)
- Wetterkarte mit 24-Stunden-Temperaturkurve (wenn aufgezeichnet), Helligkeit als Balken je Himmelsrichtung und weiteren Außensensoren als eigene Zeilen; passt sich der verfügbaren Breite an
- „Mehr“ zeigt den Zustand von ioBroker: je Host Prozessor, Arbeitsspeicher, Festplatte (mit Warnschwelle), Laufzeit, js-controller- und Node.js-Version; dazu alle Adapter-Instanzen mit Status (läuft, läuft nicht, keine Verbindung, geplant, deaktiviert) – Probleme stehen oben; Instanzen, die als Web-Erweiterung in einer web-Instanz laufen und dafür ihren eigenen Prozess beenden (z. B. `mcp`), haben den Zustand dieser web-Instanz. Hat der Adapter den State `info.extension` (z. B. `rest-api`), entscheidet dieser; Adapter, die neben der Web-Erweiterung weiterlaufen (z. B. `frigate`), behalten ihren eigenen Zustand und ihre Verbindung
- Raumansicht nach Gerätegruppen (Licht, Beschattung, Heizung & Klima, Fenster & Türen, Steckdosen & Schalter, Medien, Sensoren); Startseite mit Status-Karten je Thema (Lichter an je Raum, Klima, offene Fenster & Türen, laufende Player, Störungen, schwache Batterien) mit Schnellaktionen wie „Aus“ und „Pause“
- Responsive Oberfläche: Bottom-Navigation auf dem Handy, Seitenleiste ab Tablet, Hell/Dunkel automatisch

## Installation

SmartVis wird über npm bzw. das ioBroker-Repository verteilt. Sobald der Adapter im Repository „latest“ ist, wird er wie jeder andere Adapter in der Admin-Oberfläche unter *Adapter* installiert; danach eine Instanz anlegen.

SmartVis hat keinen eigenen Webserver, sondern läuft im **web-Adapter**. Es braucht also eine web-Instanz – mit ihrem integrierten Socket (Standard) oder einer `ws`-/`socketio`-Instanz, nicht „keiner“. Aufruf über `http://<iobroker>:<web-Port>/smartvis/` (Standard-Port von web ist `8082`, z. B. `http://192.168.1.10:8082/smartvis/`); dorthin führen auch die Kachel auf der Startseite von web und der Link in der Instanzliste. Auf dem Handy „Zum Startbildschirm hinzufügen“ wählen, dann startet SmartVis wie eine App.

Bei mehreren SmartVis-Instanzen wählt `?instance=` die Instanz: `/smartvis/?instance=1` öffnet `smartvis.1` (ohne Angabe `smartvis.0`).

Voraussetzungen: js-controller ≥ 6.0.11, Admin ≥ 7.6.20, web ≥ 7.0.3, Node.js ≥ 22.

**Anmeldung und Rechte** sind die der web-Instanz: Ist SmartVis von außerhalb des Heimnetzes erreichbar, dort die Authentifizierung (und HTTPS) einschalten. Der Benutzer braucht das Recht, Nachrichten an Instanzen zu senden (`sendto`). Ab web 9.1.13 und js-controller 7.2.5 schaltet SmartVis mit den Rechten des angemeldeten Benutzers, mit älteren Versionen mit seinen eigenen – darauf weist es beim Start im Log hin. Jedes Endgerät ändert nur seine eigenen Anpassungen; die aller Geräte zurücksetzen oder ein anderes Gerät entfernen dürfen nur Administratoren. Ohne Anmeldung in web kann jeder im Netzwerk SmartVis bedienen – dann nur im Heimnetz oder über VPN nutzen.

**Umstieg von Version 0.19 und älter:** Früher lief SmartVis mit eigenem Webserver auf Port 8099. Lesezeichen und die App auf dem Startbildschirm unter der neuen Adresse neu anlegen. Der Browser speichert die Gerätekennung je Adresse, deshalb melden sich die Endgeräte neu an; ihre bisherigen Anpassungen lassen sich unter *Mehr → Anpassungen → Übernehmen von* übernehmen.

## Konfiguration

| Einstellung | Standard | Beschreibung |
|---|---|---|
| Sprache | Systemsprache | Oberfläche und erzeugte Gerätenamen (Deutsch oder Englisch; auch für mehrsprachige Objektnamen) |
| Neu-Erkennung | `10` s | Wartezeit nach Objektänderungen; spätestens 5 Minuten nach der ersten Änderung, auch wenn sich Objekte weiter ändern |
| Ignorierte Adapter | `system,admin,…,iot` | Werden bei der Erkennung übersprungen |
| Bearbeiten-Modus erlauben | an | Anpassungen aus der App speichern |
| Web-Components anderer Adapter erlauben | aus | Kacheln mit Web-Components anderer Adapter in Räumen und auf der Startseite (siehe unten) |

### Kacheln aus anderen Adaptern (Web-Components)

Adapter können eigene Kacheln als Web-Components mitbringen (in ihrer `io-package.json` unter `common.webComponents`), z. B. echarts (Diagramme aus Presets oder dem Verlauf eines Datenpunkts), openweathermap (Wetter), dwd (Warnungen) oder fullcalendar (Kalender).

1. In den Instanz-Einstellungen von SmartVis *Web-Components anderer Adapter erlauben* einschalten.
2. In der App *Bearbeiten* (✎) → *Kachel hinzufügen* – in einem Raum (Bereich „Kacheln“) oder bei den Favoriten der Startseite –, Komponente suchen oder links (auf dem Handy oben) ihren Adapter wählen, Größe (bis 4 × 4), Name und ihre Einstellungen festlegen; Datenpunkte lassen sich nach ID oder Name suchen.
3. Ein Tipp auf die Kachel im Bearbeiten-Modus öffnet die Einstellungen wieder; dort lässt sie sich auch löschen. Kacheln werden wie Gerätekacheln verschoben und ausgeblendet – je Endgerät.

Der Code einer solchen Kachel stammt aus dem anderen Adapter und läuft in der App. Sie bekommt den Socket von web und damit die Rechte des angemeldeten web-Benutzers – SmartVis prüft ihre Anfragen nicht selbst. Die Einstellung also nur einschalten, wenn sie gebraucht wird, und in web die Anmeldung aktivieren, wenn andere SmartVis öffnen können. Komponenten mit React brauchen web ≥ 9.2.0.

Karten aus SmartVis 0.19.0 werden beim Update zu Kacheln bei den Favoriten der Startseite (Größe aus Breite und Höhe der Karte), in ihrer bisherigen Reihenfolge am Ende der Favoriten.

## Entwicklung

Hinweise zur Entwicklung (englisch): [DEVELOPMENT.md](../../DEVELOPMENT.md).
