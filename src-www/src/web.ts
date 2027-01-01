/**
 * Die App läuft im web-Adapter unter /smartvis/. index.html lädt vorher dessen Socket-Einstellungen
 * (../_socket/info.js) und Socket-Bibliothek (../lib/js/socket.io.js).
 */
declare global {
    interface Window {
        /** Socket-Bibliothek von web */
        io?: unknown;
        /** Gesetzt vom Entwicklungs-Server (npm run demo) statt der Einstellungen von web */
        smartvisDevServer?: boolean;
    }
}

/** Globale der Seite, ohne DOM-Typen (die Unit-Tests laufen ohne Browser) */
const page = globalThis as { io?: unknown; smartvisDevServer?: boolean; location?: { search: string } };

/** Entwicklungs-Server ohne ioBroker: eigener WebSocket statt des Sockets von web */
export function onDevServer(): boolean {
    return page.smartvisDevServer === true;
}

/** Socket-Bibliothek von web ist geladen */
export function hasWebSocketLib(): boolean {
    return typeof page.io !== 'undefined';
}

/**
 * Adresse einer Datei aus dem ioBroker-Dateispeicher ("/files/<Instanz>/<Pfad>", z. B. ein Kamerabild).
 * web liefert sie unter "/<Instanz>/<Pfad>" aus, also neben /smartvis/ – relativ angegeben, damit es auch mit einem
 * Basispfad von web oder hinter einem Reverse-Proxy klappt.
 */
export function fileUrl(path: string, devServer = onDevServer()): string {
    return devServer || !path.startsWith('/files/') ? path : `../${path.slice('/files/'.length)}`;
}

/** Adresse eines Pfads ab der Wurzel von web ("/frigate.0/…", Web-Erweiterung eines Adapters), relativ wie fileUrl */
export function webUrl(path: string, devServer = onDevServer()): string {
    return devServer ? path : `..${path.startsWith('/') ? path : `/${path}`}`;
}

/** Instanz, mit der die App spricht: smartvis.0 oder die aus "?instance=N" */
export function instanceId(search = page.location?.search ?? ''): string {
    const n = new URLSearchParams(search).get('instance');
    return `smartvis.${n && /^\d+$/.test(n) ? n : '0'}`;
}
