/**
 * v14 upgrade test. Serves the old v13 app (like GitHub Pages, max-age=600) to a fresh
 * Chrome profile, lets its cache-first service worker install, then swaps the files for
 * v14 and checks that the new UI ("App version 17" in More) appears after one reload.
 * Run: node scripts/e2e-update-v14.mjs   (v13 extracted to /tmp/v13site/recipe-app)
 */
import { createServer } from "node:http";
import { readFileSync, existsSync, statSync, mkdirSync } from "node:fs";
import { join, extname, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import puppeteer from "/tmp/pptr/node_modules/puppeteer-core/lib/puppeteer/puppeteer-core.js";

const here = dirname(fileURLToPath(import.meta.url));
const NEW_DIR = join(here, "..");
const OLD_DIR = "/tmp/v13site/recipe-app";
const outDir = join(NEW_DIR, "screenshots");
mkdirSync(outDir, { recursive: true });
let passed = 0, failed = 0;
const check = (c, n, d) => { if (c) { passed++; console.log("  ok  " + n); } else { failed++; console.log("  FAIL  " + n + (d ? " — " + d : "")); } };

let root = OLD_DIR;
const TYPES = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".json": "application/json", ".png": "image/png", ".webmanifest": "application/manifest+json" };
const hits = [];
const server = createServer((req, res) => {
  let p = decodeURIComponent(new URL(req.url, "http://x").pathname).replace(/^\/recipes/, "");
  if (p === "" || p.endsWith("/")) p += "index.html";
  const file = join(root, p);
  hits.push(p);
  if (!existsSync(file) || !statSync(file).isFile()) { res.writeHead(404); res.end("no"); return; }
  res.writeHead(200, { "content-type": TYPES[extname(file)] || "application/octet-stream", "cache-control": "max-age=600" });
  res.end(readFileSync(file));
});
await new Promise((r) => server.listen(4184, r));
const base = "http://127.0.0.1:4184/recipes/";

const chrome = await puppeteer.launch({ executablePath: "/usr/bin/google-chrome", headless: true, args: ["--no-sandbox", "--disable-gpu", "--disable-dev-shm-usage"], userDataDir: "/tmp/recipe-v14-profile-" + Date.now() });
const page = await chrome.newPage();
await page.setViewport({ width: 360, height: 800, deviceScaleFactor: 2 });
page.setDefaultTimeout(20000);
const errors = [];
page.on("pageerror", (e) => errors.push(String(e)));
let loads = 0;
page.on("load", () => { loads++; });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const swState = () => page.evaluate(async () => {
  const keys = await caches.keys();
  const reg = await navigator.serviceWorker.getRegistration();
  return { keys, active: reg?.active?.scriptURL || "", controlled: Boolean(navigator.serviceWorker.controller) };
});
const versionText = () => page.evaluate(() => document.querySelector("#app-version")?.textContent.trim() || "");
const more = async () => { await page.evaluate(() => { location.hash = "#/more"; }); await sleep(500); };

// 1. Install the old v13 app.
await page.goto(base, { waitUntil: "networkidle0" });
await page.evaluate(async () => { await navigator.serviceWorker.ready; });
await sleep(800);
let st = await swState();
check(st.keys.includes("djk-recipes-v13") && st.controlled, "old v13 app installed and controlled by its service worker", JSON.stringify(st));
// Save a recipe so we can prove data survives the update.
await page.evaluate(async () => { await window.__recipesTest.storage.saveRecipe({ title: "Kept through update", servings: 2, ingredients: [], method: "", tags: [] }); });
await page.reload({ waitUntil: "networkidle0" });
await more();
check((await versionText()) === "", "v13 More has no version line (old UI)");

// 2. Deploy v14. The old v13 worker still serves this first load from its cache, and the
// old app.js has no update-reload code, so v14 installs in the background without changing the page.
root = NEW_DIR;
await page.reload({ waitUntil: "networkidle0" });
await sleep(5000);
st = await swState();
check(st.keys.includes("djk-recipes-v17") && !st.keys.includes("djk-recipes-v13"), "v14 worker installed and the v13 cache was removed", JSON.stringify(st));
await more();
console.log("  info  UI after the first reload following the deploy:", (await versionText()) || "old (no version line)");

// 3. One more reload is served by the v14 worker, network first, and shows the new UI.
loads = 0;
await page.reload({ waitUntil: "networkidle0" });
await sleep(2500);
await more();
check((await versionText()) === "App version 17", "new UI (App version 17 in More) appears after the next reload", await versionText());
check(loads === 1, "no extra automatic reloads once v14 is in control", "loads=" + loads);
const fresh = await page.evaluate(async () => { const c = await caches.open("djk-recipes-v17"); const r = await c.match("./js/app.js"); return r ? (await r.text()).includes("check-updates") : false; });
check(fresh, "the v14 cache holds the new app.js");
const kept = await page.evaluate(async () => (await window.__recipesTest.storage.listRecipes()).some((r) => r.title === "Kept through update"));
check(kept, "saved recipe survived the update");
await page.screenshot({ path: join(outDir, "v14-more-version-360.png") });

// 3b. Future updates (v14 -> v15) reload by themselves once, with a single page load.
root = "/tmp/v18site/recipe-app";
loads = 0;
await page.evaluate(() => { location.hash = "#/"; });
await page.reload({ waitUntil: "networkidle0" });
await sleep(6000);
st = await swState();
check(st.keys.includes("djk-recipes-v18") && !st.keys.includes("djk-recipes-v17"), "v15 worker replaced v14", JSON.stringify(st));
await more();
check((await versionText()) === "App version 18", "future update shows the new version without a manual reload", await versionText());
check(loads === 2, "future update: the page loaded once, then reloaded once automatically", "loads=" + loads);
root = NEW_DIR;
await page.reload({ waitUntil: "networkidle0" });
await sleep(5000);

// 3. Check for updates button reloads and keeps data.
loads = 0;
await page.click('[data-action="check-updates"]');
await sleep(4500);
check(loads >= 1, "Check for updates reloads the app", "loads=" + loads);
await more();
check((await versionText()) === "App version 17", "still on version 14 after Check for updates");
const kept2 = await page.evaluate(async () => (await window.__recipesTest.storage.listRecipes()).some((r) => r.title === "Kept through update"));
check(kept2, "Check for updates did not remove saved data");

// 4. Offline still works.
await page.setOfflineMode(true);
await page.goto(base, { waitUntil: "load" }).catch(() => {});
await sleep(1500);
const offlineOk = await page.evaluate(() => Boolean(document.querySelector("#app, main")) && document.body.innerText.length > 20);
await more();
check(offlineOk && (await versionText()) === "App version 17", "offline: app loads from the cache", await versionText());
await page.evaluate(() => { location.hash = "#/weaning/foods"; });
await sleep(800);
check(await page.evaluate(() => Boolean(document.querySelector("#weaning-food-search"))), "offline: weaning foods search still loads");
await page.setOfflineMode(false);

// 5. No reload loop: further reloads stay at one load each.
loads = 0;
await page.reload({ waitUntil: "networkidle0" });
await sleep(3000);
check(loads === 1, "a normal reload does not trigger extra reloads", "loads=" + loads);

check(errors.length === 0, "no page errors", errors.join(" | "));
await chrome.close();
server.close();
console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
