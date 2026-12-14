/**
 * Browser flow test + 360px screenshots for the v13 weaning foods search.
 * Run: node scripts/e2e-weaning-v13.mjs   (needs the app served on :4173 and puppeteer-core in /tmp/pptr)
 */
import { mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import puppeteer from "/tmp/pptr/node_modules/puppeteer-core/lib/puppeteer/puppeteer-core.js";

const here = dirname(fileURLToPath(import.meta.url));
const outDir = join(here, "..", "screenshots");
mkdirSync(outDir, { recursive: true });
const base = process.env.APP_URL || "http://127.0.0.1:4173/";
let passed = 0, failed = 0;
const check = (c, n, d) => { if (c) { passed++; console.log("  ok  " + n); } else { failed++; console.log("  FAIL  " + n + (d ? " — " + d : "")); } };

const chrome = await puppeteer.launch({ executablePath: "/usr/bin/google-chrome", headless: true, args: ["--no-sandbox", "--disable-gpu", "--disable-dev-shm-usage", "--hide-scrollbars"], userDataDir: "/tmp/recipe-v13-profile-" + Date.now() });
const page = await chrome.newPage();
await page.setViewport({ width: 360, height: 800, deviceScaleFactor: 2 });
page.setDefaultTimeout(20000);
const errors = [];
page.on("pageerror", (e) => errors.push(String(e)));
const shot = async (n) => { await new Promise((r) => setTimeout(r, 350)); await page.screenshot({ path: join(outDir, n) }); };
const go = async (h) => { await page.evaluate((x) => { location.hash = x; }, h); await new Promise((r) => setTimeout(r, 600)); };
const resultNames = () => page.evaluate(() => [...document.querySelectorAll("#weaning-food-results .weaning-food-card h2")].map((h) => h.childNodes[0].textContent.trim()));
const hash = () => page.evaluate(() => location.hash);

await page.goto(base + "#/weaning/foods", { waitUntil: "networkidle0" });
await page.waitForFunction(() => document.querySelector("#weaning-food-search"));
await new Promise((r) => setTimeout(r, 500));
check((await resultNames()).length === 50, "A–Z list shows all 50 foods", String((await resultNames()).length));
const letters = await page.evaluate(() => [...document.querySelectorAll(".weaning-letter")].map((e) => e.textContent));
check(letters.length > 10 && letters.join("") === letters.slice().sort().join(""), "A–Z letter headings in order", letters.join(""));
check(await page.evaluate(() => document.querySelectorAll(".weaning-groups .chip").length === 7), "All + 6 category chips");
check((await page.evaluate(() => document.documentElement.scrollWidth)) <= 360, "no horizontal scroll at 360px");
await shot("v13-foods-list-360.png");

// Type 'carrot'
await page.click("#weaning-food-search");
await page.type("#weaning-food-search", "carrot", { delay: 30 });
await new Promise((r) => setTimeout(r, 300));
let names = await resultNames();
check(names.length >= 1 && names.includes("Carrot"), "typing 'carrot' filters instantly", JSON.stringify(names));
check((await hash()).includes("q=carrot"), "query kept in the URL", await hash());
check(await page.evaluate(() => document.activeElement?.id === "weaning-food-search"), "search box keeps focus while typing");
await shot("v13-search-carrot-360.png");

// Open carrot, then Back.
await page.evaluate(() => [...document.querySelectorAll("#weaning-food-results .weaning-food-card")].find((a) => a.textContent.includes("Carrot")).click());
await new Promise((r) => setTimeout(r, 600));
const carrotText = (await page.evaluate(() => document.body.innerText)).replace(/prepare/i, "Prepare").replace(/cook/i, "Cook");
check(/prepare/i.test(carrotText) && /cook/i.test(carrotText) && /serve by stage/i.test(carrotText), "carrot page has Prepare / Cook / Serve");
check(/Around 6 months/.test(carrotText) && /7 to 9 months/.test(carrotText) && /10 to 12 months/.test(carrotText), "carrot page serves by stage");
check(/not medical advice/i.test(carrotText), "disclaimer kept on the food page");
await page.evaluate(() => window.scrollTo(0, 0));
await shot("v13-carrot-page-360.png");
await page.evaluate(() => { const el = document.querySelector('[data-section="serve"]'); el && el.scrollIntoView(); });
await shot("v13-carrot-serve-360.png");
await page.goBack();
await new Promise((r) => setTimeout(r, 600));
check((await hash()).includes("q=carrot") && (await page.evaluate(() => document.querySelector("#weaning-food-search")?.value)) === "carrot", "Back returns to the 'carrot' search results", await hash());

// Synonyms.
await go("#/weaning/foods?q=zucchini");
check((await resultNames()).includes("Courgette"), "zucchini finds Courgette");
await go("#/weaning/foods?q=ground%20beef");
check((await resultNames()).includes("Beef mince"), "ground beef finds Beef mince");

// Category chip.
await go("#/weaning/foods?group=meat-fish");
names = await resultNames();
check(names.length === 11 && names.includes("Lamb") && names.includes("Liver"), "Meat & fish chip lists meat and fish", JSON.stringify(names));
await shot("v13-meat-fish-list-360.png");

// Meat page.
await go("#/weaning/food/lamb");
const lambText = (await page.evaluate(() => document.body.innerText)).replace(/prepare/i, "Prepare").replace(/cook/i, "Cook");
check(/prepare/i.test(lambText) && /cook/i.test(lambText) && /serve by stage/i.test(lambText) && /no pink/i.test(lambText), "lamb page has sections and the no-pink doneness check");
await shot("v13-lamb-page-360.png");
await go("#/weaning/food/liver");
check(/once a week/.test(await page.evaluate(() => document.body.innerText)), "liver page shows the once-a-week limit");
await shot("v13-liver-page-360.png");

// Offline: reload with network disabled after the service worker has cached the app.
await page.goto(base + "#/weaning/foods", { waitUntil: "networkidle0" });
await new Promise((r) => setTimeout(r, 1500));
await page.setOfflineMode(true);
try {
  await page.reload({ waitUntil: "networkidle0" });
  await page.waitForFunction(() => document.querySelector("#weaning-food-search"), { timeout: 10000 });
  check((await resultNames()).length === 50, "foods list works offline");
} catch (e) {
  check(false, "foods list works offline", String(e));
}
await page.setOfflineMode(false);
check(errors.length === 0, "no page errors", errors.join(" | "));
await chrome.close();
console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
