// Service worker: makes ArchaeoDig installable and playable offline.
//
// The page, its code, the engine, the game folder, the block textures, the world maps, the fonts
// and the icons are kept when the worker installs, and fetched from the network first afterwards,
// so a new deploy shows up on the next load (and the copy is used when offline); images and fonts
// are served from the cache. Only caches whose names start with this game's prefix are ever
// deleted. Other sites (Overpass, the realtime server) and non-GET requests are never touched. The
// Pages workflow stamps __BUILD__ with the commit; the Wavedash and itch.io builds have no service worker.

const BUILD = '__BUILD__';            // replaced with the commit id when deploying
const PREFIX = 'archaeodig-';
const CACHE = `${PREFIX}${BUILD}`;
const ENGINE = ['browser.js', 'colour.js', 'coop.js', 'dating.js', 'draw.js', 'engine.js', 'export.js', 'fieldwork.js', 'geophysics.js', 'machines.js', 'missions.js', 'fingerprint.js', 'formation.js', 'game.js', 'glassbox.js', 'i18n.js', 'index.js', 'matrix.js', 'models.js', 'node.js', 'osm.js', 'params.js', 'realtime.js', 'record.js', 'render.js', 'report.js', 'rng.js', 'score.js', 'script.js', 'toml.js'].map((f) => `vendor/openstrata/src/${f}`);
const GAME = ['fieldwork.toml', 'finds.toml', 'formation.gbx', 'game.toml', 'missions.toml', 'i18n/en.toml', 'i18n/it.toml', 'osm/suggested.json', 'params.toml', 'sites/bologna.sfp', 'sites/chance.sfp', 'sites/egypt.sfp', 'sites/generic.sfp', 'sites/marzabotto.sfp', 'sites/opendorf.sfp', 'sites/ppn.sfp', 'sites/processes.sfp', 'sites/terramare.sfp', 'soils.toml'].map((f) => `game/${f}`);
const ACHIEVEMENTS = ['archivio', 'in-posto', 'matrice', 'osm', 'primo-autore', 'primo-colpo', 'primo-reperto', 'pulito', 'rispetto', 'setaccio', 'tpq', 'tre-siti'].map((a) => `icons/achievements/${a}.png`);
const CORE = [
  './', 'index.html', 'style.css', 'manifest.webmanifest', 'achievements.json',
  'js/main.js', 'js/app.js', 'js/panels.js', 'js/fieldwork.js', 'js/career.js', 'js/paper.js', 'js/osmui.js', 'js/opendorf.js', 'js/net.js', 'js/sound.js', 'js/achievements.js', 'js/install.js', 'js/wavedash.js',
  'textures/atlas.png', 'data/world/world-110m.json', 'data/world/europe-50m.json',
  'fonts/newsreader.woff2', 'fonts/newsreader-italic.woff2', 'fonts/courier-prime-400.woff2', 'fonts/courier-prime-700.woff2',
  'fonts/barlow-condensed-500.woff2', 'fonts/barlow-condensed-600.woff2', 'fonts/barlow-condensed-700.woff2',
  'vendor/three/three.module.min.js', 'vendor/openachievements/openachievements.js', 'vendor/openachievements/openachievements.wasm',
  'icons/icon-192.png', 'icons/icon-512.png', 'icons/apple-touch-icon.png', 'icons/favicon-32.png',
  ...ENGINE, ...GAME, ...ACHIEVEMENTS,
];
const STATIC = /\.(png|woff2?|wasm)$/;

self.addEventListener('install', (event) => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE);
    await cache.addAll(CORE);
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    for (const key of await caches.keys()) {
      if (key.startsWith(PREFIX) && key !== CACHE) await caches.delete(key);
    }
    await self.clients.claim();
  })());
});

const inScope = (url) => {
  const scope = new URL(self.registration.scope);
  return url.origin === scope.origin && url.pathname.startsWith(scope.pathname);
};

self.addEventListener('fetch', (event) => {
  const req = event.request;
  const url = new URL(req.url);
  if (req.method !== 'GET' || !inScope(url)) return;
  event.respondWith(STATIC.test(url.pathname) ? cacheFirst(req) : networkFirst(req));
});

async function cacheFirst(req) {
  const hit = await caches.match(req);
  return hit || refresh(req);
}

async function networkFirst(req) {
  try {
    return await refresh(req);
  } catch (err) {
    const hit = await caches.match(req, { ignoreSearch: req.mode === 'navigate' });
    if (hit) return hit;
    throw err;
  }
}

async function refresh(req) {
  const res = await fetch(req);
  if (res.ok && res.type === 'basic') {
    const copy = res.clone();
    caches.open(CACHE).then((c) => c.put(req, copy));
  }
  return res;
}
