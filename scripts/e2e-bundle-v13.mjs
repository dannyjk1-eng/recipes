/**
 * Browser flow test + 360px screenshots for v13 multi-recipe bundle links.
 * Run: node scripts/e2e-bundle-v13.mjs   (needs the app served on :4173 and puppeteer-core in /tmp/pptr)
 */
import { mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { deflateRawSync } from "node:zlib";
import puppeteer from "/tmp/pptr/node_modules/puppeteer-core/lib/puppeteer/puppeteer-core.js";

const here = dirname(fileURLToPath(import.meta.url));
const outDir = join(here, "..", "screenshots");
mkdirSync(outDir, { recursive: true });
const base = process.env.APP_URL || "http://127.0.0.1:4173/";
let passed = 0, failed = 0;
const check = (c, n, d) => { if (c) { passed++; console.log("  ok  " + n); } else { failed++; console.log("  FAIL  " + n + (d ? " — " + d : "")); } };
const b64url = (buf) => Buffer.from(buf).toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const encode = (obj) => b64url(Buffer.from(JSON.stringify(obj), "utf8"));
const encodeZ = (obj) => b64url(deflateRawSync(Buffer.from(JSON.stringify(obj), "utf8")));

const lunch = (n, extra = {}) => ({
  title: `Van lunch ${n}`, servings: 1, kind: "onthego", potSize: n === 1 ? "3 L" : "2.8 L",
  kitNeeded: "2.8 L Instant Pot, travel spork", pressureRelease: "Natural release 10 minutes",
  ingredients: [{ quantity: 150, unit: "g", name: "basmati rice" }, { quantity: 250, unit: "ml", name: "water" }, { quantity: 200, unit: "g", name: "diced chicken thigh" }],
  method: `Pressure cook on high for ${8 + n} minutes. Natural release 10 minutes.`, tags: ["van lunch"], ...extra,
});
const five = [1, 2, 3, 4, 5].map((n) => lunch(n));

const chrome = await puppeteer.launch({ executablePath: "/usr/bin/google-chrome", headless: true, args: ["--no-sandbox", "--disable-gpu", "--disable-dev-shm-usage", "--hide-scrollbars"], userDataDir: "/tmp/recipe-v13b-profile-" + Date.now() });
const page = await chrome.newPage();
await page.setViewport({ width: 360, height: 800, deviceScaleFactor: 2 });
page.setDefaultTimeout(20000);
const errors = [];
page.on("pageerror", (e) => errors.push(String(e)));
const shot = async (n) => { await new Promise((r) => setTimeout(r, 350)); await page.screenshot({ path: join(outDir, n) }); };
const open = async (hash) => { await page.goto(base + hash, { waitUntil: "networkidle0" }); await new Promise((r) => setTimeout(r, 700)); };
const cards = () => page.evaluate(() => [...document.querySelectorAll(".batch-card")].map((c) => ({
  title: c.querySelector(".batch-card-title")?.textContent.trim(),
  decision: c.querySelector(".batch-decision")?.textContent.trim(),
  keep: Boolean(c.querySelector('[data-action="batch-keep"]')),
  skip: Boolean(c.querySelector('[data-action="batch-skip"]')),
  preview: Boolean(c.querySelector("details")),
  meta: [...c.querySelectorAll(".muted")].map((m) => m.textContent.trim()).join(" "),
})));
const saved = () => page.evaluate(async () => (await window.__recipesTest.storage.listRecipes()).map((r) => ({ title: r.title, kind: r.kind, potSize: r.potSize, kitNeeded: r.kitNeeded, pressureRelease: r.pressureRelease })));

await page.goto(base, { waitUntil: "networkidle0" });
await page.waitForFunction(() => window.__recipesTest && window.__recipesTest.state.ready);

// Array bundle.
const link = "#/add?bundle=" + encode(five);
console.log("array bundle link length", link.length);
await open(link);
check((await page.evaluate(() => location.hash)) === "#/import/batch", "array bundle opens #/import/batch", await page.evaluate(() => location.hash));
let c = await cards();
check(c.length === 5, "all 5 recipes listed", String(c.length));
check(c.every((x) => x.decision === "Not decided" && x.keep && x.skip), "each recipe has Keep and Skip and starts undecided", JSON.stringify(c));
check(c.every((x) => x.preview), "each recipe has an expandable preview");
check(/Kit: 2.8 L Instant Pot/.test(c[0].meta) && /Pressure: Natural release/.test(c[0].meta) && /Pot: 3 L/.test(c[0].meta), "preview shows kit, pressure release and pot size", c[0].meta);
check(await page.evaluate(() => document.querySelector("#batch-onthego")?.checked === true), "'Save as On the Go' is ticked for onthego recipes");
check(await page.evaluate(() => document.querySelector('[data-action="save-batch"]').disabled), "Save is disabled until something is kept");
check((await page.evaluate(() => document.documentElement.scrollWidth)) <= 360, "no horizontal scroll at 360px");
await shot("v13-bundle-review-360.png");
await page.evaluate(() => document.querySelector(".batch-card details").setAttribute("open", ""));
await shot("v13-bundle-preview-360.png");

// Keep 1 and 3, skip 2.
const tap = (action, i) => page.evaluate((a, k) => document.querySelector(`[data-action="${a}"][data-i="${k}"]`).click(), action, i);
await tap("batch-keep", 0);
await new Promise((r) => setTimeout(r, 300));
await tap("batch-skip", 1);
await new Promise((r) => setTimeout(r, 300));
await tap("batch-keep", 2);
await new Promise((r) => setTimeout(r, 300));
c = await cards();
check(c[0].decision === "Keeping" && c[1].decision === "Skipping" && c[2].decision === "Keeping" && c[3].decision === "Not decided", "Keep and Skip choices register", JSON.stringify(c.map((x) => x.decision)));
check(/Save 2 kept recipes/.test(await page.evaluate(() => document.querySelector('[data-action="save-batch"]').textContent)), "save button counts kept recipes");
await shot("v13-bundle-choices-360.png");
await page.click('[data-action="save-batch"]');
await new Promise((r) => setTimeout(r, 800));
let all = await saved();
const titles = all.map((r) => r.title);
check(titles.includes("Van lunch 1") && titles.includes("Van lunch 3") && !titles.includes("Van lunch 2") && !titles.includes("Van lunch 4") && !titles.includes("Van lunch 5"), "only kept recipes are saved", titles.join("|"));
const one = all.find((r) => r.title === "Van lunch 1");
check(one && one.kind === "onthego" && one.potSize === "3 L" && one.kitNeeded === "2.8 L Instant Pot, travel spork" && one.pressureRelease === "Natural release 10 minutes", "kind, potSize, kitNeeded and pressureRelease kept from the bundle", JSON.stringify(one));

// {recipes:[...]} with bundlez.
const z = "#/add?bundlez=" + encodeZ({ recipes: [lunch(6), lunch(7)] });
console.log("bundlez link length", z.length, "vs plain", ("#/add?bundle=" + encode({ recipes: [lunch(6), lunch(7)] })).length);
await open(z);
c = await cards();
check((await page.evaluate(() => location.hash)) === "#/import/batch" && c.length === 2 && c.every((x) => x.decision === "Not decided"), "{recipes:[...]} bundlez opens the review, unticked", JSON.stringify(c));
await page.click('[data-action="batch-keep-all"]');
await new Promise((r) => setTimeout(r, 300));
await page.click('[data-action="save-batch"]');
await new Promise((r) => setTimeout(r, 800));
all = await saved();
check(all.some((r) => r.title === "Van lunch 6") && all.some((r) => r.title === "Van lunch 7"), "Keep all then save stores both");

// Plain {recipes:[...]} bundle.
await open("#/add?bundle=" + encode({ recipes: [lunch(8)] }));
check((await cards()).length === 1, "object bundle with one recipe still opens the review");

// Single-object bundle behaves as before.
await open("#/add?bundle=" + encode({ title: "Single bundle soup", servings: 2, ingredients: ["1 onion"], method: "Cook." }));
const h = await page.evaluate(() => location.hash);
check(h.startsWith("#/edit/new") && (await page.evaluate(() => document.querySelector("#ed-title")?.value)) === "Single bundle soup", "single-object bundle still opens the edit screen", h);

// Non-onthego bundle does not pre-tick On the Go.
await open("#/add?bundle=" + encode([{ title: "Plain meal A", servings: 2, ingredients: ["1 onion"], method: "Cook." }, { title: "Plain meal B", servings: 2, ingredients: ["1 onion"], method: "Cook." }]));
check(await page.evaluate(() => document.querySelector("#batch-onthego")?.checked === false), "On the Go not pre-ticked for ordinary recipes");

check(errors.length === 0, "no page errors", errors.join(" | "));
await chrome.close();
console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
