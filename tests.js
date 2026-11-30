import { readFileSync } from "node:fs";
import { parseJsonLd, parseJsonLdFromHtml, parsePastedText, parseIngredientLine, parseOcrText, extractRecipeUrl, decodeEntities, guessAisle } from "./js/parse-recipe.js";
import { scaleIngredients, mergeListItems, groupByAisle, normaliseName } from "./js/list-logic.js";
import { convertQuantity, formatQuantity, parseNumber, METRIC, IMPERIAL, unitToChoice, choiceToUnit } from "./js/units.js";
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


console.log(`\n${passed} passed, ${failed} failed`);
if (failed) process.exit(1);
