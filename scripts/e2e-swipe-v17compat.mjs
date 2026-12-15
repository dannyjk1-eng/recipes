/**
 * v16 swipe yes/no link: swipe gesture, buttons, undo, summary, share fallback,
 * and the round trip back to Danny (add-back link -> batch review all Keep -> save -> Recipes -> Plan).
 * Run: node scripts/e2e-swipe-v16.mjs   (app on :4173, puppeteer-core in /tmp/pptr)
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
const src = JSON.parse(readFileSync("/workspace/recipes-pdf/ten-easy-recipes.json", "utf8"));
const payload = { from: "Danny", intro: "Danny's asking: which of these should he cook?", recipes: src.recipes || src };
const link = "#/swipe?bundlez=" + b64(deflateRawSync(Buffer.from(JSON.stringify(payload))));
const titles = payload.recipes.map((r) => r.title);

const launch = () => puppeteer.launch({ executablePath: "/usr/bin/google-chrome", headless: true, args: ["--no-sandbox", "--disable-gpu", "--disable-dev-shm-usage", "--hide-scrollbars"], userDataDir: "/tmp/recipe-v16-" + Date.now() + Math.random() });
const noShare = () => { Object.defineProperty(Navigator.prototype, "share", { value: undefined, configurable: true }); Object.defineProperty(Navigator.prototype, "canShare", { value: undefined, configurable: true }); };
const withShare = () => { window.__shared = []; navigator.share = async (data) => { window.__shared.push(data); }; };

async function newPage(chrome, init) {
  const page = await chrome.newPage();
  await page.setViewport({ width: 360, height: 800, deviceScaleFactor: 2 });
  page.setDefaultTimeout(20000);
  page.__errors = [];
  page.on("pageerror", (e) => page.__errors.push(String(e)));
  if (init) await page.evaluateOnNewDocument(init);
  return page;
}
const progress = (page) => page.evaluate(() => document.querySelector(".swipe-progress")?.textContent.trim() || "");
const cardTitle = (page) => page.evaluate(() => document.querySelector(".swipe-title")?.textContent.trim() || "");
const recipeCount = (page) => page.evaluate(async () => (await window.__recipesTest.storage.listRecipes()).length);
const savedTitles = (page) => page.evaluate(async () => (await window.__recipesTest.storage.listRecipes()).map((r) => r.title));

async function drag(page, dir, { release = true, distance = 150 } = {}) {
  const box = await page.evaluate(() => { const r = document.querySelector("[data-swipe-card]").getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + 60 }; });
  await page.mouse.move(box.x, box.y);
  await page.mouse.down();
  const steps = 10;
  for (let i = 1; i <= steps; i++) { await page.mouse.move(box.x + dir * distance * (i / steps), box.y + i); await sleep(15); }
  return async () => { if (release) await page.mouse.up(); };
}

const chrome = await launch();

// ---- Partner's phone, fresh profile, no share sheet (fallback path) ----
const page = await newPage(chrome, noShare);
await page.goto(base + link, { waitUntil: "networkidle0" });
await page.waitForSelector("[data-swipe-card]");
await sleep(600);
check((await page.evaluate(() => location.hash)).startsWith("#/swipe"), "swipe link stays on #/swipe (does not open the import editor)");
check((await progress(page)) === "1 of 10", "progress starts at 1 of 10", await progress(page));
check((await cardTitle(page)) === titles[0], "first card is the first recipe", await cardTitle(page));
const cardInfo = await page.evaluate(() => { const c = document.querySelector(".swipe-card"); return { w: c.getBoundingClientRect().width, text: c.innerText, details: Boolean(c.querySelector("details summary")) }; });
check(cardInfo.w >= 300 && cardInfo.w <= 360, "card is full width at 360px", String(cardInfo.w));
check(/35 min/.test(cardInfo.text) && /Gas hob/.test(cardInfo.text) && /Healthy:/.test(cardInfo.text) && cardInfo.details, "card shows total time, kit, healthy note and details expand");
check(/Danny's asking: which of these should he cook\?/.test(await page.evaluate(() => document.body.innerText)), "intro line from the payload is shown");
check(await page.evaluate(() => getComputedStyle(document.querySelector(".tabbar")).display === "none"), "app tab bar hidden on the swipe page");
check((await page.evaluate(() => document.documentElement.scrollWidth)) <= 360, "no horizontal scroll at 360px");
const before = await recipeCount(page);

// Expand details
await page.click(".swipe-details summary");
check(await page.evaluate(() => document.querySelector(".swipe-details").open && document.querySelectorAll(".swipe-ings li").length > 3), "See ingredients & method expands");
await page.click(".swipe-details summary");

// Mid-swipe screenshot: drag right part way and hold.
const release = await drag(page, 1, { distance: 110 });
await sleep(100);
const mid = await page.evaluate(() => { const c = document.querySelector("[data-swipe-card]"); return { t: c.style.transform, yes: c.classList.contains("is-yes") }; });
check(/translateX/.test(mid.t) && /rotate/.test(mid.t) && mid.yes, "dragging right moves and tilts the card and shows YES", JSON.stringify(mid));
await page.screenshot({ path: join(outDir, "v16-swipe-mid-360.png") });
await page.mouse.up();
await sleep(600);
check((await progress(page)) === "2 of 10" && (await cardTitle(page)) === titles[1], "swiping right past the threshold counts as Yes and shows the next card", await progress(page));

// Swipe left = No
const rel2 = await drag(page, -1, { distance: 150 });
await page.mouse.up();
await sleep(600);
check((await progress(page)) === "3 of 10", "swiping left counts as No", await progress(page));

// Small drag springs back
const rel3 = await drag(page, 1, { distance: 30 });
await page.mouse.up();
await sleep(400);
check((await progress(page)) === "3 of 10", "a short drag does not choose", await progress(page));

// Undo
await page.click('[data-action="swipe-undo"]');
await sleep(300);
check((await progress(page)) === "2 of 10" && (await cardTitle(page)) === titles[1], "Undo goes back to the last card", await progress(page));
// Buttons: card 2 No, then finish with buttons alternating
await page.click('[data-action="swipe-no"]'); await sleep(250);
for (let i = 2; i < 10; i++) { await page.click(i % 2 === 0 ? '[data-action="swipe-yes"]' : '[data-action="swipe-no"]'); await sleep(200); }
await sleep(400);
let text = await page.evaluate(() => document.body.innerText);
check(/Your picks/.test(text), "summary appears after the last card");
// Expected: 1 yes (swipe), 2 no (button after undo), 3 yes, 4 no, 5 yes, 6 no, 7 yes, 8 no, 9 yes, 10 no
const picks = () => page.evaluate(() => [...document.querySelectorAll(".swipe-pick")].map((b) => ({ t: b.querySelector(".swipe-pick-title").textContent.trim(), yes: b.classList.contains("is-yes") })));
let p = await picks();
const yesTitles = p.filter((x) => x.yes).map((x) => x.t);
check(yesTitles.join("|") === [titles[0], titles[2], titles[4], titles[6], titles[8]].join("|"), "summary lists the Yes choices correctly", yesTitles.join("|"));
check(p.filter((x) => !x.yes).length === 5, "summary lists the No choices");
check(/You haven't sent your picks yet/.test(text), "in-page 'You haven't sent your picks yet' note is shown");
const sendBtn = await page.evaluate(() => { const b = document.querySelector(".swipe-send"); const r = b.getBoundingClientRect(); const bar = getComputedStyle(document.querySelector(".swipe-send-bar")).position; const sizes = [...document.querySelectorAll("button, a.btn")].map((x) => x.getBoundingClientRect().width * x.getBoundingClientRect().height); return { label: b.textContent.trim(), w: r.width, h: r.height, bottom: r.bottom, bar, biggest: Math.max(...sizes) >= r.width * r.height - 1, primary: b.classList.contains("btn-primary") }; });
check(sendBtn.label === "Send my picks to Danny" && sendBtn.w >= 320 && sendBtn.h >= 64 && sendBtn.primary, "huge full-width primary 'Send my picks to Danny' button", JSON.stringify(sendBtn));
check(sendBtn.bar === "fixed" && sendBtn.bottom <= 800, "send button is sticky at the bottom and visible", JSON.stringify(sendBtn));
check(sendBtn.biggest, "send button is the largest control on the summary");
check(await page.evaluate(() => Boolean(document.querySelector('[data-action="swipe-whatsapp"]')) && Boolean(document.querySelector('[data-action="swipe-copy"]'))), "without navigator.share, WhatsApp and Copy fallbacks are shown");
const beforeUnloadPrevented = await page.evaluate(() => { const e = new Event("beforeunload", { cancelable: true }); window.dispatchEvent(e); return e.defaultPrevented; });
check(beforeUnloadPrevented, "beforeunload warns before closing without sending");
await page.evaluate(() => window.scrollTo(0, 0));
await page.screenshot({ path: join(outDir, "v16-swipe-summary-360.png") });

// Leave guard
await page.evaluate(() => { location.hash = "#/list"; });
await sleep(500);
check((await page.evaluate(() => location.hash)).startsWith("#/swipe") && /go back again/.test(await page.evaluate(() => document.body.innerText)), "trying to leave before sending is stopped once with a reminder", await page.evaluate(() => location.hash));

// Flip a choice: make recipe 2 (No) a Yes
await page.evaluate((t) => [...document.querySelectorAll(".swipe-pick")].find((b) => b.querySelector(".swipe-pick-title").textContent.trim() === t).click(), titles[1]);
await sleep(300);
p = await picks();
check(p.find((x) => x.t === titles[1])?.yes === true, "tapping a recipe in the summary flips No to Yes");

check((await recipeCount(page)) === before, "swiping did not add recipes to this phone", `${before} -> ${await recipeCount(page)}`);

// Send via Copy fallback
await page.evaluate(() => { window.__copied = ""; navigator.clipboard.writeText = async (t) => { window.__copied = t; }; });
await page.click('[data-action="swipe-copy"]');
await sleep(500);
const copied = await page.evaluate(() => window.__copied);
check(copied.startsWith("Choose your recipes: my picks for Danny") && /Yes, please cook \(6\)/.test(copied) && /No, not for me \(4\)/.test(copied), "copied message lists Yes and No picks", copied.slice(0, 200));
const addLink = (copied.match(/Add these to your recipes and this week's picks:\n(\S+)/) || [])[1] || "";
check(addLink.startsWith("https://dannyjk1-eng.github.io/recipes/#/add?bundlez="), "message contains the labelled add-back link", addLink.slice(0, 80));
console.log("  info  add-back link length", addLink.length, "message length", copied.length);
text = await page.evaluate(() => document.body.innerText);
check(/Sent\? Thanks!/.test(text) && /Send again/.test(text), "after sending: 'Sent? Thanks!' with Send again");
const afterSendUnload = await page.evaluate(() => { const e = new Event("beforeunload", { cancelable: true }); window.dispatchEvent(e); return e.defaultPrevented; });
check(!afterSendUnload, "no close warning after sending");
await page.screenshot({ path: join(outDir, "v16-swipe-sent-360.png") });

// Optional save on partner's phone
await page.click('[data-action="swipe-save"]');
await sleep(800);
const afterSaveTitles = await savedTitles(page);
check((await recipeCount(page)) === before && new Set(afterSaveTitles).size === afterSaveTitles.length && /Saved to your recipes/.test(await page.evaluate(() => document.body.innerText)), "optional 'Save to my recipes': the 10 are already on this phone (seeded into Choose), so none are duplicated", `${before} -> ${await recipeCount(page)}`);
check(page.__errors.length === 0, "no page errors on the partner page", page.__errors.join(" | "));

// ---- Danny's phone: open the add-back link ----
const danny = await newPage(chrome, withShare);
await danny.goto(base, { waitUntil: "networkidle0" });
await danny.waitForFunction(() => window.__recipesTest && window.__recipesTest.state.ready);
const dannyBefore = await savedTitles(danny);
const hash = addLink.slice(addLink.indexOf("#"));
await danny.goto(base + hash, { waitUntil: "networkidle0" });
await sleep(1200);
check((await danny.evaluate(() => location.hash)) === "#/import/batch", "add-back link opens #/import/batch", await danny.evaluate(() => location.hash));
const cards = await danny.evaluate(() => [...document.querySelectorAll(".batch-card")].map((c) => ({ t: c.querySelector(".batch-card-title")?.textContent.trim(), d: c.querySelector(".batch-decision")?.textContent.trim() })));
const expectedYes = [titles[0], titles[1], titles[2], titles[4], titles[6], titles[8]];
check(cards.length === 10 && expectedYes.every((t) => cards.some((c) => c.t === t)), "batch review lists all 10 recipes including the 6 Yes ones", JSON.stringify(cards));
check(cards.every((c) => c.d === "Keeping"), "all Yes recipes are ticked Keep by default", JSON.stringify(cards.map((c) => c.d)));
check(await danny.evaluate(() => document.querySelector("#batch-onthego")?.checked === false), "Yes recipes are not saved as On the Go");
await danny.screenshot({ path: join(outDir, "v16-addback-review-360.png") });
await danny.click('[data-action="save-batch"]');
await sleep(1000);
const dannyAfter = await danny.evaluate(async () => (await window.__recipesTest.storage.listRecipes()).map((r) => ({ title: r.title, kind: r.kind, kit: r.kitNeeded })));
check(expectedYes.every((t) => dannyAfter.some((r) => r.title === t)) && titles.every((t) => dannyAfter.filter((r) => r.title === t).length === 1), "saving adds the Yes recipes to Recipes", JSON.stringify(dannyAfter.map((r) => r.title)));
const soup = await danny.evaluate(async (t) => { const s = window.__recipesTest.storage; const r = (await s.listRecipes()).find((x) => x.title === t); const full = r && s.getRecipe ? await s.getRecipe(r.id) : r; return full; }, titles[0]);
check(soup && soup.kind === "meal", "saved Yes recipe is a meal", JSON.stringify(soup && { kind: soup.kind, kit: soup.kitNeeded }));
await danny.evaluate(() => { location.hash = "#/recipes"; });
await sleep(800);
const recipesText = await danny.evaluate(() => document.body.innerText);
check(expectedYes.every((t) => recipesText.includes(t)), "Yes recipes appear in the Recipes list");
await danny.evaluate(() => { location.hash = "#/plan"; });
await sleep(900);
const planOpts = await danny.evaluate(() => [...document.querySelectorAll('select[data-action="set-meal"] option')].map((o) => o.textContent.trim()));
check(expectedYes.every((t) => planOpts.includes(t)), "Yes recipes are available to choose in the weekly Plan", planOpts.join("|").slice(0, 300));
const chosen = await danny.evaluate((t) => { const sel = document.querySelector('select[data-action="set-meal"]'); const opt = [...sel.options].find((o) => o.textContent.trim() === t); sel.value = opt.value; sel.dispatchEvent(new Event("change", { bubbles: true })); return sel.getAttribute("data-day"); }, titles[0]);
await sleep(900);
await danny.reload({ waitUntil: "networkidle0" });
await danny.evaluate(() => { location.hash = "#/plan"; });
await sleep(900);
const planned = await danny.evaluate((day) => { const sel = document.querySelector(`select[data-action="set-meal"][data-day="${day}"]`); return sel ? sel.options[sel.selectedIndex]?.textContent.trim() : ""; }, chosen);
check(planned === titles[0], "a Yes recipe can be added to the weekly plan and stays there", planned);
check(danny.__errors.length === 0, "no page errors on Danny's page", danny.__errors.join(" | "));

// ---- Share sheet path ----
const sharer = await newPage(chrome, withShare);
await sharer.goto(base + link.replace("bundlez", "bundlez"), { waitUntil: "networkidle0" });
await sharer.waitForSelector("[data-swipe-card]");
for (let i = 0; i < 10; i++) { await sharer.click(i < 3 ? '[data-action="swipe-yes"]' : '[data-action="swipe-no"]'); await sleep(180); }
await sleep(300);
check(await sharer.evaluate(() => !document.querySelector('[data-action="swipe-whatsapp"]')), "with navigator.share, no fallback buttons are needed");
await sharer.click(".swipe-send");
await sleep(600);
const shared = await sharer.evaluate(() => window.__shared);
check(shared.length === 1 && /Yes, please cook \(3\)/.test(shared[0].text) && /Add these to your recipes and this week's picks:/.test(shared[0].text), "Send uses navigator.share with the picks and the add-back link", JSON.stringify(shared).slice(0, 200));
check(/Sent\? Thanks!/.test(await sharer.evaluate(() => document.body.innerText)), "share path shows Sent? Thanks!");

// Plain bundle= also works
const plain = await newPage(chrome, noShare);
await plain.goto(base + "#/swipe?bundle=" + b64(Buffer.from(JSON.stringify(payload))), { waitUntil: "networkidle0" });
await plain.waitForSelector("[data-swipe-card]").catch(() => {});
check((await cardTitle(plain)) === titles[0], "plain bundle= swipe link works");

await chrome.close();
console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
