/**
 * v15: Foods tab and Guide search. 360px screenshots.
 * Run: node scripts/e2e-weaning-v15.mjs   (app on :4173, puppeteer-core in /tmp/pptr)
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
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const chrome = await puppeteer.launch({ executablePath: "/usr/bin/google-chrome", headless: true, args: ["--no-sandbox", "--disable-gpu", "--disable-dev-shm-usage", "--hide-scrollbars"], userDataDir: "/tmp/recipe-v15-profile-" + Date.now() });
const page = await chrome.newPage();
await page.setViewport({ width: 360, height: 800, deviceScaleFactor: 2 });
page.setDefaultTimeout(20000);
const errors = [];
page.on("pageerror", (e) => errors.push(String(e)));
const go = async (h) => { await page.evaluate((x) => { location.hash = x; }, h); await sleep(800); };
const hash = () => page.evaluate(() => location.hash);
const tabs = () => page.evaluate(() => [...document.querySelectorAll(".weaning-subnav a")].map((a) => ({ label: a.textContent.trim(), href: a.getAttribute("href"), on: a.classList.contains("is-on") })));
const active = () => page.evaluate(() => document.activeElement?.id || "");
const names = () => page.evaluate(() => [...document.querySelectorAll("#weaning-food-results .weaning-food-card h2")].map((h) => h.childNodes[0].textContent.trim()));
const noScroll = async () => (await page.evaluate(() => document.documentElement.scrollWidth)) <= 360;

await page.goto(base + "#/weaning", { waitUntil: "networkidle0" });
await page.waitForFunction(() => document.querySelector("#weaning-guide-search"));
await sleep(500);
let t = await tabs();
check(t.map((x) => x.label).join("|") === "Guide|Foods|Recipes", "Guide shows three tabs: Guide | Foods | Recipes", JSON.stringify(t));
check(t[1]?.href === "#/weaning/foods" && t[0]?.on, "Foods tab links to #/weaning/foods; Guide is active");
const top = await page.evaluate(() => {
  const box = document.querySelector("#weaning-guide-search");
  const header = document.querySelector(".topbar");
  const tabsEl = document.querySelector(".weaning-subnav");
  return { ph: box.placeholder, y: box.getBoundingClientRect().top, afterTabs: box.getBoundingClientRect().top > tabsEl.getBoundingClientRect().bottom, headerBottom: header.getBoundingClientRect().bottom, count: document.querySelector(".weaning-foods-count")?.textContent.trim() };
});
check(top.ph === "Type a food, e.g. carrot" && top.afterTabs && top.y < 400, "search box is at the top of the Guide", JSON.stringify(top));
check(/Now 50 foods with prepare, cook and serve tips/.test(top.count || ""), "small line says 'Now 50 foods with prepare, cook and serve tips'", top.count);
check(await noScroll(), "Guide fits 360px without horizontal scroll");
await page.screenshot({ path: join(outDir, "v15-guide-top-360.png") });

// Type on the Guide: first letter moves to Foods, rest typed there.
await page.click("#weaning-guide-search");
await sleep(400);
check((await hash()).startsWith("#/weaning/foods") && (await active()) === "weaning-food-search", "tapping the Guide search opens the Foods list with focus in the search", await hash() + " " + await active());
await page.keyboard.type("carrot", { delay: 40 });
await sleep(400);
check((await hash()).includes("q=carrot"), "typed text is carried to #/weaning/foods?q=carrot", await hash());
check((await active()) === "weaning-food-search", "focus kept in the search while typing");
let n = await names();
check(n.includes("Carrot"), "Foods list filtered to carrot", JSON.stringify(n));
t = await tabs();
check(t.find((x) => x.label === "Foods")?.on && !t.find((x) => x.label === "Guide")?.on, "Foods tab is active on the foods list", JSON.stringify(t));
await page.evaluate(() => [...document.querySelectorAll("#weaning-food-results .weaning-food-card")].find((a) => a.textContent.includes("Carrot")).click());
await sleep(700);
t = await tabs();
check((await hash()).startsWith("#/weaning/food/") && t.find((x) => x.label === "Foods")?.on, "Foods tab is active on a food detail page", await hash());

// Enter on the Guide.
await go("#/weaning");
await page.waitForSelector("#weaning-guide-search");
await page.focus("#weaning-guide-search");
await sleep(400);
await page.keyboard.type("lamb", { delay: 40 });
await page.keyboard.press("Enter");
await sleep(500);
check((await hash()).startsWith("#/weaning/foods") && (await hash()).includes("q=lamb") && (await names()).includes("Lamb"), "typing and pressing Enter opens the Foods results", await hash());

// Tap Foods tab from Recipes.
await go("#/weaning/recipes");
t = await tabs();
check(t.length === 3 && t.find((x) => x.label === "Recipes")?.on, "three tabs on Recipes, Recipes active", JSON.stringify(t));
check(await noScroll(), "Recipes fits 360px");
await page.evaluate(() => [...document.querySelectorAll(".weaning-subnav a")].find((a) => a.textContent.trim() === "Foods").click());
await sleep(800);
check((await hash()).startsWith("#/weaning/foods") && (await names()).length === 50, "Foods tab opens the A–Z list of 50", await hash());
check(await noScroll(), "Foods fits 360px");
await page.screenshot({ path: join(outDir, "v15-foods-tab-360.png") });
await go("#/more");
check((await page.evaluate(() => document.querySelector("#app-version")?.textContent.trim())) === "App version 17", "More shows App version 17");

check(errors.length === 0, "no page errors", errors.join(" | "));
await chrome.close();
console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
