import { writeFileSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import puppeteer from "/tmp/pptr/node_modules/puppeteer-core/lib/puppeteer/puppeteer-core.js";

const __dirname = dirname(fileURLToPath(import.meta.url));
const root = join(__dirname, "..");
const outDir = join(root, "screenshots");
mkdirSync(outDir, { recursive: true });
const base = process.env.APP_URL || "http://127.0.0.1:4173/";
const bbc = "https://www.bbcgoodfood.com/recipes/chilli-con-carne-recipe";

const chrome = await puppeteer.launch({
  executablePath: "/usr/bin/google-chrome",
  headless: true,
  args: ["--no-sandbox", "--disable-gpu", "--disable-dev-shm-usage"],
});

function assert(cond, name, detail) {
  if (!cond) throw new Error("E2E FAIL: " + name + (detail ? " — " + detail : ""));
  console.log("  ok  " + name);
}

const page = await chrome.newPage();
page.setDefaultTimeout(60000);
await page.setViewport({ width: 360, height: 800, deviceScaleFactor: 2 });

async function ready() {
  await page.waitForFunction(() => window.__recipesTest && window.__recipesTest.state && window.__recipesTest.state.ready);
}

// --- 1. Paste a BBC Good Food link and import ---
console.log("1. URL import via proxy");
await page.goto(base + "#/import", { waitUntil: "networkidle0" });
await ready();
await page.waitForSelector("#recipe-url");
await page.screenshot({ path: join(outDir, "10-import-link.png") });
await page.click("#recipe-url");
await page.type("#recipe-url", bbc, { delay: 5 });
await page.click('[data-action="import-url"]');
await page.waitForFunction(() => {
  const t = window.__recipesTest;
  return t.state.draft && /chilli/i.test(t.state.draft.title || "");
}, { timeout: 25000 });
const imported = await page.evaluate(() => {
  const d = window.__recipesTest.state.draft;
  return { title: d.title, ings: (d.ingredients || []).length, servings: d.servings, hash: location.hash };
});
assert(/chilli/i.test(imported.title), "imported chilli title", imported.title);
assert(imported.ings >= 8, "imported ingredients", String(imported.ings));
assert(locationHashIncludesEdit(imported.hash), "opened review/edit screen", imported.hash);
assert(await page.$("select[data-ing-field='unit-choice']"), "unit dropdown is on the review screen");
await page.screenshot({ path: join(outDir, "11-import-review.png") });
console.log("    ", imported);

function locationHashIncludesEdit(hash) {
  return /#\/edit/.test(hash);
}

// Save it
const before = await page.evaluate(() => window.__recipesTest.state.recipes.length);
await page.click('[data-action="save-recipe"]');
await page.waitForFunction((n) => window.__recipesTest.state.recipes.length > n, {}, before);
const saved = await page.evaluate(() => {
  const r = window.__recipesTest.state.recipes.find((x) => /chilli/i.test(x.title));
  return r && { id: r.id, title: r.title, ings: r.ingredients.length };
});
assert(saved && saved.ings >= 8, "saved imported recipe", JSON.stringify(saved));

// --- 2. Bundle link opens draft and saves ---
console.log("2. Bundle share link");
const bundle = await page.evaluate(() => {
  const payload = {
    title: "Bundle test stew",
    servings: 3,
    method: "Simmer gently.",
    ingredients: [
      { name: "beef mince", quantity: 400, unit: "g", aisle: "meat" },
      { name: "onion", quantity: 1, unit: "", aisle: "fruit and veg" },
    ],
    tags: ["one pot"],
  };
  return btoa(unescape(encodeURIComponent(JSON.stringify(payload))))
    .replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
});
await page.goto(base + "#/add?bundle=" + bundle, { waitUntil: "networkidle0" });
await ready();
await page.waitForFunction(() => window.__recipesTest.state.draft && window.__recipesTest.state.draft.title === "Bundle test stew");
const draft = await page.evaluate(() => {
  const d = window.__recipesTest.state.draft;
  return { title: d.title, servings: d.servings, ings: d.ingredients.map((i) => i.name), hash: location.hash };
});
assert(draft.title === "Bundle test stew", "bundle draft title");
assert(draft.servings === 3 && draft.ings.includes("beef mince"), "bundle draft contents", JSON.stringify(draft));
assert(/#\/edit/.test(draft.hash), "bundle opened the edit/review screen", draft.hash);
const before2 = await page.evaluate(() => window.__recipesTest.state.recipes.length);
await page.click('[data-action="save-recipe"]');
await page.waitForFunction((n) => window.__recipesTest.state.recipes.length > n, {}, before2);
const stew = await page.evaluate(() => window.__recipesTest.state.recipes.find((r) => r.title === "Bundle test stew"));
assert(Boolean(stew && stew.id), "bundle recipe saved", JSON.stringify(stew && { id: stew.id, ings: stew.ingredients.length }));

// --- 3. Screenshot a recipe page and OCR it ---
console.log("3. On-device OCR");
const shotPage = await chrome.newPage();
await shotPage.setViewport({ width: 700, height: 900, deviceScaleFactor: 2 });
await shotPage.goto(base + "fixtures/sample-recipe.html", { waitUntil: "networkidle0" });
const shotPath = join(outDir, "12-ocr-source.png");
await shotPage.screenshot({ path: shotPath, type: "png", fullPage: true });
await shotPage.close();

// Push the screenshot into the app as a file and run scanAndReview
const ocrResult = await page.evaluate(async (shotB64) => {
  const bytes = Uint8Array.from(atob(shotB64), (c) => c.charCodeAt(0));
  const blob = new Blob([bytes], { type: "image/png" });
  try {
    await window.__recipesTest.scanAndReview(blob);
    const d = window.__recipesTest.state.draft;
    return { ok: true, title: d && d.title, ings: (d && d.ingredients || []).map((i) => i.name), method: d && d.method, flash: window.__recipesTest.state.flash };
  } catch (err) {
    return { ok: false, error: String(err.message || err) };
  }
}, (await import("node:fs")).readFileSync(shotPath).toString("base64"));

console.log("    ocr result", ocrResult);
assert(ocrResult.ok, "OCR ran", ocrResult.error);
const blob = JSON.stringify(ocrResult).toLowerCase();
assert(/tomato|onion|soup|stock|simmer/.test(blob), "OCR recovered recipe words", blob.slice(0, 400));
await page.screenshot({ path: join(outDir, "13-ocr-review.png") });

await chrome.close();
console.log("E2E passed");
