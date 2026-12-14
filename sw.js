const CACHE = "djk-recipes-v13";
// Kept across app versions so the scanner (about 15 MB) is only downloaded once.
const OCR_CACHE = "djk-recipes-ocr";
const ASSETS = [
  "./",
  "./index.html",
  "./styles.css",
  "./config.js",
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
  "./data/weaning.json",
  "./data/weaning-recipes.json",
  "./data/van-lunches.json",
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
    caches.open(CACHE).then((cache) => cache.addAll(ASSETS)).then(() => self.skipWaiting())
  );
});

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
    const open = indexedDB.open("djk-recipes", 1);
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
