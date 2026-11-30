import { writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import puppeteer from "/tmp/pptr/node_modules/puppeteer-core/lib/puppeteer/puppeteer-core.js";

const __dirname = dirname(fileURLToPath(import.meta.url));
const outDir = join(__dirname, "..", "screenshots");
const base = process.env.APP_URL || "http://127.0.0.1:4173/";
const liveUrl = "https://www.bbcgoodfood.com/recipes/chilli-con-carne-recipe";

const chrome = await puppeteer.launch({
  executablePath: "/usr/bin/google-chrome",
  headless: true,
  args: [
    "--no-sandbox",
    "--disable-gpu",
    "--disable-dev-shm-usage",
    "--hide-scrollbars",
  ],
});

const page = await chrome.newPage();
await page.setViewport({ width: 360, height: 800, deviceScaleFactor: 2 });
page.setDefaultTimeout(20000);

async function shot(name) {
  const path = join(outDir, name);
  await page.screenshot({ path, type: "png", fullPage: false });
  console.log("wrote", path);
}

async function ready() {
  await page.waitForFunction(() => window.__recipesTest && window.__recipesTest.state && window.__recipesTest.state.ready);
}

function mondayIso(d = new Date()) {
  const x = new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()));
  const day = x.getUTCDay() || 7;
  x.setUTCDate(x.getUTCDate() - day + 1);
  return x.toISOString().slice(0, 10);
}

console.log("fetching", liveUrl);
const res = await fetch(liveUrl, {
  headers: { "User-Agent": "Mozilla/5.0 (compatible; RecipesScreenshots/1.0)", Accept: "text/html" },
  redirect: "follow",
});
if (!res.ok) throw new Error("live fetch failed " + res.status);
const html = await res.text();
console.log("got html", html.length);

await page.goto(base, { waitUntil: "networkidle0" });
await ready();
await shot("01-list-empty.png");

const result = await page.evaluate(async (html, weekStart) => {
  const t = window.__recipesTest;
  const parsed = t.parseJsonLdFromHtml(html);
  if (!parsed) return { ok: false, error: "no JSON-LD" };
  const chilli = await t.storage.saveRecipe({
    title: parsed.title,
    servings: parsed.servings || 4,
    method: parsed.method || "",
    ingredients: parsed.ingredients,
    tags: Array.from(new Set([...(parsed.tags || []), "one pot", "batch cooking"])),
    source: "link",
    sourceUrl: parsed.sourceUrl || "https://www.bbcgoodfood.com/recipes/chilli-con-carne-recipe",
    description: parsed.description || "",
  });
  const soup = await t.storage.saveRecipe({
    title: "Red lentil soup",
    servings: 4,
    method: "Sweat the onion in oil. Add lentils, tomatoes and stock. Simmer for 25 minutes, then blend if you like.",
    ingredients: [
      { name: "onion", quantity: 1, unit: "", aisle: "fruit and veg" },
      { name: "red lentils", quantity: 200, unit: "g", aisle: "cupboard" },
      { name: "chopped tomatoes", quantity: 400, unit: "g", aisle: "cupboard" },
      { name: "vegetable stock", quantity: 800, unit: "ml", aisle: "cupboard" },
    ],
    tags: ["soups", "one pot", "batch cooking"],
    source: "typed",
  });
  await t.storage.savePantryItem({ name: "onion", quantity: 3, unit: "" });
  await t.storage.savePantryItem({ name: "olive oil", quantity: 250, unit: "ml" });
  await t.storage.savePantryItem({ name: "salt", quantity: 1, unit: "" });
  const items = (chilli.ingredients || []).map((ing) => ({ ...ing, sourceTitle: chilli.title }));
  await t.storage.addItemsToList(items, chilli.title);
  await t.storage.addItemsToList([{ name: "bin bags", quantity: 1, unit: "", aisle: "household", sourceTitle: "" }], "");
  await t.storage.setMeal(weekStart, "Monday", chilli.id, "");
  await t.storage.setMeal(weekStart, "Wednesday", soup.id, "");
  await t.refresh();
  return {
    ok: true,
    chilliId: chilli.id,
    soupId: soup.id,
    title: chilli.title,
    ings: (chilli.ingredients || []).length,
    list: (t.state.list?.items || []).length,
  };
}, html, mondayIso());

console.log("seed", result);
if (!result.ok) throw new Error(result.error || "seed failed");

await page.evaluate(() => { location.hash = "#/list"; });
await page.waitForFunction(() => location.hash.startsWith("#/list"));
await new Promise((r) => setTimeout(r, 250));
await shot("02-list.png");

await page.evaluate(() => { location.hash = "#/recipes"; });
await page.waitForFunction(() => location.hash === "#/recipes");
await new Promise((r) => setTimeout(r, 200));
await shot("03-recipes.png");

await page.evaluate((id) => { location.hash = "#/recipe/" + id; }, result.chilliId);
await page.waitForFunction((id) => location.hash === "#/recipe/" + id, {}, result.chilliId);
await new Promise((r) => setTimeout(r, 350)); // pantry defaults
await shot("04-recipe.png");

await page.evaluate(() => { location.hash = "#/add"; });
await page.waitForFunction(() => location.hash === "#/add");
await new Promise((r) => setTimeout(r, 150));
await shot("05-add.png");

await page.evaluate(() => { location.hash = "#/plan"; });
await page.waitForFunction(() => location.hash === "#/plan");
await page.waitForFunction(() => {
  const t = window.__recipesTest;
  return Array.isArray(t.state._meals) && t.state._meals.length >= 2;
});
await new Promise((r) => setTimeout(r, 150));
await shot("06-plan.png");

await page.evaluate(() => { location.hash = "#/pantry"; });
await page.waitForFunction(() => location.hash === "#/pantry");
await new Promise((r) => setTimeout(r, 150));
await shot("07-pantry.png");

await page.evaluate(() => { location.hash = "#/more"; });
await page.waitForFunction(() => location.hash === "#/more");
await page.waitForFunction(() => {
  const t = window.__recipesTest;
  return Array.isArray(t.state._aisles) && t.state._aisles.length > 0;
});
await new Promise((r) => setTimeout(r, 150));
await shot("08-more.png");

await page.evaluate(() => { location.hash = "#/import"; });
await page.waitForFunction(() => location.hash === "#/import");
await page.waitForFunction(() => {
  const el = document.getElementById("shared-status");
  return el && el.textContent && !/Checking/.test(el.textContent);
});
await shot("09-import.png");

await chrome.close();
console.log("done");
