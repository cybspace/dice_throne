/**
 * Service Worker for Dice Throne Lite (TMA + Offline PWA).
 * - Atomic versioned precache: NEVER uses bare cache.addAll() (which reads stale WebView HTTP cache).
 *   Every precache fetch appends `?_swv=<CACHE_NAME>` + `{ cache: 'no-store' }` and stores under clean path.
 * - Navigation always fetches fresh `./index.html?_swv=<timestamp>` with `{ cache: 'no-store' }`
 *   (updates both `./` and `./index.html` in CACHE_NAME) with offline fallback to CACHE_NAME.
 * - App code uses Network-First with `?_swv=<CACHE_NAME>` + `{ cache: 'no-store' }` and 4500ms timeout.
 * - Art/assets use Cache-First in a separate versioned cache.
 * - Strict bypass for non-GET, external domains (telegram.org, WSS relays), and WebSockets.
 */

const CACHE_NAME = 'dtl-code-v0.7.14';
const ASSETS_CACHE_NAME = 'dtl-assets-v0.7.14';
const NETWORK_TIMEOUT_MS = 4500;

const VERSION_NUM = CACHE_NAME.replace(/^dtl-code-v/, '');

const PRECACHE_ASSETS = [
  './',
  './index.html',
  './manifest.webmanifest',
  './assets/manifest.json',
  './assets/icons/sprite.svg',
  './assets/art/portrait_berserker.jpg',
  './assets/art/portrait_paladin.jpg',
  './assets/art/portrait_pyromancer.jpg',
  './assets/art/portrait_shadow.jpg',
  './assets/art/arena_tavern.jpg',
  './assets/art/arena_forge.jpg',
  './assets/art/arena_cathedral.jpg',
  './assets/art/arena_crypt.jpg',
  './assets/art/home_bg.jpg',
  './assets/art/home_emblem.jpg',
  './assets/audio/ui_pluck.mp3',
  './assets/audio/dice_roll_full_1.mp3',
  './assets/audio/dice_roll_full_2.mp3',
  './assets/audio/dice_roll_full_3.mp3',
  './assets/audio/dice_roll_single_1.mp3',
  './assets/audio/dice_roll_single_2.mp3',
  './assets/audio/dice_chain_lock.mp3',
  './assets/audio/dice_chain_unlock.mp3',
  './assets/audio/shield_block_1.mp3',
  './assets/audio/shield_block_2.mp3',
  './assets/audio/evade_dodge.mp3',
  './assets/audio/dot_bleed.mp3',
  './assets/audio/dot_burn.mp3',
  './assets/audio/dot_poison.mp3',
  './assets/audio/card_fate.mp3',
  './assets/audio/timer_tick.mp3',
  './assets/audio/match_victory.mp3',
  './assets/audio/match_defeat.mp3',
  './icons/icon.svg',
  './css/tokens.css',
  './css/base.css',
  './css/home-lobby.css',
  './css/arena.css',
  './css/modals.css',
  './js/app.js',
  './js/data/presets.js',
  './js/data/statuses.js',
  './js/data/cards.js',
  './js/data/heroes.js',
  './js/data/arenas.js',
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
  './js/net/chat-lobby.js',
  './js/render/dice-renderer.js',
  './js/render/particles.js',
  './js/render/scene-renderer.js',
  './js/audio/sfx.js',
  './js/ui/dom-utils.js',
  './js/ui/card-inspector.js',
  './js/ui/duel-lobby.js',
  './js/ui/online-controller.js',
  './js/ui/showcase-controller.js',
  './js/ui/tutorial.js',
  './js/platform/telegram.js',
  './js/storage/save-store.js',
];

function buildBustedUrl(inputUrl, tag) {
  const u = new URL(inputUrl, self.location.href);
  u.searchParams.set('_swv', tag);
  return u.toString();
}

function cleanCacheKey(inputUrl) {
  const u = new URL(inputUrl, self.location.href);
  return `${u.origin}${u.pathname}`;
}

