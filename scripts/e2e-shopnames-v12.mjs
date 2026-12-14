/**
 * Browser flow test + 360px screenshots for v12 shopping names.
 * Run: node scripts/e2e-shopnames-v12.mjs   (needs the app served on :4173 and puppeteer-core in /tmp/pptr)
 */
import { mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import puppeteer from "/tmp/pptr/node_modules/puppeteer-core/lib/puppeteer/puppeteer-core.js";

const here = dirname(fileURLToPath(import.meta.url));
const outDir = join(here, "..", "screenshots");
mkdirSync(outDir, { recursive: true });
const base = process.env.APP_URL || "http://127.0.0.1:4173/";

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
  userDataDir: "/tmp/recipe-v12-profile-" + Date.now(),
});
const page = await chrome.newPage();
await page.setViewport({ width: 360, height: 800, deviceScaleFactor: 2 });
page.setDefaultTimeout(20000);
const errors = [];
page.on("pageerror", (e) => errors.push(String(e)));
page.on("console", (m) => { if (m.type() === "error" && !/Failed to load resource/.test(m.text())) errors.push(m.text()); });
const ready = () => page.waitForFunction(() => window.__recipesTest && window.__recipesTest.state.ready);
const shot = async (name) => { await new Promise((r) => setTimeout(r, 350)); await page.screenshot({ path: join(outDir, name) }); };
const goHash = async (h) => { await page.evaluate((x) => { location.hash = x; }, h); await new Promise((r) => setTimeout(r, 400)); };
const listText = () => page.evaluate(() => document.querySelector("main")?.innerText || document.body.innerText);
const rows = () => page.evaluate(() => [...document.querySelectorAll(".item")].map((el) => ({
  name: el.querySelector(".item-name")?.textContent.trim(),
  qty: el.querySelector(".item-qty")?.textContent.trim(),
  origin: el.querySelector(".item-origin")?.textContent.trim() || "",
  source: el.querySelector(".item-source")?.textContent.trim() || "",
  aisle: el.querySelector("select.item-aisle")?.value || "",
})));

await page.goto(base + "#/list", { waitUntil: "networkidle0" });
await ready();

// Seed: an old-style list item (as v11 left it) and two recipes.
const ids = await page.evaluate(async () => {
  const st = window.__recipesTest.storage;
  await st.addItemsToList([{ name: "Onion cut into quarters", quantity: 1, unit: "", aisle: "fruit and veg" }], "Old list recipe");
  const pork = await st.saveRecipe({
    title: "Instant Pot Roast Pork Recipe", servings: 4, kind: "meal", method: "Cook.",
    ingredients: [
      { name: "Onion cut into quarters", quantity: 1, unit: "", aisle: "fruit and veg" },
      { name: "Boneless pork shoulder or pork butt roast", quantity: 905, unit: "g", aisle: "meat" },
      { name: "Unsalted chicken broth or water", quantity: 240, unit: "ml", aisle: "meat" },
      { name: "Water", quantity: 100, unit: "ml", aisle: "other" },
      { name: "Garlic cloves", quantity: 4, unit: "", aisle: "fruit and veg" },
    ],
  });
  const soup = await st.saveRecipe({
    title: "Onion soup", servings: 4, kind: "meal", method: "Cook.",
    ingredients: [{ name: "onion, diced", quantity: 1, unit: "", aisle: "fruit and veg" }],
  });
  await window.__recipesTest.refresh();
  return { pork: pork.id, soup: soup.id };
});

await goHash("#/list");
await shot("v12-list-before-360.png");
let r = await rows();
check(r.some((x) => x.name === "Onion cut into quarters"), "existing v11 list item is shown unchanged", JSON.stringify(r));

