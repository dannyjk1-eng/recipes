// v14 service worker logic tests: runs sw.js in a sandbox with fake caches, fetch and timers.
import { readFileSync } from "node:fs";
import vm from "node:vm";

let passed = 0, failed = 0;
const assert = (c, n, d) => { if (c) { passed++; console.log("  ok  " + n); } else { failed++; console.log("  FAIL  " + n + (d ? " — " + d : "")); } };

function makeEnv({ online = true, httpCacheStale = false, slow = false } = {}) {
  const stores = new Map();
  const log = { fetches: [], puts: [] };
  const keyOf = (r) => (typeof r === "string" ? new URL(r, "https://x.test/recipes/").href : r.url);
  const caches = {
    async open(name) {
      if (!stores.has(name)) stores.set(name, new Map());
      const m = stores.get(name);
      return {
        async put(k, res) { log.puts.push([name, keyOf(k)]); m.set(keyOf(k), res); },
        async add(k) { const res = await env.fetch(k); m.set(keyOf(k), res); },
        async addAll(list) { for (const k of list) await this.add(k); },
        async match(k) { return m.get(keyOf(k)); },
      };
    },
    async match(k, opts) {
      const want = keyOf(k);
      for (const m of stores.values()) {
        if (m.has(want)) return m.get(want).clone();
        if (opts && opts.ignoreSearch) {
          for (const [kk, v] of m) if (kk.split("?")[0] === want.split("?")[0]) return v.clone();
        }
      }
      return undefined;
    },
    async keys() { return [...stores.keys()]; },
    async delete(n) { return stores.delete(n); },
  };
  class FakeResponse {
    constructor(body, init = {}) { this.body = body; this.status = init.status || 200; this.ok = this.status >= 200 && this.status < 300; this.type = "basic"; }
    clone() { return new FakeResponse(this.body, { status: this.status }); }
    async text() { return this.body; }
  }
  class FakeRequest {
    constructor(input, init = {}) {
      if (typeof input === "string") { this.url = new URL(input, "https://x.test/recipes/").href; this.method = "GET"; this.mode = "cors"; }
      else { this.url = input.url; this.method = input.method || "GET"; this.mode = input.mode || "cors"; }
      this.cache = init.cache || (typeof input === "object" ? input.cache : undefined) || "default";
    }
  }
  const env = {
    stores, log, online, slow, serverVersion: "new",
    fetch: async (req) => {
      const r = typeof req === "string" ? new FakeRequest(req) : req;
      log.fetches.push({ url: r.url, cache: r.cache });
      if (!env.online) throw new TypeError("offline");
      if (env.slow) await new Promise((res) => setTimeout(res, 60000));
      const stale = httpCacheStale && r.cache !== "reload" && r.cache !== "no-cache";
      return new FakeResponse(stale ? "old" : env.serverVersion);
    },
  };
  const listeners = {};
  const self = {
    location: new URL("https://x.test/recipes/sw.js"),
    addEventListener: (t, f) => { listeners[t] = f; },
    skipWaiting: async () => {},
    clients: { claim: async () => {} },
    importScripts: (p) => { vm.runInContext(readFileSync(new URL(p, "file:///workspace/recipe-app/").pathname, "utf8"), ctx); },
  };
  const ctx = vm.createContext({ self, importScripts: (...a) => self.importScripts(...a), caches, fetch: (r) => env.fetch(r), Request: FakeRequest, Response: FakeResponse, URL, console, setTimeout, clearTimeout, indexedDB: {} });
  vm.runInContext(readFileSync("sw.js", "utf8"), ctx);
  const run = async (type, extra = {}) => {
    let p;
    listeners[type]({ ...extra, waitUntil: (x) => { p = x; } });
    await p;
  };
  const dispatch = async (request) => {
    let p = null;
    listeners.fetch({ request, respondWith: (x) => { p = x; } });
    return p ? await p : null;
  };
  return { env, stores, log, caches, run, dispatch, FakeRequest, FakeResponse, ctx };
}

