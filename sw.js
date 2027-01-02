importScripts("./js/version.js");
const CACHE = "djk-recipes-v" + (self.APP_VERSION || 16);
// Kept across app versions so the scanner (about 15 MB) is only downloaded once.
const OCR_CACHE = "djk-recipes-ocr";
const ASSETS = [
  "./",
  "./index.html",
  "./styles.css",
  "./fonts/Fraunces.ttf",
  "./fonts/Fraunces-Italic.ttf",
  "./fonts/Inter.ttf",
  "./config.js",
  "./js/version.js",
  "./manifest.json",
  "./js/app.js",
  "./js/storage.js",
  "./js/units.js",
  "./js/parse-recipe.js",
  "./js/list-logic.js",
  "./js/sync.js",
  "./js/ocr.js",
  "./js/export-docx.js",
  "./js/weaning.js",
  "./js/aisles.js",
  "./js/hellofresh.js",
  "./js/layout.js",
  "./js/image-prep.js",
  "./js/shop-name.js",
  "./js/swipe.js",
  "./js/link-recover.js",
  "./js/similar.js",
  "./js/recipe-groups.js",
  "./js/plan-reply.js",
  "./js/add-section.js",
  "./js/plan-week.js",
  "./js/planner.js",
  "./js/library-sync.js",
  "./js/saved-items.js",
  "./js/freezer.js",
  "./js/plan-search.js",
  "./js/cook-timers.js",
  "./js/calories.js",
  "./js/meal-photos.js",
  "./js/washing-up.js",
  "./data/kcal-uk.json",
  "./data/weaning.json",
  "./data/weaning-recipes.json",
  "./data/van-lunches.json",
  "./data/ten-easy-recipes.json",
  "./data/suggestions-1.json",
  "./icons/icon-192.png",
  "./icons/icon-512.png",
];

const TESSERACT_HOSTS = [
  "cdn.jsdelivr.net",
  "tessdata.projectnaptha.com",
];

const PROXY_HOSTS = [
  "proxy.corsfix.com",
  "corsproxy.io",
  "api.allorigins.win",
  "api.codetabs.com",
  "cors.eu.org",
  "api.cors.lol",
  "workers.dev",
];

self.addEventListener("install", (event) => {
  event.waitUntil(
    // v28: a new version waits (so the app can show "Update ready") until the user taps Refresh,
    // which posts SKIP_WAITING. The very first install activates straight away.
    caches.open(CACHE).then((cache) => precacheFresh(cache, ASSETS)).then(() => (self.registration && self.registration.active ? undefined : self.skipWaiting()))
  );
});

// v14: bypass the browser HTTP cache (GitHub Pages sends max-age=600) so a new
// versioned cache never captures stale copies of the old release.
async function precacheFresh(cache, assets) {
  await Promise.all(assets.map(async (url) => {
    try {
      const res = await fetch(new Request(url, { cache: "reload" }));
      if (res && res.ok) await cache.put(url, res);
    } catch {
      // Offline during install: fall back to whatever the HTTP cache has.
      try { await cache.add(url); } catch { /* leave it for runtime caching */ }
    }
  }));
}

const NETWORK_TIMEOUT_MS = 3500;

function isAppShellRequest(request, url) {
  if (url.origin !== self.location.origin) return false;
  if (request.mode === "navigate") return true;
  const path = url.pathname.toLowerCase();
  if (path.endsWith("/") || path.endsWith("/sw.js")) return true;
  return /\.(?:js|css|json|html|webmanifest)$/.test(path);
}

