import react from '@vitejs/plugin-react';
import { defineConfig, type ProxyOptions } from 'vite';

/**
 * "npm run dev:www": Vite mit Hot Reload.
 * - Standard: gegen den Demo-Server (npm run demo, http://localhost:8099; SMARTVIS_URL ändert das)
 * - SMARTVIS_WEB=http://<iobroker>:8082: gegen eine web-Instanz mit laufendem SmartVis
 */
const web = process.env.SMARTVIS_WEB;
const demo = process.env.SMARTVIS_URL || 'http://localhost:8099';

const proxy: Record<string, string | ProxyOptions> = web
    ? {
          '/_socket': web,
          '/lib': web,
          // Socket von web: reine WebSockets (?sid=…, nicht der HMR-Socket von Vite) oder socket.io
          '^/\\?sid=': { target: web, ws: true },
          '/socket.io': { target: web, ws: true },
          // Kamerabilder aus dem Dateispeicher (/smartvis.0/snapshots/…, /eufy-next.0/…)
          '^/[\\w-]+\\.\\d+/': web,
      }
    : {
          '/_socket': demo,
          '/files': demo,
          '/ws': { target: demo, ws: true },
      };

// Frontend liegt in src-www, Build landet in www/ (wird nach /smartvis/ von web hochgeladen)
export default defineConfig({
    root: 'src-www',
    base: './',
    plugins: [react()],
    build: {
        outDir: '../www',
        emptyOutDir: true,
        target: 'es2020',
    },
    server: { proxy },
});
