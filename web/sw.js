/**
 * Service Worker for Dice Throne Lite (TMA + Offline PWA).
 * - Navigation always maps to `./index.html` (ignores `?startapp=` query params).
 * - App code uses Network-First with `{ cache: 'reload' }` and 4500ms timeout.
 * - Art/assets use Cache-First in a separate versioned cache.
 * - Strict bypass for non-GET, external domains (telegram.org, WSS relays), and WebSockets.
 */

const CACHE_NAME = 'dtl-code-v0.5.11';
const ASSETS_CACHE_NAME = 'dtl-assets-v0.5.11';
const NETWORK_TIMEOUT_MS = 4500;

const PRECACHE_ASSETS = [
  './',
  './index.html',
  './manifest.webmanifest',
  './assets/manifest.json',
  './assets/icons/sprite.svg',
  './assets/art/portrait_berserker.jpg',
  './assets/art/portrait_paladin.jpg',
  './assets/art/arena_tavern.jpg',
  './icons/icon.svg',
  './css/tokens.css',
  './css/styles.css',
  './js/app.js',
  './js/data/presets.js',
  './js/data/statuses.js',
  './js/data/cards.js',
  './js/data/heroes.js',
  './js/assets/asset-store.js',
  './js/engine/rng.js',
  './js/engine/commit-reveal.js',
  './js/engine/combo-matcher.js',
  './js/engine/actions.js',
  './js/engine/clock.js',
  './js/engine/game-engine.js',
  './js/engine/ai-bot.js',
  './js/net/room-codec.js',
  './js/net/crypto-room.js',
  './js/net/transport-wss.js',
  './js/net/session-manager.js',
  './js/render/particles.js',
  './js/render/scene-renderer.js',
  './js/audio/sfx.js',
  './js/ui/card-inspector.js',
  './js/ui/duel-lobby.js',
  './js/ui/tutorial.js',
  './js/platform/telegram.js',
  './js/storage/save-store.js',
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(CACHE_NAME)
      .then((cache) => cache.addAll(PRECACHE_ASSETS))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter((k) => k !== CACHE_NAME && k !== ASSETS_CACHE_NAME)
            .map((k) => caches.delete(k))
        )
      )
      .then(() => self.clients.claim())
  );
});

function fetchWithTimeout(request, timeoutMs) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('SW_TIMEOUT')), timeoutMs);
    fetch(request, { cache: 'reload' })
      .then((res) => {
        clearTimeout(timer);
        resolve(res);
      })
      .catch((err) => {
        clearTimeout(timer);
        reject(err);
      });
  });
}

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;

  const url = new URL(req.url);
  // Strict bypass for cross-origin (telegram.org, WSS relays, etc.)
  if (url.origin !== self.location.origin) return;

  // Navigation requests always map to ./index.html (ignore ?startapp=... query params)
  if (req.mode === 'navigate') {
    event.respondWith(
      fetchWithTimeout('./index.html', NETWORK_TIMEOUT_MS)
        .then((res) => {
          if (res && res.ok) {
            const copy = res.clone();
            caches.open(CACHE_NAME).then((c) => c.put('./index.html', copy));
          }
          return res;
        })
        .catch(() => caches.match('./index.html'))
    );
    return;
  }

  // Media / art assets: Cache-First
  if (url.pathname.includes('/assets/art/') || url.pathname.includes('/assets/audio/')) {
    event.respondWith(
      caches.open(ASSETS_CACHE_NAME).then((cache) =>
        cache.match(req).then(
          (cached) =>
            cached ||
            fetch(req).then((res) => {
              if (res && res.ok) cache.put(req, res.clone());
              return res;
            })
        )
      )
    );
    return;
  }

  // App code & core assets: Network-First with timeout
  event.respondWith(
    fetchWithTimeout(req, NETWORK_TIMEOUT_MS)
      .then((res) => {
        if (res && res.ok) {
          const copy = res.clone();
          caches.open(CACHE_NAME).then((c) => c.put(req, copy));
        }
        return res;
      })
      .catch(() => caches.match(req, { ignoreSearch: true }))
  );
});
