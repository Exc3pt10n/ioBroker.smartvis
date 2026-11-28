import { t } from '../shared/i18n';
import { createReadStream, existsSync, statSync } from 'node:fs';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { extname, join, normalize, resolve, sep } from 'node:path';
import { WebSocket, WebSocketServer } from 'ws';
import {
    PROTOCOL_VERSION,
    type ClientMessage,
    type ServerMessage,
    type SvClientAction,
    type SvDiagnosis,
    type SvEdit,
    type SvHistoryRange,
    type SvModel,
    type SvStateValue,
    type ioBrokerValue,
} from '../shared/protocol';
import { isClientId } from './clientOverrides';
import type { Timers } from './timers';
import type { WcSession, WebComponentGateway } from './webComponentGateway';
import { isSafePath } from './webComponents';

const MIME: Record<string, string> = {
    '.html': 'text/html; charset=utf-8',
    '.js': 'text/javascript; charset=utf-8',
    '.mjs': 'text/javascript; charset=utf-8',
    '.map': 'application/json; charset=utf-8',
    '.gif': 'image/gif',
    '.webp': 'image/webp',
    '.woff': 'font/woff',
    '.ttf': 'font/ttf',
    '.css': 'text/css; charset=utf-8',
    '.json': 'application/json; charset=utf-8',
    '.webmanifest': 'application/manifest+json',
    '.svg': 'image/svg+xml',
    '.png': 'image/png',
    '.jpg': 'image/jpeg',
    '.jpeg': 'image/jpeg',
    '.ico': 'image/x-icon',
    '.woff2': 'font/woff2',
};

export interface ServerOptions {
    port: number;
    bind: string;
    wwwDir: string;
    version: string;
    /** Debounce für gebündelte State-Updates in ms */
    batchMs?: number;
}

export interface ServerHandlers {
    /** Model mit den Anpassungen dieses Endgeräts (ohne Kennung: gemeinsame Ausgangsbasis) */
    getModel(clientId?: string): SvModel;
    getStates(): Record<string, SvStateValue | null>;
    setState(id: string, val: ioBrokerValue): Promise<void>;
    /** Endgerät anmelden (legt es bei Bedarf an) */
    hello?(clientId: string, name?: string): Promise<void>;
    /** Änderung aus dem Bearbeiten-Modus speichern (wirft bei Fehlern) */
    edit?(clientId: string | undefined, edit: SvEdit): Promise<void>;
    /** Verwaltung der Endgeräte-Anpassungen (zurücksetzen, übernehmen …) */
    client?(clientId: string | undefined, request: SvClientAction): Promise<void>;
    /** Verlauf eines aufgezeichneten States (Punkte [ts, wert]) */
    history?(id: string, range: SvHistoryRange): Promise<[number, number][]>;
    /** Diagnose der letzten Erkennung */
    diagnose?(): SvDiagnosis;
    /**
     * Datei aus dem ioBroker-Dateispeicher unter /files/… (z. B. Kamerabilder);
     * null = nicht freigegeben oder nicht vorhanden
     */
    file?(path: string): Promise<{ data: Buffer; mimeType?: string } | null>;
    /** Web-Components anderer Adapter; fehlt, wenn sie in der Instanz nicht erlaubt sind */
    webComponents?: {
        gateway: WebComponentGateway;
        /** Datei aus dem Admin-Ordner eines Adapters (null = nicht vorhanden) */
        adapterFile(adapter: string, path: string): Promise<{ data: Buffer; mimeType?: string } | null>;
        /** Lokaler Pfad des gemeinsamen React-Moduls (react-18.js / react-19.js) */
        esmFile(name: string): string | undefined;
    };
    onClientCountChange?(count: number): void;
    log: ioBroker.Logger;
}

/**
 * HTTP-Server für die PWA-Dateien plus WebSocket-API unter /ws.
 */
export class SmartVisServer {
    private http?: Server;
    private wss?: WebSocketServer;
    private pending: Record<string, SvStateValue | null> = {};
    private flushTimer?: ioBroker.Timeout;
    private readonly root: string;
    /** Angemeldete Verbindungen → Geräte-Kennung (undefined = ohne Kennung, z. B. ältere App) */
    private readonly sessions = new Map<WebSocket, string | undefined>();
    /** Socket-Nachbildung der Web-Components je Verbindung */
    private readonly wcSessions = new Map<WebSocket, WcSession>();

