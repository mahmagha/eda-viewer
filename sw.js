// Service worker for the static copy of the EDA viewer (written to sw.js at site root by eda_static.py).
// Serves /data/... cache-first so a repeat visit or offline session doesn't re-download the 3 MB index or
// already-opened shards, while using network-first (with cache fallback) for the app shell and landing page
// so visitors online always receive the newest version immediately and offline launches still work.
const VERSION = "20261204155116";
const CACHE = "eda-data-" + VERSION;
const SHELL_URLS = ["./", "./app/", "./manifest.webmanifest", "./icon-192.png", "./icon-512.png", "./app/static_api.js?v=" + VERSION];

self.addEventListener("install", event => {
  self.skipWaiting();
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE);
    await Promise.allSettled(SHELL_URLS.map(u => cache.add(u)));
  })());
});

self.addEventListener("activate", event => {
  event.waitUntil((async () => {
    for (const name of await caches.keys())
      if (name.startsWith("eda-data-") && name !== CACHE) await caches.delete(name);
    await self.clients.claim();
  })());
});

self.addEventListener("fetch", event => {
  const req = event.request;
  const url = new URL(req.url);
  if (req.method !== "GET" || url.origin !== self.location.origin) return;

  // Exported immutable data shards: cache-first
  if (/\/data\//.test(url.pathname)) {
    event.respondWith((async () => {
      const cache = await caches.open(CACHE);
      const hit = await cache.match(req);
      if (hit) return hit;
      const res = await fetch(req);
      if (res.ok) cache.put(req, res.clone());
      return res;
    })());
    return;
  }

  // App shell, landing page, manifest, icons and versioned scripts: network-first with offline cache fallback
  // (exclude bulk SEO subpages under /medicines/, /ingredients/, /browse/ so mobile cache stays compact)
  const isBulkSeo = /\/(medicines|ingredients|browse)\//.test(url.pathname);
  if (!isBulkSeo && (req.mode === "navigate" || /\.(js|webmanifest|png|svg|ico|css)$/i.test(url.pathname))) {
    event.respondWith((async () => {
      const cache = await caches.open(CACHE);
      try {
        const res = await fetch(req);
        if (res.ok) cache.put(req, res.clone());
        return res;
      } catch {
        const hit = await cache.match(req, {ignoreSearch: req.mode === "navigate"});
        if (hit) return hit;
        if (req.mode === "navigate") {
          const fallback = await cache.match(url.pathname.includes("/app") ? "./app/" : "./");
          if (fallback) return fallback;
        }
        throw new Error("Offline and not cached");
      }
    })());
  }
});
