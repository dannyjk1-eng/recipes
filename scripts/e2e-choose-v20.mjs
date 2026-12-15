/**
 * v20: Choose and share, no recipe limit (25), Suggested for you, duplicate check and Compare. 360px screenshots.
 * Run: node scripts/e2e-choose-v20.mjs   (app on :4173, puppeteer-core in /tmp/pptr)
 */
import { mkdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { deflateRawSync, inflateRawSync } from "node:zlib";
import puppeteer from "/tmp/pptr/node_modules/puppeteer-core/lib/puppeteer/puppeteer-core.js";

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, "..");
const outDir = join(root, "screenshots");
mkdirSync(outDir, { recursive: true });
const base = process.env.APP_URL || "http://127.0.0.1:4173/";
let passed = 0, failed = 0;
const check = (c, n, d) => { if (c) { passed++; console.log("  ok  " + n); } else { failed++; console.log("  FAIL  " + n + (d ? " — " + d : "")); } };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const b64 = (b) => Buffer.from(b).toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const z = (o) => b64(deflateRawSync(Buffer.from(JSON.stringify(o))));
const decodeZ = (s) => JSON.parse(inflateRawSync(Buffer.from(s.replace(/-/g, "+").replace(/_/g, "/"), "base64")).toString("utf8"));
const sug = JSON.parse(readFileSync(join(root, "data", "suggestions-1.json"), "utf8"));
const click = (page, sel) => page.evaluate((s) => document.querySelector(s)?.click(), sel);
const go = async (page, h) => { await page.evaluate((x) => { location.hash = x; }, h); await sleep(900); };
const shot = (page, name, full = false) => page.screenshot({ path: join(outDir, name), fullPage: full, timeout: 15000 }).catch((e) => console.log("  info  screenshot failed", e.message));

const chrome = await puppeteer.launch({ protocolTimeout: 20000, executablePath: "/usr/bin/google-chrome", headless: true, args: ["--no-sandbox", "--disable-gpu", "--disable-dev-shm-usage", "--hide-scrollbars"], userDataDir: "/tmp/recipe-v20-" + Date.now() });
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
await page.goto(base + "#/choose", { waitUntil: "networkidle0" });
await ready(page);
await sleep(700);

// ---- Title, button, nav ----
const top = await page.evaluate(() => {
  const h1 = document.querySelector(".choose-page h1");
  const r = h1.getBoundingClientRect();
  return {
    title: h1.textContent.trim(), clipped: h1.scrollWidth > h1.clientWidth + 1, right: r.right,
    send: document.querySelector(".choose-send")?.textContent.trim(),
    nav: [...document.querySelectorAll(".tabbar a")].map((a) => ({ t: a.textContent.trim().replace(/^\W+/, ""), sw: a.scrollWidth, cw: a.clientWidth })),
    fit: document.documentElement.scrollWidth <= 360,
    footer: /Built by DJK/.test(document.body.innerText),
  };
});
check(top.title === "Choose and share" && !top.clipped && top.right <= 360, "page title is 'Choose and share' and fully visible", JSON.stringify(top));
check(top.send === "Send", "send button says just 'Send'", top.send);
check(top.nav.map((n) => n.t).join(",") === "List,Recipes,Choose,Plan,Weaning,More" && top.nav.every((n) => n.sw <= n.cw + 1), "bottom bar keeps 'Choose' and six tabs fit", JSON.stringify(top.nav));
check(top.fit && top.footer, "fits 360px and keeps the footer");
await shot(page, "v20-choose-and-share-top-360.png");