    constructor(
        private readonly options: ServerOptions,
        private readonly handlers: ServerHandlers,
        private readonly timers: Timers,
    ) {
        this.root = resolve(options.wwwDir);
    }

    async start(): Promise<void> {
        this.http = createServer((req, res) => this.serveStatic(req, res));
        this.wss = new WebSocketServer({
            server: this.http,
            path: '/ws',
            // Schutz vor Cross-Site-WebSocket-Hijacking: fremde Webseiten im Browser dürfen sich nicht verbinden
            verifyClient: ({ req }: { req: IncomingMessage }) => isSameOrigin(req),
        });
        this.wss.on('connection', ws => this.onConnection(ws));

        await new Promise<void>((resolvePromise, reject) => {
            this.http!.once('error', reject);
            this.http!.listen(this.options.port, this.options.bind || undefined, () => {
                this.http!.off('error', reject);
                resolvePromise();
            });
        });
    }

    async stop(): Promise<void> {
        this.timers.clearTimeout(this.flushTimer);
        for (const client of this.wss?.clients || []) {
            client.terminate();
        }
        await new Promise<void>(r => (this.wss ? this.wss.close(() => r()) : r()));
        await new Promise<void>(r => (this.http ? this.http.close(() => r()) : r()));
    }

    /**
     * Model an die angemeldeten Clients senden – jedes Endgerät mit seinen eigenen Anpassungen.
     * Mit clientId nur an die Verbindungen dieses Geräts (z. B. nach einer Anpassung).
     */
    publishModels(withStates = true, clientId?: string): void {
        const cache = new Map<string, string>();
        const states = withStates ? JSON.stringify({ t: 'states', states: this.handlers.getStates() }) : undefined;
        for (const [ws, id] of this.sessions) {
            if (ws.readyState !== WebSocket.OPEN || (clientId !== undefined && id !== clientId)) {
                continue;
            }
            const key = id ?? '';
            if (!cache.has(key)) {
                cache.set(key, JSON.stringify({ t: 'model', model: this.handlers.getModel(id) }));
            }
            ws.send(cache.get(key)!);
            if (states) {
                ws.send(states);
            }
        }
    }

    /** State-Änderung vormerken; wird gebündelt verschickt */
    queueState(id: string, state: SvStateValue | null): void {
        this.pending[id] = state;
        if (!this.flushTimer) {
            this.flushTimer = this.timers.setTimeout(() => this.flush(), this.options.batchMs ?? 100);
        }
    }

    private flush(): void {
        this.flushTimer = undefined;
        const states = this.pending;
        this.pending = {};
        if (Object.keys(states).length) {
            this.broadcast({ t: 'states', states });
        }
    }

    /** Verbindung anmelden und Model + Werte senden */
    private startSession(ws: WebSocket, clientId: string | undefined): void {
        this.sessions.set(ws, clientId);
        send(ws, { t: 'model', model: this.handlers.getModel(clientId) });
        send(ws, { t: 'states', states: this.handlers.getStates() });
    }

