/**
 * Entwicklungs-Server ohne ioBroker (npm run demo): liefert die gebaute App aus www/ und spricht mit ihr über einen
 * WebSocket unter /ws. Im Adapter läuft die App stattdessen im web-Adapter (siehe src/lib/webClients.ts).
 */
import { randomUUID } from 'node:crypto';
import { createReadStream, existsSync, statSync } from 'node:fs';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { extname, join, normalize, resolve, sep } from 'node:path';
import { WebSocket, WebSocketServer } from 'ws';
import type { SmartVisHub } from '../src/lib/hub';
import type { DevClientMessage, DevServerMessage, DevSocketOp } from '../src/shared/protocol';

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
    /** Datei unter /files/… (z. B. Kamerabilder); null = nicht vorhanden */
    file?(path: string): Promise<{ data: Buffer; mimeType?: string } | null>;
    /** Web-Components: Admin-Ordner je Adapter (wie web unter /adapter/<name>/) und die Module unter /lib/esm/ */
    adapterDirs?: Record<string, string>;
    esmDir?: string;
    /** Socket-Ersatz für Web-Components; Abos verwaltet der Server selbst */
    socket?(op: Exclude<DevSocketOp, 'subscribeState' | 'unsubscribeState'>, args: unknown[]): Promise<unknown>;
}

export class DevServer {
    private http?: Server;
    private wss?: WebSocketServer;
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
        this.wss = new WebSocketServer({
            server: this.http,
            path: '/ws',
            // Fremde Webseiten im Browser dürfen sich nicht verbinden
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
        if (pathname.endsWith('/_socket/info.js')) {
            res.writeHead(200, { 'Content-Type': MIME['.js'], 'Cache-Control': 'no-cache' }).end(INFO_JS);
            return;
        }
        if (pathname.startsWith('/files/') && this.options.file) {
            this.serveFile(pathname, req, res);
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
        this.options.file!(pathname).then(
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
