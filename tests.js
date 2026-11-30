import { readFileSync } from "node:fs";
import "/tmp/fidb/node_modules/fake-indexeddb/auto/index.mjs";
import * as storage from "./js/storage.js";
import { parseJsonLd, parseJsonLdFromHtml, parsePastedText, parseIngredientLine, parseOcrText, extractRecipeUrl, decodeEntities, guessAisle, parseRecipeFromHtml, parseHtmlRecipeHeuristic } from "./js/parse-recipe.js";
import { scaleIngredients, mergeListItems, groupByAisle, normaliseName } from "./js/list-logic.js";
import { convertQuantity, formatQuantity, parseNumber, METRIC, IMPERIAL, unitToChoice, choiceToUnit, convertMethodText, staysAsWritten, UK_PINT_ML } from "./js/units.js";
import { fetchPageViaProxies, CORS_PROXIES, fetchRecipeFromUrl } from "./js/sync.js";
import worker, { isSafeTargetUrl, isBlockedHostname, isAllowedOrigin, extractRecipeFromHtml, importRecipe, handleFutureScan, corsHeaders } from "./cloudflare/worker.js";

let passed = 0;
let failed = 0;

function assert(cond, name, detail) {
  if (cond) {
    passed += 1;
    console.log("  ok  " + name);
  } else {
    failed += 1;
    console.log("  FAIL  " + name + (detail ? " — " + detail : ""));
  }
}

function section(title) {
  console.log("\n" + title);
}

section("Units");
assert(parseNumber("½") === 0.5, "parse ½");
assert(parseNumber("1 1/2") === 1.5, "parse 1 1/2");
const fiveHundred = convertQuantity(500, "g", IMPERIAL);
assert(fiveHundred.unit === "lb" && Math.abs(fiveHundred.quantity - 1.1) < 0.05, "500 g is about 1.1 lb", JSON.stringify(fiveHundred));
const small = convertQuantity(100, "g", IMPERIAL);
assert(small.unit === "oz" && Math.abs(small.quantity - 3.53) < 0.1, "100 g is about 3.5 oz", JSON.stringify(small));
assert(convertQuantity(1, "pint", METRIC).unit === "ml" || convertQuantity(1, "pint", METRIC).unit === "l", "pint to metric");
assert(Math.abs(convertQuantity(1, "kg", METRIC).quantity - 1) < 0.001 && convertQuantity(1, "kg", METRIC).unit === "kg", "1 kg stays kg");
assert(formatQuantity(0.5, "tsp") === "½ tsp", "format half teaspoon", formatQuantity(0.5, "tsp"));
assert(convertQuantity(2, "pinch", METRIC).unit === "pinch" || convertQuantity(2, "pinch", METRIC).unit === "pinch", "pinch stays written");
assert(UK_PINT_ML === 568, "UK pint is 568 ml");
const pintMl = convertQuantity(1, "pint", METRIC);
assert(pintMl.unit === "ml" && pintMl.quantity === 568, "1 pint is 568 ml", JSON.stringify(pintMl));
assert(convertQuantity(568, "ml", IMPERIAL).unit === "pint" && convertQuantity(568, "ml", IMPERIAL).quantity === 1, "568 ml is 1 pint");
const oz40 = convertQuantity(40, "g", IMPERIAL);
assert(oz40.unit === "oz" && oz40.quantity === 1.5, "oz rounds to the nearest 0.5", JSON.stringify(oz40));
const lb500 = convertQuantity(500, "g", IMPERIAL);
assert(lb500.unit === "lb" && lb500.quantity === 1.1, "lb to 1 decimal place", JSON.stringify(lb500));
const fromOz = convertQuantity(4, "oz", METRIC);
assert(fromOz.unit === "g" && fromOz.quantity === 115, "g nearest 5 above 100 when converting", JSON.stringify(fromOz));
const stayG = convertQuantity(103, "g", METRIC);
assert(stayG.unit === "g" && stayG.quantity === 103, "stored grams are not re-rounded in metric", JSON.stringify(stayG));
const cup = convertQuantity(1, "cup", IMPERIAL);
assert(cup.unit === "cup" && cup.quantity === 1, "cups stay as written", JSON.stringify(cup));
assert(staysAsWritten("tbsp") && staysAsWritten("tsp") && staysAsWritten("to taste"), "spoons and to taste stay as written");
const inch = convertQuantity(2.54, "cm", IMPERIAL);
assert(inch.unit === "inch" && Math.abs(inch.quantity - 1) < 0.05, "2.54 cm is about 1 inch", JSON.stringify(inch));
const backCm = convertQuantity(1, "inch", METRIC);
assert(backCm.unit === "cm" && Math.abs(backCm.quantity - 2.5) <= 0.1, "1 inch is about 2.5 cm", JSON.stringify(backCm));