console.log("v14 service worker logic");
{
  // Install bypasses the HTTP cache.
  const t = makeEnv({ httpCacheStale: true });
  await t.run("install");
  const cache = t.stores.get("djk-recipes-v14");
  assert(Boolean(cache), "install creates cache djk-recipes-v14 from js/version.js");
  assert(t.log.fetches.length > 20 && t.log.fetches.every((f) => f.cache === "reload"), "install fetches every asset with cache: 'reload'", JSON.stringify(t.log.fetches.slice(0, 3)));
  const bodies = [...cache.values()].map((r) => r.body);
  assert(bodies.every((b) => b === "new"), "precache holds fresh files even when the HTTP cache is stale");
  assert(cache.has("https://x.test/recipes/js/version.js"), "version.js is precached");
}
{
  // Network first for app shell.
  const t = makeEnv();
  await t.run("install");
  t.env.serverVersion = "newer";
  const c = t.stores.get("djk-recipes-v14");
  c.set("https://x.test/recipes/js/app.js", new t.FakeResponse("old"));
  const res = await t.dispatch(new t.FakeRequest("https://x.test/recipes/js/app.js"));
  assert(res.body === "newer", "online: a stale cached app.js is not served; the network copy is", res.body);
  const last = t.log.fetches.at(-1);
  assert(last.cache === "no-cache", "network-first fetch revalidates with cache: 'no-cache'", last.cache);
  await new Promise((r) => setTimeout(r, 10));
  assert(c.get("https://x.test/recipes/js/app.js").body === "newer", "the cache is updated with the fresh copy");
  for (const p of ["styles.css", "data/weaning.json", "index.html"]) {
    const r = await t.dispatch(new t.FakeRequest("https://x.test/recipes/" + p));
    assert(r.body === "newer", `network first for ${p}`);
  }
  const nav = new t.FakeRequest("https://x.test/recipes/?x=1"); nav.mode = "navigate";
  c.set("https://x.test/recipes/index.html", new t.FakeResponse("old"));
  const nr = await t.dispatch(nav);
  assert(nr.body === "newer", "navigation is network first");
  await new Promise((r) => setTimeout(r, 10));
  assert(c.get("https://x.test/recipes/index.html").body === "newer", "navigation updates the cached index.html");
}
{
  // Offline fallback.
  const t = makeEnv();
  await t.run("install");
  const c = t.stores.get("djk-recipes-v14");
  c.set("https://x.test/recipes/js/app.js", new t.FakeResponse("cached"));
  c.set("https://x.test/recipes/index.html", new t.FakeResponse("cached-index"));
  t.env.online = false;
  const r = await t.dispatch(new t.FakeRequest("https://x.test/recipes/js/app.js"));
  assert(r && r.body === "cached", "offline: falls back to the cached app.js");
  const nav = new t.FakeRequest("https://x.test/recipes/"); nav.mode = "navigate";
  const nr = await t.dispatch(nav);
  assert(nr && nr.body === "cached-index", "offline: navigation falls back to cached index.html");
}
{
  // Tesseract stays cache-first; proxies untouched; images stay stale-while-revalidate.
  const t = makeEnv();
  await t.run("install");
  await t.caches.open("djk-recipes-ocr").then((c) => c.put("https://cdn.jsdelivr.net/npm/tesseract.js/x.js", new t.FakeResponse("ocr-cached")));
  const before = t.log.fetches.length;
  const r = await t.dispatch(new t.FakeRequest("https://cdn.jsdelivr.net/npm/tesseract.js/x.js"));
  assert(r.body === "ocr-cached" && t.log.fetches.length === before, "Tesseract files are still cache-first");
  const p = await t.dispatch(new t.FakeRequest("https://corsproxy.io/?https://example.com"));
  assert(p && p.body === "new" && t.log.fetches.at(-1).cache !== "no-cache", "proxy requests are still passed straight to the network");
  const icon = await t.dispatch(new t.FakeRequest("https://x.test/recipes/icons/icon-192.png"));
  assert(icon, "icons are still handled");
}
{
  // Activate removes old caches but keeps the OCR cache.
  const t = makeEnv();
  await t.caches.open("djk-recipes-v13");
  await t.caches.open("djk-recipes-ocr");
  await t.run("install");
  await t.run("activate");
  assert(!t.stores.has("djk-recipes-v13") && t.stores.has("djk-recipes-v14") && t.stores.has("djk-recipes-ocr"), "activate deletes v13 cache and keeps v14 and the OCR cache");
}

const app = readFileSync("js/app.js", "utf8");
assert(/register\("\.\/sw\.js", \{ updateViaCache: "none" \}\)/.test(app), "app registers the worker with updateViaCache: 'none'");
assert(/swRegistration\.update\(\)/.test(app) && /visibilitychange/.test(app), "app checks for updates on load and when it becomes visible");
assert(/controllerchange/.test(app) && /location\.reload\(\)/.test(app) && /30000/.test(app), "app reloads once on controllerchange with a loop guard");
assert(/App version \$\{APP_VERSION\}/.test(app) && /data-action="check-updates"/.test(app), "More shows the app version and a Check for updates button");
assert(/<script src="\.\/js\/version\.js"><\/script>/.test(readFileSync("index.html", "utf8")), "index.html loads the shared version.js");
const cu = app.slice(app.indexOf("async function checkForUpdates"), app.indexOf("setupServiceWorker();"));
assert(!/indexedDB\.deleteDatabase|clearAll|deleteDatabase/.test(cu), "Check for updates never deletes stored data");

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