// ---- No limit: 25 recipes ----
await page.evaluate(async () => {
  const s = window.__recipesTest.storage;
  for (let i = 0; i < 15; i++) await s.saveRecipe({ title: `Extra recipe ${i + 1}`, servings: 4, ingredients: [{ name: "Onion", quantity: 1, unit: "", aisle: "fruit and veg" }, { name: "Rice", quantity: 300, unit: "g", aisle: "cupboard" }], method: "Cook the onion.\nAdd the rice and simmer for 15 minutes.", kind: "meal" });
  const l = await s.getChooseShortlist();
  await s.saveChooseShortlist({ ...l, ids: [] });
});
await page.reload({ waitUntil: "networkidle0" });
await ready(page);
await go(page, "#/choose");
check(await page.evaluate(() => document.querySelector(".choose-send").disabled && /Add some recipes/.test(document.querySelector(".choose-send-bar").innerText)), "empty list: Send is disabled with a hint");
await go(page, "#/choose/add");
for (let k = 0; k < 40; k++) {
  const more = await page.evaluate(() => { const b = [...document.querySelectorAll('[data-action="choose-pick-toggle"]')].find((x) => !x.disabled && !x.checked); if (!b) return false; b.click(); return true; });
  if (!more) break;
  await sleep(150);
}
await sleep(800);
const ticked = await page.evaluate(() => document.querySelector('[data-action="choose-pick-add"]').textContent.trim());
await click(page, '[data-action="choose-pick-add"]');
await sleep(1000);
const slCount = (await shortlist(page)).ids.length;
check(slCount >= 25, `picker adds any number: ${slCount} in the Choose list (ticked '${ticked}')`, String(slCount));
const sendN = await page.evaluate(() => ({ items: document.querySelectorAll(".choose-item").length, send: document.querySelector(".choose-send")?.textContent.trim() }));
check(sendN.items === slCount && sendN.send === "Send", "all added recipes listed, button still 'Send'", JSON.stringify(sendN));
await click(page, '[data-action="choose-send"]');
await sleep(900);
await click(page, '[data-action="choose-copy"]');
await sleep(400);
const text = await page.evaluate(() => window.__copied);
const zz = (text.match(/#\/swipe\?bundlez=(\S+)/) || [])[1] || "";
const payload = zz ? decodeZ(zz) : {};
check(payload.recipes?.length === slCount && payload.recipes.every((r) => r.method), `swipe link carries all ${slCount} recipes with methods`, JSON.stringify({ n: payload.recipes?.length, len: zz.length }));
check(!/methods were left out/.test(text), "no 'methods left out' note");
console.log("  info  swipe link length for", slCount, "recipes:", zz.length + 60);
const partner = await newPage();
await partner.goto(base + "#/swipe?bundlez=" + zz, { waitUntil: "networkidle0" });
await partner.waitForSelector("[data-swipe-card]").catch(() => {});
check((await partner.evaluate(() => document.querySelector(".swipe-progress")?.textContent.trim())) === `1 of ${slCount}`, "partner's swipe page opens all of them");
// remove down to a few
await page.evaluate(() => { const b = document.querySelector('[data-action="choose-remove"]'); b && b.click(); });
await sleep(600);
check((await shortlist(page)).ids.length === slCount - 1, "Remove works with a large list");

// ---- Suggestions ----
await go(page, "#/choose");
let sg = await page.evaluate(() => ({
  open: document.querySelector(".suggestions-section")?.open,
  cards: [...document.querySelectorAll(".suggestion-card")].map((c) => ({ t: c.querySelector(".suggestion-title").textContent.trim(), dup: c.querySelector(".dup-status")?.textContent.trim() || "", actions: [...c.querySelectorAll(".suggestion-actions .btn")].map((b) => b.textContent.trim()) })),
  progress: document.querySelector(".suggestion-progress")?.textContent.trim(),
}));
check(sg.open && sg.cards.length === 10, "Suggested for you shows 10 suggestions", String(sg.cards.length));
check(sg.progress === "Suggestions · 15 Dec 2026 · 0 of 10 reviewed", "progress shows '0 of 10 reviewed'", sg.progress);
check(sg.cards.every((c) => c.actions.includes("View") && c.actions.includes("Skip")), "each suggestion has View and Skip");
check(sg.cards.every((c) => !c.dup), "no suggestion is flagged as duplicate on a fresh bank", JSON.stringify(sg.cards.filter((c) => c.dup)));

// Make one suggestion similar: save a similar "Prawn and pea orzo" of Danny's own
await page.evaluate(async () => {
  await window.__recipesTest.storage.saveRecipe({ title: "Prawn and pea orzo", servings: 4, cookTime: "30 min", ingredients: [{ name: "Orzo", quantity: 250, unit: "g" }, { name: "King prawns", quantity: 250, unit: "g" }, { name: "Peas", quantity: 100, unit: "g" }, { name: "Onion", quantity: 1 }, { name: "Garlic", quantity: 1, unit: "clove" }, { name: "Vegetable stock", quantity: 700, unit: "ml" }, { name: "Lemon", quantity: 1 }], method: "Cook the onion and garlic.\nAdd orzo and stock.\nStir in prawns and peas.", kind: "meal" });
});
await page.reload({ waitUntil: "networkidle0" });
await ready(page);
await go(page, "#/choose");
sg = await page.evaluate(() => [...document.querySelectorAll(".suggestion-card")].map((c) => ({ t: c.querySelector(".suggestion-title").textContent.trim(), dup: c.querySelector(".dup-status")?.textContent.trim() || "", actions: [...c.querySelectorAll(".suggestion-actions .btn")].map((b) => b.textContent.trim()) })));
const orzo = sg.find((c) => /orzo/.test(c.t));
check(orzo && orzo.dup === "Similar to Prawn and pea orzo" && orzo.actions.includes("Compare"), "similar suggestion shows 'Similar to Prawn and pea orzo' with Compare", JSON.stringify(orzo));
await page.evaluate(() => document.querySelector(".suggestions-section").scrollIntoView());
await sleep(200);
await shot(page, "v20-suggested-for-you-360.png");

// View
await page.evaluate(() => [...document.querySelectorAll(".suggestion-card")].find((c) => /Pork, apple/.test(c.innerText)).querySelector("a.btn").click());
await sleep(900);
check(/Pork, apple and sweet potato traybake/.test(await page.evaluate(() => document.body.innerText)) && /Method/.test(await page.evaluate(() => document.body.innerText)), "View opens the suggestion details");

// Add to my recipes
await go(page, "#/choose");
const before = (await bank(page)).length;
await page.evaluate(() => [...document.querySelectorAll(".suggestion-card")].find((c) => /Pork, apple/.test(c.innerText)).querySelector('[data-action="suggestion-add"]').click());
await sleep(900);
check((await bank(page)).some((r) => r.title === "Pork, apple and sweet potato traybake") && (await bank(page)).length === before + 1, "'Add to my recipes' saves the suggestion");
check(/1 of 10 reviewed/.test(await page.evaluate(() => document.querySelector(".suggestion-progress")?.textContent || "")), "progress updates to '1 of 10 reviewed'");

// Skip
await page.evaluate(() => [...document.querySelectorAll(".suggestion-card")].find((c) => /stroganoff/.test(c.innerText)).querySelector('[data-action="suggestion-skip"]').click());
await sleep(700);
// Add to Choose list
const slBefore = (await shortlist(page)).ids.length;
await page.evaluate(() => [...document.querySelectorAll(".suggestion-card")].find((c) => /Gammon/.test(c.innerText)).querySelector('[data-action="suggestion-to-choose"]').click());
await sleep(900);
const gammon = (await bank(page)).find((r) => /Gammon/.test(r.title));
check(gammon && (await shortlist(page)).ids.includes(gammon.id) && (await shortlist(page)).ids.length === slBefore + 1, "'Add to Choose list' saves it and adds it to the Choose list");
await page.reload({ waitUntil: "networkidle0" });
await ready(page);
await go(page, "#/choose");
const after = await page.evaluate(() => ({ cards: [...document.querySelectorAll(".suggestion-card .suggestion-title")].map((c) => c.textContent.trim()), progress: document.querySelector(".suggestion-progress")?.textContent.trim() }));
check(after.cards.length === 7 && !after.cards.some((t) => /Pork, apple|stroganoff|Gammon/.test(t)) && /3 of 10 reviewed/.test(after.progress), "reviewed suggestions stay gone after reload; '3 of 10 reviewed'", JSON.stringify(after));

// Compare -> Replace mine
await page.evaluate(() => [...document.querySelectorAll(".suggestion-card")].find((c) => /orzo/.test(c.innerText)).querySelector("a.btn-primary").click());
await sleep(900);
const cmp = await page.evaluate(() => ({
  cols: document.querySelectorAll(".compare-col").length,
  stacked: (() => { const c = [...document.querySelectorAll(".compare-col")].map((x) => x.getBoundingClientRect()); return c.length === 2 && c[1].top >= c[0].bottom - 1; })(),
  diff: document.querySelectorAll(".compare-col .is-diff").length,
  text: document.body.innerText,
  actions: [...document.querySelectorAll(".compare-actions .btn")].map((b) => b.textContent.trim()),
  fit: document.documentElement.scrollWidth <= 360,
}));
check(cmp.cols === 2 && cmp.stacked && cmp.diff > 0, "Compare shows both recipes stacked at 360px with differences highlighted", JSON.stringify({ cols: cmp.cols, stacked: cmp.stacked, diff: cmp.diff }));
check(cmp.actions.join("|") === "Keep both|Replace mine with this|Skip" && cmp.fit, "Compare offers Keep both, Replace mine with this, Skip", cmp.actions.join("|"));
await shot(page, "v20-compare-360.png");
const mineId = (await bank(page)).find((r) => r.title === "Prawn and pea orzo").id;
await page.evaluate(async (id) => { await window.__recipesTest.storage.saveWeeklyPick({ label: "Week of 14 Dec 2026", weekStart: "2026-12-14", from: "Danny", recipeIds: [id], batchIds: ["cmp"], dismissed: false }); }, mineId);
await click(page, '[data-action="compare-replace"]');
await sleep(1000);
const replaced = await page.evaluate(async (id) => { const r = await window.__recipesTest.storage.getRecipe(id); return r ? { title: r.title, spinach: r.ingredients.some((i) => /spinach/i.test(i.name)) } : null; }, mineId);
const b2 = await bank(page);
check(replaced && replaced.title === "One-pan prawn, pea and lemon orzo" && replaced.spinach && !b2.some((r) => r.title === "Prawn and pea orzo"), "Replace mine swaps content and keeps the same id", JSON.stringify(replaced));
check((await page.evaluate(async (id) => (await window.__recipesTest.storage.listWeeklyPicks()).some((p) => (p.recipeIds || []).includes(id)), mineId)), "weekly pick still links to the replaced recipe");

// Compare -> Keep both (make another similar one)
await page.evaluate(async () => {
  await window.__recipesTest.storage.saveRecipe({ title: "Cod and chorizo stew", servings: 4, ingredients: [{ name: "Cod fillets", quantity: 400, unit: "g" }, { name: "Chorizo", quantity: 60, unit: "g" }, { name: "Butter beans", quantity: 1, unit: "tin" }, { name: "Chopped tomatoes", quantity: 1, unit: "tin" }, { name: "Red pepper", quantity: 1 }], method: "Fry chorizo.\nSimmer with tomatoes and beans.\nAdd cod.", kind: "meal" });
});
await page.reload({ waitUntil: "networkidle0" });
await ready(page);
await go(page, "#/choose");
const cod = await page.evaluate(() => { const c = [...document.querySelectorAll(".suggestion-card")].find((c) => /Cod, chorizo/.test(c.innerText)); return c?.querySelector(".dup-status")?.textContent.trim() || ""; });
check(/^Similar to Cod and chorizo stew/.test(cod), "second similar suggestion detected", cod);
await page.evaluate(() => [...document.querySelectorAll(".suggestion-card")].find((c) => /Cod, chorizo/.test(c.innerText)).querySelector("a.btn-primary").click());
await sleep(900);
await click(page, '[data-action="compare-keep-both"]');
await sleep(1000);
const b3 = await bank(page);
check(b3.some((r) => r.title === "Cod and chorizo stew") && b3.some((r) => r.title === "Cod, chorizo and butter bean stew"), "Keep both keeps mine and adds the suggestion");

// ---- Import: suggestion batch by link ----
const linkBatch = { suggestions: true, batchId: "suggestions-2", label: "Suggestions · 22 Dec 2026", recipes: [
  { title: "Tomato and basil soup", servings: 4, ingredients: [{ name: "Tomatoes", quantity: 800, unit: "g" }], method: ["Cook."] },
  { title: "Mackerel with beetroot and potatoes", servings: 4, kit: "Oven", totalTime: "40 min", ingredients: [{ name: "Mackerel fillets", quantity: 4 }, { name: "Beetroot", quantity: 250, unit: "g" }, { name: "New potatoes", quantity: 600, unit: "g" }], method: ["Roast."] },
] };
await page.goto("about:blank");
await page.goto(base + "#/add?bundlez=" + z(linkBatch), { waitUntil: "networkidle0" });
await ready(page);
await sleep(1200);
const lb = await page.evaluate(() => ({ hash: location.hash, text: document.body.innerText }));
check(lb.hash === "#/choose" && /Suggestions · 22 Dec 2026/.test(lb.text), "a suggestions link adds a batch to Suggested for you", JSON.stringify({ h: lb.hash }));
const exact = await page.evaluate(() => [...document.querySelectorAll(".suggestion-card")].find((c) => /Tomato and basil soup/.test(c.innerText))?.querySelector(".dup-status")?.textContent.trim());
check(exact === "Already in your recipes", "link suggestion with the same title shows 'Already in your recipes'", exact);

// ---- Import: ordinary bundle gets duplicate check + compare ----
const bundle = { recipes: [
  { title: "Slow cooker beef and bean chilli", servings: 4, ingredients: [{ name: "Beef mince", quantity: 500, unit: "g" }, { name: "Kidney beans", quantity: 1, unit: "tin" }], method: ["Cook."] },
  { title: "Beef and bean chilli", servings: 4, ingredients: [{ name: "Beef mince", quantity: 500, unit: "g" }], method: ["Cook."] },
  { title: "Sea bass with fennel", servings: 4, ingredients: [{ name: "Sea bass fillets", quantity: 4 }, { name: "Fennel", quantity: 2 }], method: ["Bake."] },
] };
await page.goto("about:blank");
await page.goto(base + "#/add?bundlez=" + z(bundle), { waitUntil: "networkidle0" });
await sleep(1200);
const cards = await page.evaluate(() => [...document.querySelectorAll(".batch-card")].map((c) => ({ t: c.querySelector(".batch-card-title")?.textContent.trim(), dup: c.querySelector(".dup-status")?.textContent.trim() || "", cmp: Boolean(c.querySelector('a[href^="#/choose/compare/import/"]')) })));
check(cards.length === 3 && cards[0].dup === "Already in your recipes" && cards[0].cmp && /^Similar to/.test(cards[1].dup) && cards[1].cmp && !cards[2].dup, "bundle import flags duplicates/similar recipes with Compare", JSON.stringify(cards));
await shot(page, "v20-import-duplicate-flags-360.png");
// Compare imported similar -> replace
const vanChilli = (await bank(page)).find((r) => r.title === "Slow cooker beef and bean chilli");
await page.evaluate(() => document.querySelector('.batch-card a[href="#/choose/compare/import/0"]').click());
await sleep(900);
check(/Compare/.test(await page.evaluate(() => document.querySelector("h1")?.textContent || "")), "imported recipe Compare opens");
await click(page, '[data-action="compare-replace"]');
await sleep(900);
check((await page.evaluate(() => location.hash)) === "#/import/batch" && /will replace yours/.test(await page.evaluate(() => document.body.innerText)), "Replace marks the imported recipe to replace yours");
await click(page, '[data-action="batch-keep-all"]');
await sleep(500);
const cnt = (await bank(page)).length;
await click(page, '[data-action="save-batch"]');
await sleep(1200);
const b4 = await bank(page);
const replacedRow = await page.evaluate(async (id) => { const r = await window.__recipesTest.storage.getRecipe(id); return r ? { title: r.title, beans: r.ingredients.some((i) => /kidney/i.test(i.name)) } : null; }, vanChilli?.id);
check(b4.length === cnt + 1 && b4.some((r) => r.title === "Sea bass with fennel") && replacedRow && replacedRow.title === "Slow cooker beef and bean chilli" && replacedRow.beans && b4.filter((r) => /slow cooker beef and bean chilli/i.test(r.title)).length === 1, "saving: replaced in place, exact duplicate not added, new one added", JSON.stringify({ all: b4.filter((r) => /chilli/i.test(r.title)), titles: b4.map((r) => r.title).filter((t) => /chilli|Sea bass/i.test(t)), len: b4.length, cnt, replacedRow, vanChilli }));

check(page.__errors.length === 0 && partner.__errors.length === 0, "no page errors", [...page.__errors, ...partner.__errors].join(" | "));
// debug removed
await chrome.close();
console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