// v14: network first for the app's own pages, scripts, styles and data, so an
// update shows as soon as the phone is online. Falls back to the cache offline.
async function networkFirst(request) {
  const isNav = request.mode === "navigate";
  const cacheKey = isNav ? "./index.html" : request;
  let timer;
  try {
    const network = fetch(new Request(request.url, { cache: "no-cache", credentials: "same-origin" }));
    const timeout = new Promise((_, reject) => { timer = setTimeout(() => reject(new Error("timeout")), NETWORK_TIMEOUT_MS); });
    const res = await Promise.race([network, timeout]);
    clearTimeout(timer);
    if (res && res.ok) {
      const copy = res.clone();
      caches.open(CACHE).then((cache) => cache.put(cacheKey, copy)).catch(() => {});
      return res;
    }
    const cached = await caches.match(cacheKey, { ignoreSearch: isNav }) || await caches.match(request);
    return cached || res;
  } catch {
    clearTimeout(timer);
    const cached = isNav
      ? (await caches.match(cacheKey, { ignoreSearch: true }) || await caches.match("./") || await caches.match(request))
      : await caches.match(request);
    if (cached) return cached;
    return fetch(request);
  }
}

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(keys.filter((k) => k !== CACHE && k !== OCR_CACHE).map((k) => caches.delete(k)))
    ).then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", (event) => {
  const url = new URL(event.request.url);
  if (event.request.method === "POST" && (url.pathname.endsWith("/share") || url.pathname.endsWith("/share/"))) {
    event.respondWith(handleShare(event.request));
    return;
  }
  if (event.request.method !== "GET") return;

  if (isProxyHost(url.hostname)) {
    event.respondWith(fetch(event.request));
    return;
  }

  if (TESSERACT_HOSTS.includes(url.hostname)) {
    event.respondWith(cacheFirst(event.request));
    return;
  }

  if (isAppShellRequest(event.request, url)) {
    event.respondWith(networkFirst(event.request));
    return;
  }

  event.respondWith(
    caches.match(event.request).then((cached) => {
      const fresh = fetch(event.request).then((res) => {
        if (res && res.ok && url.origin === self.location.origin) {
          const copy = res.clone();
          caches.open(CACHE).then((cache) => cache.put(event.request, copy));
        }
        return res;
      }).catch(() => cached);
      return cached || fresh;
    })
  );
});

function isProxyHost(host) {
  return PROXY_HOSTS.some((h) => host === h || host.endsWith("." + h));
}

async function cacheFirst(request) {
  const cached = await caches.match(request);
  if (cached) return cached;
  const res = await fetch(request);
  // Script tags load these cross-origin; keep good responses (opaque ones included).
  if (res && (res.ok || res.type === "opaque")) {
    const copy = res.clone();
    const cache = await caches.open(OCR_CACHE);
    cache.put(request, copy);
  }
  return res;
}

async function handleShare(request) {
  try {
    const form = await request.formData();
    const title = String(form.get("title") || "");
    const text = String(form.get("text") || "");
    const sharedUrl = String(form.get("url") || "");
    const file = form.get("media");
    const payload = { id: "latest", title, text, url: sharedUrl, hasImage: false, imageType: "", imageName: "", created_at: new Date().toISOString() };
    if (file && typeof file === "object" && file.size) {
      payload.hasImage = true;
      payload.imageType = file.type || "image/jpeg";
      payload.imageName = file.name || "shared";
      payload.imageBlob = file;
    }
    await putPending(payload);
  } catch (err) {
    console.error("share target failed", err);
  }
  return Response.redirect(new URL("./index.html#/import?shared=1", request.url), 303);
}

function putPending(payload) {
  return new Promise((resolve, reject) => {
    // Open at whatever version exists (v17 raised it to 2). Opening an older version would fail.
    const open = indexedDB.open("djk-recipes");
    open.onupgradeneeded = () => {
      const db = open.result;
      if (!db.objectStoreNames.contains("pending_shares")) {
        db.createObjectStore("pending_shares", { keyPath: "id" });
      }
    };
    open.onsuccess = () => {
      const db = open.result;
      const tx = db.transaction("pending_shares", "readwrite");
      tx.objectStore("pending_shares").put(payload);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    };
    open.onerror = () => reject(open.error);
  });
}

// v28: the "Refresh" button on the update banner.
self.addEventListener("message", (event) => {
  if (event.data && event.data.type === "SKIP_WAITING") self.skipWaiting();
});