section("Method text conversion");
const method = "Bake at 180°C (gas mark 4) for 20 minutes. Roll to 2.5 cm thick.";
const imperialMethod = convertMethodText(method, IMPERIAL);
assert(/356\s*°F/.test(imperialMethod) && !/180\s*°C/.test(imperialMethod), "180°C becomes 356°F", imperialMethod);
assert(/gas mark 4/i.test(imperialMethod), "gas marks are kept", imperialMethod);
assert(/inch/.test(imperialMethod) && !/2\.5 cm/.test(imperialMethod), "2.5 cm becomes inches", imperialMethod);
const backMethod = convertMethodText(imperialMethod, METRIC);
assert(/180\s*°C/.test(backMethod) && /gas mark 4/i.test(backMethod), "method converts back to °C and keeps gas mark", backMethod);
const dual = convertMethodText("Heat the oven to 180°C (350°F).", IMPERIAL);
assert(/350\s*°F/.test(dual) && !/180\s*°C/.test(dual), "dual listing keeps the Fahrenheit value", dual);


section("Ingredient lines");
const mince = parseIngredientLine("500g lean minced beef");
assert(mince.quantity === 500 && mince.unit === "g", "500g minced beef", JSON.stringify(mince));
assert(guessAisle(mince.name) === "meat", "mince is meat aisle", guessAisle(mince.name) + " / " + mince.name);
const onion = parseIngredientLine("1 large onion");
assert(onion.quantity === 1 && onion.name.toLowerCase().includes("onion"), "1 large onion", JSON.stringify(onion));
assert(onion.unit === "" && /large/i.test(onion.name), "large is not a litre", JSON.stringify(onion));
const garlic = parseIngredientLine("2 garlic cloves");
assert(garlic.quantity === 2 && garlic.unit !== "g" && /garlic/i.test(garlic.name), "2 garlic cloves stay whole", JSON.stringify(garlic));

assert(guessAisle("bin bags") === "household", "bin bags household");
const half = parseIngredientLine("½ tsp dried marjoram");
assert(half.quantity === 0.5 && half.unit === "tsp", "half tsp", JSON.stringify(half));

section("JSON-LD");
const sample = {
  "@context": "https://schema.org",
  "@type": "Recipe",
  name: "Test chilli",
  recipeYield: "4",
  recipeIngredient: ["1 large onion", "500g lean minced beef", "400g can chopped tomatoes"],
  recipeInstructions: [
    { "@type": "HowToStep", text: "Fry the onion." },
    { "@type": "HowToStep", text: "Add the beef." },
  ],
};
const parsed = parseJsonLd(sample);
assert(parsed && parsed.title === "Test chilli", "title");
assert(parsed.servings === 4, "servings");
assert(parsed.ingredients.length === 3, "three ingredients");
assert(parsed.method.includes("Fry the onion"), "method steps");

const wrapped = { "@graph": [{ "@type": "WebSite" }, sample] };
assert(parseJsonLd(wrapped)?.title === "Test chilli", "find recipe in @graph");

const html = `<html><script type="application/ld+json">${JSON.stringify(sample)}</script></html>`;
assert(parseJsonLdFromHtml(html)?.title === "Test chilli", "parse from HTML");

section("Paste text fallback");
const pasted = parsePastedText(`Easy soup
Serves 2
Ingredients
1 onion
400g tomatoes
Method
Simmer everything together.`);
assert(pasted && pasted.title === "Easy soup", "pasted title", pasted && pasted.title);
assert(pasted.servings === 2, "pasted servings");
assert(pasted.ingredients.length === 2, "pasted ingredients", String(pasted?.ingredients?.length));
assert(/Simmer/.test(pasted.method), "pasted method");

