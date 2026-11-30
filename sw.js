const CACHE = "djk-recipes-v1";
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
  "./icons/icon-192.png",
  "./icons/icon-512.png",
];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(CACHE).then((cache) => cache.addAll(ASSETS)).then(() => self.skipWaiting())
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k)))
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
