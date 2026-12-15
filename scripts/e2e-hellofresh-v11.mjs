/**
 * Browser flow test + 360px screenshots for the v11 Hello Fresh scanner.
 * OCR is stubbed (window.__recipesTest.setOcr) so the test needs no network and no 15 MB download.
 * Run: node scripts/e2e-hellofresh-v11.mjs   (needs the app served on :4173 and puppeteer-core in /tmp/pptr)
 */
import { mkdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import puppeteer from "/tmp/pptr/node_modules/puppeteer-core/lib/puppeteer/puppeteer-core.js";

const here = dirname(fileURLToPath(import.meta.url));
const outDir = join(here, "..", "screenshots");
mkdirSync(outDir, { recursive: true });
const base = process.env.APP_URL || "http://127.0.0.1:4173/";
const fx = (n) => readFileSync(join(here, "..", "fixtures", "hellofresh", n), "utf8");
const FRONT = fx("cajun-front.txt");
const BACK = fx("cajun-back.txt");

let passed = 0;
let failed = 0;
function check(cond, name, detail) {
  if (cond) { passed += 1; console.log("  ok  " + name); }
  else { failed += 1; console.log("  FAIL  " + name + (detail ? " — " + detail : "")); }
}

const chrome = await puppeteer.launch({
  executablePath: "/usr/bin/google-chrome",
  headless: true,
  args: ["--no-sandbox", "--disable-gpu", "--disable-dev-shm-usage", "--hide-scrollbars"],
  userDataDir: "/tmp/recipe-v11-profile-" + Date.now(),
});
const page = await chrome.newPage();
await page.setViewport({ width: 360, height: 800, deviceScaleFactor: 2 });
page.setDefaultTimeout(20000);
const errors = [];
page.on("pageerror", (e) => errors.push(String(e)));
page.on("console", (m) => { if (m.type() === "error" && !/Failed to load resource/.test(m.text())) errors.push(m.text()); });

const ready = () => page.waitForFunction(() => window.__recipesTest && window.__recipesTest.state.ready);
const shot = async (name) => { await new Promise((r) => setTimeout(r, 300)); await page.screenshot({ path: join(outDir, name) }); };
const hash = () => page.evaluate(() => location.hash);
const text = (sel) => page.$eval(sel, (el) => el.textContent.trim());

/** Make a photo-like JPEG in the page (a coloured card with some text) and put it in a file input. */
async function giveFile(inputSel, label, big = true) {
  await page.evaluate(async (sel, label, big) => {
    const c = document.createElement("canvas");
    c.width = big ? 3000 : 800; c.height = big ? 2250 : 600;
    const g = c.getContext("2d");
    const grad = g.createLinearGradient(0, 0, c.width, c.height);
    grad.addColorStop(0, "#f5efe0"); grad.addColorStop(1, "#cfc6b0");
    g.fillStyle = grad; g.fillRect(0, 0, c.width, c.height);
    g.fillStyle = "#2f6f3e"; g.fillRect(0, 0, c.width, c.height * 0.18);
    g.fillStyle = "#222"; g.font = `${c.width / 14}px sans-serif`; g.fillText(label, c.width * 0.05, c.height * 0.5);
    for (let i = 0; i < 400; i += 1) { g.fillStyle = `rgba(${Math.random() * 255 | 0},${Math.random() * 255 | 0},${Math.random() * 255 | 0},0.5)`; g.fillRect(Math.random() * c.width, c.height * 0.6 + Math.random() * c.height * 0.4, 30, 30); }
    const blob = await new Promise((r) => c.toBlob(r, "image/jpeg", 0.9));
    const dt = new DataTransfer();
    dt.items.add(new File([blob], label + ".jpg", { type: "image/jpeg" }));
    const input = document.querySelector(sel);
    input.files = dt.files;
    input.dispatchEvent(new Event("change", { bubbles: true }));
  }, inputSel, label, big);
}

console.log("Segments");
await page.goto(base + "#/recipes", { waitUntil: "networkidle0" });
await ready();
await page.evaluate(async () => { await window.__recipesTest.refresh(); });
const segs = await page.$$eval(".recipes-segments a", (as) => as.map((a) => ({ t: a.textContent.trim(), w: a.getBoundingClientRect().width, r: a.getBoundingClientRect().right })));
check(segs.map((s) => s.t).join("|") === "Meals|On the Go|Hello Fresh|Stocks", "four segments in order (v19: 'Stocks' chip for Stocks & sauces)", JSON.stringify(segs.map((s) => s.t)));
check(segs.every((s) => s.r <= 360 && s.w > 40), "all four fit inside 360 px (v19: one row)", JSON.stringify(segs));
const scrollW = await page.evaluate(() => document.documentElement.scrollWidth);
check(scrollW <= 360, "no sideways scrolling at 360 px", String(scrollW));
await shot("v11-segments-360.png");

await page.click('.recipes-segments a[href*="hellofresh"]');
await new Promise((r) => setTimeout(r, 300));
check((await hash()).includes("kind=hellofresh"), "Hello Fresh segment opens", await hash());
check(await page.$('a[href="#/hellofresh/scan"]') !== null, "'Scan a card' button is on the segment");
check(/Scan a card/i.test(await page.$eval('a[href="#/hellofresh/scan"]', (a) => a.textContent)), "button label");
await shot("v11-hellofresh-empty-360.png");
const mealsHidden = await page.evaluate(async () => { const t = window.__recipesTest; await t.refresh(); return t.state.recipes.filter((r) => r.kind === "hellofresh").length; });
check(mealsHidden === 0, "no Hello Fresh recipes yet");

console.log("Remembers the last segment");
await page.goto(base + "#/recipes", { waitUntil: "networkidle0" });
await ready();
await new Promise((r) => setTimeout(r, 300));
check((await page.evaluate(() => document.querySelector(".recipes-segments a.active")?.textContent.trim())) === "Hello Fresh", "reopening Recipes shows Hello Fresh again");
await page.goto(base + "#/recipes?kind=meal", { waitUntil: "networkidle0" });
await ready();

console.log("Scan flow (stubbed OCR)");
await page.evaluate((front, back) => {
  let n = 0;
  window.__recipesTest.setOcr(async (img, onProgress) => {
    onProgress("Reading the photo… 50%", 0.5);
    await new Promise((r) => setTimeout(r, 120));
    return [front, back][n++ % 2];
  });
}, FRONT, BACK);
await page.goto(base + "#/hellofresh/scan", { waitUntil: "networkidle0" });
await ready();
const attrs = await page.evaluate(() => ({
  cam: document.querySelector("#hf-camera").getAttribute("capture") + "/" + document.querySelector("#hf-camera").accept,
  gal: document.querySelector("#hf-gallery").accept + "/" + document.querySelector("#hf-gallery").multiple,
}));
check(attrs.cam === "environment/image/*" && attrs.gal === "image/*/true", "camera and gallery inputs", JSON.stringify(attrs));
check(await page.$eval('[data-action="hf-read"]', (b) => b.disabled), "Read is disabled until there is a photo");
await shot("v11-scan-empty-360.png");
await giveFile("#hf-camera", "FRONT");
await page.waitForSelector(".hf-slot.is-filled");
check((await page.$$(".hf-slot.is-filled")).length === 1, "photo 1 added");
check(/Photo 2/.test(await page.$eval(".hf-slot.is-active", (e) => e.textContent)), "photo 2 slot is next");
await giveFile("#hf-gallery", "BACK");
await page.waitForFunction(() => document.querySelectorAll(".hf-slot.is-filled").length === 2);
check(await page.evaluate(() => !document.querySelector('[data-action="hf-read"]').disabled), "Read is enabled");
await shot("v11-scan-photos-360.png");

await page.click('[data-action="hf-read"]');
await page.waitForFunction(() => document.querySelector("#hf-status"), { timeout: 5000 }).catch(() => {});
await shot("v11-scan-progress-360.png");
await page.waitForFunction(() => location.hash.startsWith("#/edit/new"));
await new Promise((r) => setTimeout(r, 300));
check(/Review the scan/.test(await text("h1")), "review screen opens");
check((await page.$eval("#ed-title", (i) => i.value)) === "Cajun Chicken Pasta with Peppers & Spinach", "title is editable and filled");
check(await page.$("details.hf-raw") !== null && !(await page.$eval("details.hf-raw", (d) => d.open)), "raw OCR text is in a collapsed block");
check(await page.$('[data-action="hf-rescan"]') !== null, "Rescan button");
check((await page.$$eval('[data-action="hf-people"]', (b) => b.map((x) => x.dataset.people))).join() === "2,3,4", "2/3/4 picker shown");
const thumbBytes = await page.$eval(".hf-review .recipe-thumb", (img) => Math.round((img.src.length - img.src.indexOf(",") - 1) * 0.75));
check(thumbBytes > 1000 && thumbBytes <= 80 * 1024, "thumbnail kept under 80 KB", String(thumbBytes));
const thumbW = await page.$eval(".hf-review .recipe-thumb", (img) => img.naturalWidth);
check(thumbW <= 600, "thumbnail is at most 600 px wide", String(thumbW));
const qty2 = await page.$$eval("#ed-ings .ing-row", (rows) => rows.slice(0, 2).map((r) => r.querySelector("input")?.value));
await shot("v11-review-top-360.png");
await page.evaluate(() => document.querySelector("details.hf-raw").scrollIntoView());
await page.$eval("details.hf-raw summary", (s) => s.click());
await shot("v11-review-raw-360.png");
await page.$eval("details.hf-raw summary", (s) => s.click());

await page.click('[data-action="hf-people"][data-people="4"]');
await new Promise((r) => setTimeout(r, 300));
const afterPick = await page.evaluate(() => ({ servings: document.querySelector("#ed-servings")?.value, first: window.__recipesTest.state.draft.ingredients[0] }));
check(afterPick.servings === "4", "picking 4 people sets servings to 4", JSON.stringify(afterPick.servings));
check(afterPick.first.quantity === 480, "picking 4 people switches quantities (480 g)", JSON.stringify(afterPick.first));
await page.click('[data-action="hf-people"][data-people="2"]');
await new Promise((r) => setTimeout(r, 200));
await page.$eval("#ed-title", (i) => { i.value = "Cajun chicken pasta (scanned)"; i.dispatchEvent(new Event("input", { bubbles: true })); });
await page.click('[data-action="save-recipe"]');
await page.waitForFunction(() => !location.hash.startsWith("#/edit"));
await new Promise((r) => setTimeout(r, 400));
const saved = await page.evaluate(async () => {
  await window.__recipesTest.refresh();
  const r = window.__recipesTest.state.recipes.find((x) => x.title === "Cajun chicken pasta (scanned)");
  return r && { kind: r.kind, tags: r.tags, kit: r.kitNeeded, cook: r.cookTime, servings: r.servings, imageBytes: Math.round((r.image.length - r.image.indexOf(",") - 1) * 0.75), steps: (r.method.match(/^\d\./gm) || []).length, id: r.id, ings: r.ingredients.length, first: r.ingredients[0] };
});
check(saved && saved.kind === "hellofresh" && saved.tags.includes("hello fresh"), "saved as kind=hellofresh with tag 'hello fresh'", JSON.stringify(saved));
check(saved && saved.kit === "large frying pan, saucepan, garlic press, colander" && saved.cook === "30 min" && saved.servings === 2 && saved.first.quantity === 240, "kit, cooking time, servings and 2-person quantities saved");
check(saved && saved.steps === 6 && saved.imageBytes <= 80 * 1024, "six steps and an 80 KB-or-less image saved", JSON.stringify(saved && { s: saved.steps, b: saved.imageBytes }));
check((await hash()).startsWith("#/recipe/" + saved.id), "after saving, the recipe page opens", await hash());
await new Promise((r) => setTimeout(r, 300));
const mealList = await page.evaluate(async () => { location.hash = "#/recipes?kind=meal"; await new Promise((r) => setTimeout(r, 400)); return [...document.querySelectorAll(".recipe-card, .card")].some((c) => /scanned/.test(c.textContent)); });
check(mealList === false, "scanned card is kept out of Meals");
await page.evaluate(() => { location.hash = "#/recipes?kind=hellofresh"; });
await new Promise((r) => setTimeout(r, 500));
check(await page.$(".recipe-thumb") !== null, "card shows the thumbnail");
check(/Serves 2/.test(await page.evaluate(() => document.body.innerText)) && /30 min/.test(await page.evaluate(() => document.body.innerText)), "card shows servings and cooking time");
await shot("v11-hellofresh-list-360.png");
await page.evaluate((id) => { location.hash = "#/recipe/" + id; }, saved.id);
await new Promise((r) => setTimeout(r, 500));
check(await page.$(".recipe-photo") !== null, "recipe page shows the card photo");
check(/Bust out/i.test(await page.evaluate(() => document.body.innerText)), "recipe page shows Bust out");
await shot("v11-recipe-page-360.png");
await page.evaluate(() => window.scrollTo(0, 700));
await shot("v11-recipe-page-lower-360.png");

console.log("Offline messaging");
await page.evaluate(() => window.__recipesTest.setOcr(null));
await page.goto(base + "#/hellofresh/scan", { waitUntil: "networkidle0" });
await ready();
await page.setOfflineMode(true);
await page.evaluate(() => window.dispatchEvent(new Event("offline")));
await page.evaluate(() => { Object.defineProperty(navigator, "onLine", { get: () => false, configurable: true }); window.dispatchEvent(new Event("offline")); });
await page.evaluate(() => location.reload());
await page.waitForFunction(() => window.__recipesTest && window.__recipesTest.state.ready).catch(() => {});
await new Promise((r) => setTimeout(r, 600));
const offlineText = await page.evaluate(() => document.body.innerText);
await shot("v11-scan-offline-360.png");
await page.setOfflineMode(false);
check(/internet connection the first time|already saved on this phone/.test(offlineText), "offline: explains the first-time connection need", offlineText.slice(0, 200));

check(errors.length === 0, "no page errors", errors.join(" | "));
console.log(`\n${passed} passed, ${failed} failed`);
await chrome.close();
if (failed) process.exit(1);
