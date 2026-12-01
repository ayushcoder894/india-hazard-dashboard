// Offline support: the dashboard keeps working without a connection once it has been opened.
//  - page and all data: network first (so updates arrive at once), cached copy when offline
//  - versioned code (app.js?v=...) and libraries: cached copy first
//  - other sites (street map tiles, IMD map layer): not cached
const CACHE = "hazard-dashboard-v4";
const CORE = [
  "./", "index.html", "sources.html", "style.css", "app.js", "config.js", "i18n.js",
  "lib/leaflet.js", "lib/leaflet.css", "lib/turf.min.js", "lib/shp.js",
  "data/districts.geojson", "data/states.geojson", "data/districts.json", "data/alerts.json", "data/imd_warnings.json",
  "data/state_links.json", "data/flood_prob_meta.json", "data/flood_prob_display.png",
  "data/seismic_zones.json", "data/subdistricts/index.json", "data/district_aliases.json", "manifest.webmanifest",
];

self.addEventListener("install", (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(CORE)).then(() => self.skipWaiting()));
});

self.addEventListener("activate", (e) => {
  e.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
    .then(() => self.clients.claim()));
});

async function networkFirst(req) {
  const c = await caches.open(CACHE);
  try {
    const res = await fetch(req);
    if (res.ok) c.put(req, res.clone());
    return res;
  } catch (err) {
    return (await c.match(req, { ignoreSearch: true })) || Response.error();
  }
}

async function cacheFirst(req) {
  const c = await caches.open(CACHE);
  const hit = await c.match(req); // exact URL (including ?v=...), so a new version is never served from an old copy
  const update = fetch(req).then((res) => { if (res.ok) c.put(req, res.clone()); return res; }).catch(() => null);
  if (hit) return hit;
  const res = await update;
  if (res) return res;
  return (await c.match(req, { ignoreSearch: true })) || Response.error(); // offline: any cached version
}

self.addEventListener("fetch", (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== "GET" || url.origin !== self.location.origin) return; // leave other sites alone
  // versioned code files (?v=...) and libraries never change under the same URL: serve from cache.
  // pages and all data: network first, so a rebuild shows up on the next load; the cache is the offline fallback.
  const immutable = url.searchParams.has("v") || url.pathname.includes("/lib/");
  e.respondWith(immutable ? cacheFirst(e.request) : networkFirst(e.request));
});
