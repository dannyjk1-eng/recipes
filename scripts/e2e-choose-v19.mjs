/**
 * v19: tidy Recipes header and the new Choose tab. 360px screenshots.
 * Run: node scripts/e2e-choose-v19.mjs   (app on :4173, puppeteer-core in /tmp/pptr)
 */
import { mkdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { inflateRawSync } from "node:zlib";
import puppeteer from "/tmp/pptr/node_modules/puppeteer-core/lib/puppeteer/puppeteer-core.js";

const here = dirname(fileURLToPath(import.meta.url));
const outDir = join(here, "..", "screenshots");
mkdirSync(outDir, { recursive: true });
const base = process.env.APP_URL || "http://127.0.0.1:4173/";
let passed = 0, failed = 0;
const check = (c, n, d) => { if (c) { passed++; console.log("  ok  " + n); } else { failed++; console.log("  FAIL  " + n + (d ? " — " + d : "")); } };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const decodeZ = (z) => JSON.parse(inflateRawSync(Buffer.from(z.replace(/-/g, "+").replace(/_/g, "/"), "base64")).toString("utf8"));
const ten = JSON.parse(readFileSync("/workspace/recipes-pdf/ten-easy-recipes.json", "utf8")).recipes;
const tenTitles = ten.map((r) => r.title);
const click = (page, sel) => page.evaluate((s) => document.querySelector(s)?.click(), sel);
const go = async (page, h) => { await page.evaluate((x) => { location.hash = x; }, h); await sleep(900); };
const shot = (page, name) => page.screenshot({ path: join(outDir, name), timeout: 15000 }).catch((e) => console.log("  info  screenshot failed", e.message));

const chrome = await puppeteer.launch({ protocolTimeout: 20000, executablePath: "/usr/bin/google-chrome", headless: true, args: ["--no-sandbox", "--disable-gpu", "--disable-dev-shm-usage", "--hide-scrollbars"], userDataDir: "/tmp/recipe-v19-" + Date.now() });
async function newPage() {
  const page = await chrome.newPage();
  await page.setViewport({ width: 360, height: 800, deviceScaleFactor: 2 });
  page.setDefaultTimeout(20000);
  page.__errors = [];
  page.on("pageerror", (e) => page.__errors.push(String(e)));
  page.on("dialog", (d) => d.accept());
  await page.evaluateOnNewDocument(() => {
    Object.defineProperty(Navigator.prototype, "share", { value: undefined, configurable: true });
    window.__copied = "";
    Object.defineProperty(Navigator.prototype, "clipboard", { value: { writeText: async (t) => { window.__copied = t; } }, configurable: true });
  });
  return page;
}
const ready = (page) => page.waitForFunction(() => window.__recipesTest && window.__recipesTest.state.ready);
const bank = (page) => page.evaluate(async () => (await window.__recipesTest.storage.listRecipes()).map((r) => ({ id: r.id, title: r.title })));
const shortlist = (page) => page.evaluate(async () => window.__recipesTest.storage.getChooseShortlist());

const page = await newPage();
await page.goto(base, { waitUntil: "networkidle0" });
await ready(page);
await sleep(600);

// ---- Seed ----
const sl = await shortlist(page);
let b = await bank(page);
const slTitles = sl.ids.map((id) => b.find((r) => r.id === id)?.title);
check(sl.seeded && sl.ids.length === 10 && tenTitles.every((t) => slTitles.includes(t)), "Choose is seeded once with the ten new recipes", JSON.stringify(slTitles));
check(tenTitles.every((t) => b.some((r) => r.title === t)), "the ten recipes are in the recipe bank");
const bankAfterSeed = b.length;

// realistic data: a Hello Fresh card and a weekly pick from Sam
await page.evaluate(async (ids) => {
  const s = window.__recipesTest.storage;
  await s.saveRecipe({ title: "Hello Fresh chicken fajitas", kind: "hellofresh", servings: 2, ingredients: [], method: "" });
  await s.saveWeeklyPick({ label: "Week of 14 Dec 2026", weekStart: "2026-12-14", from: "Danny", pickedBy: "Sam", recipeIds: ids.slice(0, 5), batchIds: ["b1"], dismissed: false });
}, sl.ids);
await page.reload({ waitUntil: "networkidle0" });
await ready(page);

// ---- Bottom bar ----
const nav = await page.evaluate(() => [...document.querySelectorAll(".tabbar a")].map((a) => { const r = a.getBoundingClientRect(); return { t: a.textContent.trim(), l: r.left, r: r.right, sw: a.scrollWidth, cw: a.clientWidth }; }));
check(nav.map((n) => n.t.replace(/^\W+/, "")).join(",") === "List,Recipes,Choose,Plan,Weaning,More", "bottom bar: List, Recipes, Choose, Plan, Weaning, More", nav.map((n) => n.t).join(","));
check(nav.every((n) => n.sw <= n.cw + 1 && n.l >= 0 && n.r <= 360), "six tabs fit at 360px without truncation", JSON.stringify(nav));

// ---- Recipes header ----
for (const [h, name, title] of [["#/recipes?kind=meal", "meals", "Recipes"], ["#/recipes?kind=onthego", "onthego", "On the Go"]]) {
  await go(page, h);
  const hdr = await page.evaluate(() => {
    const top = document.querySelector(".recipes-topbar");
    const h1 = top.querySelector("h1");
    const btns = [...top.querySelectorAll(".recipes-actions .btn, .recipes-actions a")].map((x) => x.textContent.trim());
    const rows = [...top.querySelectorAll("*")].filter((x) => x.children.length === 0 && x.getBoundingClientRect().height > 0);
    const lineH = parseFloat(getComputedStyle(h1).lineHeight) || 28;
    const scrolls = [...document.querySelectorAll(".chip-scroll")].map((c) => ({ cls: c.className, wrap: getComputedStyle(c).flexWrap, overflow: getComputedStyle(c).overflowX, h: c.getBoundingClientRect().height, tops: new Set([...c.children].map((k) => Math.round(k.getBoundingClientRect().top))).size }));
    const order = [...document.querySelector("#app").children].map((c) => c.className || c.tagName);
    const van = document.querySelector(".van-week-compact");
    return {
      title: h1.textContent.trim(), h1h: h1.getBoundingClientRect().height, lineH, btns,
      choose: Boolean(document.querySelector('[data-action^="choose-"]')) || /Choose your recipes/.test(top.innerText),
      scrolls, order, van: van ? { open: van.open, h: van.getBoundingClientRect().height } : null,
      chips: [...document.querySelectorAll(".recipes-filters .chip")].map((c) => c.textContent.trim()),
      fit: document.documentElement.scrollWidth <= 360,
      footer: /Built by DJK/.test(document.body.innerText),
      topH: top.getBoundingClientRect().height,
    };
  });
  check(hdr.title === title && hdr.h1h <= hdr.lineH * 1.3, `${name}: title '${title}' on one line`, JSON.stringify({ t: hdr.title, h: hdr.h1h }));
  check(hdr.btns.join(",") === "Select,Add" && !hdr.choose, `${name}: one compact action row with Select and Add only`, hdr.btns.join(","));
  check(hdr.scrolls.length >= 2 && hdr.scrolls.every((s) => s.wrap === "nowrap" && s.tops === 1 && s.h < 50), `${name}: segments and filters each on one scrolling row`, JSON.stringify(hdr.scrolls));
  check(hdr.chips.includes("Instant Pot") && !hdr.chips.some((c) => /pressure cooker/.test(c)), `${name}: 'Instant Pot / pressure cooker' chip shortened`, hdr.chips.join(" | "));
  check(hdr.order.findIndex((c) => /recipes-search/.test(c)) < hdr.order.findIndex((c) => /recipes-segments/.test(c)), `${name}: search is near the top, above the segments`, hdr.order.join(" > "));
  check(hdr.fit && hdr.footer, `${name}: fits 360px and keeps the footer`);
  if (name === "meals") check(hdr.chips.includes("★ This week's picks"), "Meals: 'This week's picks' filter kept in the filter row");
  if (name === "onthego") check(hdr.van && !hdr.van.open && hdr.van.h < 70, "On the Go: van lunches card is compact and collapsed", JSON.stringify(hdr.van));
  await shot(page, `v19-after-recipes-${name}-360.png`);
}
await go(page, "#/recipes?kind=onthego");
await click(page, ".van-week-compact summary");
await sleep(300);
check(await page.evaluate(() => document.querySelector(".van-week-compact").open && /Add all to the shopping list/.test(document.querySelector(".van-week-compact").innerText)), "van lunches card opens to show 'Add all to the shopping list'");
await shot(page, "v19-after-recipes-onthego-open-360.png");

// ---- Choose tab ----
await go(page, "#/choose");
check((await page.evaluate(() => document.querySelector('.tabbar a[aria-current="page"]')?.textContent.trim().replace(/^\W+/, "")) === "Choose"), "Choose tab is highlighted in the bottom bar");
let cv = await page.evaluate(() => ({
  items: [...document.querySelectorAll(".choose-item-title")].map((a) => a.childNodes[0].textContent.trim()),
  removes: document.querySelectorAll('[data-action="choose-remove"]').length,
  send: document.querySelector(".choose-send")?.textContent.trim(),
  sendPos: getComputedStyle(document.querySelector(".choose-send-bar")).position,
  sendH: document.querySelector(".choose-send")?.getBoundingClientRect().height,
  picks: document.querySelector(".choose-picks")?.innerText || "",
  pastLink: Boolean(document.querySelector('.choose-picks a[href="#/picks"]')),
  add: Boolean(document.querySelector('a[href="#/choose/add"]')),
  fit: document.documentElement.scrollWidth <= 360,
}));
check(cv.items.length === 10 && cv.removes === 10, "Choose lists the 10 seeded recipes, each with Remove", String(cv.items.length));
check(cv.send === "Send 10 to choose" && cv.sendPos === "static" && cv.sendH >= 52, "big 'Send 10 to choose' button near the top", JSON.stringify(cv));
check(/This week's picks from Sam/.test(cv.picks) && cv.pastLink, "Choose shows 'This week's picks from Sam' with a link to past picks", cv.picks.slice(0, 100));
check(cv.add && cv.fit, "'Add from Recipes' is available and Choose fits 360px");
await page.evaluate(() => window.scrollTo(0, 0));
await shot(page, "v19-choose-tab-360.png");

// Remove one
const removed = cv.items[9];
await page.evaluate(() => [...document.querySelectorAll('[data-action="choose-remove"]')][9].click());
await sleep(600);
check((await shortlist(page)).ids.length === 9 && (await page.evaluate(() => document.querySelector(".choose-send").textContent.trim())) === "Send 9 to choose", "Remove takes a recipe off the list; count updates");
check((await bank(page)).some((r) => r.title === removed), "removed recipe stays saved in Recipes");
await page.reload({ waitUntil: "networkidle0" });
await ready(page);
check((await shortlist(page)).ids.length === 9 && (await bank(page)).length === bankAfterSeed + 1, "after reload the removed item is not re-seeded and nothing is duplicated");

// Add from Recipes
await go(page, "#/choose/add");
const picker = await page.evaluate(() => ({ rows: document.querySelectorAll(".choose-pick-row").length, inList: document.querySelectorAll(".choose-pick-row.is-in").length, search: Boolean(document.querySelector("#choose-pick-search")) }));
check(picker.search && picker.rows > 10 && picker.inList === 9, "picker lists the bank with search; the 9 in Choose are ticked and disabled", JSON.stringify(picker));
await page.evaluate(() => { const s = document.querySelector("#choose-pick-search"); s.value = "sausage"; s.dispatchEvent(new Event("input", { bubbles: true })); });
await sleep(600);
await shot(page, "v19-choose-add-from-recipes-360.png");
const ticked = await page.evaluate(() => { const b = [...document.querySelectorAll('[data-action="choose-pick-toggle"]')].find((x) => !x.disabled); if (!b) return ""; b.click(); return b.closest("li").querySelector(".choose-pick-title").textContent.trim(); });
await sleep(500);
check(Boolean(ticked) && /Add 1 to Choose/.test(await page.evaluate(() => document.querySelector('[data-action="choose-pick-add"]').textContent)), "search finds a recipe and ticking it enables 'Add 1 to Choose'", ticked);
await click(page, '[data-action="choose-pick-add"]');
await sleep(900);
check((await page.evaluate(() => location.hash)) === "#/choose" && (await shortlist(page)).ids.length === 10, "adding returns to Choose with 10 recipes");
check((await page.evaluate(() => [...document.querySelectorAll(".choose-item-title")].map((a) => a.textContent).join("|"))).includes(ticked), "the added recipe appears in the Choose list", ticked);

// Send
await click(page, '[data-action="choose-send"]');
await sleep(800);
const fb = await page.evaluate(() => ({ wa: Boolean(document.querySelector(".choose-fallback a")), copy: Boolean(document.querySelector('[data-action="choose-copy"]')) }));
check(fb.wa && fb.copy, "without the share sheet, WhatsApp and Copy fallbacks appear");
await click(page, '[data-action="choose-copy"]');
await sleep(400);
const text = await page.evaluate(() => window.__copied);
const z = (text.match(/#\/swipe\?bundlez=(\S+)/) || [])[1] || "";
const payload = z ? decodeZ(z) : {};
check(payload.recipes?.length === 10 && payload.from === "Danny", "send link is the swipe bundlez link with the 10 Choose recipes", JSON.stringify({ n: payload.recipes?.length, from: payload.from }));
check(payload.recipes?.some((r) => r.title === ticked), "send link includes the recipe added from Recipes");
const dhal = payload.recipes?.find((r) => /dhal/.test(r.title));
check(dhal && /chicken/i.test(JSON.stringify(dhal.ingredients)), "meat version of recipe 7 is sent");
await page.evaluate(() => document.querySelector(".choose-send-bar").scrollIntoView({ block: "center" }));
await sleep(200);
await shot(page, "v19-choose-send-360.png");

const partner = await newPage();
await partner.goto(base + "#/swipe?bundlez=" + z, { waitUntil: "networkidle0" });
await partner.waitForSelector("[data-swipe-card]").catch(() => {});
check((await partner.evaluate(() => document.querySelector(".swipe-progress")?.textContent.trim())) === "1 of 10", "partner can open the link and swipe");

// Plan card kept
await go(page, "#/plan");
check(/from Sam/.test(await page.evaluate(() => document.querySelector(".picks-card")?.innerText || "")), "Plan keeps its 'This week's picks' card");
await go(page, "#/picks");
check((await page.evaluate(() => document.querySelector('.tabbar a[aria-current="page"]')?.textContent.trim().replace(/^\W+/, "")) === "Choose"), "past picks highlights Choose");

// Clear stays cleared
await go(page, "#/choose");
await click(page, '[data-action="choose-clear"]');
await sleep(600);
await page.reload({ waitUntil: "networkidle0" });
await ready(page);
check((await shortlist(page)).ids.length === 0 && (await bank(page)).length >= bankAfterSeed, "Clear list stays empty after reload; recipes remain in the bank");

check(page.__errors.length === 0 && partner.__errors.length === 0, "no page errors", [...page.__errors, ...partner.__errors].join(" | "));
await chrome.close();
console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