section("Shopping list merge");
const scaled = scaleIngredients(
  [{ name: "lean minced beef", quantity: 500, unit: "g", aisle: "meat" }],
  4,
  8
);
assert(scaled[0].quantity === 1000, "scale 500g x2", String(scaled[0].quantity));
const merged = mergeListItems([
  { name: "lean minced beef", quantity: 200, unit: "g", aisle: "meat", sourceTitle: "Chilli" },
  { name: "beef mince", quantity: 400, unit: "g", aisle: "meat", sourceTitle: "Bolognese" },
  { name: "bin bags", quantity: 1, unit: "", aisle: "household", sourceTitle: "" },
]);
const minceRow = merged.find((r) => /mince/.test(r.name.toLowerCase()));
assert(minceRow && minceRow.quantity === 600, "merge mince to 600 g", JSON.stringify(minceRow));
assert(minceRow.sourceText.includes("Chilli") && minceRow.sourceText.includes("Bolognese"), "sources listed");
const grouped = groupByAisle(merged);
assert(grouped.some((g) => g.aisle === "meat"), "grouped by aisle");
assert(normaliseName("lean minced beef") === normaliseName("beef mince") || normaliseName("lean minced beef").includes("mince"), "name normalisation", normaliseName("lean minced beef") + " vs " + normaliseName("beef mince"));
const mergedImp = mergeListItems([
  { name: "lean minced beef", quantity: 200, unit: "g", aisle: "meat" },
  { name: "beef mince", quantity: 400, unit: "g", aisle: "meat" },
], { system: IMPERIAL });
const minceImp = mergedImp.find((r) => /mince/.test(r.name.toLowerCase()));
assert(minceImp && minceImp.quantity === 600 && minceImp.unit === "g", "merge stays canonical metric", JSON.stringify(minceImp));
assert(minceImp && minceImp.display === "1.3 lb", "merged 600 g displays as 1.3 lb", minceImp && minceImp.display);


section("Live BBC Good Food JSON-LD");
const liveUrl = "https://www.bbcgoodfood.com/recipes/chilli-con-carne-recipe";
try {
  const res = await fetch(liveUrl, {
    headers: { "User-Agent": "Mozilla/5.0 (compatible; RecipesTests/1.0)", Accept: "text/html" },
    redirect: "follow",
  });
  assert(res.ok, "BBC Good Food HTTP " + res.status);
  const page = await res.text();
  const live = parseJsonLdFromHtml(page);
  assert(Boolean(live), "parsed a recipe from the live page");
  if (live) {
    assert(/chilli/i.test(live.title), "title mentions chilli", live.title);
    assert(live.ingredients.length >= 8, "enough ingredients", String(live.ingredients.length));
    assert(live.ingredients.some((i) => /mince|beef/i.test(i.name) && i.quantity === 500), "has 500g beef mince", JSON.stringify(live.ingredients.find((i) => /mince|beef/i.test(i.name))));
    assert(live.servings === 4, "serves 4", String(live.servings));
    assert(live.method.length > 40, "has a method");
    console.log("  live recipe:", live.title, "·", live.ingredients.length, "ingredients · serves", live.servings);
  }
} catch (err) {
  failed += 1;
  console.log("  FAIL  live fetch — " + err);
}



section("HTML entities and notes");
assert(decodeEntities("it&#39;s great") === "it's great", "decode &#39;");
assert(decodeEntities("1 &amp; 2") === "1 & 2", "decode &amp;");
const sugar = parseIngredientLine("1/4 cup brown sugar ((add more if you like it sweeter; use Monkfruit for Keto version))");
assert(sugar.name === "brown sugar" && /add more/.test(sugar.note), "double brackets go to note", JSON.stringify(sugar));
const sesame = parseIngredientLine("1 Tablespoon sesame oil ((see note))");
assert(sesame.unit === "tbsp" && sesame.note.includes("see note") && sesame.name === "sesame oil", "see note", JSON.stringify(sesame));
const ginger = parseIngredientLine("1/2 teaspoon fresh ginger (minced (see note))");
assert(ginger.name === "fresh ginger" && /minced/.test(ginger.note) && /see note/.test(ginger.note), "nested parens", JSON.stringify(ginger));

