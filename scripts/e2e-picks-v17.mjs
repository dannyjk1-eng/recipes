/**
 * v17: Choose your recipes round trip, weekly picks, custom selection and swipe metrics. 360px screenshots.
 * Run: node scripts/e2e-picks-v17.mjs   (app on :4173, puppeteer-core in /tmp/pptr)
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
const src = JSON.parse(readFileSync("/workspace/recipes-pdf/ten-easy-recipes.json", "utf8"));
const payload = { from: "Danny", intro: "Danny's asking: which of these should he cook?", recipes: src.recipes || src };
const link = "#/swipe?bundlez=" + b64(deflateRawSync(Buffer.from(JSON.stringify(payload))));
const titles = payload.recipes.map((r) => r.title);

const chrome = await puppeteer.launch({ protocolTimeout: 20000, executablePath: "/usr/bin/google-chrome", headless: true, args: ["--no-sandbox", "--disable-gpu", "--disable-dev-shm-usage", "--hide-scrollbars"], userDataDir: "/tmp/recipe-v17-" + Date.now() });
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
const recipes = (page) => page.evaluate(async () => (await window.__recipesTest.storage.listRecipes()).map((r) => ({ id: r.id, title: r.title })));
const go = async (page, h) => { await page.evaluate((x) => { location.hash = x; }, h); await sleep(800); };

// ---- Partner swipes ----
const partner = await newPage();
await partner.goto(base + link, { waitUntil: "networkidle0" });
await partner.waitForSelector("[data-swipe-card]");
await sleep(500);
check((await partner.title()) === "Choose your recipes", "document title is 'Choose your recipes'", await partner.title());
for (let i = 0; i < 10; i++) { await partner.click(i % 2 === 0 ? '[data-action="swipe-yes"]' : '[data-action="swipe-no"]'); await sleep(180); }
await sleep(300);
await partner.screenshot({ path: join(outDir, "v17-swipe-summary-360.png") });
check(/Send my picks to Danny/.test(await partner.evaluate(() => document.querySelector(".swipe-send")?.textContent || "")), "summary still has the big send button");
await partner.click('[data-action="swipe-copy"]');
await sleep(400);
const msg = await partner.evaluate(() => window.__copied);
check(msg.startsWith("Choose your recipes: my picks for Danny") && /Yes, please cook \(5\)/.test(msg) && /No, not for me \(5\)/.test(msg), "message intro uses the new name and keeps Yes/No lists", msg.slice(0, 80));
const addLink = (msg.match(/Add these to your recipes and this week's picks:\n(\S+)/) || [])[1] || "";
check(Boolean(addLink), "message has the renamed link label");
const back = addLink ? decodeZ(addLink.split("bundlez=")[1]) : {};
check(back.recipes?.length === 10 && back.recipes.filter((r) => r.picked).length === 5 && back.picksLabel === "Week of 14 Dec 2026" && back.from === "Danny" && Boolean(back.batchId), "link carries all 10 recipes, 5 picked, week label, from and batch id", JSON.stringify({ n: back.recipes?.length, label: back.picksLabel }));
check(back.recipes?.every((r) => (Array.isArray(r.method) ? r.method.length : String(r.method || "").length)), "methods kept (link not too long)");
console.log("  info  add-back link length", addLink.length);

// ---- Danny imports ----
const danny = await newPage();
await danny.goto(base, { waitUntil: "networkidle0" });
await danny.waitForFunction(() => window.__recipesTest && window.__recipesTest.state.ready);
await sleep(500);
const before = await recipes(danny);
await danny.goto(base + addLink.slice(addLink.indexOf("#")), { waitUntil: "networkidle0" });
await sleep(1200);
let cards = await danny.evaluate(() => [...document.querySelectorAll(".batch-card")].map((c) => ({ t: c.querySelector(".batch-card-title")?.textContent.trim(), d: c.querySelector(".batch-decision")?.textContent.trim(), badge: Boolean(c.querySelector(".week-pick-badge")) })));
check((await danny.evaluate(() => location.hash)) === "#/import/batch" && cards.length === 10, "link opens batch review with all 10 recipes", String(cards.length));
check(cards.every((c) => c.d === "Keeping"), "all 10 are Keep by default");
check(cards.filter((c) => c.badge).map((c) => c.t).join("|") === titles.filter((_, i) => i % 2 === 0).join("|"), "'This week's pick' badge on the 5 picked recipes", JSON.stringify(cards.filter((c) => c.badge).map((c) => c.t)));
await danny.screenshot({ path: join(outDir, "v17-import-badges-360.png") });
await danny.evaluate(() => document.querySelector('[data-action="save-batch"]').click());
await sleep(1200);
let after = await recipes(danny);
const newOnes = titles.filter((t) => !before.some((r) => r.title === t));
check(titles.every((t) => after.some((r) => r.title === t)), "all 10 recipes are in Recipes after save");
check(after.length === before.length + newOnes.length, "no duplicates for recipes that already existed", `${before.length} -> ${after.length}, new ${newOnes.length}`);
check((await danny.evaluate(() => location.hash)) === "#/plan", "after saving picks, Plan opens", await danny.evaluate(() => location.hash));
const card = await danny.evaluate(() => { const c = document.querySelector(".picks-card"); return c ? { text: c.innerText, items: [...c.querySelectorAll(".picks-item .picks-title")].map((a) => a.textContent.trim()), add: c.querySelectorAll('[data-action="pick-add-to-plan"]').length, past: Boolean(c.querySelector('a[href="#/picks"]')), fav: Boolean(c.querySelector('a[href="#/favourites"]')) } : null; });
check(card && card.items.length === 5 && /Week of 14 Dec 2026/.test(card.text), "Plan shows 'This week's picks' card with the 5 picked recipes and week label", JSON.stringify(card));
check(card && card.add === 5 && card.past && card.fav, "each pick has Add to plan; card links to past picks and Favourites");
check((await danny.evaluate(() => document.documentElement.scrollWidth)) <= 360, "Plan fits 360px");
await danny.evaluate(() => window.scrollTo(0, 0));
await danny.screenshot({ path: join(outDir, "v17-plan-picks-360.png") });

// Add one to plan
await danny.click('.picks-card [data-action="pick-add-to-plan"]');
await sleep(700);
const addedTitle = card.items[0];
const planned = await danny.evaluate(() => [...document.querySelectorAll(".plan-day")].map((d) => d.innerText).join(" | "));
check(planned.includes(addedTitle) && /On this plan/.test(await danny.evaluate(() => document.querySelector(".picks-card").innerText)), "Add to plan puts the pick on the first free day", planned.slice(0, 200));

// Recipes filter chip
await go(danny, "#/recipes?kind=meal");
check(await danny.evaluate(() => [...document.querySelectorAll(".chip-scroll a.chip")].some((a) => /This week's picks/.test(a.textContent))), "Recipes has a 'This week's picks' chip");
await danny.evaluate(() => [...document.querySelectorAll(".chip-scroll a.chip")].find((a) => /This week's picks/.test(a.textContent)).click());
await sleep(800);
const shown = await danny.evaluate(() => [...document.querySelectorAll(".recipe-card h2")].map((h) => h.textContent.trim()));
check(shown.length === 5 && card.items.every((t) => shown.includes(t)), "chip filters Recipes to the 5 picks", JSON.stringify(shown));

// Recipe detail line
const soupId = after.find((r) => r.title === titles[0]).id;
await go(danny, "#/recipe/" + soupId);
check(/Picked 1 of 1 time/.test(await danny.evaluate(() => document.querySelector(".picked-line")?.textContent || "")), "recipe detail shows 'Picked 1 of 1 time'", await danny.evaluate(() => document.querySelector(".picked-line")?.textContent || ""));

// Re-import same link: no duplicates, no double count
const countBefore = (await recipes(danny)).length;
await danny.goto(base + addLink.slice(addLink.indexOf("#")), { waitUntil: "networkidle0" });
await sleep(1200);
await danny.evaluate(() => document.querySelector('[data-action="save-batch"]').click());
await sleep(1200);
check((await recipes(danny)).length === countBefore, "re-importing the same link does not duplicate recipes", `${countBefore} -> ${(await recipes(danny)).length}`);
const results = await danny.evaluate(async () => (await window.__recipesTest.storage.listSwipeResults()).length);
check(results === 10, "re-importing the same link does not double-count metrics", String(results));
const weeks = await danny.evaluate(async () => (await window.__recipesTest.storage.listWeeklyPicks()).length);
check(weeks === 1, "re-importing does not add a second week record", String(weeks));

// Second batch with different choices, to give metrics variety
const partner2 = await newPage();
await partner2.goto(base + link, { waitUntil: "networkidle0" });
await partner2.waitForSelector("[data-swipe-card]");
for (let i = 0; i < 10; i++) { await partner2.click(i < 2 || i === 5 ? '[data-action="swipe-yes"]' : '[data-action="swipe-no"]'); await sleep(150); }
await sleep(300);
await partner2.click('[data-action="swipe-copy"]');
await sleep(400);
const msg2 = await partner2.evaluate(() => window.__copied);
const add2 = (msg2.match(/Add these to your recipes and this week's picks:\n(\S+)/) || [])[1] || "";
await danny.goto("about:blank");
await danny.goto(base + add2.slice(add2.indexOf("#")), { waitUntil: "networkidle0" });
await sleep(1200);
await danny.evaluate(() => document.querySelector('[data-action="save-batch"]').click());
await sleep(1200);
check((await danny.evaluate(async () => (await window.__recipesTest.storage.listSwipeResults()).length)) === 20, "a second, different batch is counted");
check((await recipes(danny)).length === countBefore, "second batch links existing recipes without duplicates");

// Favourites
await go(danny, "#/more");
check(await danny.evaluate(() => Boolean(document.querySelector('a[href="#/favourites"]'))), "More links to Favourites");
await go(danny, "#/favourites");
const fav = await danny.evaluate(() => ({ text: document.body.innerText, top: [...document.querySelectorAll(".fav-top .fav-row .picks-title")].map((a) => a.textContent.trim()) }));
check(/Most picked/.test(fav.text) && /Never picked/.test(fav.text) && /All recipes offered/.test(fav.text), "Favourites shows Most picked, all recipes and Never picked");
check(fav.top.length === 3 && fav.top[0] === titles[0], "Most picked top 3 sorted by yes %", JSON.stringify(fav.top));
check(/%/.test(fav.text) && /offered 2/.test(fav.text), "Favourites shows yes % and times offered");
await danny.screenshot({ path: join(outDir, "v17-favourites-360.png") });
await go(danny, "#/recipe/" + soupId);
check(/Picked 2 of 2 times/.test(await danny.evaluate(() => document.querySelector(".picked-line")?.textContent || "")), "detail line updates to 'Picked 2 of 2 times'");

// Past picks: dismiss and clear
await go(danny, "#/picks");
check((await danny.evaluate(() => document.querySelectorAll(".picks-week").length)) === 1, "past picks lists the week");

// ---- Custom selection (v19: moved to the Choose tab) ----
await go(danny, "#/recipes?kind=meal");
check(!(await danny.evaluate(() => Boolean(document.querySelector('[data-action="choose-start"]')))), "Recipes no longer has the 'Choose your recipes' action");
await go(danny, "#/choose");
await danny.evaluate(async () => { const st = window.__recipesTest.storage; const l = await st.getChooseShortlist(); await st.saveChooseShortlist({ ...l, ids: [] }); });
await danny.reload({ waitUntil: "networkidle0" });
await danny.waitForFunction(() => window.__recipesTest && window.__recipesTest.state.ready);
await go(danny, "#/choose/add");
await sleep(500);
await danny.evaluate(() => { const s = document.querySelector("#choose-pick-search"); s.value = "soup"; s.dispatchEvent(new Event("input", { bubbles: true })); });
await sleep(700);
await danny.evaluate(() => { const b = [...document.querySelectorAll('[data-action="choose-pick-toggle"]')].find((x) => !x.disabled); b.click(); });
await sleep(400);
await danny.evaluate(() => { const s = document.querySelector("#choose-pick-search"); s.value = ""; s.dispatchEvent(new Event("input", { bubbles: true })); });
await sleep(700);
for (let k = 0; k < 2; k++) {
  await danny.evaluate(() => { const b = [...document.querySelectorAll('[data-action="choose-pick-toggle"]')].find((x) => !x.checked && !x.disabled); b.click(); });
  await sleep(300);
}
await danny.evaluate(() => document.querySelector('[data-action="choose-pick-add"]').click());
await sleep(900);
await danny.evaluate(() => { const d = document.querySelector(".choose-message"); if (d) d.open = true; });
await sleep(200);
const bar = await danny.evaluate(() => { const b = document.querySelector(".choose-send-bar"); return b ? { text: b.querySelector(".choose-send").textContent.trim(), pos: getComputedStyle(b).position, from: document.querySelector("#choose-from").value, intro: document.querySelector("#choose-intro").value } : null; });
check(bar && bar.text === "Send 3 to choose" && bar.pos === "static", "Choose tab: 'Send 3 to choose' button for the 3 added recipes", JSON.stringify(bar));
check(bar && bar.from === "Danny" && /Danny's asking/.test(bar.intro), "From defaults to Danny and intro is editable");
await danny.evaluate(() => { const f = document.querySelector("#choose-from"); f.value = "Dan"; f.dispatchEvent(new Event("input", { bubbles: true })); });
await danny.screenshot({ path: join(outDir, "v17-choose-bar-360.png"), timeout: 15000 }).catch((e) => console.log("  info  screenshot failed", e.message));
await danny.evaluate(() => document.querySelector('[data-action="choose-send"]').click());
await sleep(800);
const fallback = await danny.evaluate(() => ({ wa: Boolean(document.querySelector(".choose-fallback a")), copy: Boolean(document.querySelector('[data-action="choose-copy"]')) }));
check(fallback.wa && fallback.copy, "without share sheet, WhatsApp and Copy fallbacks appear");
await danny.evaluate(() => document.querySelector('[data-action="choose-copy"]').click());
await sleep(400);
const chooseText = await danny.evaluate(() => window.__copied);
const chooseUrl = (chooseText.match(/#\/swipe\?bundlez=(\S+)/) || [])[1] || "";
const choosePayload = chooseUrl ? decodeZ(chooseUrl) : {};
check(choosePayload.recipes?.length === 3 && choosePayload.from === "Dan", "choose link holds the 3 selected recipes and the edited name", JSON.stringify({ n: choosePayload.recipes?.length, from: choosePayload.from }));
console.log("  info  choose link length", chooseUrl.length + 60);
await go(danny, "#/more");
await go(danny, "#/choose");
await danny.evaluate(() => { const d = document.querySelector(".choose-message"); if (d) d.open = true; });
await sleep(200);
check((await danny.evaluate(() => document.querySelector("#choose-from").value)) === "Dan", "edited name is remembered");
// partner opens the custom link
await partner.goto("about:blank");
await partner.goto(base + "#/swipe?bundlez=" + chooseUrl, { waitUntil: "networkidle0" });
await partner.waitForSelector("[data-swipe-card]").catch(() => {});
check((await partner.evaluate(() => document.querySelector(".swipe-progress")?.textContent.trim())) === "1 of 3" && /Send|Yes/.test(await partner.evaluate(() => document.body.innerText)), "partner can open the custom selection link");

check(partner.__errors.length === 0 && danny.__errors.length === 0, "no page errors", [...partner.__errors, ...danny.__errors].join(" | "));
await chrome.close();
console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