function fetchFreshWithTimeout(inputUrl, timeoutMs, tag) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('SW_TIMEOUT')), timeoutMs);
    fetch(buildBustedUrl(inputUrl, tag), { cache: 'no-store' })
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

function isMediaAssetPath(pathname) {
  return pathname.includes('/assets/art/') || pathname.includes('/assets/audio/');
}

async function precacheFreshAssets() {
  const [codeCache, assetsCache] = await Promise.all([
    caches.open(CACHE_NAME),
    caches.open(ASSETS_CACHE_NAME),
  ]);
  await Promise.all(
    PRECACHE_ASSETS.map(async (assetPath) => {
      const res = await fetch(buildBustedUrl(assetPath, CACHE_NAME), { cache: 'no-store' });
      if (!res || !res.ok) {
        throw new Error(`SW precache failed for ${assetPath}: ${res ? res.status : 'network'}`);
      }
      const targetCache = isMediaAssetPath(assetPath) ? assetsCache : codeCache;
      await targetCache.put(assetPath, res);
    })
  );
}

self.addEventListener('install', (event) => {
  event.waitUntil(precacheFreshAssets().then(() => self.skipWaiting()));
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

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;

  // Let explicit HTTP disk-cache warmups (`{ cache: 'reload' }`) pass straight to the network
  if (req.cache === 'reload') return;

  const url = new URL(req.url);
  // Strict bypass for cross-origin (telegram.org, WSS relays, etc.)
  if (url.origin !== self.location.origin) return;

  // Navigation requests always map to ./index.html (ignore ?startapp=... query params)
  if (req.mode === 'navigate') {
    event.respondWith(
      fetchFreshWithTimeout('./index.html', NETWORK_TIMEOUT_MS, String(Date.now()))
        .then((res) => {
          if (res && res.ok) {
            const copy1 = res.clone();
            const copy2 = res.clone();
            caches.open(CACHE_NAME).then((c) => {
              c.put('./index.html', copy1);
              c.put('./', copy2);
            });
          }
          return res;
        })
        .catch(() => caches.match('./index.html'))
    );
    return;
  }

  // Media / art assets: Cache-First from dedicated ASSETS_CACHE_NAME
  if (isMediaAssetPath(url.pathname)) {
    event.respondWith(
      caches.open(ASSETS_CACHE_NAME).then((cache) =>
        cache.match(req, { ignoreSearch: true }).then((cached) => {
          if (cached) return cached;
          return fetch(req).then((res) => {
            if (res && res.ok) cache.put(cleanCacheKey(req.url), res.clone());
            return res;
          });
        })
      )
    );
    return;
  }

  // Immutable versioned JS/CSS (?v=<VERSION_NUM> from importmap): Cache-First from CACHE_NAME
  const isVersionedCode =
    url.searchParams.get('v') === VERSION_NUM &&
    (url.pathname.endsWith('.js') || url.pathname.endsWith('.css'));
  if (isVersionedCode) {
    event.respondWith(
      caches.open(CACHE_NAME).then((cache) =>
        cache.match(req, { ignoreSearch: true }).then((cached) => {
          if (cached) return cached;
          return fetchFreshWithTimeout(req.url, NETWORK_TIMEOUT_MS, CACHE_NAME).then((res) => {
            if (res && res.ok) cache.put(cleanCacheKey(req.url), res.clone());
            return res;
          });
        })
      )
    );
    return;
  }

  // Manifests & unversioned requests: Network-First bypassing WebView HTTP cache
  event.respondWith(
    fetchFreshWithTimeout(req.url, NETWORK_TIMEOUT_MS, CACHE_NAME)
      .then((res) => {
        if (res && res.ok) {
          const copy = res.clone();
          caches.open(CACHE_NAME).then((c) => c.put(cleanCacheKey(req.url), copy));
        }
        return res;
      })
      .catch(() => caches.match(req, { ignoreSearch: true }))
  );
});
