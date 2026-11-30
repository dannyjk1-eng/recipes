import { mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import puppeteer from "/tmp/pptr/node_modules/puppeteer-core/lib/puppeteer/puppeteer-core.js";

const __dirname = dirname(fileURLToPath(import.meta.url));
const outDir = join(__dirname, "..", "screenshots");
mkdirSync(outDir, { recursive: true });
const base = process.env.APP_URL || "http://127.0.0.1:4173/";

const chrome = await puppeteer.launch({
  executablePath: "/usr/bin/google-chrome",
  headless: true,
  args: ["--no-sandbox", "--disable-gpu", "--disable-dev-shm-usage", "--hide-scrollbars"],
});
const page = await chrome.newPage();
await page.setViewport({ width: 360, height: 800, deviceScaleFactor: 2 });
page.setDefaultTimeout(20000);

await page.goto(base + "#/list", { waitUntil: "networkidle0" });
await page.waitForFunction(() => window.__recipesTest && window.__recipesTest.state && window.__recipesTest.state.ready);

await page.evaluate(async () => {
  const t = window.__recipesTest;
  const current = await t.storage.getActiveList();
  for (const item of current.items) await t.storage.deleteListItem(item.id);
  await t.storage.addItemsToList([
    { name: "minced beef", quantity: 500, unit: "g", aisle: "meat" },
    { name: "onion", quantity: 1, unit: "", aisle: "fruit and veg" },
    { name: "chopped tomatoes", quantity: 400, unit: "g", aisle: "cupboard" },
  ], "Chilli con carne");
  await t.storage.addItemsToList([
    { name: "bin bags", quantity: null, unit: "", aisle: "household" },
    { name: "milk", quantity: 2, unit: "pint", aisle: "dairy" },
  ], "");
  await t.refresh();
});

await page.waitForSelector(".item-remove");
await page.waitForSelector('[data-action="clear-all"]');

const path = join(outDir, "14-list-remove.png");
await page.screenshot({ path, type: "png", fullPage: false });
console.log("wrote", path);

// basic UI assertions for the shot
const ui = await page.evaluate(() => {
  const removes = [...document.querySelectorAll(".item-remove")];
  const sizes = removes.map((el) => {
    const r = el.getBoundingClientRect();
    return { w: Math.round(r.width), h: Math.round(r.height), label: el.getAttribute("aria-label") };
  });
  return {
    removeCount: removes.length,
    sizes,
    clearAll: Boolean(document.querySelector('[data-action="clear-all"]')),
    clearTicked: Boolean(document.querySelector('[data-action="clear-ticked"]')),
    clearAllText: document.querySelector('[data-action="clear-all"]')?.textContent.trim(),
  };
});
console.log(JSON.stringify(ui, null, 2));
if (!ui.clearAll || !ui.clearTicked) throw new Error("missing clear buttons");
if (ui.removeCount < 5) throw new Error("expected a remove button on each row");
if (ui.sizes.some((s) => s.w < 44 || s.h < 44)) throw new Error("remove tap target under 44px: " + JSON.stringify(ui.sizes));

await chrome.close();
