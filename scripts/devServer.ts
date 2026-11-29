/**
 * Entwicklungs-Server ohne ioBroker (npm run demo): liefert die gebaute App aus www/ und spricht mit ihr über einen
 * WebSocket unter /ws. Im Adapter läuft die App stattdessen im web-Adapter (siehe src/lib/webClients.ts).
 */
import { randomUUID } from 'node:crypto';
import { createReadStream, existsSync, statSync } from 'node:fs';
import { createServer, get as httpGet, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { get as httpsGet } from 'node:https';
import { extname, join, normalize, resolve, sep } from 'node:path';
import { WebSocket, WebSocketServer } from 'ws';
import type { SmartVisHub } from '../src/lib/hub';
import { HEARTBEAT_MS } from '../src/lib/webClients';
import {
    SV_MESSAGE_TYPE,
    type DevClientMessage,
    type DevServerMessage,
    type DevSocketOp,
    type SvHello,
    type SvRequest,
} from '../src/shared/protocol';

/** Rahmen des Sockets von web: Nachricht, Ping, Pong, Aufruf mit Antwort */
const IOB_MESSAGE = 0;
const IOB_PING = 1;
const IOB_PONG = 2;
const IOB_CALLBACK = 3;

const MIME: Record<string, string> = {
    '.html': 'text/html; charset=utf-8',
    '.js': 'text/javascript; charset=utf-8',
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

/** Statt der Socket-Einstellungen von web: die App verbindet sich mit diesem Server */
const INFO_JS = 'window.smartvisDevServer = true;';

export interface DevServerOptions {
    port: number;
    bind: string;
    wwwDir: string;
    /** Datei unter /files/… (z. B. Kamerabilder); null = nicht vorhanden. accept: Accept-Kopf der Anfrage */
    file?(path: string, accept?: string): Promise<{ data: Buffer; mimeType?: string } | null>;
    /** Web-Components: Admin-Ordner je Adapter (wie web unter /adapter/<name>/) und die Module unter /lib/esm/ */
    adapterDirs?: Record<string, string>;
    esmDir?: string;
    /**
     * Weiterleitung wie die Web-Erweiterung eines Adapters (frigate): Ziel-Adresse für Pfad und Query, sonst
     * undefined. Die Antwort wird durchgereicht, auch als Strom (MJPEG), bis der Client geht.
     */
    proxy?(pathname: string, search: string): string | undefined;
    /** Socket-Ersatz für Web-Components; Abos verwaltet der Server selbst */
    socket?(op: Exclude<DevSocketOp, 'subscribeState' | 'unsubscribeState'>, args: unknown[]): Promise<unknown>;
}

export class DevServer {
    private http?: Server;
    private wss?: WebSocketServer;
    private iob?: WebSocketServer;
    private readonly root: string;
    /** Von Web-Components abonnierte States je Verbindung */
    private readonly subscriptions = new Map<(msg: DevServerMessage) => void, Set<string>>();

    constructor(
        private readonly options: DevServerOptions,
        private readonly hub: SmartVisHub,
    ) {
        this.root = resolve(options.wwwDir);
    }

    async start(): Promise<void> {
        this.http = createServer((req, res) => this.serveStatic(req, res));
        // Fremde Webseiten im Browser dürfen sich nicht verbinden
        const verifyClient = ({ req }: { req: IncomingMessage }): boolean => isSameOrigin(req);
        this.wss = new WebSocketServer({ noServer: true, verifyClient });
        this.wss.on('connection', ws => this.onConnection(ws));
        // Die nativen Apps (Android, iOS) sprechen den Socket des web-Adapters unter "/"
        this.iob = new WebSocketServer({ noServer: true, verifyClient });
        this.iob.on('connection', ws => this.onIobConnection(ws));
        this.http.on('upgrade', (req, socket, head) => {
            const path = (req.url || '/').split('?')[0];
            const wss = path === '/ws' ? this.wss : path === '/' ? this.iob : undefined;
            if (!wss) {
                socket.destroy();
                return;
            }
            wss.handleUpgrade(req, socket, head, ws => wss.emit('connection', ws, req));
        });
        await new Promise<void>((resolvePromise, reject) => {
            this.http!.once('error', reject);
            this.http!.listen(this.options.port, this.options.bind || undefined, () => {
                this.http!.off('error', reject);
                resolvePromise();
            });
        });
    }

    private onConnection(ws: WebSocket): void {
        const sid = randomUUID();
        const send = (msg: DevServerMessage): void => {
            if (ws.readyState === WebSocket.OPEN) {
                ws.send(JSON.stringify(msg));
            }
        };
        ws.on('message', async (raw: Buffer) => {
            let msg: DevClientMessage;
            try {
                msg = JSON.parse(raw.toString()) as DevClientMessage;
            } catch {
                return;
            }
            if (msg.t === 'hello') {
                send({ t: 'welcome', welcome: await this.hub.open(sid, msg, send) });
            } else if (msg.t === 'req') {
                send({ t: 'reply', reqId: msg.reqId, reply: await this.hub.request(msg.req) });
            } else if (msg.t === 'socket') {
                send({ t: 'socketReply', reqId: msg.reqId, ...(await this.socketCall(send, msg.op, msg.args)) });
            }
        });
        ws.on('close', () => {
            this.subscriptions.delete(send);
            this.hub.close(sid);
        });
    }

    /**
     * Der Socket des web-Adapters, so weit die nativen Apps ihn nutzen (`IobSocket.kt` der Android-App):
     * Rahmen `[Typ, id, Name, Argumente]`, nach `___ready___` die Anmeldung (`authenticate`), das Abo
     * (`clientSubscribe`, ein Lebenszeichen beantwortet wie js-controller ohne Begrüßung), Anfragen als
     * `sendTo` und Pushes als Instanz-Nachricht `im`.
     */
    private onIobConnection(ws: WebSocket): void {
        const sid = randomUUID();
        let subscribed = false;
        let nextId = 1;
        const frame = (...parts: unknown[]): void => {
            if (ws.readyState === WebSocket.OPEN) {
                ws.send(JSON.stringify(parts));
            }
        };
        const push = (msg: DevServerMessage): void =>
            frame(IOB_MESSAGE, nextId++, 'im', [SV_MESSAGE_TYPE, 'system.adapter.smartvis.0', msg]);
        ws.on('message', async (raw: Buffer) => {
            let parts: unknown;
            try {
                parts = JSON.parse(raw.toString());
            } catch {
                return;
            }
            if (!Array.isArray(parts)) {
                return;
            }
            const [type, id, name, args] = parts as [number, number, string, unknown[] | undefined];
            if (type === IOB_PING) {
                frame(IOB_PONG);
                return;
            }
            if (type !== IOB_CALLBACK) {
                // z. B. "subscribe" auf das alive der Instanz: hier läuft die Instanz immer
                return;
            }
            const reply = (...result: unknown[]): void => frame(IOB_CALLBACK, id, name, result);
            const list = Array.isArray(args) ? args : [];
            if (name === 'authenticate') {
                reply(true, false);
            } else if (name === 'clientSubscribe') {
                if (subscribed) {
                    reply(null);
                    return;
                }
                const hello = (list[2] && typeof list[2] === 'object' ? list[2] : {}) as SvHello;
                const welcome = await this.hub.open(sid, hello, push);
                subscribed = true;
                reply(null, { accepted: true, heartbeat: HEARTBEAT_MS, ...welcome });
            } else if (name === 'sendTo') {
                const message = list[2] && typeof list[2] === 'object' ? list[2] : {};
                reply(await this.hub.request({ ...message, t: list[1] } as SvRequest));
            } else {
                reply(`${name} is not supported by the demo`);
            }
        });
        ws.on('close', () => {
            if (subscribed) {
                this.hub.close(sid);
            }
        });
        frame(IOB_MESSAGE, 0, '___ready___');
    }

    /** Geänderten State an die Web-Components melden, die ihn abonniert haben */
    publishSocketState(id: string, state: unknown): void {
        for (const [send, ids] of this.subscriptions) {
            if (ids.has(id)) {
                send({ t: 'socketState', id, state });
            }
        }
    }

    private async socketCall(
        send: (msg: DevServerMessage) => void,
        op: DevSocketOp,
        args: unknown[],
    ): Promise<{ result?: unknown; error?: string }> {
        if (op === 'subscribeState' || op === 'unsubscribeState') {
            const ids = (Array.isArray(args[0]) ? args[0] : [args[0]]).filter(
                (id): id is string => typeof id === 'string',
            );
            const subscribed = this.subscriptions.get(send) ?? new Set<string>();
            ids.forEach(id => (op === 'subscribeState' ? subscribed.add(id) : subscribed.delete(id)));
            this.subscriptions.set(send, subscribed);
            return {};
        }
        if (!this.options.socket) {
            return { error: 'No socket in this demo' };
        }
        try {
            return { result: await this.options.socket(op, args) };
        } catch (e) {
            return { error: e instanceof Error ? e.message : String(e) };
        }
    }

    /** Antwort von `target` durchreichen; endet mit dem Client (ein MJPEG-Strom liefe sonst weiter) */
    private forward(target: string, res: ServerResponse): void {
        const upstream = (target.startsWith('https:') ? httpsGet : httpGet)(target, up => {
            res.writeHead(up.statusCode || 502, {
                'Content-Type': up.headers['content-type'] || 'application/octet-stream',
                'Cache-Control': 'no-cache',
            });
            up.pipe(res);
        });
        upstream.on('error', () => {
            if (!res.headersSent) {
                res.writeHead(502);
            }
            res.end();
        });
        res.on('close', () => upstream.destroy());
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
        // Wie im web-Adapter auch unter /smartvis/ (die nativen Apps laden dort tile.html)
        if (pathname === '/smartvis' || pathname.startsWith('/smartvis/')) {
            pathname = pathname.slice('/smartvis'.length) || '/';
        }
        if (pathname.endsWith('/_socket/info.js')) {
            res.writeHead(200, { 'Content-Type': MIME['.js'], 'Cache-Control': 'no-cache' }).end(INFO_JS);
            return;
        }
        const target = this.options.proxy?.(pathname, new URL(req.url || '/', 'http://localhost').search);
        if (target) {
            this.forward(target, res);
            return;
        }
        if (pathname.startsWith('/files/') && this.options.file) {
            this.serveFile(pathname, req, res);
            return;
        }
        // Wie im web-Adapter: Dateien einer Instanz unter /<adapter>.<n>/… (so laden die nativen Apps Kamerabilder)
        const instanceFile = /^\/([a-z0-9_-]+\.\d+)\/(.+)$/i.exec(pathname);
        if (instanceFile && this.options.file) {
            this.serveFile(`/files/${instanceFile[1]}/${instanceFile[2]}`, req, res);
            return;
        }
        // Web-Components wie im web-Adapter: /adapter/<name>/… und /lib/esm/…
        const adapter = /^\/adapter\/([^/]+)\/(.+)$/.exec(pathname);
        const base = adapter
            ? this.options.adapterDirs?.[adapter[1]]
            : pathname.startsWith('/lib/esm/')
              ? this.options.esmDir
              : this.root;
        if (!base) {
            res.writeHead(404).end();
            return;
        }
        const root = resolve(base);
        const relative = adapter ? adapter[2] : base === this.root ? pathname : pathname.slice('/lib/esm/'.length);
        let file = resolve(root, `.${sep}${normalize(relative)}`);
        if (file !== root && !file.startsWith(root + sep)) {
            res.writeHead(403).end();
            return;
        }
        if (root !== this.root) {
            if (!existsSync(file) || statSync(file).isDirectory()) {
                res.writeHead(404).end();
                return;
            }
            res.writeHead(200, {
                'Content-Type': MIME[extname(file)] || 'application/octet-stream',
                'Cache-Control': 'no-cache',
                'X-Content-Type-Options': 'nosniff',
            });
            createReadStream(file).pipe(res);
            return;
        }
        if (!existsSync(file) || statSync(file).isDirectory()) {
            if (extname(pathname)) {
                // z. B. /lib/js/socket.io.js von web: gibt es hier nicht
                res.writeHead(404).end();
                return;
            }
            file = join(this.root, 'index.html');
            if (!existsSync(file)) {
                res.writeHead(503, { 'Content-Type': 'text/plain; charset=utf-8' }).end(
                    'SmartVis frontend not built. Run "npm run build:www".',
                );
                return;
            }
        }
        const immutable = pathname.startsWith('/assets/');
        res.writeHead(200, {
            'Content-Type': MIME[extname(file)] || 'application/octet-stream',
            'Cache-Control': immutable ? 'public, max-age=31536000, immutable' : 'no-cache',
            'X-Content-Type-Options': 'nosniff',
        });
        if (req.method === 'HEAD') {
            res.end();
            return;
        }
        createReadStream(file).pipe(res);
    }

    private serveFile(pathname: string, req: IncomingMessage, res: ServerResponse): void {
        this.options.file!(pathname, req.headers.accept).then(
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
 * Browser senden bei WebSocket-Verbindungen immer den Origin-Header. Er muss zum Host passen;
 * Verbindungen ohne Origin (keine Browser, z. B. Werkzeuge) sind erlaubt.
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
