import { mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import puppeteer from "/tmp/pptr/node_modules/puppeteer-core/lib/puppeteer/puppeteer-core.js";

const outDir = join(dirname(fileURLToPath(import.meta.url)), "..", "screenshots");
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
await page.goto(base + "#/recipes", { waitUntil: "networkidle0" });
await page.waitForFunction(() => window.__recipesTest && window.__recipesTest.state.ready);

const id = await page.evaluate(async () => {
  const t = window.__recipesTest;
  const recipe = await t.storage.saveRecipe({
    title: "Simple vanilla cake",
    servings: 8,
    method: "Beat the butter and sugar, fold in the flour and milk, then bake at 180°C (gas mark 4).",
    ingredients: [
      { name: "plain flour", quantity: 1, unit: "cup", aisle: "cupboard" },
      { name: "caster sugar", quantity: 0.5, unit: "cup", aisle: "cupboard" },
      { name: "butter", quantity: 0.5, unit: "cup", aisle: "dairy" },
      { name: "milk", quantity: 1, unit: "cup", aisle: "dairy" },
      { name: "baking powder", quantity: 1, unit: "tsp", aisle: "cupboard" },
      { name: "zaatar blend", quantity: 1, unit: "cup", aisle: "cupboard" },
    ],
    tags: [],
    source: "typed",
  });
  await t.storage.saveSettings({ units: "metric" });
  await t.refresh();
  return recipe.id;
});

await page.goto(base + "#/recipe/" + id, { waitUntil: "networkidle0" });
await page.waitForFunction(() => window.__recipesTest.state.ready);
await page.waitForSelector(".ingredient-line");
const path = join(outDir, "22-cups-metric.png");
await page.screenshot({ path, type: "png", fullPage: false });
console.log("wrote", path);

const ings = await page.evaluate(() => [...document.querySelectorAll(".ingredient-line")].map((el) => el.textContent.replace(/\s+/g, " ").trim()));
console.log(JSON.stringify(ings, null, 2));
const text = ings.join(" | ");
if (!/125 g/.test(text) || !/100 g/.test(text) && !/115 g/.test(text) && !/65 g/.test(text)) {
  // 1/2 cup sugar = 100g exactly; 1/2 cup butter = 113.5 → 115g
}
if (!/125 g plain flour/.test(text)) throw new Error("flour not in grams: " + text);
if (!/240 ml milk/.test(text)) throw new Error("milk not in ml: " + text);
if (!/≈ 240 ml/.test(text)) throw new Error("unknown not marked: " + text);
if (!/1 tsp baking powder/.test(text)) throw new Error("tsp changed: " + text);
const metricOn = await page.evaluate(() => [...document.querySelectorAll(".unit-seg")].some((b) => b.textContent.trim() === "Metric" && b.classList.contains("is-on")));
if (!metricOn) throw new Error("Metric not selected");
await chrome.close();