    private onConnection(ws: WebSocket): void {
        this.handlers.onClientCountChange?.(this.wss!.clients.size);
        send(ws, { t: 'hello', protocol: PROTOCOL_VERSION, version: this.options.version });
        // Die App meldet sich mit ihrer Geräte-Kennung; ältere Apps/Tools ohne Kennung nach kurzer Wartezeit
        // mit der gemeinsamen Ausgangsbasis
        const fallback = this.timers.setTimeout(() => !this.sessions.has(ws) && this.startSession(ws, undefined), 500);

        ws.on('message', async (raw: Buffer) => {
            let msg: ClientMessage;
            try {
                msg = JSON.parse(raw.toString()) as ClientMessage;
            } catch {
                return send(ws, { t: 'error', message: 'invalid json' });
            }
            if (msg.t === 'history') {
                // Eigene Antwort mit reqId, damit die App sie der Anfrage zuordnen kann
                try {
                    if (!this.handlers.history) {
                        throw new Error(t('History is not available'));
                    }
                    const points = await this.handlers.history(String(msg.id), msg.range);
                    send(ws, { t: 'history', reqId: msg.reqId, points });
                } catch (e) {
                    send(ws, { t: 'history', reqId: msg.reqId, points: [], error: (e as Error).message });
                }
                return;
            }
            if (msg.t === 'diagnose') {
                try {
                    if (!this.handlers.diagnose) {
                        throw new Error(t('Diagnosis is not available'));
                    }
                    send(ws, { t: 'diagnose', reqId: msg.reqId, report: this.handlers.diagnose() });
                } catch (e) {
                    send(ws, { t: 'diagnose', reqId: msg.reqId, error: (e as Error).message });
                }
                return;
            }
            if (msg.t === 'wc') {
                try {
                    const wc = this.handlers.webComponents;
                    if (!wc) {
                        throw new Error(t('Web components are not allowed in the instance settings'));
                    }
                    let session = this.wcSessions.get(ws);
                    if (!session) {
                        session = wc.gateway.createSession(
                            () => this.sessions.get(ws),
                            m => send(ws, m),
                        );
                        this.wcSessions.set(ws, session);
                    }
                    const result = await wc.gateway.handle(session, msg.request);
                    send(ws, { t: 'wc', reqId: msg.reqId, result: result ?? null });
                } catch (e) {
                    send(ws, { t: 'wc', reqId: msg.reqId, error: (e as Error).message });
                }
                return;
            }
            if (msg.t === 'hello') {
                if (this.sessions.has(ws) || !isClientId(msg.clientId)) {
                    return;
                }
                this.timers.clearTimeout(fallback);
                try {
                    await this.handlers.hello?.(msg.clientId, msg.name);
                    this.startSession(ws, msg.clientId);
                } catch (e) {
                    this.handlers.log.warn(`Client registration failed: ${(e as Error).message}`);
                    this.startSession(ws, undefined);
                }
                return;
            }
            const clientId = this.sessions.get(ws);
            try {
                if (msg.t === 'set') {
                    await this.handlers.setState(msg.id, msg.val);
                } else if (msg.t === 'edit') {
                    if (!this.handlers.edit) {
                        throw new Error(t('Editing is not available'));
                    }
                    await this.handlers.edit(clientId, msg.edit);
                } else if (msg.t === 'client') {
                    if (!this.handlers.client) {
                        throw new Error(t('Editing is not available'));
                    }
                    await this.handlers.client(clientId, msg.request);
                }
            } catch (e) {
                send(ws, { t: 'error', message: (e as Error).message });
            }
        });
        ws.on('close', () => {
            this.timers.clearTimeout(fallback);
            this.sessions.delete(ws);
            const wcSession = this.wcSessions.get(ws);
            if (wcSession) {
                this.wcSessions.delete(ws);
                this.handlers.webComponents?.gateway
                    .closeSession(wcSession)
                    .catch(e => this.handlers.log.debug(`Web component session: ${(e as Error).message}`));
            }
            this.handlers.onClientCountChange?.(this.wss!.clients.size);
        });
    }

    private broadcast(msg: ServerMessage): void {
        const data = JSON.stringify(msg);
        for (const client of this.wss?.clients || []) {
            if (client.readyState === WebSocket.OPEN) {
                client.send(data);
            }
        }
    }

