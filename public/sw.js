// public/sw.js
// Stars of Dominion service worker. Two jobs: keep the heavy static files on the
// phone so mobile data is spent once, and show push alerts while the app is
// closed.
//
// It never touches /api or page HTML, so game state and anything tied to a
// signed-in player cannot be served stale or left in a cache. Music is skipped
// too: audio uses range requests and the phone streams it anyway.

const STATIC_CACHE = 'dominion-static-v1';
const ART_CACHE = 'dominion-art-v1';
const CACHES = [STATIC_CACHE, ART_CACHE];
const OFFLINE_PAGE = '/offline.html';
/** Hashed bundles pile up across deploys; art is a fixed set and needs no cap. */
const MAX_STATIC_ENTRIES = 300;

self.addEventListener('install', (event) => {
    event.waitUntil(
        caches.open(STATIC_CACHE)
            .then((cache) => cache.add(OFFLINE_PAGE))
            .then(() => self.skipWaiting()),
    );
});

self.addEventListener('activate', (event) => {
    event.waitUntil(
        caches.keys()
            .then((keys) => Promise.all(keys.filter((k) => !CACHES.includes(k)).map((k) => caches.delete(k))))
            .then(() => self.clients.claim()),
    );
});

async function trim(cache) {
    const keys = await cache.keys();
    await Promise.all(keys.slice(0, Math.max(0, keys.length - MAX_STATIC_ENTRIES)).map((k) => cache.delete(k)));
}

/** Next hashes these filenames, so a cached copy can never be out of date. */
async function cacheFirst(request) {
    const cache = await caches.open(STATIC_CACHE);
    const hit = await cache.match(request);
    if (hit) return hit;
    const response = await fetch(request);
    if (response.ok) {
        await cache.put(request, response.clone());
        await trim(cache);
    }
    return response;
}

/** Art keeps its filename when it changes: show the copy we have, refresh behind it. */
async function staleWhileRevalidate(event) {
    const cache = await caches.open(ART_CACHE);
    const hit = await cache.match(event.request);
    const refresh = fetch(event.request).then(async (response) => {
        if (response.ok) await cache.put(event.request, response.clone());
        return response;
    });
    if (hit) {
        event.waitUntil(refresh.catch(() => undefined));
        return hit;
    }
    return refresh;
}

self.addEventListener('fetch', (event) => {
    const { request } = event;
    if (request.method !== 'GET' || request.headers.has('range')) return;
    const url = new URL(request.url);
    if (url.origin !== self.location.origin) return;

    if (request.mode === 'navigate') {
        event.respondWith(fetch(request).catch(() => caches.match(OFFLINE_PAGE)));
        return;
    }
    if (url.pathname.startsWith('/_next/static/')) {
        event.respondWith(cacheFirst(request));
        return;
    }
    if (/^\/(models|images|assets|icons)\//.test(url.pathname)) {
        event.respondWith(staleWhileRevalidate(event));
    }
});

self.addEventListener('push', (event) => {
    let note = {};
    try {
        note = event.data ? event.data.json() : {};
    } catch {
        // A push with no readable payload still has to show something, or the
        // browser shows its own "site updated in the background" line.
    }
    event.waitUntil(
        self.registration.showNotification(note.title || 'Stars of Dominion', {
            body: note.body || 'Your empire needs you.',
            icon: '/icons/icon-192.png',
            badge: '/icons/badge-96.png',
            tag: note.tag || 'dominion',
            data: { url: note.url || '/' },
        }),
    );
});

self.addEventListener('notificationclick', (event) => {
    event.notification.close();
    const target = (event.notification.data && event.notification.data.url) || '/';
    event.waitUntil(
        self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((windows) => {
            const open = windows.find((w) => new URL(w.url).origin === self.location.origin);
            return open ? open.focus() : self.clients.openWindow(target);
        }),
    );
});