section("Quantity ranges");
const heat = parseIngredientLine("1/2 - 1 teaspoon crushed red pepper ((1/2 for mild and 1 teaspoon for spicy))");
assert(heat.quantity === 0.5 && heat.unit === "tsp", "range uses the low end", JSON.stringify(heat));
assert(/range/.test(heat.note) && /1\/2/.test(heat.note) && heat.name === "crushed red pepper", "range kept in note", JSON.stringify(heat));
assert(heat.aisle === "cupboard", "crushed red pepper is cupboard", heat.aisle);

section("Aisle and UK wording");
const season = parseIngredientLine("salt and pepper to taste");
assert(season.aisle === "cupboard", "salt and pepper is cupboard", season.aisle + " / " + season.name);
assert(/spring onion/.test(parseIngredientLine("1/2 cup sliced green onions").name), "green onions become spring onions", parseIngredientLine("1/2 cup sliced green onions").name);

section("Unit dropdown mapping");
assert(unitToChoice("tablespoons").choice === "tbsp", "tablespoons -> tbsp");
assert(unitToChoice("cloves").choice === "clove", "cloves -> clove");
assert(unitToChoice("cans").choice === "tin", "cans -> tin");
assert(unitToChoice("pint").choice === "__other__" && unitToChoice("pint").custom === "pint", "pint is Other", JSON.stringify(unitToChoice("pint")));
assert(choiceToUnit("g", "") === "g", "choice g");
assert(choiceToUnit("__other__", "pint") === "pint", "other pint");

section("URL extraction from shared text");
assert(extractRecipeUrl("https://www.bbcgoodfood.com/recipes/chilli-con-carne-recipe") === "https://www.bbcgoodfood.com/recipes/chilli-con-carne-recipe", "bare url");
assert(extractRecipeUrl("Cheater Korean Beef https://www.the-girl-who-ate-everything.com/cheater-korean-beef/") === "https://www.the-girl-who-ate-everything.com/cheater-korean-beef/", "url in title text");
assert(extractRecipeUrl("Look at this:\nhttps://example.com/recipe/pie.") === "https://example.com/recipe/pie", "strip trailing period");
assert(extractRecipeUrl("no link here") === "", "no url");

section("OCR / pasted heuristic parser");
const ocr = parseOcrText(`Easy soup
Serves 2
Ingredients
1 onion
400g tomatoes
Method
1. Simmer everything together.`);
assert(ocr && ocr.title === "Easy soup", "ocr title", ocr && ocr.title);
assert(ocr.servings === 2, "ocr servings");
assert(ocr.ingredients.length === 2, "ocr ingredients", String(ocr?.ingredients?.length));
assert(/Simmer/.test(ocr.method) && !/Serves/.test(ocr.method), "ocr method", ocr.method);
const bullets = parseOcrText(`Easy soup
Ingredients
¢ 400g tomatoes
e 1 onion
Method
Simmer.`);
assert(bullets && bullets.ingredients.some((i) => i.name === "tomatoes" && i.quantity === 400), "ocr strips bullets", JSON.stringify(bullets && bullets.ingredients));

section("Korean beef JSON-LD fixture");
const koreanHtml = `<html><script type="application/ld+json">${JSON.stringify({
  "@context": "https://schema.org",
  "@type": "Recipe",
  name: "Easy Korean Ground Beef Bowls",
  recipeYield: "6",
  recipeIngredient: [
    "1 pound ground beef",
    "3 cloves garlic (minced)",
    "1/4 cup brown sugar ((add more if you like it sweeter; use Monkfruit for Keto version))",
    "1/4 cup low-sodium soy sauce",
    "1 Tablespoon sesame oil ((see note))",
    "1/2 teaspoon fresh ginger (minced (see note))",
    "1/2 - 1 teaspoon crushed red pepper ((1/2 for mild and 1 teaspoon for spicy))",
    "salt and pepper to taste",
    "1/2 cup sliced green onions",
  ],
  recipeInstructions: [
    { "@type": "HowToStep", text: "If going for a low carb option, it&#39;s great over lettuce too!" },
  ],
})}</script></html>`;
const korean = parseJsonLdFromHtml(koreanHtml);
assert(korean && korean.title.includes("Korean"), "korean title", korean && korean.title);
assert(korean.ingredients.length === 9, "nine ingredients");
assert(korean.method.includes("it's great"), "decoded apostrophe in method", korean.method);
assert(korean.ingredients.some((i) => /spring onion/.test(i.name)), "spring onions");
assert(korean.ingredients.some((i) => i.name === "crushed red pepper" && i.quantity === 0.5), "range pepper");