    private serveStatic(req: IncomingMessage, res: ServerResponse): void {
        if (req.method !== 'GET' && req.method !== 'HEAD') {
            res.writeHead(405).end();
            return;
        }
        let pathname: string;
        try {
            pathname = decodeURIComponent(new URL(req.url || '/', 'http://localhost').pathname);
        } catch {
            res.writeHead(400).end();
            return;
        }

        if (pathname.startsWith('/files/') && this.handlers.file) {
            this.serveFile(pathname, req, res);
            return;
        }
        if (pathname.startsWith('/adapter/') || pathname.startsWith('/lib/esm/')) {
            this.serveWebComponent(pathname, req, res);
            return;
        }

        let file = resolve(this.root, `.${sep}${normalize(pathname)}`);
        if (file !== this.root && !file.startsWith(this.root + sep)) {
            res.writeHead(403).end();
            return;
        }
        if (!existsSync(file) || statSync(file).isDirectory()) {
            // SPA-Fallback: unbekannte Pfade liefern die App aus
            file = join(this.root, 'index.html');
            if (!existsSync(file)) {
                res.writeHead(503, { 'Content-Type': 'text/plain; charset=utf-8' }).end(
                    'SmartVis frontend not built. Run "npm run build:www".',
                );
                return;
            }
        }

        const ext = extname(file);
        const immutable = pathname.startsWith('/assets/');
        res.writeHead(200, {
            'Content-Type': MIME[ext] || 'application/octet-stream',
            'Cache-Control': immutable ? 'public, max-age=31536000, immutable' : 'no-cache',
            'X-Content-Type-Options': 'nosniff',
        });
        if (req.method === 'HEAD') {
            res.end();
            return;
        }
        createReadStream(file).pipe(res);
    }

    /**
     * Web-Components: Dateien aus dem Admin-Ordner der Adapter, die welche mitbringen (/adapter/<name>/…, wie bei
     * admin und web), und das gemeinsame React-Modul (/lib/esm/react-19.js), das ihre Module importieren
     */
    private serveWebComponent(pathname: string, req: IncomingMessage, res: ServerResponse): void {
        const wc = this.handlers.webComponents;
        if (!wc) {
            res.writeHead(404).end();
            return;
        }
        const headers = (type: string): Record<string, string> => ({
            'Content-Type': type,
            'Cache-Control': 'no-cache',
            'X-Content-Type-Options': 'nosniff',
        });
        const esm = /^\/lib\/esm\/(react-1[89]\.js)$/.exec(pathname);
        if (esm) {
            const file = wc.esmFile(esm[1]);
            if (!file || !existsSync(file)) {
                res.writeHead(404).end();
                return;
            }
            res.writeHead(200, headers(MIME['.js']));
            if (req.method === 'HEAD') {
                res.end();
                return;
            }
            createReadStream(file).pipe(res);
            return;
        }
        const m = /^\/adapter\/([a-z0-9][a-z0-9_-]*)\/(.+)$/.exec(pathname);
        if (!m || !isSafePath(m[2]) || !wc.gateway.hasAdapter(m[1])) {
            res.writeHead(404).end();
            return;
        }
        wc.adapterFile(m[1], m[2]).then(
            file => {
                if (!file) {
                    res.writeHead(404).end();
                    return;
                }
                res.writeHead(200, headers(MIME[extname(m[2])] || file.mimeType || 'application/octet-stream'));
                res.end(req.method === 'HEAD' ? undefined : file.data);
            },
            () => res.writeHead(404).end(),
        );
    }

    /** Freigegebene Datei aus dem ioBroker-Dateispeicher (Kamerabilder); nie zwischenspeichern */
    private serveFile(pathname: string, req: IncomingMessage, res: ServerResponse): void {
        this.handlers.file!(pathname).then(
            file => {
                if (!file) {
                    res.writeHead(404).end();
                    return;
                }
                res.writeHead(200, {
                    'Content-Type': file.mimeType || MIME[extname(pathname)] || 'application/octet-stream',
                    'Cache-Control': 'no-store',
                    'X-Content-Type-Options': 'nosniff',
                });
                res.end(req.method === 'HEAD' ? undefined : file.data);
            },
            () => res.writeHead(404).end(),
        );
    }
}

/**
 * Browser senden bei WebSocket-Verbindungen immer den Origin-Header. Er muss zum Host passen, unter dem SmartVis
 * aufgerufen wurde; Verbindungen ohne Origin (keine Browser, z. B. Tests oder Werkzeuge) sind erlaubt.
 */
export function isSameOrigin(req: Pick<IncomingMessage, 'headers'>): boolean {
    const origin = req.headers.origin;
    if (!origin) {
        return true;
    }
    try {
        return new URL(origin).host.toLowerCase() === String(req.headers.host || '').toLowerCase();
    } catch {
        return false;
    }
}

function send(ws: WebSocket, msg: ServerMessage): void {
    if (ws.readyState === WebSocket.OPEN) {
        ws.send(JSON.stringify(msg));
    }
}
