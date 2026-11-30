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

const recipeId = await page.evaluate(async () => {
  const t = window.__recipesTest;
  const current = await t.storage.getActiveList();
  for (const item of current.items) await t.storage.deleteListItem(item.id);
  const recipe = await t.storage.saveRecipe({
    title: "Gochujang chicken",
    servings: 2,
    method: "Bake at 180°C (gas mark 4) for 20 minutes. Roll to 2.5 cm thick, then brown in a thin film of oil.",
    ingredients: [
      { name: "gochujang", quantity: 2, unit: "tbsp", aisle: "cupboard" },
      { name: "skinless chicken thighs", quantity: 400, unit: "g", aisle: "meat" },
      { name: "soy sauce", quantity: 30, unit: "ml", aisle: "cupboard" },
      { name: "caster sugar", quantity: 1, unit: "tsp", aisle: "cupboard" },
    ],
    tags: ["one pot"],
    source: "link",
    sourceUrl: "https://aforkandapencil.com/recipe/gochujang-chicken",
  });
  await t.storage.addItemsToList([
    { name: "skinless chicken thighs", quantity: 400, unit: "g", aisle: "meat" },
    { name: "gochujang", quantity: 2, unit: "tbsp", aisle: "cupboard" },
    { name: "soy sauce", quantity: 30, unit: "ml", aisle: "cupboard" },
    { name: "bin bags", quantity: null, unit: "", aisle: "household" },
  ], "Gochujang chicken");
  await t.storage.saveSettings({ units: "imperial" });
  await t.refresh();
  return recipe.id;
});

await page.goto(base + "#/list", { waitUntil: "networkidle0" });
await page.waitForFunction(() => window.__recipesTest.state.ready);
await page.waitForSelector(".unit-toggle");
const listPath = join(outDir, "15-list-units.png");
await page.screenshot({ path: listPath, type: "png", fullPage: false });
console.log("wrote", listPath);

await page.goto(base + "#/recipe/" + recipeId, { waitUntil: "networkidle0" });
await page.waitForFunction(() => window.__recipesTest.state.ready);
await page.waitForSelector(".unit-toggle");
await page.waitForSelector(".method");
const recipePath = join(outDir, "16-recipe-units.png");
await page.screenshot({ path: recipePath, type: "png", fullPage: false });
console.log("wrote", recipePath);

const ui = await page.evaluate(() => {
  const toggle = document.querySelector(".unit-toggle");
  const on = [...document.querySelectorAll(".unit-seg")].map((b) => ({
    text: b.textContent.trim(),
    on: b.classList.contains("is-on"),
    w: Math.round(b.getBoundingClientRect().width),
    h: Math.round(b.getBoundingClientRect().height),
  }));
  return {
    hasToggle: Boolean(toggle),
    on,
    method: document.querySelector(".method")?.textContent || "",
    ings: [...document.querySelectorAll(".ingredient-line")].map((el) => el.textContent.trim()),
  };
});
console.log(JSON.stringify(ui, null, 2));
if (!ui.hasToggle) throw new Error("toggle missing on recipe page");
if (!ui.on.some((b) => b.text === "Imperial" && b.on)) throw new Error("Imperial not selected");
if (ui.on.some((b) => b.h < 44)) throw new Error("toggle tap target under 44px");
if (!/356/.test(ui.method) || !/gas mark 4/.test(ui.method)) throw new Error("method not converted: " + ui.method);
if (!ui.ings.some((t) => /oz|lb/.test(t)) || !ui.ings.some((t) => /tbsp/.test(t))) {
  throw new Error("ingredient conversion unexpected: " + JSON.stringify(ui.ings));
}

await chrome.close();
