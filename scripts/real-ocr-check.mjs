// Optional manual check of the real on-device OCR with your own card photos (needs internet once for the OCR files).
// Usage: node scripts/real-ocr-check.mjs front.jpg back.jpg   (serve the app first: python3 -m http.server 4173; set PPTR to puppeteer-core path)
import { writeFileSync } from "node:fs";
const puppeteer = (await import(process.env.PPTR || "puppeteer-core")).default;
const files = process.argv.slice(2);
const chrome = await puppeteer.launch({ executablePath: "/usr/bin/google-chrome", headless: true,
  args: ["--no-sandbox","--disable-gpu","--disable-dev-shm-usage"], userDataDir: (process.env.TMPDIR || "/tmp") + "/hf-check-" + Date.now() });
const page = await chrome.newPage();
await page.setViewport({ width: 360, height: 800, deviceScaleFactor: 2 });
page.setDefaultTimeout(240000);
const errors = [];
page.on("pageerror", (e) => errors.push(String(e)));
page.on("console", (m) => { if (m.type() === "error") errors.push(m.text()); });
await page.goto("http://127.0.0.1:4173/#/hellofresh/scan", { waitUntil: "networkidle0" });
await page.waitForFunction(() => window.__recipesTest && window.__recipesTest.state.ready);
const input = await page.$("#hf-gallery");
await input.uploadFile(...files);
await page.waitForFunction((n) => window.__recipesTest.state.hf.photos.filter(Boolean).length >= n, {}, files.length);
const t0 = Date.now();
await page.click('[data-action="hf-read"]');
await page.waitForFunction(() => location.hash.startsWith("#/edit/new") || window.__recipesTest.state.hf.error);
const secs = ((Date.now() - t0) / 1000).toFixed(1);
const out = await page.evaluate(() => { const s = window.__recipesTest.state; return { err: s.hf.error, draft: s.draft && { ...s.draft, image: s.draft.image ? s.draft.image.length : 0, hf: { ...s.draft.hf, raw: undefined } } }; });
console.log("secs", secs, "errors", errors);
console.log(JSON.stringify({ err: out.err, title: out.draft?.title, servings: out.draft?.servings, cook: out.draft?.cookTime, kit: out.draft?.kitNeeded, img: out.draft?.image, ing: out.draft?.ingredients.map((i) => `${i.name} ${i.quantity ?? "?"}${i.unit || ""}`), warn: out.draft?.hf?.warnings, methodChars: out.draft?.method?.length }, null, 1));
if (process.env.SHOT) { await new Promise(r=>setTimeout(r,400)); await page.screenshot({ path: process.env.SHOT, fullPage: true }); }
await chrome.close();