section("Proxy fallback");
assert(Array.isArray(CORS_PROXIES) && CORS_PROXIES.length >= 1, "at least one working proxy is configured");
assert(CORS_PROXIES.every((p) => typeof p.build === "function"), "proxies have builders");
// Local fallback: first proxy fails, second returns a fixture page from the dev server if it is running.
const localFixture = "http://127.0.0.1:4173/fixtures/sample-recipe.html";
try {
  const failed = { name: "dead", build: () => "http://127.0.0.1:9/nope" };
  const okp = { name: "local", build: () => localFixture };
  const via = await fetchPageViaProxies(localFixture, [failed, okp], 3000);
  if (via.ok) {
    const rec = parseJsonLdFromHtml(via.html) || parsePastedText(via.html);
    assert(Boolean(rec && rec.title), "fallback proxy returned a recipe", rec && rec.title);
    assert(via.via === "local", "used the second proxy", via.via);
  } else {
    console.log("  skip  local proxy fallback (dev server not serving fixture)");
  }
} catch (err) {
  console.log("  skip  proxy fallback — " + err);
}




section("Worker SSRF guards");
assert(isSafeTargetUrl("https://www.bbcgoodfood.com/recipes/x").ok, "https recipe url is allowed");
assert(!isSafeTargetUrl("file:///etc/passwd").ok, "file: blocked");
assert(!isSafeTargetUrl("ftp://example.com/a").ok, "ftp blocked");
assert(!isSafeTargetUrl("http://localhost/secret").ok, "localhost blocked");
assert(!isSafeTargetUrl("http://127.0.0.1/").ok, "127.0.0.1 blocked");
assert(!isSafeTargetUrl("http://10.0.0.4/x").ok, "10.x blocked");
assert(!isSafeTargetUrl("http://192.168.1.1/x").ok, "192.168 blocked");
assert(!isSafeTargetUrl("http://172.16.5.1/x").ok, "172.16 blocked");
assert(!isSafeTargetUrl("http://169.254.169.254/latest/").ok, "link-local metadata blocked");
assert(!isSafeTargetUrl("http://[::1]/").ok, "IPv6 loopback blocked");
assert(!isSafeTargetUrl("http://2130706433/").ok, "decimal loopback blocked");
assert(isBlockedHostname("host.docker.internal"), "docker hostname blocked");
assert(isBlockedHostname("metadata.google.internal"), "metadata hostname blocked");
assert(!isSafeTargetUrl("https://user:pass@example.com/").ok, "userinfo blocked");
assert(isAllowedOrigin("https://dannyjk1-eng.github.io"), "live origin allowed");
assert(isAllowedOrigin("http://localhost:4173"), "localhost testing allowed");
assert(isAllowedOrigin("http://127.0.0.1:4173"), "127.0.0.1 testing allowed");
assert(!isAllowedOrigin("https://evil.example"), "other origins blocked");
const cors = corsHeaders("https://dannyjk1-eng.github.io");
assert(cors["Access-Control-Allow-Origin"] === "https://dannyjk1-eng.github.io", "CORS reflects allowed origin");
assert(!corsHeaders("https://evil.example")["Access-Control-Allow-Origin"], "CORS omits disallowed origin");
const scan = handleFutureScan(null, {});
assert(scan && scan.ok === false && /GEMINI_API_KEY/.test(scan.error), "scan hook is a placeholder");

