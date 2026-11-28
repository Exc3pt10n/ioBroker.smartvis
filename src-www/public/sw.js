// Minimaler Service Worker: App-Shell offline verfügbar, Daten kommen live über den Socket von web.
const CACHE = 'smartvis-v2';

// Socket-Einstellungen und -Bibliothek von web liegen außerhalb von /smartvis/, gehören aber zur App-Shell
const SHELL_OUTSIDE = [/\/_socket\/info\.js$/, /\/lib\/js\/socket\.io\.js$/];

self.addEventListener('install', event => {
    event.waitUntil(caches.open(CACHE).then(c => c.addAll(['./', './index.html'])));
    self.skipWaiting();
});

self.addEventListener('activate', event => {
    event.waitUntil(
        caches.keys().then(keys => Promise.all(keys.filter(k => k !== CACHE).map(k => caches.delete(k)))),
    );
    self.clients.claim();
});

// Network-first, Fallback auf Cache – nur für die App selbst, nicht für Dateien anderer Instanzen (Kamerabilder)
self.addEventListener('fetch', event => {
    const { request } = event;
    if (request.method !== 'GET') {
        return;
    }
    const url = new URL(request.url);
    const shell =
        request.url.startsWith(self.registration.scope) ||
        (url.origin === self.location.origin && SHELL_OUTSIDE.some(re => re.test(url.pathname)));
    if (!shell) {
        return;
    }
    event.respondWith(
        fetch(request)
            .then(response => {
                // Nur echte Antworten merken (keine Weiterleitung zur Anmeldung von web, keine Fehler)
                if (response.ok && response.type === 'basic') {
                    const copy = response.clone();
                    caches.open(CACHE).then(c => c.put(request, copy));
                }
                return response;
            })
            .catch(() => caches.match(request).then(r => r || caches.match('./index.html'))),
    );
});
