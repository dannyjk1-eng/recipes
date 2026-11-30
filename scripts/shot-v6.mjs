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

await page.goto(base + "#/recipes", { waitUntil: "networkidle0" });
await page.waitForFunction(() => window.__recipesTest && window.__recipesTest.state && window.__recipesTest.state.ready);

const ids = await page.evaluate(async () => {
  const t = window.__recipesTest;
  const existing = await t.storage.listRecipes();
  for (const r of existing) await t.storage.deleteRecipe(r.id);
  const mix = await t.storage.saveRecipe({
    title: "Madras spice mix",
    kind: "base",
    subtype: "spice-mix",
    yieldText: "1 jar",
    storageNote: "Keeps 3 months in a jar.",
    servings: 1,
    method: "Toast the seeds in a dry pan until fragrant, then grind and store in a jar.",
    ingredients: [
      { name: "coriander seeds", quantity: 2, unit: "tbsp", aisle: "cupboard" },
      { name: "cumin seeds", quantity: 1, unit: "tbsp", aisle: "cupboard" },
    ],
    tags: [],
  });
  const meal = await t.storage.saveRecipe({
    title: "Gochujang chicken",
    servings: 2,
    method: "Bake at 350°F (gas mark 4) for 20 minutes. Roll to 2.5 cm thick, then brown in a thin film of oil.",
    ingredients: [
      { name: "gochujang", quantity: 2, unit: "tbsp", aisle: "cupboard" },
      { name: "skinless chicken thighs", quantity: 400, unit: "g", aisle: "meat" },
      { name: "soy sauce", quantity: 30, unit: "ml", aisle: "cupboard" },
      { name: "Madras spice mix", quantity: 1, unit: "tbsp", aisle: "cupboard" },
    ],
    tags: ["one pot"],
    source: "link",
    sourceUrl: "https://aforkandapencil.com/recipe/gochujang-chicken",
    componentIds: [mix.id],
    comments: [{
      text: "Used a little less sugar next time — still plenty of flavour.",
      author: "Danny",
      createdAt: "2026-11-30T20:00:00.000Z",
    }],
  });
  await t.storage.saveSettings({ units: "imperial" });
  await t.refresh();
  return { mixId: mix.id, mealId: meal.id };
});

async function shot(name, hash, readyFn) {
  await page.goto(base + hash, { waitUntil: "networkidle0" });
  await page.waitForFunction(() => window.__recipesTest.state.ready);
  if (readyFn) await readyFn();
  const path = join(outDir, name);
  await page.screenshot({ path, type: "png", fullPage: false });
  console.log("wrote", path);
}

await shot("20-recipes-bases.png", "#/recipes?kind=base", async () => {
  await page.waitForSelector(".kind-toggle");
  const txt = await page.evaluate(() => document.querySelector("h1")?.textContent);
  if (!/Stock/i.test(txt || "")) throw new Error("bases heading missing: " + txt);
});

await shot("21-recipe-uses.png", "#/recipe/" + ids.mealId, async () => {
  await page.waitForSelector(".uses-line");
  await page.waitForSelector("#base-box");
});

await page.goto(base + "#/recipe/" + ids.mealId, { waitUntil: "networkidle0" });
await page.waitForFunction(() => window.__recipesTest.state.ready);
await page.waitForSelector(".export-toolbar");
await page.evaluate(() => document.querySelector(".export-toolbar")?.scrollIntoView({ block: "center" }));
await page.screenshot({ path: join(outDir, "17-recipe-export.png"), type: "png", fullPage: false });
console.log("wrote", join(outDir, "17-recipe-export.png"));

await page.evaluate(() => document.querySelector("#notes")?.scrollIntoView({ block: "start" }));
await page.screenshot({ path: join(outDir, "19-recipe-notes.png"), type: "png", fullPage: false });
console.log("wrote", join(outDir, "19-recipe-notes.png"));

// Print preview
await page.evaluate((mealId) => {
  const recipe = window.__recipesTest.state.recipes.find((r) => r.id === mealId);
  const html = window.__recipesTest.renderPrintHtml(recipe, { system: "imperial", includeNotes: true });
  const root = document.getElementById("print-root");
  root.innerHTML = html;
  root.hidden = false;
}, ids.mealId);
await page.emulateMediaType("print");
await page.screenshot({ path: join(outDir, "18-print-preview.png"), type: "png", fullPage: true });
console.log("wrote", join(outDir, "18-print-preview.png"));
await page.emulateMediaType("screen");

const checks = await page.evaluate(() => {
  const method = document.querySelector(".method")?.textContent || "";
  return {
    method,
    uses: document.querySelector(".uses-line")?.textContent || "",
    exportBtns: [...document.querySelectorAll(".export-toolbar .btn")].map((b) => b.textContent.trim()),
    notes: document.querySelector(".note-text")?.textContent || "",
    also: document.querySelector("#base-box")?.textContent || "",
    printHasC: /180/.test(document.getElementById("print-root")?.textContent || ""),
  };
});
console.log(JSON.stringify(checks, null, 2));
if (!/180/.test(checks.method) || /°F/.test(checks.method)) throw new Error("method not in C: " + checks.method);
if (!/Madras/.test(checks.uses) || !/Also add ingredients/.test(checks.also)) throw new Error("uses/also missing");
if (!checks.exportBtns.some((t) => /Print/.test(t)) || !checks.exportBtns.some((t) => /Word/.test(t))) {
  throw new Error("export buttons missing");
}

await chrome.close();