section("Worker JSON-LD extraction");
const workerKoreanHtml = `<html><script type="application/ld+json">${JSON.stringify({
  "@context": "https://schema.org",
  "@graph": [
    { "@type": "WebSite", name: "Example" },
    {
      "@type": "Recipe",
      name: "Easy Korean Ground Beef Bowls",
      recipeYield: "6",
      recipeIngredient: ["1 pound ground beef", "1/2 cup sliced green onions"],
      recipeInstructions: [
        { "@type": "HowToSection", name: "Cook", itemListElement: [
          { "@type": "HowToStep", text: "Brown the beef." },
          { "@type": "HowToStep", text: "If going low carb, it&#39;s great over lettuce too!" },
        ] },
      ],
    },
  ],
})}</script></html>`;
const extracted = extractRecipeFromHtml(workerKoreanHtml, "https://example.com/korean");
assert(extracted && /Korean/.test(extracted.title), "extracts recipe from @graph", extracted && extracted.title);
assert(extracted.servings === 6, "servings 6", String(extracted && extracted.servings));
assert(extracted.ingredients.length === 2, "two ingredient lines");
assert(/Brown the beef/.test(extracted.method) && /it's great/.test(extracted.method), "HowToSection steps and entities", extracted.method);

section("Worker request handling and redirects");
{
  const origFetch = globalThis.fetch;
  const calls = [];
  globalThis.fetch = async (url, opts) => {
    calls.push({ url: String(url), redirect: opts && opts.redirect });
    if (String(url).includes("redirect.example")) {
      return new Response(null, { status: 302, headers: { Location: "http://127.0.0.1/secret" } });
    }
    return new Response("<html>no recipe</html>", { status: 200, headers: { "Content-Type": "text/html" } });
  };
  try {
    const blocked = await worker.fetch(new Request("https://helper.test/?url=" + encodeURIComponent("http://127.0.0.1/")));
    const blockedBody = await blocked.json();
    assert(blocked.status === 422 && blockedBody.ok === false, "handler rejects localhost", JSON.stringify(blockedBody));
    const redirect = await importRecipe("https://redirect.example/page");
    assert(redirect.ok === false && /not allowed/i.test(redirect.error || ""), "redirect to loopback blocked", JSON.stringify(redirect));
    const options = await worker.fetch(new Request("https://helper.test/", {
      method: "OPTIONS",
      headers: { Origin: "https://dannyjk1-eng.github.io" },
    }));
    assert(options.status === 204, "OPTIONS preflight 204", String(options.status));
    assert(options.headers.get("Access-Control-Allow-Origin") === "https://dannyjk1-eng.github.io", "preflight CORS");
    const denied = await worker.fetch(new Request("https://helper.test/", {
      method: "OPTIONS",
      headers: { Origin: "https://evil.example" },
    }));
    assert(denied.status === 403, "disallowed origin preflight 403", String(denied.status));
    const put = await worker.fetch(new Request("https://helper.test/?url=https://example.com", { method: "PUT" }));
    assert(put.status === 405, "PUT is not allowed", String(put.status));
  } finally {
    globalThis.fetch = origFetch;
  }
}

section("App helper-first import");
{
  const origFetch = globalThis.fetch;
  const origConfig = globalThis.APP_CONFIG;
  const calls = [];
  globalThis.APP_CONFIG = {
    importHelperUrl: "https://recipe-import.example.workers.dev",
    importFunctionUrl: "https://example.supabase.co/functions/v1/import-recipe",
    supabaseAnonKey: "test-key",
    syncEnabled: false,
  };
  globalThis.fetch = async (url, opts) => {
    const href = String(url);
    calls.push({ href, method: (opts && opts.method) || "GET" });
    if (href.includes("recipe-import.example.workers.dev")) {
      return new Response(JSON.stringify({
        ok: true,
        recipe: { title: "Helper chilli", servings: 4, method: "Cook.", ingredients: [{ originalText: "500g mince", name: "500g mince" }] },
        finalUrl: "https://www.bbcgoodfood.com/recipes/chilli-con-carne-recipe",
      }), { status: 200, headers: { "Content-Type": "application/json" } });
    }
    return new Response("unexpected " + href, { status: 500 });
  };
  try {
    const result = await fetchRecipeFromUrl("https://www.bbcgoodfood.com/recipes/chilli-con-carne-recipe");
    assert(result.ok && result.via === "helper" && result.recipe.title === "Helper chilli", "uses helper first", JSON.stringify(result));
    assert(calls.length === 1 && calls[0].href.includes("recipe-import.example.workers.dev"), "did not fall through", JSON.stringify(calls));
  } finally {
    globalThis.fetch = origFetch;
    globalThis.APP_CONFIG = origConfig;
  }
}

section("App helper failure falls through");
{
  const origFetch = globalThis.fetch;
  const origConfig = globalThis.APP_CONFIG;
  const calls = [];
  globalThis.APP_CONFIG = { importHelperUrl: "https://recipe-import.example.workers.dev", importFunctionUrl: "", syncEnabled: false };
  globalThis.fetch = async (url) => {
    const href = String(url);
    calls.push(href);
    if (href.includes("recipe-import.example.workers.dev")) {
      return new Response("down", { status: 503 });
    }
    if (href.includes("corsfix") || href.includes("proxy")) {
      const html = "<html><!-- " + "x".repeat(180) + " --><script type='application/ld+json'>" + JSON.stringify({
        "@type": "Recipe", name: "Proxy soup", recipeYield: "2", recipeIngredient: ["1 onion"], recipeInstructions: "Simmer.",
      }) + "</script></html>";
      return new Response(html, { status: 200 });
    }
    return new Response("nope", { status: 500 });
  };
  try {
    const result = await fetchRecipeFromUrl("https://www.example.com/soup");
    assert(result.ok && result.via === "corsfix" && /soup/i.test(result.recipe.title), "falls through to proxy", JSON.stringify(result));
    assert(calls.some((c) => c.includes("recipe-import.example.workers.dev")), "helper was tried first");
  } finally {
    globalThis.fetch = origFetch;
    globalThis.APP_CONFIG = origConfig;
  }
}


section("HTML heuristic fallback (Gochujang chicken)");
{
  const fixture = readFileSync(new URL("./fixtures/gochujang-chicken.html", import.meta.url), "utf8");
  const pageUrl = "https://aforkandapencil.com/recipe/gochujang-chicken";
  function assertGochujang(rec, label) {
    assert(Boolean(rec), label + " parsed");
    if (!rec) return;
    assert(/^Gochujang chicken$/i.test(rec.title.trim()), label + " title", rec.title);
    assert(rec.servings === 2, label + " servings 2", String(rec.servings));
    const lines = (rec.ingredients || []).map((i) => String(i.originalText || i.name || ""));
    assert(lines.length === 7, label + " 7 ingredients", String(lines.length) + " " + JSON.stringify(lines));
    assert(lines.some((l) => /2 tablespoons gochujang/i.test(l)), label + " includes 2 tablespoons gochujang", JSON.stringify(lines));
    const steps = String(rec.method || "").split(/\n\n+/).map((s) => s.trim()).filter(Boolean);
    assert(steps.length >= 8 && steps.length <= 9, label + " 8 to 9 method steps", String(steps.length) + " :: " + steps.map((s) => s.slice(0, 40)).join(" | "));
    assert(rec.confidence === "low", label + " marked lower confidence", rec.confidence);
  }
  assertGochujang(parseHtmlRecipeHeuristic(fixture, pageUrl), "app heuristic");
  assertGochujang(parseRecipeFromHtml(fixture, pageUrl), "app parseRecipeFromHtml");
  assertGochujang(parsePastedText(fixture), "app parsePastedText");
  assertGochujang(extractRecipeFromHtml(fixture, pageUrl), "worker extractRecipeFromHtml");
  // JSON-LD must still win when a Recipe block is present, and is not the low-confidence heuristic.
  assert(extracted && /Korean/.test(extracted.title) && extracted.confidence !== "low", "JSON-LD path is not marked low confidence", extracted && extracted.confidence);
  const headed = parseHtmlRecipeHeuristic(`<html><head><meta property="og:title" content="Easy soup | A Blog"/></head><body><nav>Home</nav><article><h1>Easy soup</h1><p>Serves 4</p><h2>Ingredients</h2><ul><li>1 onion</li><li>400g tomatoes</li><li>1 tbsp oil</li></ul><h2>Method</h2><ol><li>Fry the onion.</li><li>Add the tomatoes and simmer for 10 minutes.</li></ol><h2>Share</h2><p>Pin this recipe.</p></article><footer>©</footer></body></html>`);
  assert(headed && headed.title === "Easy soup" && headed.servings === 4, "headings title and servings", headed && headed.title + " " + headed.servings);
  assert(headed && headed.ingredients.length === 3 && headed.confidence === "low", "headings ingredients", headed && JSON.stringify(headed.ingredients));
  const headedSteps = String(headed && headed.method || "").split(/\n\n+/).filter(Boolean);
  assert(headedSteps.length === 2 && /Fry the onion/.test(headed.method) && !/Pin this/.test(headed.method), "headings method stops at Share", headed && headed.method);
}

section("Live worker fetch (Korean beef)");
try {
  const live = await importRecipe("https://www.the-girl-who-ate-everything.com/cheater-korean-beef/");
  assert(live.ok, "live fetch ok", JSON.stringify(live).slice(0, 300));
  if (live.recipe) {
    assert(/korean/i.test(live.recipe.title), "live title", live.recipe.title);
    assert((live.recipe.ingredients || []).length >= 6, "live ingredients", String((live.recipe.ingredients || []).length));
    assert(/beef|lettuce|simmer|brown/i.test(live.recipe.method || ""), "live method present");
    console.log("  live worker recipe:", live.recipe.title, "·", live.recipe.ingredients.length, "ingredients ·", live.finalUrl);
  } else {
    const parsed = (await import("./js/parse-recipe.js")).parseJsonLdFromHtml(live.html || "");
    assert(Boolean(parsed), "live html could be parsed by the app", String((live.html || "").length));
    if (parsed) console.log("  live html fallback parsed:", parsed.title);
  }
} catch (err) {
  failed += 1;
  console.log("  FAIL  live worker fetch — " + err);
}



section("Shopping list remove and clear all");
{
  await storage.openDb();
  const added = await storage.addItemsToList([
    { name: "bin bags", quantity: 1, unit: "", aisle: "household" },
    { name: "milk", quantity: 2, unit: "pint", aisle: "dairy" },
    { name: "onions", quantity: 3, unit: "", aisle: "fruit and veg" },
  ], "Test list");
  assert(added.length === 3, "three items added to the current list");
  const weekly = await storage.saveWeeklyTemplate();
  assert(Boolean(weekly && weekly.is_weekly_template), "weekly template saved", JSON.stringify(weekly && { id: weekly.id, name: weekly.name }));
  const weeklyItemsBefore = (await storage.getAll("shopping_list_items")).filter((i) => i.list_id === weekly.id);
  assert(weeklyItemsBefore.length === 3, "weekly template has three items", String(weeklyItemsBefore.length));

  const listBefore = await storage.getActiveList();
  const milk = listBefore.items.find((i) => i.name === "milk");
  await storage.deleteListItem(milk.id);
  let current = await storage.getActiveList();
  assert(!current.items.some((i) => i.name === "milk") && current.items.length === 2, "single item removed from the current list", JSON.stringify(current.items.map((i) => i.name)));
  await storage.restoreListItems([milk]);
  current = await storage.getActiveList();
  assert(current.items.some((i) => i.id === milk.id && i.name === "milk"), "undo restores the removed item");

  const snapshot = (await storage.getActiveList()).items.map((i) => ({ ...i }));
  const cleared = await storage.clearCurrentListItems();
  assert(cleared.length === 3, "clear all returns the current items", String(cleared.length));
  current = await storage.getActiveList();
  assert(current.items.length === 0, "current list is empty after clear all");
  const weeklyItemsAfter = (await storage.getAll("shopping_list_items")).filter((i) => i.list_id === weekly.id);
  assert(weeklyItemsAfter.length === 3, "clear all leaves the weekly template untouched", String(weeklyItemsAfter.length));
  assert(weeklyItemsAfter.every((w) => weeklyItemsBefore.some((b) => b.id === w.id && b.name === w.name)), "weekly template items are unchanged");

  await storage.restoreListItems(snapshot);
  current = await storage.getActiveList();
  assert(current.items.length === 3, "undo after clear all restores the current list", String(current.items.length));
  const weeklyItemsFinal = (await storage.getAll("shopping_list_items")).filter((i) => i.list_id === weekly.id);
  assert(weeklyItemsFinal.length === 3 && weeklyItemsFinal.every((w) => weeklyItemsBefore.some((b) => b.id === w.id)), "undo does not alter the weekly template");
}

console.log(`\n${passed} passed, ${failed} failed`);
if (failed) process.exit(1);
