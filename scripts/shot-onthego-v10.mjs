import { mkdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import puppeteer from "/tmp/pptr/node_modules/puppeteer-core/lib/puppeteer/puppeteer-core.js";

const outDir = join(dirname(fileURLToPath(import.meta.url)), "..", "screenshots");
mkdirSync(outDir, { recursive: true });
const base = process.env.APP_URL || "http://127.0.0.1:4173/";
const week1 = readFileSync("/workspace/van-lunches/week1.txt", "utf8");

const chrome = await puppeteer.launch({
  executablePath: "/usr/bin/google-chrome",
  headless: true,
  args: ["--no-sandbox", "--disable-gpu", "--disable-dev-shm-usage", "--hide-scrollbars"],
  userDataDir: "/tmp/recipe-v10-profile-" + Date.now(),
});
const page = await chrome.newPage();
await page.setViewport({ width: 360, height: 800, deviceScaleFactor: 2 });
page.setDefaultTimeout(20000);
const errors = [];
page.on("pageerror", (e) => errors.push(String(e)));
page.on("console", (m) => { if (m.type() === "error") errors.push(m.text()); });

async function ready() {
  await page.waitForFunction(() => window.__recipesTest && window.__recipesTest.state.ready);
}
async function shot(name) {
  await new Promise((r) => setTimeout(r, 250));
  await page.screenshot({ path: join(outDir, name) });
}

await page.goto(base + "#/recipes?kind=onthego", { waitUntil: "networkidle0" });
await ready();
await page.evaluate(async () => { await window.__recipesTest.refresh(); });
const seedInfo = await page.evaluate(() => {
  const t = window.__recipesTest;
  return t.state.recipes.filter((r) => r.kind === "onthego").map((r) => r.title);
});
await shot("v10-onthego-list-360.png");

// remember segment: go to list, then bottom Recipes tab
await page.evaluate(() => { location.hash = "#/list"; });
await new Promise((r) => setTimeout(r, 200));
await page.click('.tabbar [data-nav="recipes"]');
await new Promise((r) => setTimeout(r, 300));
const remembered = await page.evaluate(() => ({
  hash: location.hash,
  heading: document.querySelector(".topbar h1")?.textContent,
  segment: window.__recipesTest.state.settings?.recipes_segment,
}));

// detail
const riceId = await page.evaluate(() => window.__recipesTest.state.recipes.find((r) => r.id === "van-lunch-chicken-and-chorizo-rice")?.id);
await page.goto(base + "#/recipe/" + riceId, { waitUntil: "networkidle0" });
await ready();
await shot("v10-onthego-detail-360.png");

// edit form
await page.goto(base + "#/edit/" + riceId, { waitUntil: "networkidle0" });
await ready();
const editFields = await page.evaluate(() => ({
  kindOn: [...document.querySelectorAll('[data-action="set-kind"].is-on')].map((b) => b.textContent.trim()),
  pot: document.getElementById("ed-pot-size")?.value,
  pressure: document.getElementById("ed-pressure")?.value,
  kit: document.getElementById("ed-kit")?.value,
}));
await page.evaluate(() => document.getElementById("ed-kit")?.scrollIntoView({ block: "center" }));
await shot("v10-onthego-edit-360.png");

// batch paste with kit lines
const kitBatch = week1.replace(/^(Serves 1)$/m, "$1\nKit: spoon, tin opener");
await page.goto(base + "#/import", { waitUntil: "networkidle0" });
await ready();
await page.evaluate((text) => { document.getElementById("paste-text").value = text; }, kitBatch);
await page.click('[data-action="import-paste"]');
await page.waitForFunction(() => location.hash.includes("/import/batch"));
await new Promise((r) => setTimeout(r, 300));
const review = await page.evaluate(() => ({
  hash: location.hash,
  cards: document.querySelectorAll(".batch-card").length,
  titles: [...document.querySelectorAll("[data-batch-title]")].map((i) => i.value),
  onthego: document.getElementById("batch-onthego")?.checked,
  text: document.getElementById("app").innerText,
}));
await page.evaluate(() => window.scrollTo(0, 0));
await shot("v10-batch-review-360.png");

// untick last and save
await page.evaluate(() => {
  const boxes = [...document.querySelectorAll('[data-action="toggle-batch-include"]')];
  boxes[0].click();
});
await new Promise((r) => setTimeout(r, 200));
const beforeSave = await page.evaluate(() => window.__recipesTest.state.recipes.filter((r) => r.kind === "onthego").length);
await page.click('[data-action="save-batch"]');
await new Promise((r) => setTimeout(r, 500));
const afterSave = await page.evaluate(() => {
  const all = window.__recipesTest.state.recipes.filter((r) => r.kind === "onthego");
  return { count: all.length, hash: location.hash, kits: all.map((r) => r.title + ": " + (r.kitNeeded || "")), flash: document.querySelector(".banner")?.innerText };
});

// week's van lunches -> list
await page.goto(base + "#/recipes?kind=onthego", { waitUntil: "networkidle0" });
await ready();
await page.click('[data-action="add-van-lunches"]');
await new Promise((r) => setTimeout(r, 500));
const listInfo = await page.evaluate(() => ({
  hash: location.hash,
  items: window.__recipesTest.state.list.items.length,
  text: document.getElementById("app").innerText.slice(0, 600),
}));
await shot("v10-van-lunches-shopping-list-360.png");

// meals segment excludes onthego
await page.goto(base + "#/recipes?kind=meal", { waitUntil: "networkidle0" });
await ready();
await page.evaluate(async () => { await window.__recipesTest.refresh(); });
const meals = await page.evaluate(() => [...document.querySelectorAll(".recipe-card h2")].map((h) => h.textContent));
const overflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1);

console.log(JSON.stringify({ seedInfo, remembered, editFields, review: { ...review, text: review.text.slice(0, 900) }, beforeSave, afterSave, listInfo, meals, overflow, errors }, null, 2));
await chrome.close();
