/**
 * v18: swiper's name ("Your name") travels back as pickedBy and is shown as the picker. 360px screenshots.
 * Run: node scripts/e2e-pickedby-v18.mjs   (app on :4173, puppeteer-core in /tmp/pptr)
 */
import { mkdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { deflateRawSync, inflateRawSync } from "node:zlib";
import puppeteer from "/tmp/pptr/node_modules/puppeteer-core/lib/puppeteer/puppeteer-core.js";

const here = dirname(fileURLToPath(import.meta.url));
const outDir = join(here, "..", "screenshots");
mkdirSync(outDir, { recursive: true });
const base = process.env.APP_URL || "http://127.0.0.1:4173/";
let passed = 0, failed = 0;
const check = (c, n, d) => { if (c) { passed++; console.log("  ok  " + n); } else { failed++; console.log("  FAIL  " + n + (d ? " — " + d : "")); } };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const b64 = (b) => Buffer.from(b).toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const decodeZ = (z) => JSON.parse(inflateRawSync(Buffer.from(z.replace(/-/g, "+").replace(/_/g, "/"), "base64")).toString("utf8"));
const z = (o) => b64(deflateRawSync(Buffer.from(JSON.stringify(o))));
const src = JSON.parse(readFileSync("/workspace/recipes-pdf/ten-easy-recipes.json", "utf8"));
const recipes10 = src.recipes || src;
const link = "#/swipe?bundlez=" + z({ from: "Danny", intro: "Danny's asking: which of these should he cook?", recipes: recipes10 });
const click = (page, sel) => page.evaluate((s) => document.querySelector(s)?.click(), sel);
const go = async (page, h) => { await page.evaluate((x) => { location.hash = x; }, h); await sleep(800); };
const footerOk = (page) => page.evaluate(() => /Built by DJK/.test(document.body.innerText));
const fit = (page) => page.evaluate(() => document.documentElement.scrollWidth <= 360);

const chrome = await puppeteer.launch({ protocolTimeout: 20000, executablePath: "/usr/bin/google-chrome", headless: true, args: ["--no-sandbox", "--disable-gpu", "--disable-dev-shm-usage", "--hide-scrollbars"], userDataDir: "/tmp/recipe-v18-" + Date.now() });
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
async function swipeAll(page, url = link) {
  await page.goto("about:blank");
  await page.goto(base + url, { waitUntil: "networkidle0" });
  await page.waitForSelector("[data-swipe-card]");
  await sleep(400);
  for (let i = 0; i < 10; i++) {
    if (!(await page.$("[data-swipe-card]"))) break;
    await click(page, i % 2 === 0 ? '[data-action="swipe-yes"]' : '[data-action="swipe-no"]');
    await sleep(180);
  }
  await sleep(400);
}
const copyMsg = async (page) => { await click(page, '[data-action="swipe-copy"]'); await sleep(400); return page.evaluate(() => window.__copied); };
const addOf = (msg) => (msg.match(/Add these to your recipes and this week's picks:\n(\S+)/) || [])[1] || "";

// ---- Partner: name field ----
const partner = await newPage();
await swipeAll(partner);
check(await partner.evaluate(() => Boolean(document.querySelector("#swipe-picked-by"))), "summary has a 'Your name' field");
check((await partner.evaluate(() => document.querySelector("#swipe-picked-by").value)) === "", "name field starts blank on a new device");
const pos = await partner.evaluate(() => {
  const f = document.querySelector("#swipe-picked-by").getBoundingClientRect();
  const b = document.querySelector(".swipe-send");
  const r = b.getBoundingClientRect();
  return { fieldBeforeButton: Boolean(document.querySelector(".swipe-name").compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING), btnH: r.height, btnW: r.width, text: b.textContent.trim() };
});
check(pos.fieldBeforeButton && /Send my picks to Danny/.test(pos.text) && pos.btnH >= 44, "name field sits above the big send button", JSON.stringify(pos));
check(await fit(partner), "summary fits 360px");

// blank name: sending not blocked
let msg = await copyMsg(partner);
let back = decodeZ(addOf(msg).split("bundlez=")[1]);
check(!("pickedBy" in back), "blank name: link has no pickedBy and sending still works");

// type a name
await partner.focus("#swipe-picked-by");
await partner.type("#swipe-picked-by", "Sam");
await sleep(300);
check((await partner.evaluate(() => localStorage.getItem("djk-swiper-name"))) === "Sam", "typed name is saved on the swiper's device");
check((await partner.evaluate(() => document.activeElement?.id)) === "swipe-picked-by", "typing does not re-render away focus");
await partner.evaluate(() => document.querySelector(".swipe-name").scrollIntoView({ block: "center" }));
await sleep(200);
await partner.screenshot({ path: join(outDir, "v18-swipe-summary-name-360.png") });
msg = await copyMsg(partner);
back = decodeZ(addOf(msg).split("bundlez=")[1]);
check(back.pickedBy === "Sam" && back.from === "Danny", "add-back link carries pickedBy", JSON.stringify({ pickedBy: back.pickedBy, from: back.from }));
check(msg.startsWith("Choose your recipes: my picks for Danny (from Sam)"), "message shows the swiper's name", msg.slice(0, 70));

// remembered on next visit
await swipeAll(partner);
check((await partner.evaluate(() => document.querySelector("#swipe-picked-by")?.value)) === "Sam", "name is prefilled next time");

// ---- Danny imports named picks ----
const danny = await newPage();
await danny.goto(base, { waitUntil: "networkidle0" });
await danny.waitForFunction(() => window.__recipesTest && window.__recipesTest.state.ready);
await sleep(500);
const namedAdd = addOf(msg);
await danny.goto(base + namedAdd.slice(namedAdd.indexOf("#")), { waitUntil: "networkidle0" });
await sleep(1200);
const note = await danny.evaluate(() => document.querySelector(".batch-picks-note")?.innerText || "");
check(/picks from Sam/.test(note) && !/from Danny/.test(note), "import review note says 'picks from Sam'", note);
await click(danny, '[data-action="save-batch"]');
await sleep(1200);
const card = await danny.evaluate(() => document.querySelector(".picks-card")?.innerText || "");
check(/from Sam/.test(card) && !/from Danny/.test(card), "Plan card shows 'from Sam'", card.slice(0, 120));
check(await fit(danny) && await footerOk(danny), "Plan fits 360px and keeps the footer");
await danny.evaluate(() => window.scrollTo(0, 0));
await danny.screenshot({ path: join(outDir, "v18-plan-picks-name-360.png") });
const rec = await danny.evaluate(async () => (await window.__recipesTest.storage.listWeeklyPicks()));
check(rec.length === 1 && rec[0].pickedBy === "Sam", "weekly pick record stores pickedBy", JSON.stringify(rec));
await go(danny, "#/picks");
const picks = await danny.evaluate(() => document.body.innerText);
check(/from Sam/.test(picks) && !/from Danny/.test(picks), "#/picks shows 'from Sam'", picks.slice(0, 200));

// ---- Old-style link without pickedBy, later week: fallback ----
const oldBack = { ...back, batchId: "old-batch-1", weekStart: "2026-12-21", picksLabel: "Week of 21 Dec 2026" };
delete oldBack.pickedBy;
const oldAdd = "#/add?bundlez=" + z(oldBack);
await danny.goto("about:blank");
await danny.goto(base + oldAdd, { waitUntil: "networkidle0" });
await sleep(1200);
const note2 = await danny.evaluate(() => document.querySelector(".batch-picks-note")?.innerText || "");
check(/picks from your partner/.test(note2) && !/from Danny/.test(note2), "old link: import note falls back to 'your partner'", note2);
await click(danny, '[data-action="save-batch"]');
await sleep(1200);
await go(danny, "#/picks");
const picks2 = await danny.evaluate(() => document.body.innerText);
check(/from your partner/.test(picks2) && /from Sam/.test(picks2) && !/from Danny/.test(picks2), "#/picks: old link shows 'from your partner', named week keeps 'from Sam'", picks2.slice(0, 300));
await danny.evaluate(() => { const d = new Date(); d.setDate(d.getDate() + 7); Math.random; window.Date = new Proxy(Date, { construct: (t, a) => (a.length ? new t(...a) : new t(2026, 11, 22)), get: (t, k) => (k === "now" ? () => new t(2026, 11, 22).getTime() : Reflect.get(t, k)) }); });
await go(danny, "#/more");
await go(danny, "#/plan");
const card2 = await danny.evaluate(() => document.querySelector(".picks-card")?.innerText || "");
check(/Week of 21 Dec 2026/.test(card2) && /from your partner/.test(card2) && !/from Danny/.test(card2), "Plan card for old link shows 'from your partner'", card2.slice(0, 120));

// ---- Old record (v17) with only `from`, written directly ----
await danny.evaluate(async () => {
  await window.__recipesTest.storage.saveWeeklyPick({ label: "Week of 28 Dec 2026", weekStart: "2026-12-28", from: "Danny", recipeIds: [], batchIds: ["v17-old"], dismissed: false });
});
await danny.reload({ waitUntil: "networkidle0" });
await danny.waitForFunction(() => window.__recipesTest && window.__recipesTest.state.ready);
await go(danny, "#/picks");
const picks3 = await danny.evaluate(() => document.body.innerText);
check(/Week of 28 Dec 2026/.test(picks3) && !/from Danny/.test(picks3), "v17 record without pickedBy never shows the asker's name", picks3);
check(/Week of 28 Dec 2026/.test(picks3), "v17 record still listed");
const all = await danny.evaluate(async () => (await window.__recipesTest.storage.listWeeklyPicks()).length);
check(all === 3, "existing weekly pick records are kept", String(all));

// ---- Partner leaves name blank on a new device: fallback ----
const ctx3 = await chrome.createBrowserContext();
const partner3 = await newPage.call ? await (async () => { const p = await ctx3.newPage(); await p.setViewport({ width: 360, height: 800, deviceScaleFactor: 2 }); p.__errors = []; p.on("pageerror", (e) => p.__errors.push(String(e))); await p.evaluateOnNewDocument(() => { Object.defineProperty(Navigator.prototype, "share", { value: undefined, configurable: true }); window.__copied = ""; Object.defineProperty(Navigator.prototype, "clipboard", { value: { writeText: async (t) => { window.__copied = t; } }, configurable: true }); }); return p; })() : null;
await swipeAll(partner3);
check((await partner3.evaluate(() => document.querySelector("#swipe-picked-by")?.value)) === "", "new device: name field blank");
const msg3 = await copyMsg(partner3);
const add3 = addOf(msg3);
const blank = { ...decodeZ(add3.split("bundlez=")[1]), batchId: "blank-batch", weekStart: "2027-01-04", picksLabel: "Week of 4 Jan 2027" };
check(!("pickedBy" in blank), "blank name link has no pickedBy");

check(partner.__errors.length === 0 && danny.__errors.length === 0 && partner3.__errors.length === 0, "no page errors", [...partner.__errors, ...danny.__errors, ...partner3.__errors].join(" | "));
await chrome.close();
console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