// Add the pork recipe.
await goHash("#/recipe/" + ids.pork);
await page.click('[data-action="add-to-list"]');
await new Promise((res) => setTimeout(res, 600));
await goHash("#/list");
r = await rows();
const find = (n) => r.find((x) => x.name === n);
check(Boolean(find("Onion")), "recipe onion added as 'Onion'", JSON.stringify(r.map((x) => x.name)));
check(Boolean(find("Pork shoulder joint")) && find("Pork shoulder joint").qty === "905 g", "pork added as 'Pork shoulder joint' 905 g", JSON.stringify(r));
check(Boolean(find("Chicken stock")) && find("Chicken stock").aisle === "cupboard", "broth added as 'Chicken stock' in cupboard", JSON.stringify(r));
check(!r.some((x) => /^water$/i.test(x.name)), "plain water left off the list");
check(Boolean(find("Garlic")) && find("Garlic").qty === "1 bulb", "4 garlic cloves shown as Garlic 1 bulb", JSON.stringify(r));
check(find("Onion") && /For: Instant Pot Roast Pork Recipe – onion cut into quarters/.test(find("Onion").origin), "small print shows source and original wording", find("Onion")?.origin);
check(r.some((x) => x.name === "Onion cut into quarters"), "old item still unchanged after adding");
check((await page.evaluate(() => document.documentElement.scrollWidth)) <= 360, "no horizontal scroll at 360px");
await shot("v12-list-after-360.png");

// Recipe itself unchanged.
const recipeNames = await page.evaluate(async (id) => (await window.__recipesTest.storage.getRecipe(id)).ingredients.map((i) => i.name), ids.pork);
check(recipeNames.includes("Onion cut into quarters") && recipeNames.includes("Water"), "recipe ingredients unchanged", recipeNames.join("|"));

// Second recipe: onion, diced merges with Onion.
await goHash("#/recipe/" + ids.soup);
await page.click('[data-action="add-to-list"]');
await new Promise((res) => setTimeout(res, 600));
await goHash("#/list");
r = await rows();
const onions = r.filter((x) => x.name === "Onion");
check(onions.length === 1 && onions[0].qty === "2", "'onion, diced' merges with Onion to 2", JSON.stringify(r));
await shot("v12-list-merged-360.png");

// Rename by tapping the item name: three prompts.
const prompts = ["Brown onions", null, null]; // null keeps the amount and unit already shown
const onDialog = async (d) => { const v = prompts.length ? prompts.shift() : ""; await d.accept(v == null ? d.defaultValue() : v); };
page.on("dialog", onDialog);
await page.evaluate(() => {
  const btn = [...document.querySelectorAll('[data-action="edit-item"]')].find((b) => b.textContent.trim() === "Onion");
  btn.click();
});
await new Promise((res) => setTimeout(res, 700));
page.off("dialog", onDialog);
r = await rows();
check(r.some((x) => x.name === "Brown onions"), "renamed item shows the new name", JSON.stringify(r.map((x) => x.name)));
const aliases = await page.evaluate(() => window.__recipesTest.storage.getShopAliases());
check(aliases.onion === "Brown onions", "alias saved from the rename", JSON.stringify(aliases));

// Add the soup again: alias reused.
await goHash("#/recipe/" + ids.soup);
await page.click('[data-action="add-to-list"]');
await new Promise((res) => setTimeout(res, 600));
await goHash("#/list");
r = await rows();
const brown = r.find((x) => x.name === "Brown onions");
check(Boolean(brown) && brown.qty === "3" && !r.some((x) => x.name === "Onion"), "alias reused on the next add and merges", JSON.stringify(r.map((x) => [x.name, x.qty])));
await shot("v12-list-renamed-360.png");

// Shopping names screen under More.
await goHash("#/more");
check(await page.evaluate(() => Boolean(document.querySelector('a[href="#/shop-names"]'))), "More links to Shopping names");
check(await page.evaluate(() => document.querySelector("#skip-water-ice")?.checked === true), "water/ice setting defaults to skip");
await shot("v12-more-360.png");
await goHash("#/shop-names");
check(/Brown onions/.test(await listText()) && /Instead of: Onion/.test(await listText()), "Shopping names screen lists the alias");
await shot("v12-shop-names-360.png");
await page.click('[data-action="delete-shop-alias"]');
await new Promise((res) => setTimeout(res, 500));
check(Object.keys(await page.evaluate(() => window.__recipesTest.storage.getShopAliases())).length === 0, "alias can be deleted");

// Turn off the water skip.
await goHash("#/more");
await page.click("#skip-water-ice");
await new Promise((res) => setTimeout(res, 400));
await goHash("#/recipe/" + ids.pork);
await page.click('[data-action="add-to-list"]');
await new Promise((res) => setTimeout(res, 600));
await goHash("#/list");
r = await rows();
check(r.some((x) => /^water$/i.test(x.name)), "water is added when the setting is off", JSON.stringify(r.map((x) => x.name)));

check(errors.length === 0, "no page errors", errors.join(" | "));
await chrome.close();
console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
