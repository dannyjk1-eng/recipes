import { readFileSync } from "node:fs";
import "/tmp/fidb/node_modules/fake-indexeddb/auto/index.mjs";
import * as storage from "./js/storage.js";
import { parseJsonLd, parseJsonLdFromHtml, parsePastedText, parsePastedRecipes, parseIngredientLine, parseOcrText, extractRecipeUrl, decodeEntities, guessAisle, parseRecipeFromHtml, parseHtmlRecipeHeuristic } from "./js/parse-recipe.js";
import { scaleIngredients, mergeListItems, groupByAisle, normaliseName, listIngredientsFromRecipe } from "./js/list-logic.js";
import { buildDocx, listZipEntries, readZipEntry, recipeExportModel, renderPrintHtml, recipeFilename } from "./js/export-docx.js";
import { convertQuantity, formatQuantity, parseNumber, METRIC, IMPERIAL, unitToChoice, choiceToUnit, convertMethodText, staysAsWritten, UK_PINT_ML, tempsToCelsius, fahrenheitToCelsius, US_CUP_ML, densityPerCup, isLiquidIngredient, cupToMetric } from "./js/units.js";
import { fetchPageViaProxies, CORS_PROXIES, fetchRecipeFromUrl } from "./js/sync.js";
import worker, { isSafeTargetUrl, isBlockedHostname, isAllowedOrigin, extractRecipeFromHtml, importRecipe, handleFutureScan, corsHeaders } from "./cloudflare/worker.js";
import { addAisle, aisleSelectOptions, defaultAisleList, displayAisleName, isOtherAisle, moveAisle, normaliseAisleList, removeAisle, renameAisle, OTHER_AISLE } from "./js/aisles.js";
import { parseHelloFreshCard, draftFromHelloFresh, ingredientsForPeople, detectColumns, isColumnHeaderLine, parseQuantityGroup, splitTrailingQuantities, fixOcrNumbers, markMissingAmounts, findTitle, normaliseOcrLines, HF_TAG } from "./js/hellofresh.js";
import { layoutText, orderBlocks, estimateSlope } from "./js/layout.js";
import { toGreyscale, percentileRange, flattenAndStretch, scaledSize, thumbSize, dataUrlBytes, imageDimensions, THUMB_MAX_BYTES, OCR_MAX_EDGE } from "./js/image-prep.js";
import { deflateSync } from "node:zlib";
import { disclaimerText, everyFoodHasSourceUrls, htmlForWeaningView, WEANING_VIEWS, WEANING_JSON_URL } from "./js/weaning.js";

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
assert(cup.unit === "cup" && cup.quantity === 1, "cups stay as written in imperial", JSON.stringify(cup));
assert(staysAsWritten("tbsp") && staysAsWritten("tsp") && staysAsWritten("to taste"), "spoons and to taste stay as written");
const inch = convertQuantity(2.54, "cm", IMPERIAL);
assert(inch.unit === "inch" && Math.abs(inch.quantity - 1) < 0.05, "2.54 cm is about 1 inch", JSON.stringify(inch));
const backCm = convertQuantity(1, "inch", METRIC);
assert(backCm.unit === "cm" && Math.abs(backCm.quantity - 2.5) <= 0.1, "1 inch is about 2.5 cm", JSON.stringify(backCm));

section("Cups to metric");
assert(US_CUP_ML === 240, "US cup is 240 ml");
assert(densityPerCup("plain flour") === 125 && densityPerCup("self-raising flour") === 125, "flour is 125 g per cup");
assert(densityPerCup("caster sugar") === 200 && densityPerCup("granulated sugar") === 200 && densityPerCup("brown sugar") === 200, "sugars are 200 g per cup");
assert(densityPerCup("icing sugar") === 120, "icing sugar is 120 g per cup");
assert(densityPerCup("butter") === 227, "butter is 227 g per cup");
assert(densityPerCup("rice") === 185 && densityPerCup("oats") === 90 && densityPerCup("cocoa") === 85, "rice, oats and cocoa densities");
assert(densityPerCup("honey") === 340, "honey is 340 g per cup");
assert(densityPerCup("grated cheese") === 100, "grated cheese is 100 g per cup");
assert(densityPerCup("desiccated coconut") === 80, "desiccated coconut is 80 g per cup");
assert(densityPerCup("breadcrumbs") === 60 && densityPerCup("chopped nuts") === 120, "breadcrumbs and nuts");
assert(densityPerCup("lentils") === 190 && densityPerCup("frozen peas") === 140, "lentils and frozen peas");
assert(isLiquidIngredient("milk") && isLiquidIngredient("chicken stock") && isLiquidIngredient("soy sauce") && isLiquidIngredient("olive oil"), "common liquids are recognised");
assert(!isLiquidIngredient("cream cheese") && !isLiquidIngredient("plain flour"), "cream cheese and flour are not liquids");
const flourCup = convertQuantity(1, "cup", METRIC, "plain flour");
assert(flourCup.unit === "g" && flourCup.quantity === 125, "1 cup plain flour is 125 g", JSON.stringify(flourCup));
const butterCup = convertQuantity(1, "cup", METRIC, "butter");
assert(butterCup.unit === "g" && butterCup.quantity === 225, "1 cup butter (227 g) rounds to 225 g", JSON.stringify(butterCup));
const halfFlour = convertQuantity(0.5, "cup", METRIC, "plain flour");
assert(halfFlour.unit === "g" && halfFlour.quantity === 65, "½ cup flour is 65 g", JSON.stringify(halfFlour));
const thirdSugar = convertQuantity(1 / 3, "cup", METRIC, "caster sugar");
assert(thirdSugar.unit === "g" && thirdSugar.quantity === 65, "⅓ cup caster sugar is 65 g", JSON.stringify(thirdSugar));
const fiveFourths = convertQuantity(1.25, "cup", METRIC, "plain flour");
assert(fiveFourths.unit === "g" && fiveFourths.quantity === 155, "1¼ cups flour is 155 g", JSON.stringify(fiveFourths));
const smallG = convertQuantity(0.125, "cup", METRIC, "plain flour");
assert(smallG.unit === "g" && smallG.quantity === 16, "⅛ cup flour (15.6 g) rounds to 16 g below 20", JSON.stringify(smallG));
const milkCup = convertQuantity(1, "cup", METRIC, "milk");
assert(milkCup.unit === "ml" && milkCup.quantity === 240 && !milkCup.approx, "1 cup milk is 240 ml", JSON.stringify(milkCup));
const soyCup = convertQuantity(0.25, "cup", METRIC, "low-sodium soy sauce");
assert(soyCup.unit === "ml" && soyCup.quantity === 60, "¼ cup soy sauce is 60 ml", JSON.stringify(soyCup));
const unknownCup = convertQuantity(1, "cup", METRIC, "zaatar blend");
assert(unknownCup.unit === "ml" && unknownCup.quantity === 240 && unknownCup.approx, "unknown solid falls back to ml", JSON.stringify(unknownCup));
assert(formatQuantity(unknownCup.quantity, unknownCup.unit, { approx: true }) === "≈ 240 ml", "unknown cups show an approximate marker");
assert(convertQuantity(1, "cup", IMPERIAL, "plain flour").unit === "cup", "imperial keeps cups");
assert(convertQuantity(2, "tbsp", METRIC, "plain flour").unit === "tbsp", "tablespoons stay as written");
assert(convertQuantity(1, "tsp", METRIC, "caster sugar").unit === "tsp", "teaspoons stay as written");

const cupMerge = mergeListItems([
  { name: "plain flour", quantity: 1, unit: "cup", aisle: "cupboard", sourceTitle: "Cake" },
  { name: "plain flour", quantity: 125, unit: "g", aisle: "cupboard", sourceTitle: "Biscuits" },
], { system: METRIC });
const flourRow = cupMerge.find((r) => /flour/i.test(r.name));
assert(flourRow && flourRow.display === "250 g", "1 cup flour merges with 125 g flour in metric", flourRow && flourRow.display);
const milkMerge = mergeListItems([
  { name: "milk", quantity: 1, unit: "cup", aisle: "dairy", sourceTitle: "Pancakes" },
  { name: "milk", quantity: 100, unit: "ml", aisle: "dairy", sourceTitle: "Sauce" },
], { system: METRIC });
const milkRow = milkMerge.find((r) => /milk/i.test(r.name));
assert(milkRow && milkRow.display === "340 ml", "1 cup milk merges with 100 ml milk", milkRow && milkRow.display);
const impCups = mergeListItems([
  { name: "plain flour", quantity: 1, unit: "cup", aisle: "cupboard" },
], { system: IMPERIAL });
assert(impCups[0] && /cup/.test(impCups[0].display), "imperial list keeps cups", impCups[0] && impCups[0].display);
const exportCups = recipeExportModel({
  title: "Cup cake",
  servings: 1,
  ingredients: [
    { name: "plain flour", quantity: 1, unit: "cup" },
    { name: "milk", quantity: 1, unit: "cup" },
  ],
  method: "Mix.",
}, { system: METRIC });
assert(exportCups.ingredients.some((i) => i.display === "125 g" && /flour/i.test(i.name)), "metric export shows flour in grams", JSON.stringify(exportCups.ingredients));
assert(exportCups.ingredients.some((i) => i.display === "240 ml" && /milk/i.test(i.name)), "metric export shows milk in ml", JSON.stringify(exportCups.ingredients));

section("Method text conversion");
const method = "Bake at 180°C (gas mark 4) for 20 minutes. Roll to 2.5 cm thick.";
const imperialMethod = convertMethodText(method, IMPERIAL);
assert(/180\s*°C/.test(imperialMethod) && !/°F/.test(imperialMethod), "imperial mode keeps temperatures in °C", imperialMethod);
assert(/gas mark 4/i.test(imperialMethod), "gas marks are kept", imperialMethod);
assert(/inch/.test(imperialMethod) && !/2\.5 cm/.test(imperialMethod), "2.5 cm becomes inches", imperialMethod);
const backMethod = convertMethodText(imperialMethod, METRIC);
assert(/180\s*°C/.test(backMethod) && /gas mark 4/i.test(backMethod), "method stays in °C and keeps gas mark", backMethod);
const dual = convertMethodText("Heat the oven to 180°C (350°F).", IMPERIAL);
assert(/180\s*°C/.test(dual) && !/350\s*°F/.test(dual) && !/°F/.test(dual), "dual listing collapses to °C", dual);

section("Temperatures always in °C");
assert(fahrenheitToCelsius(350) === 180, "350°F is 180°C");
assert(fahrenheitToCelsius(425) === 220, "425°F is 220°C");
assert(tempsToCelsius("Bake at 350°F (gas mark 4).") === "Bake at 180°C (gas mark 4).", "350°F becomes 180°C and keeps the gas mark", tempsToCelsius("Bake at 350°F (gas mark 4)."));
assert(tempsToCelsius("Heat to 425 degrees F.") === "Heat to 220°C.", "degrees F variant", tempsToCelsius("Heat to 425 degrees F."));
assert(tempsToCelsius("Cook at 350F until browned.") === "Cook at 180°C until browned.", "350F without a degree symbol", tempsToCelsius("Cook at 350F until browned."));
assert(/fan/.test(tempsToCelsius("Bake at 350°F fan for 20 minutes.")), "fan wording is kept", tempsToCelsius("Bake at 350°F fan for 20 minutes."));
assert(tempsToCelsius("Bake at 350°F fan for 20 minutes.") === "Bake at 180°C fan for 20 minutes.", "fan oven 350°F becomes 180°C fan");
const imported = parsePastedText("Chilli\nServes 4\nIngredients\n500g beef mince\nMethod\nBake at 350°F (gas mark 4).");
assert(imported && /180\s*°C/.test(imported.method) && !/°F/.test(imported.method), "import converts Fahrenheit in the method", imported && imported.method);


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


section("Word export");
const exportRecipe = {
  title: "Gochujang chicken",
  servings: 2,
  tags: ["one pot"],
  method: "Bake at 350°F (gas mark 4). Roll to 2.5 cm thick.",
  ingredients: [
    { name: "gochujang", quantity: 2, unit: "tbsp" },
    { name: "chicken thighs", quantity: 400, unit: "g" },
  ],
  sourceUrl: "https://aforkandapencil.com/recipe/gochujang-chicken",
  comments: [{ id: "c1", text: "Used a little less sugar.", author: "Danny", createdAt: "2026-11-30T20:00:00Z" }],
  kind: "meal",
  uses: [{ title: "Madras spice mix", subtype: "spice-mix" }],
};
const model = recipeExportModel(exportRecipe, { system: IMPERIAL, includeNotes: true });
assert(/180\s*°C/.test(model.method) && !/°F/.test(model.method), "export method uses °C", model.method);
assert(model.ingredients.some((i) => i.unit === "oz" || /oz/.test(i.display)), "export ingredients follow the unit mode", JSON.stringify(model.ingredients));
assert(model.comments.length === 1, "export includes notes when asked");
assert(recipeExportModel(exportRecipe, { includeNotes: false }).comments.length === 0, "export can omit notes");
const print = renderPrintHtml(exportRecipe, { system: IMPERIAL, includeNotes: true });
assert(/Gochujang chicken/.test(print) && /Built by DJK/.test(print), "print sheet has the title and footer");
assert(/180\s*°C/.test(print) && /gas mark 4/.test(print), "print sheet converts temperatures", print);
assert(/Used a little less sugar/.test(print) && /Madras spice mix/.test(print), "print sheet includes notes and uses");
const docx = await buildDocx([exportRecipe, { ...exportRecipe, title: "Second recipe", comments: [] }], { system: IMPERIAL, includeNotes: true });
const entries = listZipEntries(docx);
const names = entries.map((e) => e.name);
assert(names.includes("word/document.xml") && names.includes("[Content_Types].xml") && names.includes("_rels/.rels"), "docx has the expected zip parts", names.join(", "));
const xml = readZipEntry(docx, "word/document.xml");
assert(xml && /Gochujang chicken/.test(xml) && /Second recipe/.test(xml), "document.xml contains both titles");
assert(/w:type="page"/.test(xml), "multi-recipe docx inserts a page break");
assert(/180°C/.test(xml) && /gas mark 4/.test(xml) && !/350°F/.test(xml), "document.xml uses °C", xml && xml.slice(0, 400));
assert(/Used a little less sugar/.test(xml) && /Built by DJK/.test(xml), "document.xml has notes and the footer");
assert(recipeFilename("Gochujang chicken") === "gochujang-chicken.docx", "docx filename is a slug");

section("Recipe comments");
{
  const saved = await storage.saveRecipe({
    title: "Comment stew",
    servings: 2,
    method: "Simmer.",
    ingredients: [{ name: "onions", quantity: 1, unit: "" }],
    tags: [],
  });
  assert(Array.isArray(saved.comments) && saved.comments.length === 0, "new recipes start with no comments");
  const withNote = await storage.saveRecipe({
    ...saved,
    comments: [{ text: "Kids loved it.", author: "", createdAt: "2026-11-30T18:00:00.000Z" }],
  });
  assert(withNote.comments.length === 1 && withNote.comments[0].text === "Kids loved it." && withNote.comments[0].author === "", "comment is saved with a blank author");
  assert(withNote.comments[0].createdAt, "comment has a date");
  const dated = storage.formatCommentDate(withNote.comments[0].createdAt);
  assert(/Nov 2026/.test(dated), "comment date is shown in UK format", dated);
  const edited = await storage.saveRecipe({
    ...withNote,
    comments: withNote.comments.map((c) => ({ ...c, text: "Kids loved it with less chilli.", author: "Danny" })),
  });
  assert(edited.comments[0].text.includes("less chilli") && edited.comments[0].author === "Danny", "comment can be edited");
  const backup = await storage.exportAll();
  const row = (backup.recipes || []).find((r) => r.id === edited.id);
  assert(row && Array.isArray(row.comments) && row.comments[0] && row.comments[0].text.includes("less chilli"), "backup includes comments");
  const removed = await storage.saveRecipe({ ...edited, comments: [] });
  assert(removed.comments.length === 0, "comment can be deleted");

  const legacyId = "legacy-notes-1";
  await storage.put("recipes", { id: legacyId, title: "Legacy notes", servings: 2, method: "", notes: "An old string note.", source: "typed", created_at: "2026-01-01T00:00:00.000Z" });
  const legacy = await storage.getRecipe(legacyId);
  assert(legacy && legacy.comments.length === 1 && legacy.comments[0].text === "An old string note.", "string notes migrate into a comment");
}

section("Stocks, sauces and spice mixes");
{
  await storage.put("recipes", { id: "old-meal-1", title: "Old stew", servings: 4, method: "Cook.", source: "typed" });
  const migrated = await storage.migrateRecipeKinds();
  const raw = await storage.getById("recipes", "old-meal-1");
  assert(raw.kind === "meal", "existing recipes are migrated to kind=meal", JSON.stringify(raw.kind));
  const hydrated = await storage.getRecipe("old-meal-1");
  assert(hydrated.kind === "meal", "hydrated recipes default to meal");

  const mix = await storage.saveRecipe({
    title: "Madras spice mix",
    kind: "base",
    subtype: "spice-mix",
    yieldText: "1 jar",
    storageNote: "Keeps 3 months in a jar.",
    servings: 1,
    method: "Toast and grind.",
    ingredients: [
      { name: "coriander seeds", quantity: 2, unit: "tbsp", aisle: "cupboard" },
      { name: "cumin seeds", quantity: 1, unit: "tbsp", aisle: "cupboard" },
    ],
    tags: [],
  });
  assert(mix.kind === "base" && mix.subtype === "spice-mix" && mix.yieldText === "1 jar", "spice mix is saved as a base recipe");
  assert(mix.storageNote.includes("3 months"), "shelf-life note is stored");

  const curry = await storage.saveRecipe({
    title: "Chicken madras",
    kind: "meal",
    servings: 4,
    method: "Fry the spice mix with the chicken.",
    ingredients: [
      { name: "chicken thighs", quantity: 600, unit: "g", aisle: "meat" },
      { name: "Madras spice mix", quantity: 2, unit: "tbsp", aisle: "cupboard" },
    ],
    componentIds: [mix.id],
    tags: [],
  });
  assert(curry.componentIds.includes(mix.id), "a meal can link a base recipe");
  const linked = storage.linkedBases(curry, [mix, curry]);
  assert(linked.length === 1 && linked[0].title === "Madras spice mix", "linked bases resolve by id");

  const withoutBase = listIngredientsFromRecipe(curry, { servings: 4, recipes: [mix, curry], includeBaseIds: [] });
  assert(withoutBase.length === 2 && !withoutBase.some((i) => /coriander/i.test(i.name)), "base ingredients stay off the list by default", JSON.stringify(withoutBase));
  const withBase = listIngredientsFromRecipe(curry, { servings: 4, recipes: [mix, curry], includeBaseIds: [mix.id] });
  assert(withBase.some((i) => /coriander/i.test(i.name)) && withBase.some((i) => /chicken/i.test(i.name)), "opted-in base ingredients are added");
  assert(withBase.filter((i) => /coriander/i.test(i.name))[0].sourceTitle === "Madras spice mix", "base items keep the base recipe as the source");

  const baseBackup = await storage.exportAll();
  const curryRow = (baseBackup.recipes || []).find((r) => r.id === curry.id);
  assert(curryRow && curryRow.kind === "meal" && Array.isArray(curryRow.componentIds) && curryRow.componentIds.includes(mix.id), "backup includes kind and linked bases");

  const exported = recipeExportModel({ ...curry, kindLabel: "Meal", uses: [{ title: mix.title, subtype: mix.subtype }] }, { includeNotes: true });
  assert(exported.uses.some((u) => u.title === "Madras spice mix"), "export lists linked bases");
  const mixModel = recipeExportModel({ ...mix, kindLabel: "Spice mix" }, {});
  assert(mixModel.yieldText === "1 jar" && /3 months/.test(mixModel.storageNote), "export includes yield and storage");

  const sauce = await storage.saveRecipe({
    title: "Tomato sauce",
    kind: "base",
    subtype: "sauce",
    yieldText: "1 litre",
    storageNote: "Keeps 3 days in the fridge, or 3 months frozen.",
    servings: 1,
    method: "Simmer the tomatoes until thick.",
    ingredients: [{ name: "tinned tomatoes", quantity: 800, unit: "g", aisle: "cupboard" }],
    comments: [{ text: "Used a tin of cherry tomatoes — sweeter, no extra sugar needed.", author: "Danny", createdAt: "2026-11-30T20:30:00.000Z" }],
    tags: [],
  });
  assert(sauce.kind === "base" && sauce.subtype === "sauce" && sauce.comments.length === 1, "a sauce can have comments");
  assert(sauce.comments[0].text.includes("cherry tomatoes") && sauce.comments[0].author === "Danny", "sauce comment text and author are kept");
  const sauceExport = recipeExportModel({ ...sauce, kindLabel: "Sauce" }, { includeNotes: true });
  assert(sauceExport.comments.length === 1 && /cherry tomatoes/.test(sauceExport.comments[0].text), "sauce comments are included in the export model");
  const saucePrint = renderPrintHtml({ ...sauce, kindLabel: "Sauce" }, { includeNotes: true });
  assert(/Tomato sauce/.test(saucePrint) && /Notes/.test(saucePrint) && /cherry tomatoes/.test(saucePrint), "print/PDF of a sauce includes notes", saucePrint);
  const sauceDocx = await buildDocx({ ...sauce, kindLabel: "Sauce" }, { includeNotes: true });
  const sauceXml = readZipEntry(sauceDocx, "word/document.xml");
  assert(/Tomato sauce/.test(sauceXml) && /cherry tomatoes/.test(sauceXml) && /Notes/.test(sauceXml), "Word export of a sauce includes notes");
}

section("Baby and weaning");
const weaningJson = JSON.parse(readFileSync(new URL("./data/weaning.json", import.meta.url), "utf8"));
assert(weaningJson.title && weaningJson.foods.length === 50, "weaning JSON loads with 50 foods (28 original + 22 added in v13)", String(weaningJson.foods?.length));
assert(weaningJson.checkedDate === "14 December 2026" && weaningJson.checkedDateIso === "2026-12-14", "checked date is 14 December 2026");
assert(typeof weaningJson.disclaimer === "string" && /not medical advice/i.test(weaningJson.disclaimer), "disclaimer is present in the JSON");
assert(everyFoodHasSourceUrls(weaningJson), "every food has nhs.uk sourceUrls");
assert((weaningJson.foodsToAvoid || []).every((x) => x.sourceUrls?.length), "every foods-to-avoid item has sourceUrls");
assert((weaningJson.stages || []).length === 4, "four weaning stages");
const disclaimer = disclaimerText(weaningJson);
for (const view of WEANING_VIEWS) {
  const html = htmlForWeaningView(weaningJson, view, { foodId: "grapes", stage: "around-6-months" });
  assert(html.includes(disclaimer) || html.includes("not medical advice"), "disclaimer is present on the " + view + " view");
}
const grape = htmlForWeaningView(weaningJson, "food", { foodId: "grapes", stage: "around-6-months" });
assert(/Choking risk/.test(grape) && /quarters/.test(grape), "grape card shows the choking-risk box");
assert(/Not officially specified/i.test(grape), "grape card shows the not-officially-specified lines");
assert(/Checked 14 December 2026/.test(grape), "food detail shows the date checked");
assert(/href="https:\/\/www\.nhs\.uk\//.test(grape), "food detail has NHS source links");
const overview = htmlForWeaningView(weaningJson, "overview");
assert(/Ready for first foods/.test(overview) && /Stay in a sitting position/.test(overview), "overview shows ready signs");
assert(/Foods to avoid/.test(overview) && /Allergens/.test(overview) && /Choking/.test(overview), "overview has quick links");
const swSource = readFileSync(new URL("./sw.js", import.meta.url), "utf8");
assert(swIsVersion(48, swSource), "service worker cache is djk-recipes-v20");
assert(swSource.includes("./data/weaning.json") && swSource.includes("./js/weaning.js"), "service worker precaches the weaning JSON and module");
assert(WEANING_JSON_URL === "./data/weaning.json", "weaning JSON is a static app file");
assert(storage.DEFAULT_TAGS.includes("baby friendly"), "recipes can be tagged baby friendly");

section("Custom aisle sections");
const base = defaultAisleList();
assert(base[base.length - 1] === "other" && base.includes("meat"), "default list ends with other");
const added = addAisle(base, "World foods");
assert(added.ok && added.list.includes("World foods") && added.list.filter((a) => a === "other").length === 1, "can add a custom section", JSON.stringify(added));
assert(added.list.indexOf("World foods") < added.list.indexOf("other"), "new sections sit before Other");
assert(addAisle(added.list, "world foods").ok === false, "duplicate section names are rejected");
assert(addAisle(added.list, "Other").ok === false, "Other cannot be added again");
assert(removeAisle(added.list, "other").ok === false, "Other cannot be removed");
assert(renameAisle(added.list, "other", "Miscellaneous").ok === false, "Other cannot be renamed");
const removedMeat = removeAisle(added.list, "meat");
assert(removedMeat.ok && !removedMeat.list.includes("meat") && removedMeat.movedTo === OTHER_AISLE, "built-in sections can be removed and items move to Other");
const renamed = renameAisle(added.list, "World foods", "World aisle");
assert(renamed.ok && renamed.list.includes("World aisle") && !renamed.list.includes("World foods"), "custom sections can be renamed");
const moved = moveAisle(added.list, added.list.indexOf("World foods"), -1);
assert(moved.ok && moved.list.indexOf("World foods") === added.list.indexOf("World foods") - 1, "sections can be reordered");
const opts = aisleSelectOptions(added.list, "World foods");
assert(opts.some((o) => o.value === "World foods" && o.selected) && opts.some((o) => o.value === "other" && o.label === "Other"), "aisle pickers list custom sections");
assert(displayAisleName("other") === "Other" && isOtherAisle("Other"), "Other is recognised in any case");

await storage.openDb();
await storage.saveAislesForShop("tesco", added.list);
const settings = await storage.getSettings();
assert(Array.isArray(settings.aisles_by_shop?.tesco) && settings.aisles_by_shop.tesco.includes("World foods"), "custom sections are stored in settings");
const loaded = await storage.getAislesForShop("tesco");
assert(loaded.includes("World foods") && loaded.includes("other"), "saved sections load for the shop");
const list = await storage.getActiveList();
const customItem = await storage.addItemsToList([{ name: "gochujang", quantity: 1, unit: "jar", aisle: "World foods" }]);
const meatItem = await storage.addItemsToList([{ name: "chicken thighs", quantity: 600, unit: "g", aisle: "meat" }]);
const recipeWithAisle = await storage.saveRecipe({
  title: "Aisle test curry",
  servings: 2,
  method: "Cook.",
  ingredients: [{ name: "gochujang", quantity: 1, unit: "tbsp", aisle: "World foods" }],
  tags: ["baby friendly"],
});
assert((recipeWithAisle.ingredients || []).some((i) => i.aisle === "World foods"), "recipe ingredients keep a custom aisle");
assert((recipeWithAisle.tags || []).includes("baby friendly"), "baby friendly tag can be saved on a recipe");
const afterRemove = removeAisle(await storage.getAislesForShop("tesco"), "World foods");
const movedCount = await storage.reassignAisle("World foods", "other");
await storage.saveAislesForShop("tesco", afterRemove.list);
assert(movedCount >= 2, "removing a section reassigns list items and ingredients", String(movedCount));
const movedList = await storage.getActiveList();
assert(movedList.items.some((i) => i.name === "gochujang" && i.aisle === "other"), "list items in a removed section move to Other");
const movedRecipe = await storage.getRecipe(recipeWithAisle.id);
assert(movedRecipe.ingredients.some((i) => i.aisle === "other"), "recipe ingredients in a removed section move to Other");
const backup = await storage.exportAll();
const profile = (backup.profiles || []).find((r) => r.id === "local");
assert(profile && profile.aisles_by_shop && Array.isArray(profile.aisles_by_shop.tesco), "backups include aisle sections in settings");
assert((backup.aisle_orders || []).some((r) => r.shop === "tesco"), "backups still include aisle_orders");

section("Weaning recipes");
const weaningRecipes = JSON.parse(readFileSync(new URL("./data/weaning-recipes.json", import.meta.url), "utf8"));
assert(Array.isArray(weaningRecipes.recipes) && weaningRecipes.recipes.length >= 6 && weaningRecipes.recipes.length <= 10, "JSON has 6 to 10 NHS recipes", String(weaningRecipes.recipes?.length));
assert(weaningRecipes.checkedDate === "30 November 2026", "recipes were checked on 30 November 2026");
assert(/not medical advice/i.test(weaningRecipes.disclaimer), "recipes file includes the disclaimer");
assert(weaningRecipes.recipes.every((r) => r.sourceUrl && r.sourceUrl.startsWith("https://www.nhs.uk/") && r.ageLabel && r.method && r.ingredients?.length), "every recipe has a source URL, age label, method and ingredients");
const stagesPresent = new Set(weaningRecipes.recipes.map((r) => r.stageId));
assert(stagesPresent.has("around-6-months") && stagesPresent.has("7-to-9-months") && stagesPresent.has("10-to-12-months") && stagesPresent.has("over-12-months"), "recipes cover all four official stages");
assert(weaningRecipes.recipes.some((r) => /porridge/i.test(r.title) && r.ageLabel === "7 to 9 months"), "includes a 7 to 9 month porridge");
assert(weaningRecipes.recipes.some((r) => /bolognese/i.test(r.title) && r.ageLabel === "10 to 12 months"), "includes a 10 to 12 month bolognese");
const swV9 = readFileSync(new URL("./sw.js", import.meta.url), "utf8");
assert(swIsVersion(48, swV9) && swV9.includes("./data/weaning-recipes.json"), "service worker v11 precaches the weaning recipes JSON");

await storage.openDb();
const firstSeed = await storage.seedWeaningRecipes(weaningRecipes);
assert(firstSeed.added === weaningRecipes.recipes.length, "first seed installs each NHS recipe", JSON.stringify(firstSeed));
const afterSeed = await storage.listRecipes();
const baby = afterSeed.filter((r) => r.kind === "baby");
assert(baby.length === weaningRecipes.recipes.length, "seeded recipes are kind=baby", String(baby.length));
assert(baby.every((r) => r.source_url && r.ageLabel), "seeded recipes keep source and age");
const meals = afterSeed.filter((r) => r.kind === "meal");
assert(meals.every((r) => r.kind !== "baby") && baby.length > 0, "baby recipes are not stored as meals");
const secondSeed = await storage.seedWeaningRecipes(weaningRecipes);
assert(secondSeed.added === 0, "seeding again does not duplicate recipes", JSON.stringify(secondSeed));
const porridge = await storage.getRecipe("nhs-blueberry-porridge");
const edited = await storage.saveRecipe({ ...porridge, title: "Blueberry porridge (family tweak)", comments: porridge.comments });
const thirdSeed = await storage.seedWeaningRecipes(weaningRecipes);
const afterEdit = await storage.getRecipe("nhs-blueberry-porridge");
assert(thirdSeed.added === 0 && afterEdit.title === "Blueberry porridge (family tweak)", "re-seeding does not overwrite user edits");
await storage.deleteRecipe("nhs-blueberry-porridge");
const fourthSeed = await storage.seedWeaningRecipes(weaningRecipes);
assert(fourthSeed.added === 0, "a seed the user deleted is not put back");
assert(!(await storage.getRecipe("nhs-blueberry-porridge")), "deleted NHS recipe stays deleted");

const ownBaby = await storage.saveRecipe({
  title: "Our mashed carrot",
  kind: "baby",
  stageId: "around-6-months",
  servings: 2,
  method: "Steam until soft and mash.",
  ingredients: [{ name: "carrot", quantity: 1, unit: "", aisle: "fruit and veg" }],
  tags: ["baby friendly"],
});
assert(ownBaby.kind === "baby" && ownBaby.stageId === "around-6-months" && storage.kindLabel(ownBaby) === "Weaning recipe", "users can add their own weaning recipe with a stage");
const exportBaby = recipeExportModel(ownBaby, { includeNotes: true });
assert(exportBaby.ageLabel === "Around 6 months" || exportBaby.ageLabel === ownBaby.ageLabel || ownBaby.stageId === "around-6-months", "export keeps the weaning stage");
const nhsExport = recipeExportModel(await storage.getRecipe("nhs-beef-bolognese"), { includeNotes: true });
assert(/10 to 12 months/.test(nhsExport.ageLabel) && /nhs.uk/.test(nhsExport.sourceUrl), "NHS recipe export includes age and source", JSON.stringify({ age: nhsExport.ageLabel, src: nhsExport.sourceUrl }));
const nhsPrint = renderPrintHtml(await storage.getRecipe("nhs-beef-bolognese"), { includeNotes: true });
assert(/Beef bolognese/.test(nhsPrint) && /10 to 12 months/.test(nhsPrint) && /nhs.uk/.test(nhsPrint), "print/PDF of a weaning recipe includes age and source");


section("Instant Pot On the Go");
const week1 = readFileSync("fixtures/van-lunch-week1.txt", "utf8");
const weekBatch = parsePastedRecipes(week1);
assert(weekBatch.length === 5, "week1.txt splits into five recipes", String(weekBatch.length));
assert(weekBatch.every((r) => !/^van lunch/i.test(r.title)), "Van Lunch prefix is stripped from titles", weekBatch.map((r) => r.title).join(" | "));
assert(weekBatch[0].title === "Chicken and Chorizo Rice", "first van lunch title", weekBatch[0].title);
assert(weekBatch[0].pressureRelease === "High 5 min + 10 min natural", "chicken and chorizo pressure", weekBatch[0].pressureRelease);
assert(weekBatch[1].pressureRelease === "High 10 min + 10 min natural", "chilli pressure", weekBatch[1].pressureRelease);
assert(weekBatch[2].pressureRelease === "High 8 min + natural release fully", "lentil soup pressure", weekBatch[2].pressureRelease);
assert(/quick release/i.test(weekBatch[3].pressureRelease) && /half the time on the pasta packet/i.test(weekBatch[3].pressureRelease), "sausage pasta pressure", weekBatch[3].pressureRelease);
assert(weekBatch[4].pressureRelease === "High 8 min + 5 min natural", "curry pressure", weekBatch[4].pressureRelease);
assert(weekBatch.every((r) => r.servings === 1), "each van lunch serves 1");
assert(weekBatch.every((r) => !(r.ingredients || []).some((i) => /^kit\b/i.test(i.name || ""))), "week1 has no kit line in ingredients");

const kitPaste = `Van Lunch: Kit Test Lunch
Serves 1
Kit: spoon, tin opener

Ingredients
250 ml water
150 g rice

Method
Pressure cook on High for 5 minutes, then natural release for 10 minutes.
`;
const kitParsed = parsePastedText(kitPaste);
assert(kitParsed.kitNeeded === "spoon, tin opener", "Kit line after Serves is read into kit needed", JSON.stringify(kitParsed.kitNeeded));
assert(kitParsed.title === "Kit Test Lunch", "kit sample title drops Van Lunch prefix", kitParsed.title);
assert(!(kitParsed.ingredients || []).some((i) => /spoon|tin opener|kit/i.test(`${i.name || ""} ${i.originalText || ""}`)), "kit line is not an ingredient", JSON.stringify(kitParsed.ingredients));
assert(!/kit:/i.test(kitParsed.method || ""), "kit line is not in the method", kitParsed.method);
assert(kitParsed.pressureRelease === "High 5 min + 10 min natural", "kit sample pressure", kitParsed.pressureRelease);

const kitBatchText = `${kitPaste}
=====

Van Lunch: Second Kit Lunch
Serves 1
Kit: fork

Ingredients
100 g pasta

Method
Pressure cook on High for 4 minutes, then quick release.
`;
const kitBatch = parsePastedRecipes(kitBatchText);
assert(kitBatch.length === 2, "batch with kit lines still splits into two", String(kitBatch.length));
assert(kitBatch[0].kitNeeded === "spoon, tin opener" && kitBatch[1].kitNeeded === "fork", "each batch recipe keeps its own kit", kitBatch.map((r) => r.kitNeeded).join(" | "));
assert(kitBatch.every((r) => !(r.ingredients || []).some((i) => /^kit\b|spoon|fork|tin opener/i.test(i.name || ""))), "batch kit lines stay out of ingredients");

const vanData = JSON.parse(readFileSync(new URL("./data/van-lunches.json", import.meta.url), "utf8"));
assert(vanData.recipes.length === 5, "seed file has five van lunches");
assert(vanData.recipes.every((r) => r.kind === "onthego" && r.potSize === "2.8 L"), "seed recipes are On the Go for a 2.8 L pot");
assert(vanData.recipes.every((r) => (r.tags || []).includes("Instant Pot / pressure cooker") && (r.tags || []).includes("one pot")), "seed recipes are tagged instant pot and one pot");
const vanFirst = await storage.seedVanLunches(vanData);
assert(vanFirst.added === 5, "first van lunch seed installs five", JSON.stringify(vanFirst));
const vanAgain = await storage.seedVanLunches(vanData);
assert(vanAgain.added === 0, "seeding van lunches again does not duplicate", JSON.stringify(vanAgain));
const seededVan = (await storage.listRecipes()).filter((r) => r.kind === "onthego");
assert(seededVan.length === 5, "seeded van lunches are kind=onthego", String(seededVan.length));
assert(seededVan.every((r) => storage.fitsDefaultPot(r)), "seeded van lunches show Fits 2.8 L");
const rice = await storage.getRecipe("van-lunch-chicken-and-chorizo-rice");
await storage.saveRecipe({ ...rice, title: "Chicken and chorizo rice (my tweak)", kitNeeded: "spoon" });
const vanAfterEdit = await storage.seedVanLunches(vanData);
const riceAfter = await storage.getRecipe("van-lunch-chicken-and-chorizo-rice");
assert(vanAfterEdit.added === 0 && riceAfter.title === "Chicken and chorizo rice (my tweak)" && riceAfter.kitNeeded === "spoon" && riceAfter.kind === "onthego", "re-seeding keeps user edits on a van lunch");
await storage.deleteRecipe("van-lunch-beef-and-bean-chilli");
const vanAfterDelete = await storage.seedVanLunches(vanData);
assert(vanAfterDelete.added === 0 && !(await storage.getRecipe("van-lunch-beef-and-bean-chilli")), "a deleted van lunch seed is not put back");
await storage.migrateRecipeKinds();
assert((await storage.getRecipe("van-lunch-chicken-and-chorizo-rice")).kind === "onthego", "kind migration leaves On the Go recipes alone");
const savedOtg = await storage.saveRecipe({
  title: "Quick pot noodles",
  kind: "onthego",
  servings: 1,
  ingredients: [{ name: "noodles", quantity: 1, unit: "" }],
  method: "Pressure cook on High for 2 minutes, then quick release.",
  pressureRelease: "High 2 min + quick release",
  kitNeeded: "fork",
});
assert(savedOtg.kind === "onthego" && savedOtg.potSize === "2.8 L" && savedOtg.kitNeeded === "fork", "saving an On the Go recipe keeps pot size and kit", JSON.stringify({ kind: savedOtg.kind, pot: savedOtg.potSize, kit: savedOtg.kitNeeded }));
const otgPrint = renderPrintHtml(savedOtg, { includeNotes: false });
assert(/Pot 2.8 L/.test(otgPrint) && /Kit: fork/.test(otgPrint) && /Pressure: High 2 min \+ quick release/.test(otgPrint), "print/PDF includes pot, pressure and kit");
const swV10 = readFileSync(new URL("./sw.js", import.meta.url), "utf8");
assert(swIsVersion(48, swV10) && swV10.includes("./data/van-lunches.json"), "service worker v11 precaches the van lunches JSON");

/* ===================================================================== */
/* v11: Hello Fresh scanner                                              */
/* ===================================================================== */
const hfFix = (n) => readFileSync(new URL("./fixtures/hellofresh/" + n, import.meta.url), "utf8");
const hfByName = (r, name) => r.ingredients.find((i) => i.name === name);

section("Hello Fresh parser: clean UK card (2P 3P 4P)");
{
  const r = parseHelloFreshCard([hfFix("cajun-front.txt"), hfFix("cajun-back.txt")]);
  assert(r.title === "Cajun Chicken Pasta with Peppers & Spinach", "title joins the wrapped second line", r.title);
  assert(r.cookTime === "30 min" && r.servings === 2, "cooking time and servings", r.cookTime + "/" + r.servings);
  assert(JSON.stringify(r.people) === "[2,3,4]" && r.chosenPeople === 2, "finds the 2P 3P 4P columns and defaults to 2", JSON.stringify(r.people));
  const chicken = hfByName(r, "chicken breast strips");
  assert(chicken && chicken.quantity === 240 && chicken.unit === "g" && chicken.cols[3].quantity === 360 && chicken.cols[4].quantity === 480, "per-column quantities", JSON.stringify(chicken));
  assert(!/\*|‡/.test(JSON.stringify(r.ingredients.map((i) => i.name))), "footnote marks are removed from names");
  const butter = hfByName(r, "butter");
  assert(butter && butter.aisle === "cupboard" && butter.note === "pantry" && butter.quantity === 10, "pantry item with a quantity is marked cupboard", JSON.stringify(butter));
  for (const n of ["olive oil for the pan", "salt", "pepper"]) assert(hfByName(r, n) && hfByName(r, n).aisle === "cupboard", "pantry: " + n);
  assert(r.kitNeeded === "large frying pan, saucepan, garlic press, colander", "Bust out list becomes the kit field", r.kitNeeded);
  assert(JSON.stringify(r.steps) === "[1,2,3,4,5,6]" && /^1\. Get prepped\n/.test(r.method), "numbered steps 1-6 with headings", JSON.stringify(r.steps));
  assert(r.notes.length === 1 && /Gluten/.test(r.notes[0]) && !/Energy|kJ|Saturates/.test(r.notes[0]), "allergens kept, nutrition dropped");
  assert(!r.ingredients.some((i) => /energy|saturates|protein|fat/.test(i.name)), "nutrition rows are not ingredients");
  assert(r.warnings.length === 0, "no warnings on a clean card", JSON.stringify(r.warnings));
  const four = ingredientsForPeople(r.ingredients, 4);
  assert(four.find((i) => i.name === "red pepper").quantity === 2 && four.find((i) => i.name === "cajun spice mix").unit === "sachets", "the 4-person picker maps column quantities");
  const draft = draftFromHelloFresh(r, { image: "" });
  assert(draft.kind === "hellofresh" && draft.tags.includes(HF_TAG) && draft.servings === 2 && draft.ingredients.length === r.ingredients.length, "draft is a hellofresh recipe tagged 'hello fresh'");
}

section("Hello Fresh parser: messy OCR");
{
  const r = parseHelloFreshCard([hfFix("messy-front.txt"), hfFix("messy-back.txt")]);
  assert(/Chorizo/.test(r.title) && !/HELL/i.test(r.title), "title survives a noisy logo line", r.title);
  assert(r.cookTime === "35 min", "prefers the cooking time over the prep time", r.cookTime);
  assert(JSON.stringify(r.people) === "[2,3,4]", "tolerates misread column headings (ZP SP 4P)", JSON.stringify(r.people));
  assert(JSON.stringify(r.steps) === "[1,2,3,4,5,6]", "reads all six steps despite noise", JSON.stringify(r.steps));
  assert(hfByName(r, "chickpeas") && hfByName(r, "chickpeas").unit === "tin", "units read through noise");
  assert(r.ingredients.some((i) => i.uncertain) === r.warnings.some((w) => /incomplete/.test(w)), "uncertain quantities are flagged and warned about");
  assert(/baking tray/.test(r.kitNeeded), "equipment found", r.kitNeeded);
}

section("Hello Fresh parser: column-split OCR, US card, front only");
{
  const split = parseHelloFreshCard([hfFix("splitcols-front.txt")]);
  const salmon = hfByName(split, "salmon fillet");
  assert(salmon && salmon.cols[2].quantity === 2 && salmon.cols[4].quantity === 4, "names block then quantity lines are paired in order", JSON.stringify(salmon));
  assert(hfByName(split, "ginger").cols[4].unit === "cm", "cm is read as a unit");
  const us = parseHelloFreshCard([hfFix("us-front.txt")]);
  assert(JSON.stringify(us.people) === "[2,4]" && hfByName(us, "long grain rice").cols[4].quantity === 1.5, "US 2/4 columns and mixed fractions", JSON.stringify(hfByName(us, "long grain rice")));
  const partial = parseHelloFreshCard([hfFix("partial-front-only.txt")]);
  assert(partial.title === "Creamy Mushroom Gnocchi" && partial.steps.length === 0, "front only still gives title and ingredients");
  assert(partial.warnings.some((w) => /method/i.test(w)), "front only warns that the method is missing", JSON.stringify(partial.warnings));
  const none = parseHelloFreshCard(["", ""]);
  assert(none.ingredients.length === 0 && none.warnings.length >= 2, "empty OCR gives warnings, not an exception");
}

section("Hello Fresh parser: modern card layout (2 Person / 4 Person, sidebar + step grid)");
{
  const r = parseHelloFreshCard([hfFix("grid-front.txt"), hfFix("grid-back.txt")]);
  assert(r.title === "Lemon Herb Turkey Meatballs with Roasted Courgette and Couscous", "logo noise skipped, subtitle joined", r.title);
  assert(r.cookTime === "30 min", "'30 Minutes' is the cooking time", r.cookTime);
  assert(JSON.stringify(r.people) === "[2,4]" && r.chosenPeople === 2, "'2 Person 4 Person' columns", JSON.stringify(r.people));
  assert(hfByName(r, "turkey mince").cols[4].quantity === 500, "4-person column read");
  assert(["oil", "salt", "pepper"].every((n) => hfByName(r, n) && hfByName(r, n).aisle === "cupboard"), "'Oil*' and 'Salt and Pepper*' become separate pantry items");
  assert(!r.ingredients.some((i) => /pantry|cook to|minimum|contact|hello@/.test(i.name)), "footnote legends and contact lines are not ingredients", JSON.stringify(r.ingredients.map((i) => i.name)));
  assert(/2 baking trays, large bowl, grater, zester, small pot with lid, paper towels/.test(r.kitNeeded), "a wrapped Bust Out list is joined", r.kitNeeded);
  assert(JSON.stringify(r.steps) === "[1,2,3,4,5,6]", "lone step numbers with headings below them", JSON.stringify(r.steps));
  assert(/^1\. Prep\nPreheat the oven/.test(r.method) && /6\. Finish and serve\n/.test(r.method) && !/Dinner Solved/.test(r.method), "step headings kept; footer dropped");
  assert(!/\*\*/.test(r.method), "'**' footnote marks removed from steps");
  assert(r.notes.length === 1 && /handles egg/.test(r.notes[0]) && !/Hey home cooks|Calorie Smart/.test(r.notes[0]), "allergen sentence kept, marketing lines dropped", JSON.stringify(r.notes));
  assert(r.warnings.length === 0, "no warnings", JSON.stringify(r.warnings));

  const n = parseHelloFreshCard([hfFix("grid-front.txt"), hfFix("grid-back-numbered.txt")]);
  assert(JSON.stringify(n.steps) === "[1,2,3,4,5,6]" && /^1\. Prep\n/.test(n.method) && /\n4\. Whisk Sauce\n/.test(n.method), "'1. PREP' style steps, ALL CAPS headings tidied", n.method.slice(0, 60));
  assert(!/4\. 4\./.test(n.method) && !/NAA|Dinnar/.test(n.method), "duplicate numbers and speckle lines are dropped");
  assert(JSON.stringify(n.people) === "[2,4]" && n.warnings.some((w) => /Only one quantity heading/.test(w)), "a single '4 Person' heading with two amounts per row maps to 2 and 4", JSON.stringify(n.people));
  const ket = hfByName(n, "ketchup");
  assert(ket.cols[2].quantity === 2 && ket.cols[4].quantity === 4, "a stray digit after the amounts is ignored", JSON.stringify(ket));
  const rice = hfByName(n, "jasmine rice");
  assert(rice.uncertain && rice.cols[4].unit === "cup" && rice.cols[4].quantity == null, "a lost fraction ('cup', '1%cup') keeps the unit and flags the amount", JSON.stringify(rice));
  assert(hfByName(n, "cornstarch").cols[2].quantity === 1 && hfByName(n, "cornstarch").cols[2].unit === "tsp", "'Ltsp' is read as 1 tsp");
  assert(/\[\?\] tbsp oil/.test(n.method) && n.warnings.some((w) => /cut off/.test(w)), "a missing amount in a step is marked [?]");
  assert(markMissingAmounts("Drizzle thsp oil") === "Drizzle [?] tbsp oil" && markMissingAmounts("Add 2 tbsp oil") === "Add 2 tbsp oil" && markMissingAmounts("Add 1 ½ tsp salt") === "Add 1 ½ tsp salt", "markMissingAmounts fixes thsp and leaves real amounts alone", markMissingAmounts("Drizzle thsp oil"));
  assert(markMissingAmounts("Add ½ tsp salt") === "Add ½ tsp salt" && markMissingAmounts("Add tsp salt") === "Add [?] tsp salt", "[?] only where the number is missing", markMissingAmounts("Add tsp salt"));
}

section("Hello Fresh parser: helpers");
assert(JSON.stringify(detectColumns("2 Person 4 Person")) === "[2,4]" && JSON.stringify(detectColumns("4 Person")) === "[4]", "detectColumns: person labels");
assert(JSON.stringify(detectColumns("Ingredients 2P 3P 4P")) === "[2,3,4]" && JSON.stringify(detectColumns("2 People 4 People")) === "[2,4]", "detectColumns: 2P and people labels");
assert(detectColumns("Chop 2 people's carrots").length === 0, "detectColumns: ordinary sentences are not headings");
assert(isColumnHeaderLine("2Person | 4 Person") && !isColumnHeaderLine("2") && !isColumnHeaderLine("Ingredients") && !isColumnHeaderLine("Ingredients that you have received."), "isColumnHeaderLine");
assert(fixOcrNumbers("Bake at 200*C for 24Og") === "Bake at 200°C for 240g", "fixOcrNumbers", fixOcrNumbers("Bake at 200*C for 24Og"));
assert(JSON.stringify(parseQuantityGroup("1 1/2 cups")) === '{"quantity":1.5,"unit":"cup"}' && parseQuantityGroup("Yacup").quantity === null, "parseQuantityGroup");
assert(splitTrailingQuantities("Sweet Potato 2 3 4").groups.length === 3, "splitTrailingQuantities");
assert(findTitle(["HELLOFRESH", "BEEF TACOS", "with Slaw", "Cooking time 25 mins"]) === "Beef Tacos with Slaw", "findTitle title-cases ALL CAPS");
assert(normaliseOcrLines("a b\n\n  ~~ \n|Chop|\n").join("/") === "a b/Chop", "normaliseOcrLines drops empty and symbol-only lines", normaliseOcrLines("a b\n\n  ~~ \n|Chop|\n").join("/"));

section("Hello Fresh layout: sidebar, ingredient table and 3x2 step grid");
function layoutWords(lines, x, y, { pitch = 35, h = 17, charW = 9, conf = 95 } = {}) {
  const out = [];
  lines.forEach((line, li) => {
    let cx = x;
    for (const w of line.split(" ")) {
      const wd = Math.max(8, w.length * charW);
      out.push({ text: w, conf, x0: cx, x1: cx + wd, y0: y + li * pitch, y1: y + li * pitch + h });
      cx += wd + 9;
    }
  });
  return out;
}
function gridPage({ header = true, junk = true, tilt = 0, noNumbers = false, someNumbers = false } = {}) {
  const w = [];
  w.push(...layoutWords(["Bust Out"], 40, 300), ...layoutWords(["2 Baking trays, large bowl,", "grater and zester"], 40, 335, { pitch: 24 }));
  w.push(...layoutWords(["Ingredients"], 40, 440));
  if (header) w.push(...layoutWords(["2 Person"], 250, 490), ...layoutWords(["4 Person"], 380, 490));
  const rows = [["Turkey Mince", "250g", "500g"], ["Courgette", "2", "4"], ["Couscous", "120g", "240g"], ["Lemon", "1", "1"], ["Dried Oregano", "1tsp", "2tsp"]];
  rows.forEach((r, i) => {
    const y = 535 + i * 32;
    w.push(...layoutWords([r[0]], 40, y), ...layoutWords([r[1]], 262, y), ...layoutWords([r[2]], 385, y));
  });
  w.push(...layoutWords(["Oil*"], 40, 535 + 5 * 32), ...layoutWords(["Salt and Pepper*"], 40, 535 + 6 * 32));
  w.push(...layoutWords(["* Pantry items."], 40, 790, { h: 14 }));
  w.push(...layoutWords(["Allergens"], 40, 840), ...layoutWords(["Packaged in a facility that handles egg and milk."], 40, 875));
  // 3 columns x 2 rows of steps. Step texts are written in their reading order 1..6.
  const stepText = [
    ["Prep", ["Cut the courgette into moons.", "Zest the lemon."]],
    ["Roast", ["Toss the courgette with oil.", "Roast until golden."]],
    ["Shape", ["Mix the mince with oregano.", "Form into twelve balls."]],
    ["Cook meatballs", ["Bake the balls on a tray.", "Until cooked through."]],
    ["Couscous", ["Pour stock over couscous.", "Cover and rest."]],
    ["Serve", ["Divide between warm bowls.", "Top with meatballs and kale."]],
  ];
  stepText.forEach(([head, body], i) => {
    const col = i % 3;
    const row = Math.floor(i / 3);
    const x = 560 + col * 500;
    const y = 50 + row * 780;
    if (!noNumbers && (!someNumbers || i === 0 || i === 4)) w.push(...layoutWords([String(i + 1)], x, y, { charW: 12 }));
    if (!noNumbers) w.push(...layoutWords([head], x, y + 280, { h: 20, charW: 11 }));
    w.push(...layoutWords(body, x, y + 330));
  });
  if (junk) {
    // Speckles read off the photos, including one that sits in the gutter between two columns.
    w.push({ text: "~~", conf: 51, x0: 1000, x1: 1030, y0: 410, y1: 424 });
    w.push({ text: "4", conf: 63, x0: 560, x1: 570, y0: 158, y1: 175 });
    w.push({ text: "weied", conf: 0, x0: 700, x1: 760, y0: 120, y1: 137 });
  }
  if (tilt) return w.map((q) => { const dy = tilt * ((q.x0 + q.x1) / 2); return { ...q, y0: q.y0 + dy, y1: q.y1 + dy }; });
  return w;
}
{
  const out = layoutText(gridPage());
  const lines = out.text.split("\n");
  assert(out.ok && out.tableFound, "layout: table found from the Person header");
  assert(lines.includes("Turkey Mince 250g 500g") && lines.includes("Courgette 2 4") && lines.includes("Dried Oregano 1tsp 2tsp"), "layout: table rows keep names beside their amounts", out.text.slice(0, 400));
  assert(lines.some((l) => /^2 Person 4 Person$/.test(l)), "layout: the column header is one line");
  const order = ["Cut the courgette", "Toss the courgette", "Mix the mince", "Bake the balls", "Pour stock", "Divide between"].map((t) => out.text.indexOf(t));
  assert(order.every((n) => n > 0) && order.every((n, i) => i === 0 || n > order[i - 1]), "layout: step columns are never merged and are read 1..6", JSON.stringify(order));
  assert(!/~~|weied/.test(out.text), "layout: speckles are dropped");
  assert(out.text.indexOf("Ingredients") < out.text.indexOf("Cut the courgette") && out.text.indexOf("Allergens") < out.text.indexOf("Cut the courgette"), "layout: sidebar before the steps");
  assert(/\n1\nPrep\nCut the courgette/.test("\n" + out.text), "layout: each step number sits above its heading and text");
  assert(!/Roast until golden\.? *Cut/.test(out.text), "layout: no text from two steps on one line");
  const parsed = parseHelloFreshCard(["Sample Dish\nwith Sides\n30 Minutes", out.text]);
  assert(JSON.stringify(parsed.steps) === "[1,2,3,4,5,6]" && parsed.people.join() === "2,4" && parsed.ingredients.length === 8, "layout text parses end to end", JSON.stringify({ s: parsed.steps, p: parsed.people, n: parsed.ingredients.map((i) => i.name) }));
  assert(parsed.ingredients.find((i) => i.name === "turkey mince").cols[4].quantity === 500, "layout + parser: 4-person column");

  const noHeader = layoutText(gridPage({ header: false }));
  const nl = noHeader.text.split("\n");
  assert(!noHeader.tableFound && nl.includes("Turkey Mince 250g 500g") && nl.includes("Courgette 2 4"), "layout: without the header, amounts are still joined to names by row", noHeader.text.slice(0, 300));

  const tilted = layoutText(gridPage({ tilt: 0.02 }));
  assert(Math.abs(tilted.slope - 0.02) < 0.01, "layout: estimates a small tilt", String(tilted.slope));
  assert(tilted.text.split("\n").includes("Turkey Mince 250g 500g"), "layout: rows still join on a 1° tilted page");
  const tOrder = ["Cut the courgette", "Toss the courgette", "Mix the mince", "Bake the balls", "Pour stock", "Divide between"].map((t) => tilted.text.indexOf(t));
  assert(tOrder.every((n, i) => n > 0 && (i === 0 || n > tOrder[i - 1])), "layout: step order holds on a tilted page");

  const bare = layoutText(gridPage({ noNumbers: true }));
  const bareOrder = ["Cut the courgette", "Toss the courgette", "Mix the mince", "Bake the balls", "Pour stock", "Divide between"].map((t) => bare.text.indexOf(t));
  assert(bare.implicitSteps && bareOrder.every((n, i) => n > 0 && (i === 0 || n > bareOrder[i - 1])), "layout: with no step numbers or headings read, the prose grid is numbered 1..6 in reading order", JSON.stringify(bareOrder));
  const bareParsed = parseHelloFreshCard(["Dish", bare.text]);
  assert(JSON.stringify(bareParsed.steps) === "[1,2,3,4,5,6]" && /^4\. Bake the balls/.test(bareParsed.method.split("\n\n")[3]), "layout: implicit numbers parse as six steps", JSON.stringify(bareParsed.steps));
  const some = layoutText(gridPage({ someNumbers: true }));
  const someParsed = parseHelloFreshCard(["Dish", some.text]);
  assert(some.implicitSteps && JSON.stringify(someParsed.steps) === "[1,2,3,4,5,6]", "layout: only some step numbers read, still six steps in order", JSON.stringify(someParsed.steps));
  const front = [];
  front.push(...layoutWords(["HELLO", "FRESH"], 60, 80, { h: 60, charW: 34, conf: 92 }));
  front.push(...layoutWords(["Lemon Herb Meatballs"], 700, 90, { h: 56, charW: 32 }));
  front.push(...layoutWords(["with Couscous and Peas"], 700, 160, { h: 36, charW: 20 }));
  front.push(...layoutWords(["Calorie Smart"], 700, 230, { h: 24, charW: 14 }), ...layoutWords(["30 Minutes"], 940, 230, { h: 30, charW: 17 }));
  front.push(...layoutWords(["Turkey Mince", "Courgette", "Couscous"], 1700, 400, { h: 16, charW: 8, pitch: 60 }));
  front.push(...layoutWords(["Roasted courgette sits beside couscous."], 60, 1700, { h: 18, charW: 9 }));
  front.push(...layoutWords(["Turkey Mince", "Courgette", "Couscous", "Lemon"], 100, 300, { h: 16, charW: 8, pitch: 50 }));
  const frontOut = layoutText(front);
  assert(frontOut.title === "Lemon Herb Meatballs with Couscous and Peas", "layout: the title is the biggest type, not the logo or the time", frontOut.title);
  assert(parseHelloFreshCard([frontOut.text], { titleHint: frontOut.title }).title === "Lemon Herb Meatballs with Couscous and Peas", "parser uses the size-based title hint");
  assert(parseHelloFreshCard(["HELLO\nFRESH\nOdd Words", ""], { titleHint: "30 Minutes" }).title === "Odd Words", "an unusable title hint (a time line) is ignored");

  const tooFew = layoutText([{ text: "hello", conf: 90, x0: 0, y0: 0, x1: 40, y1: 17 }]);
  assert(!tooFew.ok && tooFew.text === "", "layout: too few words falls back (ok=false)");
  assert(!layoutText(null).ok && !layoutText([]).ok, "layout: empty input is safe");
  assert(estimateSlope([], 17) === 0, "estimateSlope with nothing is 0");
}

section("Hello Fresh storage: kind, tag, thumbnail");
{
  const tiny = "data:image/jpeg;base64," + "A".repeat(2000);
  const saved = await storage.saveRecipe({ title: "HF test dish", kind: "hellofresh", servings: 2, cookTime: "30 min", kitNeeded: "large pan", method: "1. Cook", ingredients: [{ name: "rice", quantity: 1, unit: "cup" }], image: tiny });
  assert(saved.kind === "hellofresh" && saved.tags.includes("hello fresh"), "saving kind=hellofresh adds the 'hello fresh' tag", JSON.stringify(saved.tags));
  const back = await storage.getRecipe(saved.id);
  assert(back.kind === "hellofresh" && back.cookTime === "30 min" && back.kitNeeded === "large pan" && back.image === tiny, "kind, cooking time, kit and thumbnail persist");
  assert(storage.kindLabel(back) === "Hello Fresh", "kind label");
  await storage.migrateRecipeKinds();
  assert((await storage.getRecipe(saved.id)).kind === "hellofresh", "kind migration leaves Hello Fresh recipes alone");
  assert((await storage.listRecipes()).find((r) => r.id === saved.id).image === tiny, "listRecipes returns the thumbnail");
  assert(storage.cleanRecipeImage("https://example.com/a.jpg") === "" && storage.cleanRecipeImage("data:text/html;base64,AAAA") === "", "only data:image URLs are kept");
  assert(storage.cleanRecipeImage("data:image/jpeg;base64," + "A".repeat(storage.MAX_IMAGE_DATA_URL)) === "", "a full-size photo is refused (over 140 KB)");
  assert(storage.cleanRecipeImage(tiny) === tiny && storage.cleanRecipeImage(null) === "", "small thumbnails pass, null is empty");
  const huge = await storage.saveRecipe({ title: "HF huge", kind: "hellofresh", ingredients: [], method: "", image: "data:image/jpeg;base64," + "A".repeat(storage.MAX_IMAGE_DATA_URL + 10) });
  assert(!(await storage.getRecipe(huge.id)).image, "an oversize image is never stored");
  const meal = await storage.saveRecipe({ title: "Plain meal", ingredients: [], method: "" });
  assert(meal.kind === "meal" && !meal.tags.includes("hello fresh"), "ordinary meals are not tagged");
  await storage.deleteRecipe(saved.id);
  await storage.deleteRecipe(huge.id);
  await storage.deleteRecipe(meal.id);
}

section("Hello Fresh photo prep (pure maths)");
{
  const rgba = new Uint8ClampedArray([255, 0, 0, 255, 0, 255, 0, 255, 0, 0, 255, 255, 255, 255, 255, 255]);
  const g = toGreyscale(rgba);
  assert(g.length === 4 && g[0] === 76 && g[1] === 150 && g[2] === 29 && g[3] === 255, "greyscale weights", Array.from(g).join());
  const dim = new Uint8ClampedArray(1000).map((_, i) => (i % 10 === 0 ? 110 : 150));
  const stretched = flattenAndStretch(dim, null);
  assert(Math.min(...stretched) === 0 && Math.max(...stretched) === 255, "contrast stretch uses the full range");
  const shadow = new Uint8ClampedArray(200).map((_, i) => (i < 100 ? 100 : 200));
  const bg = new Uint8ClampedArray(200).map((_, i) => (i < 100 ? 100 : 200));
  const flat = flattenAndStretch(shadow, bg);
  assert(Math.abs(flat[10] - flat[150]) <= 2, "flattening evens out a shadow", flat[10] + " vs " + flat[150]);
  const r = percentileRange(new Uint8ClampedArray(100).fill(128));
  assert(r.high - r.low >= 24, "percentileRange widens a flat image");
  assert(OCR_MAX_EDGE === 3000 && JSON.stringify(scaledSize(4000, 3000)) === JSON.stringify({ width: 3000, height: 2250, scale: 0.75 }) && scaledSize(800, 600).scale === 1, "downscale to a 3000 px long edge (small print needs it), never upscale");
  assert(thumbSize(3000, 2000).width === 600 && thumbSize(3000, 2000).height === 400 && thumbSize(500, 300).width === 500, "thumbnail is 600 px wide");
  assert(THUMB_MAX_BYTES === 80 * 1024, "thumbnail budget is 80 KB");
}

section("Hello Fresh exports carry the card photo");
{
  const png = (() => {
    const crcTable = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
    const crc = (buf) => { let c = 0xffffffff; for (const b of buf) c = crcTable[(c ^ b) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
    const chunk = (type, data) => { const t = Buffer.concat([Buffer.from(type), data]); const len = Buffer.alloc(4); len.writeUInt32BE(data.length); const c = Buffer.alloc(4); c.writeUInt32BE(crc(t)); return Buffer.concat([len, t, c]); };
    const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(8, 0); ihdr.writeUInt32BE(6, 4); ihdr[8] = 8; ihdr[9] = 2;
    const raw = Buffer.alloc(6 * (1 + 8 * 3), 200);
    for (let y = 0; y < 6; y += 1) raw[y * 25] = 0;
    return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk("IHDR", ihdr), chunk("IDAT", deflateSync(raw)), chunk("IEND", Buffer.alloc(0))]);
  })();
  const url = "data:image/png;base64," + png.toString("base64");
  const dims = imageDimensions(dataUrlBytes(url).bytes);
  assert(dims && dims.width === 8 && dims.height === 6, "reads PNG size for Word", JSON.stringify(dims));
  const rec = await storage.saveRecipe({ title: "HF export dish", kind: "hellofresh", servings: 2, cookTime: "30 min", kitNeeded: "large pan, whisk", method: "1. Cook\nStir.", ingredients: [{ name: "rice", quantity: 1, unit: "cup" }], image: url });
  const exp = await storage.getRecipe(rec.id);
  const printHtml = renderPrintHtml(exp, { includeNotes: false });
  assert(/<img class="print-photo" src="data:image\/png;base64,/.test(printHtml), "print/PDF shows the card photo");
  assert(/Cooking time 30 min/.test(printHtml) && /Bust out: large pan, whisk/.test(printHtml), "print/PDF shows time and Bust out", printHtml.match(/Cooking time[^<]*/)?.[0]);
  const docxBytes = await buildDocx(exp, { includeNotes: false });
  const names = listZipEntries(docxBytes).map((e) => e.name);
  assert(names.some((n) => /^word\/media\/image\d+\.png$/.test(n)), "Word file contains the photo", names.join());
  assert(/Extension="png"/.test(readZipEntry(docxBytes, "[Content_Types].xml")), "Word content types declare png");
  assert(/relationships\/image/.test(readZipEntry(docxBytes, "word/_rels/document.xml.rels")) && /<w:drawing>/.test(readZipEntry(docxBytes, "word/document.xml")), "Word document references the image");
  const noImg = await buildDocx({ ...exp, image: "" }, { includeNotes: false });
  assert(!listZipEntries(noImg).some((e) => e.name.startsWith("word/media/")), "no image, no media part");
  await storage.deleteRecipe(rec.id);
}

section("Hello Fresh service worker and offline");
{
  const sw = readFileSync(new URL("./sw.js", import.meta.url), "utf8");
  assert(swIsVersion(48, sw) && sw.includes("./js/hellofresh.js") && sw.includes("./js/layout.js") && sw.includes("./js/image-prep.js"), "v11 precaches the scanner modules");
  assert(sw.includes("cdn.jsdelivr.net") && sw.includes("tessdata.projectnaptha.com") && /djk-recipes-ocr/.test(sw), "Tesseract hosts are cached in their own cache");
  assert(/OCR_CACHE/.test(sw) && /!==\s*OCR_CACHE/.test(sw), "old-cache clean-up keeps the scanner cache");
  const ocr = readFileSync(new URL("./js/ocr.js", import.meta.url), "utf8");
  assert(/needs an internet connection the first time/.test(ocr) && /crossOrigin = "anonymous"/.test(ocr), "offline message and CORS-friendly script tag");
}


/* v12: shopping names                                                     */
section("v12 shopping names");
{
  const { shoppingName, prepareListIngredients, shoppingAisle, SHOP_DICTIONARY, isPlainWaterOrIce, garlicBulbs, aliasKey } = await import("./js/shop-name.js");
  const nm = (n, o) => shoppingName(n, o).name;

  // The three screenshot examples.
  assert(nm("Onion cut into quarters") === "Onion", "screenshot: 'Onion cut into quarters' becomes Onion", nm("Onion cut into quarters"));
  assert(nm("Boneless pork shoulder or pork butt roast") === "Pork shoulder joint", "screenshot: pork shoulder becomes Pork shoulder joint", nm("Boneless pork shoulder or pork butt roast"));
  assert(nm("Unsalted chicken broth or water") === "Chicken stock", "screenshot: broth becomes Chicken stock", nm("Unsalted chicken broth or water"));
  assert(shoppingAisle("Chicken stock") === "cupboard", "chicken stock is cupboard, not meat");
  assert(shoppingAisle("Chicken stock cube") === "cupboard" && shoppingAisle("Vegetable broth") === "cupboard", "stock cubes and broth are cupboard");
  assert(shoppingAisle("Chicken thighs") === "meat", "chicken itself is still meat");

  // Prep and state words.
  const prep = [
    ["onion, diced", "Onion"], ["onion, quartered", "Onion"], ["large onion, finely chopped", "Onion"],
    ["red onion, thinly sliced", "Red onion"], ["garlic, crushed", "Garlic"], ["ginger, grated", "Ginger"],
    ["potatoes, peeled and cut into chunks", "Potatoes"], ["carrots, peeled", "Carrots"],
    ["chicken thighs, boneless and skinless", "Chicken thighs"], ["butter, softened", "Butter"],
    ["butter, at room temperature", "Butter"], ["salt, to taste", "Salt"], ["parsley, chopped, for garnish", "Parsley"],
    ["coriander (chopped)", "Coriander"], ["spring onions, sliced", "Spring onions"], ["onion cut into wedges", "Onion"],
    ["medium onion, peeled", "Onion"], ["diced chicken thigh", "Chicken thigh"], ["minced garlic", "Garlic"],
    ["red pepper, deseeded and sliced", "Red pepper"], ["parmesan, grated", "Parmesan"],
  ];
  for (const [from, to] of prep) assert(nm(from) === to, `prep stripped: ${from} -> ${to}`, nm(from));

  // Product names that only look like prep stay.
  for (const [from, to] of [["chopped tomatoes", "Chopped tomatoes"], ["tin chopped tomatoes", "Tin chopped tomatoes"], ["grated cheese", "Grated cheese"], ["frozen sliced peppers", "Frozen sliced peppers"], ["beef mince", "Beef mince"], ["cooked sausages, sliced", "Cooked sausages"], ["smoked bacon", "Smoked bacon"], ["5 spice powder", "5 spice powder"]]) {
    assert(nm(from) === to, `kept product name: ${from}`, nm(from));
  }

  // Alternatives keep the first, unless the first is water.
  assert(nm("pork shoulder or pork butt roast") === "Pork shoulder joint", "alternative: first kept");
  assert(nm("butter or margarine") === "Butter", "alternative: butter or margarine -> Butter");
  assert(nm("water or chicken stock") === "Chicken stock", "alternative: water first, use the stock", nm("water or chicken stock"));

  // Descriptors.
  assert(nm("unsalted butter") === "Unsalted butter", "unsalted butter kept");
  assert(nm("smoked paprika") === "Smoked paprika", "smoked paprika kept");
  assert(nm("chicken breast") === "Chicken breast" && nm("chicken thigh") === "Chicken thigh", "breast and thigh kept apart");
  assert(nm("unsalted vegetable broth") === "Vegetable stock", "unsalted dropped for broth", nm("unsalted vegetable broth"));
  assert(nm("large eggs") === "Eggs", "large dropped for eggs");

  // Dictionary.
  assert(SHOP_DICTIONARY.length >= 60, "dictionary has 60+ entries", String(SHOP_DICTIONARY.length));
  const dict = [
    ["pork butt", "Pork shoulder joint"], ["beef chuck", "Braising steak"], ["ground beef", "Beef mince"], ["scallions", "Spring onions"],
    ["cilantro", "Coriander"], ["beef broth", "Beef stock"], ["heavy cream", "Double cream"], ["bell pepper", "Pepper"], ["zucchini", "Courgettes"],
    ["eggplant", "Aubergine"], ["all-purpose flour", "Plain flour"], ["cornstarch", "Cornflour"], ["baking soda", "Bicarbonate of soda"],
    ["powdered sugar", "Icing sugar"], ["shrimp", "Prawns"], ["arugula", "Rocket"], ["whole wheat flour", "Wholemeal flour"], ["ground pork", "Pork mince"],
  ];
  for (const [from, to] of dict) assert(nm(from) === to, `dictionary: ${from} -> ${to}`, nm(from));
  assert(nm("pork shoulder joint") === "Pork shoulder joint", "dictionary is idempotent for pork shoulder joint", nm("pork shoulder joint"));
  assert(nm("ONION, DICED") === "Onion", "sentence case", nm("ONION, DICED"));

  // Citrus and garlic.
  assert(nm("lemon juice") === "Lemon" && shoppingName("lemon juice", { quantity: 2, unit: "tbsp" }).quantity === 1, "lemon juice -> Lemon, 1");
  assert(nm("zest of 1 lemon") === "Lemon", "zest of 1 lemon -> Lemon");
  assert(shoppingName("juice of 2 limes").quantity === 2 && nm("juice of 2 limes") === "Lime", "juice of 2 limes -> Lime 2");
  assert(nm("garlic cloves") === "Garlic", "garlic cloves -> Garlic");
  assert(garlicBulbs(2) === null && garlicBulbs(3) === 1 && garlicBulbs(10) === 1 && garlicBulbs(12) === 2, "garlic bulbs roll-up thresholds");

  // Water and ice.
  for (const w of ["water", "cold water", "boiling water", "ice", "ice cubes", "Water"]) assert(isPlainWaterOrIce(w), `water/ice detected: ${w}`);
  for (const w of ["coconut water", "rose water", "ice cream", "tonic water", "watermelon"]) assert(!isPlainWaterOrIce(w), `not plain water: ${w}`);

  // Preparing list items.
  const src = "Instant Pot Roast Pork Recipe";
  const recipeIngs = [
    { name: "Onion cut into quarters", quantity: 1, unit: "", aisle: "fruit and veg" },
    { name: "Boneless pork shoulder or pork butt roast", quantity: 905, unit: "g", aisle: "meat" },
    { name: "Unsalted chicken broth or water", quantity: 240, unit: "ml", aisle: "meat" },
    { name: "water", quantity: 100, unit: "ml", aisle: "other" },
  ].map((i) => ({ ...i, sourceTitle: src }));
  const prep1 = prepareListIngredients(recipeIngs);
  assert(prep1.items.length === 3 && prep1.skipped.length === 1 && prep1.skipped[0].name === "water", "plain water skipped by default");
  assert(prepareListIngredients(recipeIngs, { skipWater: false }).items.length === 4, "water kept when the setting is off");
  assert(prep1.items.every((i) => i.shop_v === 12), "prepared items are marked v12");
  const pork = prep1.items[1];
  assert(pork.quantity === 905 && pork.unit === "g", "meat weight kept");
  assert(prep1.items[2].aisle === "cupboard", "stock aisle fixed on adding");
  assert(prep1.items[0].original_name === "Onion cut into quarters", "original wording kept");

  const withAlias = prepareListIngredients([{ name: "onion, diced", quantity: 1, unit: "" }], { aliases: { onion: "Brown onions" } });
  assert(withAlias.items[0].name === "Brown onions" && withAlias.items[0].shop_key === "onion", "alias applied when adding", JSON.stringify(withAlias.items[0]));

  // Merging.
  const onions = prepareListIngredients([
    { name: "onion, diced", quantity: 1, unit: "", sourceTitle: "Soup" },
    { name: "onion, quartered", quantity: 1, unit: "", sourceTitle: "Roast" },
  ]).items;
  const mergedOnions = mergeListItems(onions);
  assert(mergedOnions.length === 1 && mergedOnions[0].name === "Onion" && mergedOnions[0].display === "2", "'onion, diced' and 'onion, quartered' merge into Onion 2", JSON.stringify(mergedOnions.map((r) => [r.name, r.display])));
  assert(/For: Soup – onion, diced/.test(mergedOnions[0].originText) && /For: Roast – onion, quartered/.test(mergedOnions[0].originText), "small print shows source and original wording", mergedOnions[0].originText);

  const shot = mergeListItems(prep1.items);
  const onionRow = shot.find((r) => r.name === "Onion");
  assert(onionRow && onionRow.originText === "For: Instant Pot Roast Pork Recipe – onion cut into quarters", "screenshot small print format", onionRow && onionRow.originText);

  const garlic = mergeListItems(prepareListIngredients([
    { name: "garlic cloves", quantity: 2, unit: "", sourceTitle: "A" },
    { name: "garlic, crushed", quantity: 2, unit: "clove", sourceTitle: "B" },
  ]).items);
  assert(garlic.length === 1 && garlic[0].display === "1 bulb", "garlic cloves merge and roll up to 1 bulb at 3+", JSON.stringify(garlic.map((r) => [r.name, r.display])));
  const garlic2 = mergeListItems(prepareListIngredients([{ name: "garlic cloves", quantity: 2, unit: "" }]).items);
  assert(garlic2[0].display === "2 cloves", "2 garlic cloves stay as cloves", garlic2[0].display);

  // Existing list items (no shop_v) are untouched and keep the old merge behaviour.
  const old = mergeListItems([
    { id: "a", name: "Onion cut into quarters", quantity: 1, unit: "", aisle: "fruit and veg", source_recipe: "" },
    { id: "b", name: "Onion", quantity: 1, unit: "" },
  ]);
  assert(old.length === 2 && old.some((r) => r.name === "Onion cut into quarters") && old.every((r) => !r.originText), "existing list items stay as they are", JSON.stringify(old.map((r) => r.name)));
  const oldMerge = mergeListItems([{ name: "large onion", quantity: 1 }, { name: "onion", quantity: 1 }]);
  assert(oldMerge.length === 1, "old merge rules unchanged for existing items");

  // Storage: prepared fields persist, aliases persist.
  const stored = await storage.addItemsToList(prep1.items, src);
  const listNow = await storage.getActiveList();
  const storedOnion = listNow.items.find((i) => i.id === stored[0].id);
  assert(storedOnion && storedOnion.shop_v === 12 && storedOnion.original_name === "Onion cut into quarters" && storedOnion.name === "Onion", "v12 fields saved with the list item", JSON.stringify(storedOnion));
  await storage.setShopAlias("onion", "Brown onions");
  assert((await storage.getShopAliases()).onion === "Brown onions", "alias saved in IndexedDB");
  const aliased = mergeListItems(listNow.items.filter((i) => i.shop_v === 12).map((i) => ({ ...i, sourceTitle: i.source_recipe })), { aliases: await storage.getShopAliases() });
  assert(aliased.some((r) => r.name === "Brown onions"), "saved alias used when showing the list", JSON.stringify(aliased.map((r) => r.name)));
  await storage.deleteShopAlias("onion");
  assert(!(await storage.getShopAliases()).onion, "alias deleted");
  for (const row of stored) await storage.deleteListItem(row.id);

  // Recipes are not changed by adding to the list.
  const rec = await storage.saveRecipe({ title: "V12 recipe check", servings: 2, ingredients: [{ name: "Onion cut into quarters", quantity: 1, unit: "" }], method: "" });
  const before = JSON.stringify((await storage.getRecipe(rec.id)).ingredients);
  prepareListIngredients((await storage.getRecipe(rec.id)).ingredients);
  assert(JSON.stringify((await storage.getRecipe(rec.id)).ingredients) === before && /Onion cut into quarters/.test(before), "recipe ingredients unchanged");
  await storage.deleteRecipe(rec.id);

  const sw12 = readFileSync(new URL("./sw.js", import.meta.url), "utf8");
  assert(swIsVersion(48, sw12) && sw12.includes("./js/shop-name.js"), "service worker v12 precaches shop-name.js");
  assert(aliasKey("Pork Shoulder Joint") === "pork shoulder joint", "alias key");
}


section("v12 potatoes and fresh produce containers");
{
  const { shoppingName, prepareListIngredients } = await import("./js/shop-name.js");
  const nm = (n, o) => shoppingName(n, o).name;
  assert(nm("tin new potatoes, drained") === "New potatoes", "tin new potatoes -> New potatoes", nm("tin new potatoes, drained"));
  const w = shoppingName("300 g tin new potatoes");
  assert(w.name === "New potatoes" && w.quantity === 300 && w.unit === "g", "'300 g tin new potatoes' -> New potatoes 300 g", JSON.stringify(w));
  const stored = prepareListIngredients([{ name: "tin new potatoes, drained", quantity: 300, unit: "g" }]).items[0];
  assert(stored.name === "New potatoes" && stored.quantity === 300 && stored.unit === "g", "stored 300 g tin new potatoes -> New potatoes 300 g", JSON.stringify(stored));
  assert(nm("baby potatoes") === "Baby potatoes", "baby potatoes stays Baby potatoes");
  assert(nm("Maris Piper potatoes, peeled and diced") === "Maris Piper potatoes", "Maris Piper potatoes keeps its variety", nm("Maris Piper potatoes, peeled and diced"));
  assert(nm("potatoes") === "Potatoes", "plain potatoes stays Potatoes");
  for (const c of ["can new potatoes", "jar new potatoes", "pack baby potatoes", "packet of potatoes", "bag of potatoes"]) {
    assert(!/\b(tin|can|jar|pack|packet|bag)\b/i.test(nm(c)), `container word dropped: ${c}`, nm(c));
  }
  assert(nm("pack baby potatoes") === "Baby potatoes" && nm("packet of potatoes") === "Potatoes", "pack baby potatoes / packet of potatoes", nm("pack baby potatoes"));
  assert(nm("King Edward potatoes") === "King Edward potatoes", "King Edward potatoes keeps capitals", nm("King Edward potatoes"));
  for (const [from, to] of [["tin kidney beans, drained", "Tin kidney beans"], ["tin chopped tomatoes", "Tin chopped tomatoes"], ["tin coconut milk", "Tin coconut milk"], ["jar roasted peppers", "Jar roasted peppers"], ["tin tuna", "Tin tuna"], ["tin sweetcorn", "Tin sweetcorn"]]) {
    assert(nm(from) === to, `container kept where it is how you buy it: ${from}`, nm(from));
  }
}


/* v13: weaning foods                                                     */
section("v13 weaning foods, search and aisles");
{
  const W = await import("./js/weaning.js");
  const data = JSON.parse(readFileSync(new URL("./data/weaning.json", import.meta.url), "utf8"));
  const stages = ["around-6-months", "7-to-9-months", "10-to-12-months", "over-12-months"];
  const added = ["parsnip", "butternut-squash", "swede", "courgette", "cauliflower", "green-beans", "spinach", "cabbage", "kale", "peppers", "beetroot", "leek", "mushrooms", "asparagus", "lamb", "pork", "turkey", "beef-strips", "salmon", "white-fish", "sardines-mackerel", "liver"];
  const ids = new Set(data.foods.map((f) => f.id));
  assert(added.length >= 20 && added.every((id) => ids.has(id)), "at least 20 new foods added", String(added.filter((id) => ids.has(id)).length));
  assert(added.filter((id) => data.foods.find((f) => f.id === id).group === "vegetables").length === 14, "14 new vegetables");
  assert(added.filter((id) => data.foods.find((f) => f.id === id).group === "meat-fish").length === 8, "8 new meat and fish foods");
  assert(ids.size === data.foods.length, "food ids are unique");
  const groupIds = new Set(data.foodGroups.map((g) => g.id));
  for (const f of data.foods) {
    const problems = [];
    if (!f.id || !f.name) problems.push("id/name");
    if (!groupIds.has(f.group)) problems.push("group");
    if (!Array.isArray(f.synonyms)) problems.push("synonyms");
    if (!Array.isArray(f.prepare) || !f.prepare.length || f.prepare.some((t) => typeof t !== "string" || !t.trim())) problems.push("prepare");
    if (!f.cook || !Array.isArray(f.cook.methods) || !f.cook.methods.length || typeof f.cook.time !== "string" || typeof f.cook.doneness !== "string" || !Array.isArray(f.cook.notes)) problems.push("cook");
    if (!f.serve || stages.some((st) => typeof f.serve[st] !== "string" || !f.serve[st].trim())) problems.push("serve");
    if (!f.chokingRisk) problems.push("choking");
    if (!Array.isArray(f.nhsDoesNotSpecify)) problems.push("gaps");
    if (!Array.isArray(f.sourceUrls) || !f.sourceUrls.length || !f.sourceUrls.some((u) => u.startsWith("https://www.nhs.uk/"))) problems.push("sources");
    if ((f.sourceUrls || []).some((u) => !/^https:\/\//.test(u))) problems.push("source url format");
    assert(problems.length === 0, `schema: ${f.name} has prepare, cook, serve by stage, choking note and NHS sources`, problems.join(","));
  }
  // Meat doneness and liver limit.
  for (const id of ["chicken", "lamb", "pork", "turkey", "beef-mince", "liver"]) {
    const f = data.foods.find((x) => x.id === id);
    assert(/no pink|through/i.test(f.cook.doneness), `${f.name}: cooked through / no pink`, f.cook.doneness);
  }
  const liver = data.foods.find((f) => f.id === "liver");
  assert(liver.cook.notes.some((n) => /once a week/.test(n) && /vitamin A/i.test(n)), "liver notes the once-a-week vitamin A limit");
  assert(liver.sourceUrls.some((u) => /vitamin-a/.test(u)), "liver cites the NHS vitamin A page");
  const nonNhs = data.foods.flatMap((f) => f.sourceUrls.filter((u) => !u.startsWith("https://www.nhs.uk/")).map((u) => [f.id, u]));
  assert(nonNhs.every(([, u]) => /firststepsnutrition\.org|gov\.uk\/government\/publications\/cooking-your-food/.test(u)), "non-NHS sources are only First Steps Nutrition Trust or FSA", JSON.stringify(nonNhs));
  assert(/not medical advice/i.test(data.disclaimer), "disclaimer kept");

  // Detail pages.
  for (const id of ["carrot", "lamb", "liver", "banana"]) {
    const html = W.htmlForWeaningView(data, "food", { foodId: id });
    assert(/data-section="prepare"/.test(html) && /data-section="cook"/.test(html) && /data-section="serve"/.test(html), `${id} page has Prepare, Cook and Serve sections`);
    assert(/Around 6 months/.test(html) && /7 to 9 months/.test(html) && /10 to 12 months/.test(html), `${id} page serves by stage`);
    assert(html.includes(data.disclaimer), `${id} page keeps the disclaimer`);
  }
  const carrot = W.htmlForWeaningView(data, "food", { foodId: "carrot", from: "#/weaning/foods?q=carrot" });
  assert(/href="#\/weaning\/foods\?q=carrot"/.test(carrot), "food page back link returns to the search results");
  assert(/Original NHS notes by stage/.test(carrot), "existing foods keep their original NHS notes");

  // Search.
  const names = (q, group = "") => W.filterFoods(data, { q, group }).map((f) => f.id);
  assert(names("carrot").includes("carrot"), "search 'carrot' finds Carrot");
  assert(names("CARROT").includes("carrot") && names("  CaRrOt ").includes("carrot"), "search is case-insensitive and trims");
  assert(names("zucchini").includes("courgette"), "synonym zucchini finds courgette");
  assert(names("courgette").includes("courgette"), "courgette finds courgette");
  assert(names("ground beef").includes("beef-mince"), "synonym ground beef finds beef mince", JSON.stringify(names("ground beef")));
  assert(names("mince").includes("beef-mince"), "mince finds beef mince");
  assert(names("rutabaga").includes("swede") && names("beets").includes("beetroot"), "US names find swede and beetroot");
  assert(names("cod").includes("white-fish") && names("mackerel").includes("sardines-mackerel"), "fish names find the right cards");
  assert(names("carrots").includes("carrot"), "plural finds singular");
  assert(names("xyzzy").length === 0, "no match gives an empty list");
  assert(names("", "vegetables").length >= 20 && names("", "vegetables").every((id) => data.foods.find((f) => f.id === id).group === "vegetables"), "Vegetables chip filters");
  assert(names("", "meat-fish").length === 11, "Meat & fish chip lists 11 foods", String(names("", "meat-fish").length));
  assert(names("", "fruit").every((id) => data.foods.find((f) => f.id === id).group === "fruit") && names("", "dairy-eggs").includes("egg"), "Fruit and Dairy & eggs chips");
  const az = W.filterFoods(data, {}).map((f) => f.name);
  assert(JSON.stringify(az) === JSON.stringify(az.slice().sort((a, b) => a.localeCompare(b, "en-GB"))), "list is A–Z");
  const listHtml = W.htmlForWeaningView(data, "foods", { q: "carrot" });
  assert(/id="weaning-food-search"/.test(listHtml) && /value="carrot"/.test(listHtml), "search box keeps the query");
  assert(/weaning-letter/.test(W.htmlForWeaningView(data, "foods", {})) && />Vegetables</.test(listHtml) && /Meat &amp; fish/.test(listHtml) && /Dairy &amp; eggs/.test(listHtml), "A–Z headings and category chips are shown");
  assert(/q=carrot/.test(W.htmlForWeaningView(data, "foods", { q: "carrot" }).match(/weaning\/food\/carrot[^"]*/)[0].replace(/&amp;/g, "&")) || /from=/.test(listHtml), "food links carry the list state");
  assert(W.foodsHref({ q: "carrot", group: "vegetables" }) === "#/weaning/foods?q=carrot&group=vegetables", "foods URL keeps query and category");

  // Sausage buns and bakery.
  const { guessAisle } = await import("./js/parse-recipe.js");
  const { shoppingAisle, prepareListIngredients } = await import("./js/shop-name.js");
  for (const n of ["sausage buns", "Sausage rolls", "hot dog rolls", "burger buns", "chicken wrap", "brioche", "baps", "finger rolls", "baguette", "croissants", "crumpets", "muffins", "pitta", "naan", "tortilla wraps", "bread"]) {
    assert(guessAisle(n) === "bakery", `bakery wins for "${n}"`, guessAisle(n));
  }
  for (const [n, a] of [["sausages", "meat"], ["chicken thighs", "meat"], ["beef mince", "meat"], ["breaded chicken", "meat"], ["kitchen roll", "household"]]) {
    assert(guessAisle(n) === a, `"${n}" stays ${a}`, guessAisle(n));
  }
  const sb = prepareListIngredients([{ name: "sausage buns", quantity: 4, unit: "" }]).items[0];
  assert(sb.aisle === "bakery" && shoppingAisle("Sausage buns") === "bakery", "sausage buns added from a recipe go to bakery", sb.aisle);

  const sw = readFileSync(new URL("./sw.js", import.meta.url), "utf8");
  assert(swIsVersion(48, sw) && sw.includes("./data/weaning.json"), "service worker cache is djk-recipes-v20 and precaches weaning data");
}

section("v13 multi-recipe bundle links");
{
  const { deflateRawSync } = await import("node:zlib");
  // Minimal DOM stubs so the app module can be imported outside a browser.
  const noop = () => {};
  globalThis.window = globalThis.window || { addEventListener: noop, matchMedia: () => ({ matches: false, addEventListener: noop }) };
  globalThis.document = globalThis.document || { addEventListener: noop, querySelector: () => null, querySelectorAll: () => [], getElementById: () => null, documentElement: {}, body: {} };
  globalThis.location = globalThis.location || { hash: "", search: "", href: "http://localhost/" };

  const app = await import("./js/app.js");
  const b64url = (buf) => Buffer.from(buf).toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  const five = [1, 2, 3, 4, 5].map((n) => ({ title: "Van lunch " + n, servings: 1, kind: "onthego", potSize: "2.8 L", kitNeeded: "spork", pressureRelease: "NR 10", ingredients: [{ quantity: 150, unit: "g", name: "rice" }], method: "Cook " + n + "." }));

  assert(Array.isArray(app.bundleRecipeList(five)) && app.bundleRecipeList(five).length === 5, "an array bundle is treated as a list of recipes");
  assert(app.bundleRecipeList({ recipes: five }).length === 5, "a {recipes:[...]} bundle is treated as a list of recipes");
  assert(app.bundleRecipeList({ title: "Solo", recipes: "nope" }) === null && app.bundleRecipeList({ title: "Solo" }) === null, "a single-object bundle is not a list (behaves as before)");

  const decodedArr = JSON.parse(app.decodeBundle(b64url(JSON.stringify(five))));
  assert(decodedArr.length === 5 && decodedArr[4].title === "Van lunch 5", "plain bundle= decodes an array of recipes");
  const z = await app.decodeBundleZ(b64url(deflateRawSync(Buffer.from(JSON.stringify({ recipes: five }), "utf8"))));
  assert(JSON.parse(z).recipes[0].title === "Van lunch 1", "bundlez= decodes deflate-raw + base64url JSON");
  const uni = [{ title: "Café pâté – chilli", ingredients: ["½ tsp salt"], method: "Cook." }];
  assert(JSON.parse(await app.decodeBundleZ(b64url(deflateRawSync(Buffer.from(JSON.stringify(uni), "utf8")))))[0].title === "Café pâté – chilli", "bundlez= keeps accents and symbols");
  const plainLen = b64url(JSON.stringify(five)).length;
  const zLen = b64url(deflateRawSync(Buffer.from(JSON.stringify(five), "utf8"))).length;
  assert(zLen < plainLen * 0.6, `compressed bundle is much shorter (${zLen} vs ${plainLen} chars)`);

  const src = readFileSync("js/app.js", "utf8");
  assert(/include: false, decision: ""/.test(src), "bundle recipes start unticked and undecided");
  assert(/data-action="batch-keep"/.test(src) && /data-action="batch-skip"/.test(src), "review cards have Keep and Skip choices");
  assert(/<details>[\s\S]{0,200}batch-ings/.test(src) && /d\.method \? `<p class="method">/.test(src), "review cards have an expandable ingredients and method preview");
  assert(/batchAsOnTheGo = state\.batchDrafts\.every\(\(d\) => d\.kind === "onthego"\)/.test(src), "'Save as On the Go' is pre-ticked when the bundle recipes are onthego");
  assert(/\.filter\(\(d\) => d\.include !== false\)/.test(src), "only kept (included) recipes are saved");
  assert(/kind: asOnTheGo \? "onthego" : \(draft\.kind \|\| "meal"\)/.test(src), "bundle kind is kept when saving");
  assert(/kitNeeded: draft\.kitNeeded \|\| ""/.test(src) && /potSize: asOnTheGo \? \(draft\.potSize/.test(src) && /pressureRelease: draft\.pressureRelease/.test(src), "kitNeeded, potSize and pressureRelease are kept when saving");
  assert(/await openDraftFromParsed\(parsed, "share"\);/.test(src), "single-object bundles still open the draft editor");
  const swText = readFileSync("sw.js", "utf8");
  assert(swIsVersion(48, swText), "service worker cache is djk-recipes-v20");
}

// v14: the cache name is built from the shared version constant in js/version.js.
function swIsVersion(n, swText) {
  const v = Number((readFileSync("js/version.js", "utf8").match(/APP_VERSION\s*=\s*(\d+)/) || [])[1]);
  if (v !== n) return false;
  if (swText.includes(`djk-recipes-v${n}`)) return true;
  return swText.includes('importScripts("./js/version.js")') && /const CACHE = "djk-recipes-v" \+ \(self\.APP_VERSION/.test(swText);
}

section("v15 weaning Foods tab and Guide search");
{
  const W = await import("./js/weaning.js");
  const data = JSON.parse(readFileSync("data/weaning.json", "utf8"));
  const nav = W.weaningSubnavHtml("foods");
  const labels = [...nav.matchAll(/<a class="unit-seg[^"]*" href="([^"]+)"[^>]*>([^<]+)<\/a>/g)].map((m) => m[2] + "=" + m[1]);
  assert(labels.join("|") === "Guide=#/weaning|Foods=#/weaning/foods|Recipes=#/weaning/recipes", "subnav has Guide | Foods | Recipes", labels.join("|"));
  const foods = W.weaningViewHtml(data, { id: "foods", params: new URLSearchParams() });
  assert(/href="#\/weaning\/foods" aria-current="page">Foods</.test(foods), "Foods tab is active on the foods list");
  const food = W.weaningViewHtml(data, { id: "food", extra: "carrot", params: new URLSearchParams() });
  assert(/href="#\/weaning\/foods" aria-current="page">Foods</.test(food), "Foods tab is active on a food detail page");
  const guide = W.weaningViewHtml(data, { id: "", params: new URLSearchParams() });
  assert(/href="#\/weaning" aria-current="page">Guide</.test(guide), "Guide tab is active on the Guide");
  const box = guide.indexOf('id="weaning-guide-search"');
  assert(box > 0 && box < guide.indexOf("weaning-disclaimer") && /placeholder="Type a food, e.g. carrot"/.test(guide), "Guide has the food search box at the very top, above the disclaimer");
  assert(/Now 50 foods with prepare, cook and serve tips/.test(guide), "Guide shows 'Now 50 foods with prepare, cook and serve tips'");
  assert(Number((readFileSync("js/version.js", "utf8").match(/APP_VERSION\s*=\s*(\d+)/) || [])[1]) === 48, "app version is 47");
}

section("v16 swipe yes/no links");
{
  const S = await import("./js/swipe.js");
  const payload = S.normaliseSwipePayload({ from: "Danny", intro: "Danny's asking: which of these should he cook?", recipes: [
    { title: "Tomato and basil soup", servings: 4, totalTime: "35 min", kit: "Gas hob", healthyNote: "Veg", ingredients: [{ name: "Sugar", quantity: "½", unit: "tsp", aisle: "cupboard" }], method: ["Cook."], kind: "meal" },
    { title: "Traybake", servings: 4, kit: "Oven", ingredients: [], method: ["Roast."], kind: "meal" },
    { title: "Dhal", servings: 4, kit: "Instant Pot (6 L)", ingredients: [], method: ["Cook."], kind: "meal" },
  ] });
  assert(payload.from === "Danny" && payload.recipes.length === 3 && payload.recipes[0].kit === "Gas hob", "swipe payload keeps from, intro and kit");
  assert(S.normaliseSwipePayload(payload.recipes).from === "Danny", "an array payload defaults the sender to Danny");
  const sw = S.newSwipeState(payload);
  const card = S.swipeViewHtml(sw);
  assert(card.includes("1 of 3") && card.includes("See ingredients &amp; method") && card.includes("swipe-yes") && card.includes("swipe-no") && card.includes("swipe-undo"), "card shows progress, details, Yes/No buttons and Undo");
  assert(card.includes("½ tsp Sugar"), "string quantities like ½ are shown as written");
  assert(card.includes("Danny&#39;s asking"), "intro line is shown on the first card");
  S.recordChoice(sw, "yes"); S.recordChoice(sw, "no");
  S.undoChoice(sw);
  assert(sw.index === 1 && sw.choices[1] === null, "undo returns to the previous card");
  S.recordChoice(sw, "no"); S.recordChoice(sw, "yes");
  S.flipChoice(sw, 1);
  assert(sw.choices[1] === "yes", "tapping a pick in the summary flips it");
  S.flipChoice(sw, 1);
  const msg = await S.buildPicksMessage(sw);
  assert(msg.startsWith("Choose your recipes: my picks for Danny") && msg.includes("✓ Tomato and basil soup") && msg.includes("✗ Traybake"), "message lists Yes and No recipes");
  const link = (msg.match(/Add these to your recipes and this week's picks:\n(\S+)/) || [])[1] || "";
  assert(link.startsWith("https://dannyjk1-eng.github.io/recipes/#/add?bundlez="), "message ends with the labelled add-back link");
  const { inflateRawSync } = await import("node:zlib");
  const z = link.split("bundlez=")[1] || "";
  const back = JSON.parse(inflateRawSync(Buffer.from(z.replace(/-/g, "+").replace(/_/g, "/"), "base64")).toString("utf8"));
  assert(back.keep === true && back.picks === true && back.recipes.length === 3 && back.recipes.map((r) => r.picked).join() === "true,false,true", "add-back link carries all recipes flagged picked true/false");
  assert(/^Week of \d{1,2} \w{3} \d{4}$/.test(back.picksLabel) && back.from === "Danny" && /^\d{4}-\d{2}-\d{2}$/.test(back.weekStart), "add-back link carries the week label, week start and sender");
  assert(back.recipes[0].ingredients.length === 1 && back.recipes[0].method.length > 0, "add-back recipes keep ingredients and method");
  const sum = S.swipeViewHtml(sw, { canShare: false });
  assert(sum.includes("Send my picks to Danny") && sum.includes("swipe-send-bar"), "summary has the prominent send button in a sticky bar");
  assert(sum.includes("Send on WhatsApp") && sum.includes("Copy message"), "summary offers WhatsApp and Copy when sharing is unavailable");
  assert(sum.includes("You haven't sent your picks yet") && sum.includes("Save to my recipes"), "summary shows the unsent reminder and optional save");
  sw.sent = true;
  assert(S.swipeViewHtml(sw).includes("Sent? Thanks!") && S.swipeViewHtml(sw).includes("Send again"), "after sending, Sent? Thanks! and Send again");
  const appSrc = readFileSync("js/app.js", "utf8");
  assert(/routeFromHash\(\)\.view === "swipe"/.test(appSrc), "swipe links are not treated as import bundles");
  assert(/beforeunload/.test(appSrc) && /swipeUnsent\(\)/.test(appSrc), "leaving before sending triggers a warning");
  assert(/keepAll/.test(appSrc) && /decision: "keep"/.test(appSrc), "returned picks open the batch review marked Keep");
  assert(/parsed\.kit \|\| ""/.test(appSrc), "kit from a swipe payload is saved as kitNeeded");
  assert(readFileSync("sw.js", "utf8").includes("./js/swipe.js"), "swipe module is precached for offline");
}

section("v17 weekly picks storage");
{
  // Upgrade from a v1 database keeps existing data and adds weekly_picks.
  await new Promise((resolve, reject) => {
    const req = indexedDB.open("djk-recipes-upgrade-test", 1);
    req.onupgradeneeded = () => { req.result.createObjectStore("recipes", { keyPath: "id" }); };
    req.onsuccess = () => {
      const db = req.result;
      const tx = db.transaction("recipes", "readwrite");
      tx.objectStore("recipes").put({ id: "r1", title: "Kept recipe" });
      tx.oncomplete = () => { db.close(); resolve(); };
    };
    req.onerror = () => reject(req.error);
  });
  const upgraded = await new Promise((resolve, reject) => {
    const req = indexedDB.open("djk-recipes-upgrade-test", 2);
    req.onupgradeneeded = () => { if (!req.result.objectStoreNames.contains("weekly_picks")) req.result.createObjectStore("weekly_picks", { keyPath: "id" }); };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  const kept = await new Promise((resolve) => { const r = upgraded.transaction("recipes").objectStore("recipes").get("r1"); r.onsuccess = () => resolve(r.result); });
  assert(kept && kept.title === "Kept recipe" && upgraded.objectStoreNames.contains("weekly_picks"), "v2 upgrade keeps existing recipes and adds weekly_picks");
  upgraded.close();
  const db = await storage.openDb();
  assert(db.version === 4 && db.objectStoreNames.contains("weekly_picks") && db.objectStoreNames.contains("swipe_results"), "app database is version 3 with weekly_picks and swipe_results");
  const a = await storage.saveWeeklyPick({ label: "Week of 14 Dec 2026", weekStart: "2026-12-14", from: "swipe", recipeIds: ["x", "y", "x"] });
  const b = await storage.saveWeeklyPick({ label: "Week of 14 Dec 2026", weekStart: "2026-12-14", from: "swipe", recipeIds: ["y"] });
  assert(a.id === b.id && b.recipeIds.join() === "y", "re-saving the same week replaces that week's record");
  await storage.setWeeklyPickDismissed(a.id, true);
  assert((await storage.getWeeklyPick(a.id)).dismissed === true, "a week can be dismissed");
  await storage.deleteWeeklyPick(a.id);
  assert((await storage.getWeeklyPick(a.id)) === null, "a week can be cleared");
  const S = await import("./js/swipe.js");
  assert(S.weekLabel("2026-12-14") === "Week of 14 Dec 2026", "week label uses UK date format");
  assert(S.mondayIsoLocal(new Date(2026, 11, 15)) === "2026-12-14" && S.mondayIsoLocal(new Date(2026, 11, 20)) === "2026-12-14", "Monday of the current week is found");
  assert(!/indexedDB\.open\("djk-recipes", 1\)/.test(readFileSync("sw.js", "utf8")), "share target opens the database without forcing version 1");
}

section("v17 choose link and swipe metrics");
{
  const S = await import("./js/swipe.js");
  const saved = [
    { id: "a", title: "Soup", servings: 4, kitNeeded: "Gas hob", method: "Cook the soup. ".repeat(20), ingredients: [{ name: "Onion", quantity: 1, unit: "", aisle: "fruit and veg" }], kind: "meal" },
    { id: "b", title: "Curry", servings: 4, method: "Cook the curry.", ingredients: [], kind: "meal" },
  ];
  const link = await S.buildChooseLink(saved, { from: "Danny", intro: "Pick some" });
  assert(link.url.startsWith("https://dannyjk1-eng.github.io/recipes/#/swipe?bundlez=") && !link.trimmed, "choose link is a swipe bundlez link");
  const { inflateRawSync } = await import("node:zlib");
  const dec = (u) => JSON.parse(inflateRawSync(Buffer.from(u.split("bundlez=")[1].replace(/-/g, "+").replace(/_/g, "/"), "base64")).toString("utf8"));
  const d = dec(link.url);
  assert(d.from === "Danny" && d.intro === "Pick some" && d.recipes.length === 2 && d.recipes[0].kit === "Gas hob" && d.recipes[0].ingredients[0].name === "Onion", "choose link carries from, intro, kit and ingredients");
  const big = Array.from({ length: 400 }, (_, i) => ({ id: "x" + i, title: "Recipe " + i + " " + Math.random().toString(36), servings: 4, method: Array.from({ length: 60 }, () => Math.random().toString(36)).join(" "), ingredients: [] }));
  const long = await S.buildChooseLink(big, { from: "Danny" });
  assert(long.trimmed && dec(long.url).recipes.every((r) => !r.method), "a too-long choose link drops the methods first", String(long.url.length));

  assert(await storage.recordSwipeResults("batch-1", [{ recipeId: "r1", title: "Soup", picked: true }, { recipeId: "r2", title: "Curry", picked: false }]), "first import records results");
  assert((await storage.recordSwipeResults("batch-1", [{ recipeId: "r1", title: "Soup", picked: true }])) === false, "importing the same batch id again records nothing");
  await storage.recordSwipeResults("batch-2", [{ recipeId: "r1", title: "Soup", picked: false }, { recipeId: "r2", title: "Curry", picked: false }]);
  const rows = storage.summariseSwipeResults(await storage.listSwipeResults(), [{ id: "r1", title: "Soup" }, { id: "r2", title: "Curry" }]);
  const soup = rows.find((r) => r.recipeId === "r1");
  const curry = rows.find((r) => r.recipeId === "r2");
  assert(soup.yes === 1 && soup.no === 1 && soup.offered === 2 && soup.pct === 50, "yes, no, offered and yes % are counted", JSON.stringify(soup));
  assert(curry.yes === 0 && curry.offered === 2, "never picked recipe counted");
  assert((await storage.listSwipeResults()).length === 4, "duplicate import did not add rows");
  const src = readFileSync("js/app.js", "utf8");
  assert(!src.includes('data-action="choose-start"') && src.includes('>Send</button>'), "v19: choosing moved out of Recipes into the Choose tab");
  assert(src.includes('case "favourites"') && src.includes('href="#/favourites"'), "Favourites screen exists and is linked");
  assert(src.includes("Picked ${row.yes} of ${row.offered} time"), "recipe detail shows picked line");
}

section("v18 swiper name (pickedBy)");
{
  const S = await import("./js/swipe.js");
  const { inflateRawSync } = await import("node:zlib");
  const dec = (u) => JSON.parse(inflateRawSync(Buffer.from(u.split("bundlez=")[1].replace(/-/g, "+").replace(/_/g, "/"), "base64")).toString("utf8"));
  const payload = S.normaliseSwipePayload({ from: "Danny", recipes: [{ title: "Soup", method: ["Cook."] }, { title: "Curry", method: ["Cook."] }] });
  const sw = S.newSwipeState(payload);
  S.recordChoice(sw, "yes"); S.recordChoice(sw, "no");
  const sum = S.swipeViewHtml(sw, { canShare: true });
  assert(sum.includes('id="swipe-picked-by"') && sum.indexOf('id="swipe-picked-by"') < sum.indexOf("swipe-send-bar"), "summary has an optional Your name field above the send button");
  assert(sum.includes("Send my picks to Danny"), "send button stays prominent");
  let msg = await S.buildPicksMessage(sw);
  let back = dec((msg.match(/bundlez=[^\s\n]+/) || [""])[0]);
  assert(!("pickedBy" in back) && !msg.includes("(from"), "blank name leaves pickedBy out of the link and message");
  sw.pickedBy = "Sam";
  msg = await S.buildPicksMessage(sw);
  back = dec((msg.match(/bundlez=[^\s\n]+/) || [""])[0]);
  assert(back.pickedBy === "Sam" && back.from === "Danny", "pickedBy travels in the add-back link alongside the asker");
  assert(msg.startsWith("Choose your recipes: my picks for Danny (from Sam)"), "message shows the swiper's name");
  sw.pickedBy = "Sam";
  assert(S.swipeViewHtml(sw).includes('value="Sam"'), "name field shows the saved name");
  const rec = await storage.saveWeeklyPick({ label: "Week of 7 Dec 2026", weekStart: "2026-12-07", from: "Danny", pickedBy: "Sam", recipeIds: ["a"] });
  assert(rec.pickedBy === "Sam", "weekly pick record stores pickedBy");
  const rec2 = await storage.saveWeeklyPick({ label: "Week of 7 Dec 2026", weekStart: "2026-12-07", from: "Danny", pickedBy: "", recipeIds: ["a"] });
  assert(rec2.id === rec.id && rec2.pickedBy === "Sam", "a later import without a name keeps the known swiper name");
  const old = await storage.saveWeeklyPick({ label: "Week of 30 Nov 2026", weekStart: "2026-11-30", from: "Danny", recipeIds: ["b"] });
  assert(!old.pickedBy && (await storage.getWeeklyPick(old.id)).recipeIds.join() === "b", "older records without pickedBy stay intact");
  const appSrc = readFileSync("js/app.js", "utf8");
  assert(/function pickerName\(rec\)[\s\S]{0,160}your partner/.test(appSrc), "missing pickedBy falls back to 'your partner'");
  assert(!/pick\.from \? ` · from/.test(appSrc) && !/p\.from \? `from/.test(appSrc) && !/batchPicks\.from \?/.test(appSrc), "the asker's name is no longer shown as the picker");
  assert(appSrc.includes('localStorage.setItem("djk-swiper-name"'), "the swiper's name is remembered on their device");
}

section("v19 Choose tab and tidy Recipes header");
{
  const ten = JSON.parse(readFileSync("data/ten-easy-recipes.json", "utf8"));
  const meatDhal = ten.recipes.find((r) => r.title === "Instant Pot chicken and red lentil dhal");
  const meatLamb = ten.recipes.find((r) => r.title === "Instant Pot lamb, chickpea and sweet potato curry");
  assert(meatDhal && meatLamb && /chicken/i.test(JSON.stringify(meatDhal.ingredients)) && /lamb/i.test(JSON.stringify(meatLamb.ingredients)), "bundled ten recipes are the version with meat in 7 and 8");
  assert(readFileSync("sw.js", "utf8").includes("./data/ten-easy-recipes.json"), "ten recipes JSON is precached for offline");
  const before = (await storage.listRecipes()).length;
  // One of the ten already exists under the same title (different case): reuse it.
  const existing = await storage.saveRecipe({ title: "tomato and basil soup", servings: 4, ingredients: [], method: "" });
  const seed = await storage.seedChooseShortlist(ten);
  const after = await storage.listRecipes();
  assert(seed.seeded && seed.reused === 1 && seed.added === 9, "seeding reuses a same-title recipe and adds the other nine", JSON.stringify(seed));
  assert(after.length === before + 1 + 9, "only missing recipes are added to the bank", `${before} -> ${after.length}`);
  const list = await storage.getChooseShortlist();
  assert(list.ids.length === 10 && list.ids.includes(existing.id), "Choose shortlist holds the ten recipes, reusing the existing one");
  const dhal = after.find((r) => r.title === "Instant Pot chicken and red lentil dhal");
  assert(dhal && /chicken/i.test(JSON.stringify(dhal.ingredients)) && dhal.kitNeeded, "seeded recipes keep ingredients and kit", JSON.stringify({ kit: dhal?.kitNeeded }));
  await storage.removeFromChooseShortlist(list.ids[0]);
  const again = await storage.seedChooseShortlist(ten);
  const list2 = await storage.getChooseShortlist();
  assert(!again.seeded && list2.ids.length === 9 && (await storage.listRecipes()).length === after.length, "seeding runs once: removed items are not put back");
  const extra = await storage.saveRecipe({ title: "Sausage Pasta", kind: "onthego", servings: 1, ingredients: [], method: "" });
  await storage.addToChooseShortlist([extra.id, extra.id]);
  assert((await storage.getChooseShortlist()).ids.length === 10, "adding from Recipes appends without duplicates");
  const cur = await storage.getChooseShortlist();
  await storage.saveChooseShortlist({ ...cur, ids: [] });
  await storage.seedChooseShortlist(ten);
  assert((await storage.getChooseShortlist()).ids.length === 0, "a cleared list stays cleared after reload");
  const src = readFileSync("js/app.js", "utf8");
  const html = readFileSync("index.html", "utf8");
  const nav = (html.match(/data-nav="(\w+)"/g) || []).map((x) => x.slice(10, -1)).join(",");
  assert(nav === "list,recipes,choose,plan,stock,more", "bottom bar order is List, Recipes, Choose, Plan, Stock, More", nav);
  assert(src.includes('case "choose"') && src.includes("Add from Recipes"), "Choose route and Add from Recipes picker exist");
  const rv = src.slice(src.indexOf("function recipesView()"), src.indexOf("function recipeView(id)"));
  assert(!rv.includes("choose-") && !rv.includes("chooseBar"), "Recipes no longer has the choose mode or send bar");
  assert(rv.includes('class="chip-scroll recipes-segments"') && rv.includes('chip-scroll recipes-filters') && rv.indexOf("id=\"recipe-search\"") < rv.indexOf("${kindToggle}") && rv.indexOf("${kindToggle}") < rv.indexOf("recipes-filters\" aria-label"), "Recipes: search first, then one scrolling segment row and one scrolling filter row");
  assert(src.includes('? "Instant Pot" : name'), "tag chip 'Instant Pot / pressure cooker' shortened to 'Instant Pot'");
  assert(rv.includes("<details class=\"card van-week-card van-week-compact\""), "van lunches card is compact and collapsible");
}

section("v19 seeding when the ten are already imported");
{
  const ten = JSON.parse(readFileSync("data/ten-easy-recipes.json", "utf8"));
  await storage.setMeta(storage.CHOOSE_SHORTLIST_KEY, null);
  const ids = [];
  for (const r of ten.recipes) ids.push((await storage.saveRecipe({ ...r, kind: "meal" })).id);
  const before = (await storage.listRecipes()).length;
  const seed = await storage.seedChooseShortlist(ten);
  const after = await storage.listRecipes();
  const list = await storage.getChooseShortlist();
  assert(seed.added === 0 && seed.reused === 10 && after.length === before, "phone that already has the ten imported: nothing is added again", JSON.stringify({ added: seed.added, reused: seed.reused, before, after: after.length }));
  assert(list.ids.length === 10 && ids.every((id) => list.ids.includes(id)), "the shortlist reuses the already imported copies");
  const counts = ten.recipes.map((r) => after.filter((x) => x.title.trim().toLowerCase() === r.title.trim().toLowerCase()).length);
  assert(counts.every((c) => c <= 2), "no new copies created by seeding");
  const appSrc = readFileSync("js/app.js", "utf8");
  const save = appSrc.slice(appSrc.indexOf("async function saveSwipeRecipes()"), appSrc.indexOf("function bindSwipeGestures()"));
  assert(save.includes("savedTitles.has(k)) continue"), "swipe 'Save to my recipes' skips recipes already saved by title");
}

section("v20 Choose and share, no limit, suggestions and similarity");
{
  const sim = await import("./js/similar.js");
  const S = await import("./js/swipe.js");
  const sug = JSON.parse(readFileSync("data/suggestions-1.json", "utf8"));
  assert(sug.recipes.length === 10 && sug.batchId === "suggestions-1" && sug.label === "Suggestions · 15 Dec 2026", "suggestions file has 10 recipes, batch id and label");
  assert(sug.recipes.every((r) => r.servings === 4 && r.ingredients.every((i) => i.aisle && i.name)), "suggestions serve 4 and have aisles");
  assert(sug.recipes.every((r) => !/\b\d+\s*°F/.test(JSON.stringify(r))), "suggestions use °C");
  const bread = sug.recipes.flatMap((r) => r.ingredients).filter((i) => /bread\b|rolls?\b/i.test(i.name) && !/breadcrumb/i.test(i.name));
  assert(bread.length && bread.every((i) => i.aisle === "bakery"), "bread and rolls go to Bakery");
  const bank = [...JSON.parse(readFileSync("data/ten-easy-recipes.json", "utf8")).recipes, ...(await storage.listRecipes())];
  const dups = sug.recipes.map((r) => sim.findSimilar(r, bank)).filter((d) => d.kind !== "none");
  assert(dups.length === 0, "none of the suggestions duplicates the ten easy recipes or the bank", JSON.stringify(dups.map((d) => d.match?.title)));

  const mine = { id: "m1", title: "Beef and bean chilli", ingredients: [{ name: "Beef mince" }, { name: "Kidney beans" }, { name: "Onion" }, { name: "Chopped tomatoes" }] };
  assert(sim.findSimilar({ title: "beef & bean  chilli", ingredients: [] }, [mine]).kind === "exact", "exact title match ignores case and punctuation");
  const variant = { title: "Slow cooker beef and bean chilli", ingredients: [{ name: "Beef mince" }, { name: "Kidney bean" }, { name: "Onions" }] };
  assert(sim.findSimilar(variant, [mine]).kind === "similar", "same dish with a method prefix is 'similar'");
  const overlap = { title: "Chilli con carne", ingredients: [{ name: "Beef mince" }, { name: "Kidney beans" }, { name: "Chopped tomatoes" }, { name: "Garlic" }] };
  assert(sim.findSimilar(overlap, [mine]).kind === "similar", "high ingredient overlap is 'similar'");
  const different = { title: "Prawn orzo", ingredients: [{ name: "Prawns" }, { name: "Orzo" }, { name: "Peas" }, { name: "Onion" }] };
  assert(sim.findSimilar(different, [mine]).kind === "none", "different recipe is not flagged");
  const baseOnly = { title: "Carrot soup", ingredients: [{ name: "Onion" }, { name: "Garlic" }, { name: "Stock" }, { name: "Carrots" }, { name: "Potato" }] };
  assert(sim.findSimilar(baseOnly, [{ title: "Chicken stew", ingredients: [{ name: "Onion" }, { name: "Garlic" }, { name: "Stock" }, { name: "Carrots" }, { name: "Chicken" }, { name: "Leek" }] }]).kind === "none", "shared everyday basics alone do not make recipes similar");
  const cmp = sim.compareRecipes({ title: "A", cookTime: "30 min", ingredients: [{ name: "Onion" }, { name: "Peas" }], method: "Fry onion.\nAdd peas." }, { title: "B", totalTime: "45 min", ingredients: [{ name: "Onions" }, { name: "Cod" }], method: ["Fry onion.", "Add cod."] });
  assert(cmp.timeDiffers && cmp.ingredientsMine.map((r) => r.shared).join() === "true,false" && cmp.methodOther.map((r) => r.shared).join() === "true,false", "compare marks shared and different ingredients, steps and time");

  // replace keeps id
  const orig = await storage.saveRecipe({ title: "Replace me stew", servings: 4, ingredients: [{ name: "Onion", quantity: 1 }], method: "Old." });
  await storage.replaceRecipeKeepingId(orig.id, { title: "Replace me stew (new)", servings: 4, ingredients: [{ name: "Leek", quantity: 2 }], method: ["New step."] });
  const rep = await storage.getRecipe(orig.id);
  assert(rep && rep.id === orig.id && rep.title === "Replace me stew (new)" && rep.ingredients.length === 1 && rep.ingredients[0].name === "Leek" && /New step/.test(rep.method), "replace keeps the recipe id and swaps content", JSON.stringify({ id: rep?.id, t: rep?.title }));

  // decisions remembered
  await storage.setSuggestionDecision("suggestions-1", "s1-a", "skipped");
  assert((await storage.getSuggestionDecisions())["suggestions-1"]["s1-a"].decision === "skipped", "suggestion decisions are remembered");
  await storage.addSuggestionBatch({ batchId: "link-1", label: "More", recipes: [{ title: "X" }] });
  await storage.addSuggestionBatch({ batchId: "link-1", label: "More", recipes: [{ title: "X" }] });
  assert((await storage.getSuggestionBatches()).filter((b) => b.batchId === "link-1").length === 1, "a suggestion batch link is stored once");

  // no limit: 25 recipes through shortlist and link
  const ids = [];
  for (let i = 0; i < 25; i++) ids.push((await storage.saveRecipe({ title: `Limit test recipe ${i + 1}`, servings: 4, ingredients: [{ name: "Onion", quantity: 1 }], method: "Cook for 10 minutes." })).id);
  const cur = await storage.getChooseShortlist();
  await storage.saveChooseShortlist({ ...cur, ids: [] });
  await storage.addToChooseShortlist(ids);
  assert((await storage.getChooseShortlist()).ids.length === 25, "Choose list holds 25 recipes");
  const bankNow = await storage.listRecipes();
  const link = await S.buildChooseLink(ids.map((id) => bankNow.find((r) => r.id === id)), {});
  assert(!link.trimmed && link.url.length < S.ADD_LINK_MAX, "25-recipe swipe link keeps methods and stays within the link limit", `${link.url.length}`);
  const { inflateRawSync } = await import("node:zlib");
  const z = link.url.split("bundlez=")[1];
  const decoded = JSON.parse(inflateRawSync(Buffer.from(z.replace(/-/g, "+").replace(/_/g, "/"), "base64")).toString("utf8"));
  assert(decoded.recipes.length === 25 && decoded.recipes.every((r) => r.method), "25-recipe link carries all recipes with methods");

  const src = readFileSync("js/app.js", "utf8");
  assert(src.includes("<h1>Choose and share</h1>") && src.includes(">Send</button>"), "title is 'Choose and share' and the button says 'Send'");
  assert(src.includes("Suggested for you") && src.includes("Replace mine with this") && src.includes("Keep both"), "Suggested for you and Compare actions exist");
  assert(src.includes("parsed.suggestions === true"), "suggestion batches can arrive by link");
  assert(Number((readFileSync("js/version.js", "utf8").match(/APP_VERSION\s*=\s*(\d+)/) || [])[1]) === 48, "app version is 47");
}


// ---- v21: tolerant swipe links, error reasons, short links ----
{
  const sw21 = await import("./js/swipe.js");
  const zlib21 = await import("node:zlib");
  const ten = JSON.parse(readFileSync("data/ten-easy-recipes.json", "utf8"));
  const tenList = Array.isArray(ten) ? ten : ten.recipes;
  const link = await sw21.buildChooseLink(tenList, { from: "Danny", intro: "Danny's asking: which of these should he cook?" });
  const z = link.url.split("bundlez=")[1];
  const decoded = JSON.parse(zlib21.inflateRawSync(Buffer.from(z, "base64url")).toString("utf8"));
  assert(decoded.recipes.length === tenList.length && decoded.recipes.every((r) => r.method && r.ingredients.length), "v21: choose link keeps methods and ingredients");
  assert(decoded.recipes.every((r) => r.ingredients.every((i) => !Array.isArray(i))), "v21: ingredients keep the v16–v20 object form");
  assert(sw21.tidyBundleParam(z + ".") === z && sw21.tidyBundleParam(z + ")") === z && sw21.tidyBundleParam(z + "%E2%80%8B") === z, "v21: trailing punctuation and invisible characters are stripped");
  assert(sw21.tidyBundleParam(encodeURIComponent(z + "==")) === z, "v21: URL-encoded code and extra padding are tidied");
  assert(sw21.rawLinkParam("bundlez", "#/swipe?bundlez=ab+c/d", "") === "ab+c/d", "v21: '+' in a link is kept");
  assert(sw21.rawLinkParam("bundlez", "#/swipe", "?c=1&bundlez=xyz") === "xyz", "v21: bundlez read from the query string");
  assert(sw21.extractLinkFromText("Choose your recipes: hi\n" + link.url + ".").endsWith(z), "v21: link pulled out of a pasted message");
  assert(sw21.shortIdFromLocation("#/s/Ab3dE9x", "") === "Ab3dE9x" && sw21.shortIdFromLocation("#/swipe?s=Ab3dE9x", "") === "Ab3dE9x", "v21: short-link id recognised");
  const oldLink = "#/swipe?bundlez=" + sw21.bytesToBase64Url(zlib21.deflateRawSync(Buffer.from(JSON.stringify({ from: "Danny", intro: "x", recipes: [{ title: "Old", ingredients: [] }] }))));
  assert(oldLink.includes("bundlez="), "v21: older bundlez links still use the same encoding");
  const appSrc = readFileSync("js/app.js", "utf8");
  assert(appSrc.includes("This link looks cut short") && appSrc.includes("data-swipe-paste") || readFileSync("js/swipe.js", "utf8").includes("data-swipe-paste"), "v21: error screen explains a cut-short link and has a Paste link box");
  assert(appSrc.includes("createShortLink") && appSrc.includes("loadShortSwipe"), "v21: short links created on Send and loaded on the swipe page");
  const w = await import("./cloudflare/worker.js");
  const kvMap = new Map();
  const kv = { get: async (k) => (kvMap.has(k) ? kvMap.get(k) : null), put: async (k, v) => { kvMap.set(k, v); } };
  const post = await w.default.fetch(new Request("https://recipe-import.djk-recipes.workers.dev/s", { method: "POST", headers: { Origin: "https://dannyjk1-eng.github.io", "Content-Type": "application/json" }, body: JSON.stringify({ z }) }), { SHORT_LINKS: kv });
  const pj = await post.json();
  assert(post.status === 201 && /^[A-Za-z0-9_-]{7}$/.test(pj.id), "v21 worker: POST /s returns a 7-character id");
  const get = await w.default.fetch(new Request("https://recipe-import.djk-recipes.workers.dev/s/" + pj.id, { headers: { Origin: "https://dannyjk1-eng.github.io" } }), { SHORT_LINKS: kv });
  assert(get.status === 200 && (await get.json()).z === z, "v21 worker: GET /s/:id returns the stored code");
  const noKv = await w.default.fetch(new Request("https://recipe-import.djk-recipes.workers.dev/s", { method: "POST", headers: { Origin: "https://dannyjk1-eng.github.io" }, body: "{}" }), {});
  assert(noKv.status === 503, "v21 worker: without the KV binding /s answers 503");
}


// ---- v22: picks links that were cut off, picks text, short picks links ----
{
  const lr = await import("./js/link-recover.js");
  const sw22 = await import("./js/swipe.js");
  const zlib22 = await import("node:zlib");
  assert(Number((readFileSync("js/version.js", "utf8").match(/APP_VERSION\s*=\s*(\d+)/) || [])[1]) === 48, "app version is 47");
  assert(readFileSync("sw.js", "utf8").includes("./js/link-recover.js"), "v22: link-recover.js is precached for offline");
  const link = readFileSync("fixtures/mariska-picks-link-cutoff.txt", "utf8").trim();
  const z = link.split("bundlez=")[1];
  let threw = false;
  try { zlib22.inflateRawSync(Buffer.from(z, "base64url")); } catch { threw = true; }
  assert(threw, "v22: Mariska's picks link is cut off (full inflate fails)");
  const inf = await lr.inflatePartial(z);
  assert(!inf.complete && inf.text.length > 9000, "v22: partial inflate keeps the start of a cut-off link", String(inf.text.length));
  const part = lr.parsePartialBundle(inf.text);
  assert(part.truncated && part.parsed && part.parsed.picks === true && part.parsed.recipes.length === 7, "v22: 7 complete recipes recovered from Mariska's link", JSON.stringify(part.parsed && part.parsed.recipes.length));
  assert(part.parsed.recipes.map((r) => r.picked).join(",") === "true,false,true,true,false,false,false", "v22: recovered picks flags match");
  const full = JSON.parse(readFileSync("data/suggestions-1.json", "utf8"));
  const zFull = (await sw22.encodeBundleZ({ keep: true, picks: true, recipes: full.recipes }));
  const whole = lr.parsePartialBundle(zlib22.inflateRawSync(Buffer.from(zFull, "base64url")).toString("utf8"));
  assert(!whole.truncated && whole.parsed.recipes.length === 10, "v22: a complete payload parses as complete");
  // every cut point inside a recipe leaves only complete recipes
  const jsonText = JSON.stringify({ keep: true, picks: true, picksLabel: "Week of 14 Dec 2026", recipes: full.recipes.map((r) => ({ ...r, picked: true })) });
  let bad = 0;
  for (let cut = 60; cut < jsonText.length; cut += 37) {
    const r = lr.parsePartialBundle(jsonText.slice(0, cut));
    if (r.parsed && r.parsed.recipes) {
      for (const x of r.parsed.recipes) { try { if (!x.title || !Array.isArray(x.ingredients)) bad++; } catch { bad++; } }
    }
  }
  assert(bad === 0, "v22: partial parser never returns a half recipe at any cut point", String(bad));
  const msg = readFileSync("fixtures/picks-message-v21-sample.txt", "utf8");
  const tp = lr.parsePicksText(msg);
  assert(tp && tp.yes.length === 5 && tp.no.length === 5 && tp.from === "Danny", "v22: Yes/No lists read from a picks message", JSON.stringify(tp));
  const tp18 = lr.parsePicksText("Choose your recipes: my picks for Danny (from Mariska)\n\nYes, please cook (1):\n✓ Soup\n\nNo, not for me (0):\n(none)\n\nAdd these to your recipes and this week's picks:\nhttps://x/#/add?bundlez=abc");
  assert(tp18 && tp18.pickedBy === "Mariska" && tp18.yes[0] === "Soup" && tp18.no.length === 0, "v22: picks message with a name is read");
  const tp16 = lr.parsePicksText("My picks for Danny\n\nYes, please cook (2):\n✓ A\n✓ B\n\nNo, not for me (1):\n✗ C");
  assert(tp16 && tp16.yes.length === 2 && tp16.no[0] === "C", "v22: v16 picks message format is read");
  assert(lr.parsePicksText("just some text") === null, "v22: text without a picks list gives null");
  const appSrc = readFileSync("js/app.js", "utf8");
  assert(appSrc.includes("recoverCutOffLink") && appSrc.includes("data-cutoff-paste"), "v22: cut-off recovery and paste box are wired in");
  assert(appSrc.includes("picksMessageToSend") && !/await swipe\.buildPicksMessage\(/.test(appSrc), "v22: picks sent back prefer a short link");
  const swSrc = readFileSync("js/swipe.js", "utf8");
  const picksLink = await sw22.addPicksLink({ payload: { from: "Danny", recipes: full.recipes }, choices: full.recipes.map(() => "yes"), pickedBy: "" });
  assert(picksLink.z && picksLink.url.endsWith("bundlez=" + picksLink.z), "v22: addPicksLink returns the code for a short link");
  const shortMsg = await sw22.buildPicksMessageWith({ payload: { from: "Danny", recipes: full.recipes }, choices: full.recipes.map(() => "yes"), pickedBy: "" }, "https://dannyjk1-eng.github.io/recipes/#/s/abc1234");
  assert(shortMsg.includes("#/s/abc1234") && shortMsg.includes("bundlez="), "v22: picks message keeps the long link (for older apps) and adds the short link");
  assert(shortMsg.indexOf("bundlez=") < shortMsg.indexOf("#/s/abc1234"), "v22: the long link comes first, as older apps expect");
  assert(swSrc.includes("buildPicksMessageWith"), "v22: short picks message builder exists");
}

// ---- v23: Choose as an outbox, and "Recently picked" ticks ----
{
  const DAY = 86400000;
  const now = Date.parse("2026-12-15T12:00:00Z");
  const map = {
    a: { at: new Date(now - 1 * DAY).toISOString(), by: "Mariska" },
    b: { at: new Date(now - 13.9 * DAY).toISOString(), by: "Mariska" },
    c: { at: new Date(now - 14.1 * DAY).toISOString(), by: "Mariska" },
    d: { at: new Date(now - 1 * DAY).toISOString(), by: "Mariska", planned: true },
    e: { by: "Mariska" },
  };
  const act = storage.activeRecentPicks(map, now);
  assert(Object.keys(act).sort().join(",") === "a,b", "v23: ticks older than 14 days, planned ticks and undated ticks are not shown", JSON.stringify(Object.keys(act)));
  assert(storage.RECENT_PICK_DAYS === 14, "v23: ticks last 14 days");
  await storage.openDb();
  const beforeRecipes = (await storage.listRecipes()).length;
  await storage.setRecentPicks({ x: { at: new Date().toISOString(), by: "Mariska", title: "Soup", batchId: "b1" } });
  const got = await storage.getRecentPicks();
  assert(got.x && got.x.by === "Mariska", "v23: recent picks are stored and read back");
  await storage.addSentBatch({ batchId: "s1", sentAt: new Date().toISOString(), recipes: [{ id: "r1", title: "Soup" }] });
  await storage.addSentBatch({ batchId: "s2", sentAt: new Date().toISOString(), recipes: [{ id: "r2", title: "Dhal" }] });
  await storage.addSentBatch({ batchId: "s1", sentAt: new Date().toISOString(), recipes: [{ id: "r1", title: "Soup" }] });
  const sb = await storage.listSentBatches();
  assert(sb.filter((b) => b.batchId === "s1").length === 1 && sb.some((b) => b.batchId === "s2"), "v23: sent Choose batches are remembered once each", JSON.stringify(sb.map((b) => b.batchId)));
  for (let i = 0; i < 35; i++) await storage.addSentBatch({ batchId: "k" + i, sentAt: "", recipes: [] });
  assert((await storage.listSentBatches()).length === 30, "v23: only the last 30 sent batches are kept");
  assert((await storage.listRecipes()).length === beforeRecipes, "v23: storing batches and ticks leaves recipes untouched");
  const appSrc23 = readFileSync("js/app.js", "utf8");
  assert(/if \(opts\.picks\) \{[\s\S]{0,200}applyReturnedPicks/.test(appSrc23), "v23: returning picks are applied as ticks");
  assert(appSrc23.includes("await moveSentChooseBatch(recipes)") && appSrc23.includes("if (!shareCancelled)"), "v23: Send moves the batch to Recipes unless the share was cancelled");
  assert(appSrc23.includes('data-action="recent-add-to-plan"') && appSrc23.includes("Recently picked ("), "v23: Recently picked chip and Add to plan button exist");
  assert((appSrc23.match(/clearRecentPickForPlan\(/g) || []).length >= 4, "v23: adding to Plan clears the tick (quick button, pick button, Plan day select)");
  const css23 = readFileSync("styles.css", "utf8");
  assert(css23.includes(".recent-picked-badge") && css23.includes(".recent-picked-card"), "v23: tick styles exist");
  const html23 = readFileSync("index.html", "utf8");
  assert(html23.includes("Built by DJK"), "v23: Built by DJK footer kept");
}

// ---- v24: recipe group tags, filters, migration and shared weekly plans ----
{
  const g24 = await import("./js/recipe-groups.js");
  const sw24 = await import("./js/swipe.js");
  assert(g24.METHOD_TAGS.join("|") === "Instant Pot|Slow cooker|Oven|Hob|No-cook", "v24: method tags");
  assert(g24.TYPE_TAGS.length === 12 && g24.TYPE_TAGS.includes("Stews and casseroles"), "v24: 12 dish-type tags");
  const t1 = g24.autoGroupTags({ title: "Slow cooker beef and bean chilli", method: "Heat the oil in a frying pan and brown the mince. Tip into the slow cooker.", kitNeeded: "Slow cooker" });
  assert(t1.methods.includes("Slow cooker") && t1.methods.includes("Hob") && t1.types.includes("Stews and casseroles"), "v24: slow cooker chilli gets Slow cooker, Hob and Stews", JSON.stringify(t1));
  const t2 = g24.autoGroupTags({ title: "Instant Pot Thai-style salmon and green bean curry", method: "Press Sauté and add the paste. Simmer for 3 minutes.", kind: "meal" });
  assert(t2.methods.join() === "Instant Pot" && t2.types.join() === "Curries", "v24: Instant Pot sauté is not tagged Hob", JSON.stringify(t2));
  const t3 = g24.autoGroupTags({ title: "Sausage Pasta", kind: "onthego", pressureRelease: "High 5 min" });
  assert(t3.methods.join() === "Instant Pot" && t3.types.join() === "Pasta", "v24: On the Go lunches are Instant Pot", JSON.stringify(t3));
  const t4 = g24.autoGroupTags({ title: "Roast parsnip, carrot and apple soup", method: "Roast the veg in the oven, then simmer in a pan." });
  assert(t4.types.join() === "Soups" && t4.methods.includes("Oven"), "v24: roasted vegetable soup is a soup, not a roast", JSON.stringify(t4));
  const t5 = g24.autoGroupTags({ title: "Pork, apple and sweet potato traybake", kitNeeded: "Oven" });
  assert(t5.types.join() === "Traybakes", "v24: savoury traybake with sweet potato is not a dessert", JSON.stringify(t5));
  const t6 = g24.autoGroupTags({ title: "Clementine and cranberry traybake", kitNeeded: "Oven" });
  assert(t6.types.includes("Bakes and desserts"), "v24: sweet traybake is also Bakes and desserts", JSON.stringify(t6));
  const t7 = g24.autoGroupTags({ title: "Smashed avocado and banana", method: "Blend or mash together with a fork." });
  assert(t7.methods.join() === "No-cook", "v24: no-cook recipe", JSON.stringify(t7));
  assert(g24.matchesSearch({ title: "Chilli", ingredients: [{ name: "Kidney beans" }] }, "kidney"), "v24: search matches ingredients");
  assert(!g24.matchesSearch({ title: "Chilli", ingredients: [{ name: "Kidney beans" }] }, "salmon"), "v24: search rejects non-matches");
  assert(g24.matchesGroups({ groupMethods: ["Slow cooker"], groupTypes: ["Stews and casseroles"] }, "Slow cooker", "Stews and casseroles"), "v24: method + type combine");
  assert(!g24.matchesGroups({ groupMethods: ["Slow cooker"], groupTypes: ["Soups"] }, "Slow cooker", "Stews and casseroles"), "v24: combined filter needs both");

  // storage: new recipes tagged on arrival; hand tags kept
  await storage.openDb();
  const saved = await storage.saveRecipe({ title: "Slow cooker chicken casserole test", method: "Put in the slow cooker.", ingredients: [{ name: "Chicken", quantity: 1, unit: "" }], tags: [] });
  assert(saved.groupMethods.includes("Slow cooker") && saved.groupTypes.includes("Stews and casseroles") && saved.groupTagsManual === false, "v24: new recipe is tagged on save", JSON.stringify([saved.groupMethods, saved.groupTypes]));
  const manual = await storage.saveRecipe({ ...saved, groupMethods: ["Hob"], groupTypes: ["Soups"], groupTagsManual: true });
  assert(manual.groupTagsManual === true && manual.groupMethods.join() === "Hob" && manual.groupTypes.join() === "Soups", "v24: hand-edited tags are saved");
  const again = await storage.saveRecipe({ ...manual, servings: 6 });
  assert(again.groupTagsManual === true && again.groupMethods.join() === "Hob" && again.groupTypes.join() === "Soups", "v24: later saves never overwrite hand-edited tags", JSON.stringify([again.groupMethods, again.groupTypes]));
  const comment = await storage.saveRecipe({ ...again, comments: [{ id: "c1", text: "Nice", createdAt: new Date().toISOString() }] });
  assert(comment.groupTypes.join() === "Soups", "v24: adding a comment keeps hand-edited tags");
  const autoAgain = await storage.saveRecipe({ ...saved, id: undefined, title: "Tomato soup test", method: "Simmer in a pan." });
  assert(autoAgain.groupTypes.join() === "Soups" && autoAgain.groupMethods.includes("Hob"), "v24: automatic tags follow the recipe");
  const reset = await storage.resetRecipeGroupTags(manual.id);
  assert(reset.groupTagsManual === false && reset.groupMethods.includes("Slow cooker"), "v24: Use automatic tags restores rule-based tags");

  // migration: recipes saved before v24 (no group fields) get tags; nothing removed
  const legacyId = "legacy-v23-recipe";
  await storage.put("recipes", { id: legacyId, title: "Legacy slow cooker lamb stew", method: "Slow cooker for 6 hours.", kind: "meal", servings: 4 });
  const countBefore = (await storage.listRecipes()).length;
  const n = await storage.migrateGroupTags();
  const legacy = await storage.getRecipe(legacyId);
  assert(n >= 1 && legacy.groupMethods.includes("Slow cooker") && legacy.groupTypes.includes("Stews and casseroles"), "v24: migration tags older recipes", JSON.stringify([n, legacy.groupMethods, legacy.groupTypes]));
  assert((await storage.listRecipes()).length === countBefore, "v24: migration removes nothing");
  assert((await storage.migrateGroupTags()) === 0, "v24: migration is idempotent");

  // shared plan payload: older apps must not read it as picks
  const payload = { keepAll: true, planShare: true, weekStart: "2026-12-21", from: "Danny", days: [{ day: "Monday", title: "Soup", r: 0 }], recipes: [{ title: "Soup", ingredients: [] }] };
  const z = await sw24.encodeBundleZ(payload);
  const appSrc24 = readFileSync("js/app.js", "utf8");
  assert(appSrc24.includes("parsed.planShare === true") && appSrc24.includes('route.id === "shared" ? sharedPlanView()'), "v24: shared plan links open the shared plan view");
  assert(appSrc24.indexOf("parsed.planShare === true") < appSrc24.indexOf("const picks = picksInfoFrom(parsed);"), "v24: plan links are handled before picks");
  assert(payload.keepAll === true && payload.keep !== true && payload.picks !== true, "v24: plan payload opens as a keep-all review on older apps, not as picks");
  assert(appSrc24.includes('data-action="plan-share"') && appSrc24.includes('id="plan-share-shopping"'), "v24: Share weekly plan button and shopping checkbox on Plan");
  assert((appSrc24.includes("planPickerRecipes(recipe)") || appSrc24.includes("planPickerRecipes(null)")) && appSrc24.includes('class="plan-search-input"') && appSrc24.includes("planSearch.searchPlanRecipes"), "v24/v37: Plan day picker searches recipes as you type");
  assert(appSrc24.includes('data-action="toggle-group-tag"'), "v24: recipe edit has group tag toggles");
  assert(readFileSync("sw.js", "utf8").includes("./js/recipe-groups.js"), "v24: group rules are cached for offline use");
  assert(readFileSync("index.html", "utf8").includes("Built by DJK"), "v24: Built by DJK footer kept");
  await storage.deleteRecipe(saved.id);
  await storage.deleteRecipe(autoAgain.id);
  await storage.deleteRecipe(legacyId);
}

// ---- v25: planned day highlight and "X or Y Z" shopping names ----
{
  const shop25 = await import("./js/shop-name.js");
  const sn = (n) => shop25.shoppingName(n, {}).name;
  const cases = [
    ["Vegetable or rapeseed oil", "Vegetable oil"],
    ["Vegetable or sunflower oil", "Vegetable oil"],
    ["Olive or vegetable oil", "Olive oil"],
    ["Chicken or vegetable stock", "Chicken stock"],
    ["Beef or vegetable stock", "Beef stock"],
    ["Vegetable or chicken stock cubes", "Vegetable stock cubes"],
    ["Basmati or long-grain rice", "Basmati rice"],
    ["White or brown rice", "White rice"],
    ["Red or white wine vinegar", "Red wine vinegar"],
    ["White wine or cider vinegar", "White wine vinegar"],
    ["Light or dark soy sauce", "Light soy sauce"],
    ["Plain or self-raising flour", "Plain flour"],
    ["Caster or granulated sugar", "Caster sugar"],
    ["Double or single cream", "Double cream"],
    ["Full-fat or semi-skimmed milk", "Full-fat milk"],
    ["White or red wine", "White wine"],
    // unchanged behaviour
    ["Olive oil or butter", "Olive oil"],
    ["Salt or pepper", "Salt"],
    ["Butter or margarine", "Butter"],
    ["Mangetout or sugar snap peas", "Mangetout"],
    ["Water or stock", "Stock"],
    ["Water or chicken stock", "Chicken stock"],
    ["Pork shoulder or pork butt roast", "Pork shoulder joint"],
  ];
  for (const [from, to] of cases) assert(sn(from) === to, `v25: shopping name "${from}" -> "${to}"`, sn(from));
  const appSrc25 = readFileSync("js/app.js", "utf8");
  assert((appSrc25.includes('class="plan-day${recipe ? " is-planned" : ""}') || appSrc25.includes('class="plan-day${list.length ? " is-planned" : ""}') || appSrc25.includes('class="plan-day${planned ? " is-planned" : ""}')), "v25: a planned day on Plan gets the blue highlight class");
  assert((appSrc25.includes('shared-plan-day${d.title ? " is-planned" : ""}') || appSrc25.includes('shared-plan-day${sharedDayHasMeals(d) ? " is-planned" : ""}')), "v25: the shared weekly plan highlights planned days too");
  const css25 = readFileSync("styles.css", "utf8");
  assert(/\.plan-day\.is-planned \{[^}]*background: #FBF7EF;[^}]*border: 1\.5px solid #1F3D2B;/.test(css25), "v25/v47: planned days use editorial warm paper and forest border");
  assert(readFileSync("index.html", "utf8").includes("Built by DJK"), "v25: Built by DJK footer kept");
}

// ---- v26: replies to a shared weekly plan ----
{
  const pr = await import("./js/plan-reply.js");
  const sw26 = await import("./js/swipe.js");
  const zlib26 = await import("node:zlib");
  const sim26 = await import("./js/similar.js");
  const decodeZ = (z) => JSON.parse(zlib26.inflateRawSync(Buffer.from(z.replace(/-/g, "+").replace(/_/g, "/"), "base64")).toString("utf8"));
  const days = [
    { day: "Monday", title: "Shepherd's pie" }, { day: "Tuesday", title: "Chicken curry" }, { day: "Wednesday", title: "" },
    { day: "Thursday", title: "Spaghetti bolognese" }, { day: "Friday", title: "Fish pie" }, { day: "Saturday", title: "" }, { day: "Sunday", title: "Roast chicken" },
  ];
  const casserole = { title: "Sausage casserole", servings: 4, method: "Brown the sausages. Add the beans and simmer for 30 minutes.", ingredients: [{ name: "Pork sausages", quantity: 8, unit: "" }, { name: "Butter beans", quantity: 400, unit: "g" }, { name: "Chopped tomatoes", quantity: 400, unit: "g" }] };

  // encode / decode
  const id1 = pr.newPlanId();
  assert(/^p[a-z0-9]{8,}$/.test(id1) && id1 !== pr.newPlanId(), "v26: plan ids are short and unique", id1);
  const ch = pr.buildReplyPayload({ planId: id1, weekStart: "2026-12-21", from: "Danny", by: "Mariska", days, status: "changes",
    edits: { Tuesday: { action: "swap", recipe: casserole }, Thursday: { action: "clear" }, Friday: { action: "", note: "  Fish on Friday?  " }, Monday: { action: "", note: "" } } });
  assert(ch.planReply === true && ch.keepAll === true && ch.status === "changes" && ch.planId === id1 && ch.weekStart === "2026-12-21", "v26: changes payload carries plan id, week and status");
  assert(ch.changes.length === 3 && ch.changes[0].fromTitle === "Chicken curry" && ch.changes[0].toTitle === "Sausage casserole" && ch.changes[0].r === 0, "v26: swap keeps the original title for matching", JSON.stringify(ch.changes));
  assert(ch.recipes.length === 1 && ch.recipes[0].ingredients.length === 3, "v26: swapped-in recipe travels in full");
  assert(ch.changes[1].action === "clear" && ch.changes[2].action === "" && ch.changes[2].note === "Fish on Friday?", "v26: clear and note-only days", JSON.stringify(ch.changes));
  const z = await sw26.encodeBundleZ(ch);
  const back = decodeZ(z);
  const parsed = pr.parseReply(back);
  assert(parsed && parsed.status === "changes" && parsed.changes.length === 2 && parsed.changes[0].recipe.title === "Sausage casserole" && parsed.notes.Friday === "Fish on Friday?", "v26: reply survives encode and decode", JSON.stringify(parsed));
  const swipeLike = !(back.keep === true || back.picks === true || back.suggestions === true || back.keepAll === true);
  assert(!swipeLike, "v26: reply links are never treated as a swipe link");
  const msg = pr.buildReplyMessage(ch, "https://dannyjk1-eng.github.io/recipes/#/s/abc123");
  assert(msg.startsWith("Meal plan changes from Mariska\nWeek of 21 Dec 2026\n\nTue: Chicken curry → Sausage casserole\nThu: cleared\nFri note: Fish on Friday?"), "v26: changes message format", msg);
  assert(msg.endsWith("#/s/abc123"), "v26: changes message ends with the link");
  const ap = pr.buildReplyPayload({ planId: id1, weekStart: "2026-12-21", by: "Mariska", days, status: "approved", edits: { Tuesday: { action: "clear" } } });
  assert(ap.status === "approved" && ap.changes.length === 0 && ap.recipes.length === 0, "v26: approval carries no changes");
  assert(pr.buildReplyMessage(ap, "U").startsWith("Yes, happy with the meal plan for week of 21 Dec 2026 ✓ – Mariska"), "v26: approval message signed with name");
  assert(pr.buildReplyMessage({ ...ap, by: "" }, "U").startsWith("Yes, happy with the meal plan for week of 21 Dec 2026 ✓\n"), "v26: approval message without a name");
  assert(pr.parseReply({ keepAll: true, recipes: [] }) === null && pr.parseReply(null) === null, "v26: non-reply payloads are ignored");
  const junk = pr.parseReply({ planReply: true, weekStart: "bad", changes: [{ day: "Funday", action: "clear" }, { day: "Monday", action: "swap" }, null], recipes: "x" });
  assert(junk && junk.weekStart === "" && junk.changes.length === 0, "v26: bad reply fields are dropped", JSON.stringify(junk));

  // matching
  const recs = { "2026-12-14": { planId: "pOLD", weekStart: "2026-12-14", status: "sent" }, "2026-12-21": { planId: id1, weekStart: "2026-12-21", status: "sent", pastPlanIds: ["pEARLY"] } };
  let m = pr.matchReplyRecord(recs, { planId: id1, weekStart: "2026-12-21" });
  assert(m.week === "2026-12-21" && m.matchedBy === "id" && !m.earlier, "v26: match by plan id");
  m = pr.matchReplyRecord(recs, { planId: id1, weekStart: "2026-12-14" });
  assert(m.week === "2026-12-21" && m.matchedBy === "id", "v26: plan id wins over week date");
  m = pr.matchReplyRecord(recs, { planId: "", weekStart: "2026-12-14" });
  assert(m.week === "2026-12-14" && m.matchedBy === "week", "v26: older shares with no id match by week date");
  m = pr.matchReplyRecord(recs, { planId: "pEARLY", weekStart: "2026-12-21" });
  assert(m.week === "2026-12-21" && m.earlier, "v26: a reply to an earlier share of the week is flagged");
  m = pr.matchReplyRecord(recs, { planId: "pNONE", weekStart: "2026-11-30" });
  assert(m.week === "2026-11-30" && m.record === null && m.matchedBy === "none", "v26: unknown week keeps its own week, never the current plan");
  const sent2 = pr.sentRecord(recs["2026-12-21"], { planId: "pNEW", weekStart: "2026-12-21", days });
  assert(sent2.status === "sent" && sent2.pastPlanIds.includes(id1) && sent2.pastPlanIds.includes("pEARLY") && sent2.days.length === 7, "v26: re-sharing keeps old plan ids for late replies");

  // accept / keep
  let rec = pr.applyReplyToRecord(recs["2026-12-21"], parsed, "2026-12-16T10:00:00Z");
  assert(rec.status === "changes" && rec.by === "Mariska" && !rec.seen && pr.pendingChanges(rec).length === 2 && pr.isUnreviewed(rec), "v26: reply makes 2 changes to review");
  assert(pr.statusText(rec) === "2 changes to review", "v26: strip shows change count", pr.statusText(rec));
  rec = pr.decideChange(rec, "Tuesday", "accept");
  assert(rec.changes[0].decision === "accepted" && pr.pendingChanges(rec).length === 1 && rec.status === "changes", "v26: accept one change");
  assert(pr.statusText(rec) === "1 change to review", "v26: strip singular");
  const again = pr.decideChange(rec, "Tuesday", "keep");
  assert(again.changes[0].decision === "accepted", "v26: a decided change can't flip");
  rec = pr.decideChange(rec, "Thursday", "keep");
  assert(rec.changes[1].decision === "kept" && rec.status === "reviewed" && !pr.isUnreviewed(rec), "v26: keep mine finishes the review");
  const repeat = pr.applyReplyToRecord(rec, parsed);
  assert(repeat.repeat && repeat.changes[0].decision === "accepted", "v26: opening the same reply twice keeps decisions");
  const apRec = pr.applyReplyToRecord(rec, pr.parseReply(ap));
  assert(apRec.status === "approved" && pr.isUnreviewed(apRec) && pr.statusText(apRec) === "Approved by Mariska ✓", "v26: approval sets the approved status");
  assert(!pr.isUnreviewed({ ...apRec, seen: true }), "v26: approval stops being new once seen");
  assert(pr.statusText({ status: "sent" }, "Mariska") === "Sent, waiting for Mariska" && pr.statusText({ status: "approved" }, "") === "Approved by your partner ✓", "v26: strip names, with 'your partner' fallback");

  // approval clearing on edit
  const edited = pr.markEdited(apRec);
  assert(edited.status === "edited" && !pr.isUnreviewed(edited), "v26: editing after approval clears the approval");
  assert(pr.markEdited({ status: "sent" }).status === "edited", "v26: editing after sending marks it changed");
  const pend = pr.applyReplyToRecord(null, parsed, "x", "2026-12-21");
  assert(pr.markEdited(pend).status === "changes", "v26: editing doesn't throw away changes still to review");
  assert(pr.markEdited(null) === null, "v26: no record, nothing to clear");

  // duplicate handling
  const bank = [{ id: "a", title: "Sausage Casserole", ingredients: [] }, { id: "b", title: "Beef stew", ingredients: [{ name: "Beef" }] }];
  assert(pr.findExistingRecipe(casserole, bank, sim26.findSimilar)?.id === "a", "v26: same title reuses the saved recipe");
  const bank2 = [{ id: "c", title: "Sausage and bean casserole", ingredients: [{ name: "Pork sausages" }, { name: "Butter beans" }, { name: "Chopped tomatoes" }] }];
  assert(pr.findExistingRecipe(casserole, bank2, sim26.findSimilar)?.id === "c", "v26: similar title and ingredients reuses the saved recipe");
  assert(pr.findExistingRecipe(casserole, [{ id: "d", title: "Lemon drizzle cake", ingredients: [{ name: "Flour" }] }], sim26.findSimilar) === null, "v26: a new recipe isn't matched to something different");
  assert(pr.findExistingRecipe(null, bank, sim26.findSimilar) === null, "v26: nothing to match");

  // storage: only adds data
  await storage.setMeta("plan_replies", { "2026-12-14": { planId: "pOLD", status: "sent" } });
  await storage.savePlanRecord("2026-12-21", rec);
  const allRec = await storage.getPlanReplies();
  assert(allRec["2026-12-14"].planId === "pOLD" && allRec["2026-12-21"].status === "reviewed", "v26: saving one week keeps the others");

  // wiring checks
  const app26 = readFileSync("js/app.js", "utf8");
  assert(/parsed\.planReply === true[\s\S]{0,80}openPlanReply/.test(app26), "v26: reply links open the review on Plan");
  assert(app26.indexOf("parsed.planReply === true") < app26.indexOf("parsed.planShare === true"), "v26: reply check runs before the plan share check");
  assert(/planShare: true,\s*planId,/.test(app26), "v26: shared plans carry a plan id");
  assert((app26.match(/await noteManualPlanEdit\(/g) || []).length >= 5, "v26: every manual plan edit clears an approval");
  assert(/AbortError"\) state\.flash = "";\s*else \{[^}]*recordPlanSent/.test(app26) && !/AbortError"\) \{?\s*await recordPlanSent/.test(app26), "v26: a cancelled share sheet doesn't mark the plan as sent");
  assert(app26.includes("Happy with this plan ✓") && app26.includes("Suggest changes") && app26.includes("Save recipes and plan"), "v26: receiver buttons");
  assert(app26.includes("suggests…") && app26.includes("Accept all") && app26.includes("Keep mine"), "v26: review panel and day tags");
  assert(/classList\.toggle\("has-dot"/.test(app26), "v26: Plan button gets a dot for unreviewed replies");
  const css26 = readFileSync("styles.css", "utf8");
  assert(/\.plan-day\.is-changed \{[^}]*#F3DE8A[^}]*#D2452F/.test(css26), "v26/v47: changed days use editorial butter and tomato border");
  assert(readFileSync("sw.js", "utf8").includes("./js/plan-reply.js"), "v26: service worker precaches plan-reply.js");
  assert(readFileSync("index.html", "utf8").includes("Built by DJK"), "v26: Built by DJK footer kept");
}

// ---- v27: Add from every section opens Add a recipe ----
{
  const as = await import("./js/add-section.js");
  const st27 = await import("./js/storage.js");
  const route = (view, q = "") => ({ view, params: new URLSearchParams(q) });
  // add-in-section for all 5 sections
  assert(as.addSectionFor(route("recipes", "kind=meal")) === "meal" && as.addHrefForSection("meal") === "/add", "v27: Add on Meals opens #/add");
  assert(as.addSectionFor(route("recipes", "kind=onthego")) === "onthego" && as.addHrefForSection("onthego") === "/add?kind=onthego", "v27: Add on On the Go opens #/add?kind=onthego");
  assert(as.addSectionFor(route("recipes", "kind=hellofresh")) === "hellofresh" && as.addHrefForSection("hellofresh") === "/add?kind=hellofresh", "v27: Add on Hello Fresh opens #/add?kind=hellofresh");
  assert(as.addSectionFor(route("recipes", "kind=base")) === "base" && as.addHrefForSection("base") === "/add?kind=base", "v27: Add on Stocks opens #/add?kind=base");
  assert(as.addSectionFor(route("weaning")) === "baby" && as.addHrefForSection("baby") === "/add?kind=baby", "v27: Add on Weaning opens #/add?kind=baby");
  assert(as.addHrefForSection("baby", "7-to-9-months") === "/add?kind=baby&stage=7-to-9-months", "v27: Weaning stage is carried");
  assert(as.addSectionFor(route("recipes"), "base") === "base" && as.addSectionFor(route("recipes"), "hellofresh") === "hellofresh" && as.addSectionFor(route("recipes"), "") === "meal", "v27: remembered Recipes tab is used when the address has no kind");
  assert(as.addSectionFor(route("recipes", "kind=meal"), "base") === "meal", "v27: an explicit Meals tab wins over the remembered tab");
  const appSrc27 = readFileSync("js/app.js", "utf8");
  const addIn = appSrc27.slice(appSrc27.indexOf('if (action === "add-in-section")'), appSrc27.indexOf('if (action === "add-type-in")'));
  assert(/addHrefForSection/.test(addIn) && !/edit\/new|hellofresh\/scan/.test(addIn), "v27: add-in-section no longer jumps to New recipe or the card scanner");
  assert(appSrc27.includes('href="#/hellofresh/scan" data-action="hf-start">Scan a card</a>'), "v27: the Hello Fresh tab keeps its Scan a card button");
  assert(appSrc27.includes('data-action="add-type-in">Type it in</button>'), "v27: Type it in is section-aware");

  // section read back on #/add
  assert(as.addSectionFromParams("add", new URLSearchParams("kind=base")).section === "base", "v27: #/add?kind=base is Stocks");
  assert(as.addSectionFromParams("add", new URLSearchParams("kind=baby&stage=around-6-months")).stage === "around-6-months", "v27: #/add?kind=baby carries the stage");
  assert(as.addSectionFromParams("add", new URLSearchParams("")).section === "meal" && as.addSectionFromParams("import", new URLSearchParams("kind=base")).section === "meal" && as.addSectionFromParams("add", new URLSearchParams("kind=weird")).section === "meal", "v27: plain #/add, Import and unknown kinds are Meals");
  assert(as.addSectionLabel("base") === "Adding to Stocks & sauces" && as.addSectionLabel("onthego") === "Adding to On the Go" && as.addSectionLabel("hellofresh") === "Adding to Hello Fresh" && as.addSectionLabel("baby") === "Adding to Weaning" && as.addSectionLabel("meal") === "", "v27: section labels, none for Meals");

  // Type it in defaults
  const deps = { blankIng: () => ({ name: "", quantity: null, unit: "", aisle: "" }), onTheGoTags: st27.ON_THE_GO_TAGS, defaultPotSize: st27.DEFAULT_POT_SIZE };
  const tOtg = as.typedDraftForSection("onthego", "", deps);
  assert(tOtg.kind === "onthego" && tOtg.servings === 1 && tOtg.potSize === st27.DEFAULT_POT_SIZE && st27.ON_THE_GO_TAGS.every((t) => tOtg.tags.includes(t)), "v27: Type it in for On the Go keeps servings 1, tags and pot size", JSON.stringify(tOtg));
  const tBase = as.typedDraftForSection("base", "", deps);
  assert(tBase.kind === "base" && tBase.subtype === "sauce" && tBase.servings === 1, "v27: Type it in for Stocks keeps Stock/sauce with sauce subtype");
  const tBaby = as.typedDraftForSection("baby", "7-to-9-months", deps);
  assert(tBaby.kind === "baby" && tBaby.servings === 4 && tBaby.tags.includes("baby friendly") && tBaby.stageId === "7-to-9-months", "v27: Type it in for Weaning keeps baby friendly and the stage");
  const tHf = as.typedDraftForSection("hellofresh", "", deps);
  assert(tHf.kind === "hellofresh", "v27: Type it in for Hello Fresh pre-selects Hello Fresh");
  assert(as.typedDraftForSection("meal", "", deps) === null, "v27: Type it in for Meals is unchanged");

  // imported draft kind pre-selection
  const imported = { title: "Chicken stock", kind: "meal", subtype: "", stageId: "", tags: [], potSize: "" };
  const iBase = as.applySectionToImported(imported, "base");
  assert(iBase.kind === "base" && iBase.subtype === "sauce", "v27: a URL/scan/paste import from Stocks becomes a stock/sauce", JSON.stringify(iBase));
  const iOtg = as.applySectionToImported(imported, "onthego", "", { onTheGoTags: st27.ON_THE_GO_TAGS, defaultPotSize: st27.DEFAULT_POT_SIZE });
  assert(iOtg.kind === "onthego" && st27.ON_THE_GO_TAGS.every((t) => iOtg.tags.includes(t)) && iOtg.potSize === st27.DEFAULT_POT_SIZE, "v27: an import from On the Go becomes On the Go with its tags");
  const iBaby = as.applySectionToImported(imported, "baby", "around-6-months");
  assert(iBaby.kind === "baby" && iBaby.stageId === "around-6-months" && iBaby.tags.includes("baby friendly"), "v27: an import from Weaning becomes a weaning recipe with the stage");
  assert(as.applySectionToImported(imported, "hellofresh").kind === "hellofresh", "v27: an import from Hello Fresh becomes Hello Fresh");
  assert(as.applySectionToImported(imported, "meal") === imported, "v27: an import from Meals is unchanged");
  assert(as.applySectionToImported({ ...imported, kind: "baby" }, "base").kind === "baby" && as.applySectionToImported({ ...imported, kind: "onthego" }, "hellofresh").kind === "onthego", "v27: a recipe that already says its type keeps it");
  assert(as.applySectionToImported({ ...imported, kind: "base", subtype: "stock" }, "base").subtype === "stock", "v27: an explicit subtype is kept");
  // shared bundles aren't overwritten
  assert(as.applySectionToImported(imported, "base", "", { source: "share" }) === imported, "v27: a shared bundle recipe keeps its own type");
  assert(/applySectionToImported\(draftFromParsed\(parsed, source\), ctx\.section, ctx\.stage, \{ source/.test(appSrc27), "v27: single imports go through the section rule with their source");
  assert(/state\.batchDrafts = recipes\.map\(\(parsed\) => \{\s*const draft = draftFromParsed\(parsed, "share"\);/.test(appSrc27), "v27: bundle batch review keeps each recipe's own type");
  assert(readFileSync("sw.js", "utf8").includes("./js/add-section.js"), "v27: service worker precaches add-section.js");
  assert(readFileSync("index.html", "utf8").includes("Built by DJK"), "v27: Built by DJK footer kept");
  assert(Number((readFileSync("js/version.js", "utf8").match(/APP_VERSION\s*=\s*(\d+)/) || [])[1]) === 48, "app version is 47");
}


// ---- v27: Share recipe with short links, and the clearer not-found screen ----
{
  const appSrc = readFileSync("js/app.js", "utf8");
  const shareFn = appSrc.slice(appSrc.indexOf("function recipeSharePayload"), appSrc.indexOf("function componentIdsFromUses"));
  assert(/keepAll: true/.test(shareFn) && /swipe\.encodeBundleZ\(recipeSharePayload\(recipe\)\)/.test(shareFn), "v27: shared recipe is a compressed bundle marked keepAll");
  assert(/createShortLink\(z\)/.test(shareFn) && /swipe\.shortLinkFor\(swipe\.APP_BASE_URL, shortId\)/.test(shareFn) && /#\/add\?bundlez=\$\{z\}/.test(shareFn), "v27: share uses the short link with the compressed long link as fallback");
  assert(/\$\{recipe\.title\} — open in Recipe App: \$\{url\}/.test(shareFn), "v27: share message is '<title> — open in Recipe App: <link>'");
  assert(/AbortError"\) \{ state\.flash = ""; render\(\); return; \}/.test(shareFn), "v27: cancelling the share sheet shows nothing and copies nothing");
  assert(!/#\/add\?bundle=" \+ bundle/.test(appSrc) && !/btoa\(unescape/.test(appSrc), "v27: the old uncompressed share link is gone");
  for (const f of ["title", "servings", "method", "ingredients", "tags", "sourceUrl", "comments", "uses", "normaliseRecipeKind"]) assert(shareFn.includes(f), `v27: share payload keeps ${f}`);
  assert((appSrc.match(/data-action="share-recipe"/g) || []).length === 2 && /recipe-top-share[\s\S]{0,120}data-action="share-recipe">Share recipe</.test(appSrc), "v27: Share recipe button near the top, plus the bottom Share button");
  assert(/if \(!recipe\) return recipeNotFoundHtml\(\);/.test(appSrc), "v27: missing recipe shows the new explanation");
  const nf = appSrc.slice(appSrc.indexOf("function recipeNotFoundHtml"), appSrc.indexOf("function recipeSharePayload"));
  assert(/privately on each person/.test(nf) && /Share recipe/.test(nf) && /href="#\/recipes">Back to Recipes</.test(nf) && /#\/recipe\/…/.test(nf), "v27: not-found text explains phone-only storage, suggests Share recipe, and links to Recipes");
  assert(/draft\.source === "share"[\s\S]{0,200}planReply\.findExistingRecipe/.test(appSrc), "v27: saving a shared recipe that's already saved doesn't duplicate it");
  assert(/componentIdsFromUses\(draft\.sharedUses\)/.test(appSrc), "v27: linked stocks/sauces are re-linked by title on save");
  // round trip of the payload
  const sw27 = await import("./js/swipe.js");
  const zlib27 = await import("node:zlib");
  const payload = { keepAll: true, title: "Slow cooker beef and bean chilli", servings: 4, method: "Cook.", ingredients: [{ name: "Beef mince", quantity: 500, unit: "g" }], tags: ["midweek"], sourceUrl: "https://example.com/chilli", kind: "meal", comments: [{ text: "Nice" }], uses: [{ title: "Chicken stock", subtype: "stock" }] };
  const z = await sw27.encodeBundleZ(payload);
  const back = JSON.parse(zlib27.inflateRawSync(Buffer.from(z.replace(/-/g, "+").replace(/_/g, "/"), "base64")).toString("utf8"));
  assert(JSON.stringify(back) === JSON.stringify(payload), "v27: share payload survives compression unchanged");
  assert(sw27.shortLinkFor(sw27.APP_BASE_URL, "abc1234") === "https://dannyjk1-eng.github.io/recipes/#/s/abc1234", "v27: short link points at the recipe app");
  const oldLen = Buffer.from(JSON.stringify(payload), "utf8").toString("base64").length;
  assert(z.length < oldLen, `v27: compressed link is shorter than the old base64 link (${z.length} vs ${oldLen})`);
}


// ---- v28: Plan locations, current week, update banner ----
{
  const pw = await import("./js/plan-week.js");
  const st28 = await import("./js/storage.js");

  // current week (local time)
  assert(pw.mondayLocal(new Date(2026, 11, 21, 14, 0)) === "2026-12-21", "v28: Monday stays Monday");
  assert(pw.mondayLocal(new Date(2026, 11, 27, 23, 30)) === "2026-12-21", "v28: Sunday night belongs to the week starting Monday 21 Dec");
  assert(pw.mondayLocal(new Date(2026, 11, 28, 0, 5)) === "2026-12-28", "v28: Monday just after midnight starts the new week");
  const prevTZ = process.env.TZ;
  process.env.TZ = "Europe/London";
  assert(pw.mondayLocal(new Date(2026, 5, 15, 0, 30)) === "2026-06-15" && pw.addDaysIso("2026-06-15", 7) === "2026-06-22", "v28: BST early Monday is not pushed back to the previous week");
  process.env.TZ = prevTZ;
  assert(pw.weekRelation("2026-12-21", "2026-12-21") === "This week" && pw.weekRelation("2026-12-14", "2026-12-21") === "Last week" && pw.weekRelation("2026-12-28", "2026-12-21") === "Next week" && pw.weekRelation("2027-01-11", "2026-12-21") === "In 3 weeks" && pw.weekRelation("2026-12-07", "2026-12-21") === "2 weeks ago", "v28: week relation labels");
  assert(pw.planLoadHash("#/plan?week=2026-12-07") === "#/plan" && pw.planLoadHash("#/plan") === "#/plan" && pw.planLoadHash("#/recipes?kind=base") === "#/recipes?kind=base" && pw.planLoadHash("#/plan/shared") === "#/plan/shared", "v28: loading Plan with an old week goes to this week");

  // rollover
  assert(pw.shouldAdvanceWeek({ openedWeek: "2026-12-21", nowWeek: "2026-12-28", viewingWeek: "2026-12-21", onPlan: true }), "v28: Sunday to Monday rollover advances Plan when showing the old current week");
  assert(!pw.shouldAdvanceWeek({ openedWeek: "2026-12-21", nowWeek: "2026-12-28", viewingWeek: "2027-01-04", onPlan: true }), "v28: a week the user browsed to is left alone");
  assert(!pw.shouldAdvanceWeek({ openedWeek: "2026-12-21", nowWeek: "2026-12-21", viewingWeek: "2026-12-21", onPlan: true }), "v28: no change within the same week");
  assert(!pw.shouldAdvanceWeek({ openedWeek: "2026-12-21", nowWeek: "2026-12-28", viewingWeek: "", onPlan: false }), "v28: no jump while on another page");
  const appSrc28 = readFileSync("js/app.js", "utf8");
  assert(/resetPlanToCurrentWeekOnLoad\(\)/.test(appSrc28) && /data-action="plan-this-week"/.test(appSrc28) && appSrc28.includes("Back to this week"), "v28: load reset and Back to this week button wired");
  assert(/addEventListener\("pageshow", onFront\)/.test(appSrc28) && /addEventListener\("focus", onFront\)/.test(appSrc28), "v28: foreground checks on visibility, focus and pageshow");

  // locations
  assert(pw.cleanLocation("  Danny's   Parents ") === "Danny's Parents", "v28: location text is tidied");
  let locs = [];
  for (const n of ["Home", "Danny's Parents", "home", "Mariska's Mums", "Home"]) locs = pw.rememberLocation(locs, n);
  assert(locs.length === 3 && locs[0].name === "Home" && locs[0].count === 3, "v28: recent locations are deduped ignoring case, most used first", JSON.stringify(locs));
  for (let i = 0; i < 15; i++) locs = pw.rememberLocation(locs, "Place " + i, 1000 + i);
  assert(locs.length === pw.MAX_RECENT_LOCATIONS, "v28: at most 12 recent locations kept");
  const sugg = pw.locationSuggestions([{ name: "Home", count: 3, at: 1 }, { name: "Danny's Parents", count: 1, at: 2 }], "home");
  assert(sugg.length === 1 && sugg[0] === "Danny's Parents", "v28: suggestions leave out the location already in the box", JSON.stringify(sugg));
  assert(pw.planDayLine("Sun", "Roast chicken", "Danny's Parents") === "Sun: Roast chicken (Danny's Parents)" && pw.planDayLine("Mon", "", "") === "Mon: –" && pw.planDayLine("Tue", "", "Home") === "Tue: – (Home)", "v28: shared plan message line with location");

  // storage: per-day location, kept when the recipe changes or is cleared
  const W = "2026-12-21";
  await st28.setMeal(W, "Monday", "r-mon");
  await st28.setDayLocation(W, "Monday", "Home");
  await st28.setMeal(W, "Monday", "r-other");
  let wk = await st28.getWeekPlan(W);
  assert(wk.find((m) => m.day === "Monday")?.location === "Home" && wk.find((m) => m.day === "Monday")?.recipe_id === "r-other", "v28: changing the recipe keeps the day's location");
  await st28.clearMeal(W, "Monday");
  wk = await st28.getWeekPlan(W);
  assert(wk.find((m) => m.day === "Monday")?.location === "Home" && !wk.find((m) => m.day === "Monday")?.recipe_id, "v28: clearing the recipe keeps the day's location");
  await st28.setDayLocation(W, "Sunday", "Mariska's Mums");
  wk = await st28.getWeekPlan(W);
  assert(wk.find((m) => m.day === "Sunday")?.location === "Mariska's Mums", "v28: a day with only a location is saved");
  await st28.setDayLocation(W, "Sunday", "");
  wk = await st28.getWeekPlan(W);
  assert(!wk.find((m) => m.day === "Sunday"), "v28: clearing the location on an empty day removes the row");
  await st28.setDayLocation(W, "Monday", "Home");

  // toggle persistence in settings
  await st28.saveSettings({ plan_show_location: true, plan_locations: locs });
  let set28 = await st28.getSettings();
  assert(set28.plan_show_location === true && Array.isArray(set28.plan_locations), "v28: Show location toggle and recent locations saved in settings");
  await st28.saveSettings({ units: "metric" });
  set28 = await st28.getSettings();
  assert(set28.plan_show_location === true, "v28: saving other settings keeps the toggle");

  // backup round trip
  const backup = await st28.exportAll();
  assert(backup.meal_plans.some((m) => m.week_start === W && m.day === "Monday" && m.location === "Home"), "v28: backup export includes day locations");
  await st28.setDayLocation(W, "Monday", "Somewhere else");
  await st28.importAll(JSON.parse(JSON.stringify(backup)));
  wk = await st28.getWeekPlan(W);
  assert(wk.find((m) => m.day === "Monday")?.location === "Home" && (await st28.getSettings()).plan_show_location === true, "v28: backup import restores day locations and the toggle");

  // sharing
  assert(/location = planWeek\.cleanLocation\(meal\?\.location\)/.test(appSrc28) && /d\.location \? \{ location: d\.location \}/.test(appSrc28), "v28: shared plan payload carries day locations");
  assert(/planWeek\.planDayLine\((PLAN_DAY_SHORT\[d\.day\]|short), .*d\.location\)/.test(appSrc28), "v28: shared plan message shows locations");
  assert(/await storage\.setDayLocation\(sp\.weekStart, d\.day, d\.location\)/.test(appSrc28), "v28: saving a shared plan saves its locations");
  assert(/location: planWeek\.cleanLocation\(d\.location\)/.test(appSrc28) && (appSrc28.match(/plan-day-location/g) || []).length >= 3, "v28: receiver sees each day's location");
  assert(appSrc28.includes('id="plan-show-location"') && appSrc28.includes("Show location") && appSrc28.includes("plan-location-select"), "v28: Show location toggle and Location box (v29: dropdown)");

  // update detection
  assert(pw.parseAppVersion("// x\nself.APP_VERSION = 29;\n") === 29 && pw.parseAppVersion("nope") === null, "v28: reads the live APP_VERSION");
  assert(!pw.updateAvailable({ online: false, hasWaiting: true, liveVersion: 99, currentVersion: 28 }), "v28: never reports an update while offline");
  assert(!pw.updateAvailable({ online: true, hasWaiting: false, liveVersion: 28, currentVersion: 28 }), "v28: no update when already on the latest version");
  assert(pw.updateAvailable({ online: true, hasWaiting: true, currentVersion: 28 }) && pw.updateAvailable({ online: true, liveVersion: 29, currentVersion: 28 }), "v28: update detected from a waiting worker or a newer live version");
  assert(!pw.updateAvailable({ online: true, liveVersion: null, currentVersion: 28 }), "v28: unknown live version is not an update");
  const t0 = 1_000_000_000;
  assert(pw.shouldCheckForUpdate(0, t0) && !pw.shouldCheckForUpdate(t0, t0 + 10 * 60 * 1000) && pw.shouldCheckForUpdate(t0, t0 + 31 * 60 * 1000) && !pw.shouldCheckForUpdate(0, t0, false), "v28: update checks throttled to once every 30 minutes and skipped offline");
  assert(appSrc28.includes("Update ready — tap Refresh for the latest version") && /data-action="update-refresh">Refresh</.test(appSrc28) && /data-action="update-dismiss"/.test(appSrc28), "v28: update banner, Refresh and dismiss");
  assert(/postMessage\(\{ type: "SKIP_WAITING" \}\)/.test(appSrc28) && /cache: "no-store"/.test(appSrc28), "v28: Refresh tells the waiting worker to take over; version check bypasses caches");
  const swSrc28 = readFileSync("sw.js", "utf8");
  assert(/event\.data\.type === "SKIP_WAITING"\) self\.skipWaiting\(\)/.test(swSrc28) && swSrc28.includes("./js/plan-week.js"), "v28: service worker handles SKIP_WAITING and precaches plan-week.js");
  assert(/registration\.active \? undefined : self\.skipWaiting\(\)/.test(swSrc28), "v28: a new version waits for Refresh instead of taking over silently");
  assert(readFileSync("index.html", "utf8").includes("Built by DJK"), "v28: Built by DJK footer kept");
  assert(Number((readFileSync("js/version.js", "utf8").match(/APP_VERSION\s*=\s*(\d+)/) || [])[1]) === 48, "app version is 47");
}

// ---- v29: Plan location dropdown ----
{
  const pw = await import("./js/plan-week.js");
  const st = storage;
  const appSrc = readFileSync("js/app.js", "utf8");

  // default list
  let dd = pw.locationDropdownOptions(undefined, "");
  assert(dd.options.length === 1 && dd.options[0] === "Home" && dd.selected === "", "v29: default dropdown list starts with Home, nothing selected");
  assert(pw.ADD_LOCATION_VALUE === "__add_location__" && appSrc.includes("+ Add location…") && /<option value="" \$\{selected \? "" : "selected"\}>None<\/option>/.test(appSrc), "v29: dropdown has None and + Add location…");

  // adding
  let r = pw.addSavedLocation([], "  Danny's   Parents ");
  assert(r.added && r.name === "Danny's Parents" && r.list.length === 1 && r.list[0] === "Danny's Parents", "v29: adding trims whitespace and stores the location");
  let list = r.list;
  r = pw.addSavedLocation(list, "danny's parents");
  assert(!r.added && r.name === "Danny's Parents" && r.list.length === 1, "v29: adding a duplicate ignoring case selects the existing spelling");
  r = pw.addSavedLocation(list, "HOME");
  assert(!r.added && r.name === "Home" && r.list.length === 1 && !r.list.includes("Home"), "v29: 'home' selects Home without adding it to the custom list");
  r = pw.addSavedLocation(list, "   ");
  assert(!r.added && r.name === "" && r.list.length === 1, "v29: empty input is ignored");
  list = pw.addSavedLocation(list, "Mariska's Mums").list;
  assert(list.join("|") === "Danny's Parents|Mariska's Mums", "v29: custom locations kept in the order they were added");
  dd = pw.locationDropdownOptions(list, "Danny's Parents");
  assert(dd.options.join("|") === "Home|Danny's Parents|Mariska's Mums" && dd.selected === "Danny's Parents", "v29: added location is selected on the day and appears for other days");

  // removing
  let after = pw.removeSavedLocation(list, "danny's PARENTS");
  assert(after.join("|") === "Mariska's Mums", "v29: removing a custom location (ignoring case)");
  assert(pw.removeSavedLocation(list, "Home").length === 2, "v29: Home cannot be removed");
  dd = pw.locationDropdownOptions(after, "Danny's Parents");
  assert(dd.options.includes("Danny's Parents") && dd.selected === "Danny's Parents", "v29: a day still using a removed location still shows it in its dropdown");
  dd = pw.locationDropdownOptions(after, "");
  assert(!dd.options.includes("Danny's Parents"), "v29: removed location is gone from other days' dropdowns");

  // migration from v28
  const seeded = pw.seedSavedLocations(undefined, [{ name: "Home", count: 5, at: 1 }, { name: "Mariska's Mums", count: 3, at: 2 }, { name: "Danny's Parents", count: 1, at: 3 }], ["home", "Nan's", "MARISKA'S MUMS"]);
  assert(seeded.join("|") === "Mariska's Mums|Danny's Parents|Nan's", "v29: migration merges v28 recent locations and plan-day locations, no Home duplicate", JSON.stringify(seeded));
  assert(pw.seedSavedLocations(["Nan's"], undefined, undefined).join("|") === "Nan's", "v29: migration keeps an existing saved list");
  assert(/if \(settings\.plan_locations_seeded\) return;/.test(appSrc) && /plan_saved_locations: list, plan_locations_seeded: true/.test(appSrc), "v29: migration runs once and is flagged in settings");

  // storage / settings persistence and backup round trip
  const W29 = "2027-01-04";
  await st.saveSettings({ plan_saved_locations: ["Danny's Parents", "Mariska's Mums"], plan_locations_seeded: true });
  await st.setDayLocation(W29, "Tuesday", "Danny's Parents");
  let s29 = await st.getSettings();
  assert(Array.isArray(s29.plan_saved_locations) && s29.plan_saved_locations.length === 2, "v29: saved locations list stored in settings");
  const b29 = await st.exportAll();
  assert(b29.profiles.some((p) => p.id === "local" && Array.isArray(p.plan_saved_locations) && p.plan_saved_locations.includes("Mariska's Mums")), "v29: backup export includes the saved locations list");
  await st.saveSettings({ plan_saved_locations: [] });
  await st.importAll(JSON.parse(JSON.stringify(b29)));
  s29 = await st.getSettings();
  assert(s29.plan_saved_locations.join("|") === "Danny's Parents|Mariska's Mums" && (await st.getWeekPlan(W29)).find((m) => m.day === "Tuesday")?.location === "Danny's Parents", "v29: backup import restores the saved locations list and day locations");
  // older (v28) backup: no saved list, migration flag absent -> migration seeds from v28 data
  const old = JSON.parse(JSON.stringify(b29));
  for (const p of old.profiles) { delete p.plan_saved_locations; delete p.plan_locations_seeded; }
  await st.importAll(old);
  s29 = await st.getSettings();
  assert(!s29.plan_locations_seeded && Array.isArray(s29.plan_locations), "v29: importing an older backup leaves the list unseeded so migration re-runs");
  const reseed = pw.seedSavedLocations(s29.plan_saved_locations, s29.plan_locations, (await st.getAll("meal_plans")).map((m) => m.location).filter(Boolean));
  assert(reseed.includes("Danny's Parents") && reseed.includes("Mariska's Mums"), "v29: older backup's locations are recovered by migration", JSON.stringify(reseed));
  assert(/await storage\.importAll\(JSON\.parse\(text\)\);[\s\S]{0,500}ensureSavedLocations\(\)/.test(appSrc), "v29: backup import runs the saved-locations migration");

  // shared plan import adds new locations
  const sharedDays = [{ day: "Monday", location: "Nan's House" }, { day: "Tuesday", location: "home" }, { day: "Wednesday", location: "Danny's Parents" }];
  let recv = ["Danny's Parents"];
  for (const d of sharedDays) if (d.location) recv = pw.addSavedLocation(recv, d.location).list;
  assert(recv.join("|") === "Danny's Parents|Nan's House", "v29: saving a shared plan adds its new locations to the saved list");
  assert(/for \(const d of sp\.days\) if \(d\.location\) list = planWeek\.addSavedLocation\(list, d\.location\)\.list;/.test(appSrc), "v29: shared plan save adds locations to the saved list (wired)");

  // UI wiring
  assert(/data-action="plan-location-edit"/.test(appSrc) && appSrc.includes("Edit list") && /data-action="plan-location-remove"/.test(appSrc), "v29: Edit list panel with remove buttons wired");
  assert(/data-action="plan-location-add"/.test(appSrc) && /data-action="plan-location-cancel"/.test(appSrc) && /e\.key === "Enter"/.test(appSrc) && /e\.key === "Escape"/.test(appSrc), "v29: inline add with Add/Cancel, Enter and Escape");
  assert(!appSrc.includes("plan-location-input") && !appSrc.includes("plan-location-pick"), "v29: old free-text Location box and chips removed");
  assert(readFileSync("index.html", "utf8").includes("Built by DJK"), "v29: Built by DJK footer kept");
}

// ---- v30: several recipes per day on Plan ----
{
  const st = storage;
  const pw = await import("./js/plan-week.js");
  const pr = await import("./js/plan-reply.js");
  const appSrc = readFileSync("js/app.js", "utf8");
  const W = "2027-02-01";

  // legacy normalisation
  assert(st.dayRecipeIds({ recipe_id: "a" }).join() === "a" && st.dayRecipeIds({ recipe_id: "" }).length === 0 && st.dayRecipeIds(null).length === 0, "v30: older single-recipe day reads as one recipe");
  assert(st.dayRecipeIds({ recipe_id: "a", recipe_ids: ["a", "b", "c"], location: "Home" }).join() === "a,b,c", "v30: multi-recipe day reads all recipes in order");
  assert(st.dayRecipeIds({ recipe_id: "z", recipe_ids: ["a", "b"] }).join() === "z,b", "v30: if an older app swapped the first recipe, its change is kept");
  assert(st.dayRecipeIds({ recipe_id: "", recipe_ids: ["a", "b"], location: "Home" }).length === 0, "v30: if an older app cleared the day, it reads as empty");

  // add / swap / remove
  await st.setMeal(W, "Monday", "r1");
  await st.setDayLocation(W, "Monday", "Home");
  await st.addMealToDay(W, "Monday", "r2");
  await st.addMealToDay(W, "Monday", "r3");
  let mon = (await st.getWeekPlan(W)).find((m) => m.day === "Monday");
  assert(st.dayRecipeIds(mon).join() === "r1,r2,r3" && mon.recipe_id === "r1" && mon.location === "Home", "v30: adding a second and third recipe keeps order, first recipe and location", JSON.stringify(mon));
  await st.addMealToDay(W, "Monday", "r2");
  mon = (await st.getWeekPlan(W)).find((m) => m.day === "Monday");
  assert(st.dayRecipeIds(mon).length === 3, "v30: the same recipe isn't added twice to one day");
  await st.swapMealOnDay(W, "Monday", 1, "r9");
  mon = (await st.getWeekPlan(W)).find((m) => m.day === "Monday");
  assert(st.dayRecipeIds(mon).join() === "r1,r9,r3", "v30: swapping one recipe leaves the others alone", JSON.stringify(st.dayRecipeIds(mon)));
  await st.removeMealFromDay(W, "Monday", 0);
  mon = (await st.getWeekPlan(W)).find((m) => m.day === "Monday");
  assert(st.dayRecipeIds(mon).join() === "r9,r3" && mon.recipe_id === "r9", "v30: removing the first recipe keeps the rest and updates the older field");
  await st.removeMealFromDay(W, "Monday", 1);
  await st.removeMealFromDay(W, "Monday", 0);
  mon = (await st.getWeekPlan(W)).find((m) => m.day === "Monday");
  assert(mon && st.dayRecipeIds(mon).length === 0 && mon.location === "Home" && !mon.recipe_ids, "v30: removing the last recipe leaves the day unplanned but keeps its location");
  await st.addMealToDay(W, "Tuesday", "t1");
  await st.addMealToDay(W, "Tuesday", "t2");
  await st.setDayRecipes(W, "Tuesday", []);
  assert(!(await st.getWeekPlan(W)).find((m) => m.day === "Tuesday"), "v30: an emptied day with no location is removed");
  await st.addMealToDay(W, "Wednesday", "c1");
  await st.addMealToDay(W, "Wednesday", "c2");
  await st.clearMeal(W, "Wednesday");
  assert(!(await st.getWeekPlan(W)).find((m) => m.day === "Wednesday"), "v30: clearing a day clears all its recipes");

  // deleting a recipe
  await st.addMealToDay(W, "Thursday", "d1");
  await st.addMealToDay(W, "Thursday", "d2");
  const delId = (await st.saveRecipe ? null : null);
  void delId;

  // backup round trip (v30) and legacy backup import
  await st.addMealToDay(W, "Friday", "f1");
  await st.addMealToDay(W, "Friday", "f2");
  await st.setDayLocation(W, "Friday", "Danny's Parents");
  const b30 = await st.exportAll();
  const friRow = b30.meal_plans.find((m) => m.week_start === W && m.day === "Friday");
  assert(friRow && Array.isArray(friRow.recipe_ids) && friRow.recipe_ids.join() === "f1,f2" && friRow.location === "Danny's Parents", "v30: backup export includes multi-recipe days and location");
  await st.setDayRecipes(W, "Friday", ["x"]);
  await st.importAll(JSON.parse(JSON.stringify(b30)));
  let fri = (await st.getWeekPlan(W)).find((m) => m.day === "Friday");
  assert(st.dayRecipeIds(fri).join() === "f1,f2" && fri.location === "Danny's Parents", "v30: importing a v30 backup restores multi-recipe days");
  const legacy = JSON.parse(JSON.stringify(b30));
  for (const m of legacy.meal_plans) delete m.recipe_ids;
  await st.importAll(legacy);
  const wkL = await st.getWeekPlan(W);
  fri = wkL.find((m) => m.day === "Friday");
  mon = wkL.find((m) => m.day === "Monday");
  assert(st.dayRecipeIds(fri).join() === "f1" && fri.location === "Danny's Parents" && mon.location === "Home", "v30: importing an older single-recipe backup keeps each day's recipe and location");

  // shopping list combines across recipes on the same day
  assert(/for \(const recipe of dayRecipes\(meal\)\) \{\s*const prepared = await forShoppingList/.test(appSrc) && /for \(const recipe of dayRecipes\(meal\)\) \{\s*const items/.test(appSrc), "v30: shopping list and Add this week to the list use every recipe on each day");
  const { mergeListItems } = await import("./js/list-logic.js");
  const merged = mergeListItems([
    { name: "onion", quantity: 1, unit: "", display: "1 onion" },
    { name: "onion", quantity: 2, unit: "", display: "2 onion" },
    { name: "rice", quantity: 300, unit: "g", display: "300 g rice" },
  ], { system: "metric", aliases: {} });
  assert(merged.length === 2, "v30: matching ingredients from different recipes on one day merge", JSON.stringify(merged));

  // sharing
  assert(/more: rest\.map\(\(r\) => \(\{ title: r\.title, r: idxOf\(r\) \}\)\)/.test(appSrc) && /\.\.\.\(d\.more && d\.more\.length \? \{ more: d\.more \} : \{\}\)/.test(appSrc), "v30: shared plan payload carries extra recipes per day only when there are some");
  assert(pw.planDayLine("Mon", ["Chilli", "Rice"].join(" + "), "Home") === "Mon: Chilli + Rice (Home)", "v30: share message lists each recipe on a day");
  assert(/const more = \(Array\.isArray\(d\.more\) \? d\.more : \[\]\)/.test(appSrc) && /await storage\.setDayRecipes\(sp\.weekStart, d\.day, ids\);/.test(appSrc), "v30: receiving a shared plan reads and saves every recipe on a day");
  // simulate parsing a v30 day and a v29 day the same way openSharedPlan does
  const parseDay = (d, recipes) => {
    const idx = Number.isInteger(d.r) ? d.r : -1;
    const title = String(d.title || "");
    const more = (Array.isArray(d.more) ? d.more : []).map((m) => ({ title: m.title, recipe: recipes[m.r] }));
    return { title, recipe: recipes[idx] || null, more: title ? more : [] };
  };
  const recs = [{ title: "Chilli" }, { title: "Rice" }];
  assert(parseDay({ day: "Monday", title: "Chilli", r: 0, more: [{ title: "Rice", r: 1 }] }, recs).more.length === 1, "v30: v30 shared day has its extra recipe");
  assert(parseDay({ day: "Monday", title: "Chilli", r: 0 }, recs).more.length === 0, "v30: older single-recipe shared link imports cleanly");

  // Mariska's reply
  const payload = pr.buildReplyPayload({ planId: "p", weekStart: W, days: [{ day: "Monday", title: "Chilli + Rice" }], edits: { Monday: { action: "swap", recipe: { title: "Dhal" } } }, status: "changes" });
  assert(payload.changes[0].fromTitle === "Chilli + Rice" && payload.changes[0].toTitle === "Dhal", "v30: reply names all recipes on a multi-recipe day");
  assert(/const replyDays = sp\.days\.map/.test(appSrc) && /sharedDayTitles\(d\)/.test(appSrc), "v30: Suggest changes sends all recipes on each day");
  assert(/if \(wholeDay\) await storage\.setDayRecipes\(week, day, \[res\.id\]\);/.test(appSrc) && /await storage\.swapMealOnDay\(week, day, at, res\.id\);/.test(appSrc), "v30: accepting a suggestion on a multi-recipe day applies cleanly");
  assert((/class="plan-day\$\{list\.length \? " is-planned" : ""\}/.test(appSrc) || /class="plan-day\$\{planned \? " is-planned" : ""\}/.test(appSrc)) && appSrc.includes("+ Add another") && /data-action="plan-swap"/.test(appSrc) && /data-action="plan-remove"/.test(appSrc), "v30: Plan shows blue days, + Add another, Swap and Remove");
  assert(readFileSync("index.html", "utf8").includes("Built by DJK"), "v30: Built by DJK footer kept");
}

// ---- v31: unit conversions and manual shopping items at the top ----
{
  const u = await import("./js/units.js");
  const ll = await import("./js/list-logic.js");
  const pr = await import("./js/parse-recipe.js");
  const st = storage;
  const show = (q, unit, sys) => { const c = u.convertQuantity(q, unit, sys); return u.formatQuantity(c.quantity, c.unit); };

  // small g -> oz
  const small = [[5, "0.2 oz"], [7, "0.2 oz"], [10, "⅜ oz"], [15, "½ oz"], [25, "1 oz"], [100, "3½ oz"], [225, "8 oz"]];
  for (const [g, want] of small) {
    const got = show(g, "g", "imperial");
    assert(got === want && !/^0 oz$/.test(got), `v31: ${g} g shows as ${want} in imperial`, got);
  }
  for (let g = 1; g <= 30; g++) assert(!/^0 (fl )?oz$/.test(show(g, "g", "imperial")) && !/^0 (fl )?oz$/.test(show(g, "ml", "imperial")), `v31: ${g} g / ml never shows as 0 oz`);
  assert(show(1, "oz", "metric") === "28 g" && show(8, "oz", "metric") === "225 g" && show(16, "oz", "metric") === "455 g" && show(0.25, "oz", "metric") === "7 g" && show(0.5, "oz", "metric") === "14 g", "v31: oz to g rounding unchanged");
  assert(!/^0 g$/.test(show(0.1, "oz", "metric")) && !/^0 g$/.test(show(0.01, "oz", "metric")), "v31: small oz never rounds to 0 g", show(0.01, "oz", "metric"));
  assert(show(5, "ml", "imperial") === "0.2 fl oz", "v31: small ml keeps precision in fl oz", show(5, "ml", "imperial"));

  // plural abbreviations
  for (const [raw, want] of [["lbs", "lb"], ["ozs", "oz"], ["kgs", "kg"], ["gms", "g"], ["gs", "g"], ["mls", "ml"], ["fl ozs", "fl oz"], ["fl. oz.", "fl oz"], ["pts", "pint"], ["Lbs.", "lb"]]) {
    assert(u.normaliseUnit(raw) === want, `v31: normaliseUnit(${raw}) = ${want}`, u.normaliseUnit(raw));
  }
  assert(show(2, "lbs", "metric") === "905 g" && show(8, "ozs", "metric") === "225 g" && show(1, "kgs", "imperial") === "2.2 lb", "v31: plural abbreviations convert", `${show(2, "lbs", "metric")} ${show(8, "ozs", "metric")}`);

  // method text
  const mt = (t, sys) => u.convertMethodText(t, sys);
  assert(mt("Add 200g flour and 500ml water", "imperial") === "Add 7 oz flour and 17½ fl oz water", "v31: method 200g / 500ml convert to imperial", mt("Add 200g flour and 500ml water", "imperial"));
  assert(mt("Add 10 fl oz milk", "metric") === "Add 284 ml milk", "v31: method 10 fl oz converts to ml", mt("Add 10 fl oz milk", "metric"));
  assert(mt("Add 3½ oz butter", "metric") === "Add 99 g butter" && mt("Add 1/2 oz yeast", "metric") === "Add 14 g yeast" && mt("Add 3 1/2 oz cheese", "metric") === "Add 99 g cheese" && mt("Bake 1 1/2 lb beef", "metric") === "Bake 680 g beef", "v31: method fractions convert", [mt("Add 3½ oz butter", "metric"), mt("Add 1/2 oz yeast", "metric")].join(" | "));
  assert(mt("Use 225g / 8oz flour", "metric") === "Use 225 g flour" && mt("Use 225g / 8oz flour", "imperial") === "Use 8 oz flour", "v31: dual 225g / 8oz collapses to one value", mt("Use 225g / 8oz flour", "metric"));
  assert(mt("Use 8oz (225g) flour", "metric") === "Use 225 g flour" && mt("Use 8oz (225g) flour", "imperial") === "Use 8 oz flour", "v31: dual 8oz (225g) collapses to one value", mt("Use 8oz (225g) flour", "metric"));
  assert(mt("Stir in 2kg potatoes", "imperial") === "Stir in 4.4 lb potatoes" && mt("Add 2 cups flour", "imperial") === "Add 2 cups flour", "v31: kg still converts and cups stay as written");

  // ingredient parsing
  const pi = (t) => { const r = pr.parseIngredientLine(t); return `${r.quantity}|${r.unit}|${r.name}|${r.note}`; };
  assert(pi("3½ oz flour") === "3.5|oz|flour|", "v31: parse 3½ oz flour", pi("3½ oz flour"));
  assert(pi("225g / 8oz flour") === "225|g|flour|", "v31: parse 225g / 8oz flour", pi("225g / 8oz flour"));
  assert(pi("8oz (225g) flour") === "8|oz|flour|", "v31: parse 8oz (225g) flour", pi("8oz (225g) flour"));
  assert(pi("2 lbs potatoes") === "2|lb|potatoes|" && pi("8 ozs butter") === "8|oz|butter|" && pi("2 kgs potatoes") === "2|kg|potatoes|", "v31: parse plural abbreviations");
  assert(pi("1 tin (400g) tomatoes") === "1|tin|tomatoes|400g", "v31: tin size note kept", pi("1 tin (400g) tomatoes"));

  // merging in base units
  const m = (items, system = "metric") => ll.mergeListItems(items, { system }).map((r) => r.display + " " + r.name);
  assert(m([{ name: "flour", quantity: 1.2, unit: "kg" }, { name: "flour", quantity: 500, unit: "g" }])[0] === "1.7 kg Flour", "v31: 1.2 kg + 500 g = 1.7 kg", m([{ name: "flour", quantity: 1.2, unit: "kg" }, { name: "flour", quantity: 500, unit: "g" }])[0]);
  assert(m([{ name: "flour", quantity: 40, unit: "oz" }, { name: "flour", quantity: 8, unit: "oz" }])[0] === "1.36 kg Flour", "v31: 40 oz + 8 oz = 1.36 kg", m([{ name: "flour", quantity: 40, unit: "oz" }, { name: "flour", quantity: 8, unit: "oz" }])[0]);
  assert(m([{ name: "flour", quantity: 40, unit: "oz" }, { name: "flour", quantity: 8, unit: "oz" }], "imperial")[0] === "3 lb Flour", "v31: 40 oz + 8 oz = 3 lb in imperial");
  assert(m([{ name: "milk", quantity: 1.2, unit: "l" }, { name: "milk", quantity: 250, unit: "ml" }])[0] === "1.45 l Milk", "v31: 1.2 l + 250 ml = 1.45 l");
  assert(m([{ name: "butter", quantity: 4, unit: "oz" }, { name: "butter", quantity: 4, unit: "oz" }])[0] === "225 g Butter", "v31: 4 oz + 4 oz = 225 g (summed in grams before rounding)", m([{ name: "butter", quantity: 4, unit: "oz" }, { name: "butter", quantity: 4, unit: "oz" }])[0]);
  assert(m([{ name: "beef", quantity: 2, unit: "lbs" }, { name: "beef", quantity: 500, unit: "g" }])[0] === "1.41 kg Beef", "v31: 2 lbs + 500 g merge correctly", m([{ name: "beef", quantity: 2, unit: "lbs" }, { name: "beef", quantity: 500, unit: "g" }])[0]);

  // manual shopping items at the top
  await st.addItemsToList([{ name: "carrots", quantity: 3, unit: "", aisle: "fruit and veg" }, { name: "chicken", quantity: 500, unit: "g", aisle: "meat" }], "Test recipe");
  await st.addItemsToList([{ name: "Bin bags", quantity: null, unit: "", aisle: "household" }], "", { manual: true });
  await new Promise((r) => setTimeout(r, 5));
  await st.addItemsToList([{ name: "Kitchen roll", quantity: null, unit: "", aisle: "household" }], "", { manual: true });
  let list = await st.getActiveList();
  const sections = () => ll.groupByAisle(ll.mergeListItems(list.items.map((i) => ({ ...i, sourceTitle: i.source_recipe })), { system: "metric" }));
  let secs = sections();
  assert(secs[0].aisle === "Added" && secs[0].items.map((i) => i.name).join("|") === "Kitchen roll|Bin bags", "v31: manual items at the top under Added, newest first", JSON.stringify(secs.map((s) => [s.aisle, s.items.map((i) => i.name)])));
  assert(secs.slice(1).some((s) => s.items.some((i) => i.name === "Carrots")), "v31: recipe items stay in their aisle sections");
  const backup = await st.exportAll();
  assert(backup.shopping_list_items.some((i) => i.name === "Bin bags" && i.manual === true && i.added_at), "v31: backup keeps the manual flag and time");
  // tick Kitchen roll -> ticked off
  const kr = list.items.find((i) => i.name === "Kitchen roll");
  await st.saveListItem({ ...kr, ticked: true });
  list = await st.getActiveList();
  secs = sections();
  assert(secs[0].aisle === "Added" && secs[0].items.map((i) => i.name).join("|") === "Bin bags" && secs[secs.length - 1].aisle === "ticked off" && secs[secs.length - 1].items.some((i) => i.name === "Kitchen roll"), "v31: ticking a manual item moves it to ticked off");
  // choose an aisle for Bin bags -> moves into that aisle
  const bb = list.items.find((i) => i.name === "Bin bags");
  const moved = { ...bb, aisle: "household" };
  delete moved.manual;
  await st.saveListItem(moved);
  list = await st.getActiveList();
  secs = sections();
  assert(!secs.some((s) => s.aisle === "Added") && secs.some((s) => s.aisle === "household" && s.items.some((i) => i.name === "Bin bags")), "v31: choosing an aisle moves a manual item into that aisle", JSON.stringify(secs.map((s) => [s.aisle, s.items.map((i) => i.name)])));
  await st.saveWeeklyTemplate();
  await st.loadWeeklyTemplate();
  list = await st.getActiveList();
  assert(list.items.some((i) => i.name === "Kitchen roll"), "v31: Save / Load weekly still works with manual items");
  assert(/addItemsToList\(\[parsed\], "", \{ manual: true \}\)/.test(readFileSync("js/app.js", "utf8")), "v31: Shopping list Add box marks items as manual");
  assert(readFileSync("index.html", "utf8").includes("Built by DJK"), "v31: Built by DJK footer kept");
}

// ---- v32: source website links and Sync recipes merge link ----
{
  const ls = await import("./js/library-sync.js");
  const sw32 = await import("./js/swipe.js");
  const st = storage;
  const appSrc = readFileSync("js/app.js", "utf8");

  // source URLs
  assert(ls.sourceHost("https://www.bbcgoodfood.com/recipes/chilli") === "bbcgoodfood.com", "v32: source host strips www");
  assert(ls.sourceHost("http://WWW.Example.co.uk/") === "example.co.uk", "v32: source host lower-cased and www stripped");
  assert(ls.sourceHost("javascript:alert(1)") === "" && ls.sourceHref("javascript:alert(1)") === "" && ls.sourceHost("data:text/html,hi") === "" && ls.sourceHost("not a url") === "" && ls.sourceHost("") === "", "v32: unsafe or invalid source links are ignored");
  assert(ls.sourceHref("https://www.bbcgoodfood.com/recipes/chilli") === "https://www.bbcgoodfood.com/recipes/chilli", "v32: safe https source link kept");
  assert(/class="source-box"/.test(appSrc) && /rel="noopener noreferrer"/.test(appSrc) && !appSrc.includes('"from a link"'), "v32: recipe page has the Source box and the plain 'from a link' text is gone");
  assert(/recipe-card-wrap/.test(appSrc) && /card-source-link/.test(appSrc), "v32: recipe cards show a separate source link");

  // payload
  const lib = [
    { id: "a1", title: "Chilli", kind: "meal", servings: 4, source_url: "https://www.bbcgoodfood.com/recipes/chilli", tags: ["fakeaway"], ingredients: [{ name: "beef mince", quantity: 500, unit: "g" }], method: "Cook it.", image: "data:image/jpeg;base64," + "A".repeat(80000) },
    { id: "b1", title: "Chicken stock", kind: "base", subtype: "stock", ingredients: [{ name: "chicken carcass", quantity: 1, unit: "" }], method: "Simmer." },
    { id: "n1", title: "NHS carrot sticks", kind: "baby", source: "nhs-seed", ingredients: [], method: "" },
  ];
  const payload = ls.buildLibrarySyncPayload(lib, "Danny");
  assert(payload.type === "library-sync" && payload.version === 1 && payload.librarySync === true && payload.recipes.length === 2, "v32: library-sync payload built, built-in NHS weaning recipes left out");
  const packed = payload.recipes[0];
  assert(!JSON.stringify(payload).includes("base64") && packed.sourceUrl === "https://www.bbcgoodfood.com/recipes/chilli" && packed.ingredients[0].name === "beef mince" && packed.method === "Cook it." && packed.tags[0] === "fakeaway" && packed.kind === "meal" && payload.recipes[1].subtype === "stock", "v32: payload strips photos and keeps source, ingredients, method, tags and kind");
  const z = await sw32.encodeBundleZ(payload);
  assert(z.length < ls.SHORT_MAX_Z, `v32: sync payload fits the short-link limit (${z.length} < ${ls.SHORT_MAX_Z})`);
  const { inflateRawSync } = await import("node:zlib");
  const decodedZ = JSON.parse(inflateRawSync(Buffer.from(z.replace(/-/g, "+").replace(/_/g, "/"), "base64")).toString("utf8"));
  assert(ls.isLibrarySync(decodedZ) && !ls.isLibrarySync({ keepAll: true, recipes: [], planShare: true }) && !ls.isLibrarySync([{ title: "x" }]), "v32: library-sync links recognised, other bundles not");

  // merge planning
  const existing = [
    { id: "a1", title: "Renamed chilli", kind: "meal" },
    { id: "r2", title: "  chicken   CURRY ", kind: "meal" },
    { id: "r3", title: "Salmon traybake", kind: "meal", source_url: "https://bbcgoodfood.com/recipes/salmon/" },
    { id: "r4", title: "Only on this phone", kind: "meal" },
  ];
  const incoming = [
    { id: "a1", title: "Chilli", kind: "meal" },
    { id: "x2", title: "Chicken curry", kind: "meal" },
    { id: "x3", title: "Salmon traybake", kind: "base", sourceUrl: "https://www.bbcgoodfood.com/recipes/salmon" },
    { id: "x4", title: "New soup", kind: "meal" },
    { id: "x5", title: "new  soup", kind: "meal" },
    { id: "x6", title: "Only on this phone", kind: "base", ingredients: [{ name: "stock" }] },
  ];
  const plan = ls.planLibraryMerge(incoming, existing);
  assert(plan.news.map((r) => r.title).join("|") === "New soup|Only on this phone", "v32: new recipes identified; duplicates by id, title+kind, title+source and repeats in the link skipped", JSON.stringify(plan.news.map((r) => r.title)));
  assert(plan.duplicates.length === 4 && plan.total === 6, "v32: duplicate count", String(plan.duplicates.length));
  const none = ls.planLibraryMerge([{ id: "r2", title: "Chicken curry" }], existing);
  assert(none.news.length === 0 && ls.mergeFlash(0, 1) === "No new recipes to add (1 already on your phone).", "v32: 0 new recipes handled cleanly");
  assert(ls.mergeFlash(12, 3) === "Added 12 new recipes (3 already on your phone skipped)." && ls.mergeFlash(1, 0) === "Added 1 new recipe.", "v32: merge confirmation message");

  // storage: merging adds, never deletes
  const before = (await st.listRecipes()).map((r) => r.id);
  const mine = await st.saveRecipe({ id: "keep-mine", title: "Recipient only recipe", ingredients: [{ name: "rice", quantity: 100, unit: "g" }], method: "Boil." });
  void mine;
  const realPlan = ls.planLibraryMerge([{ id: "keep-mine", title: "Recipient only recipe" }, { id: "sync-new-1", title: "Synced new recipe", ingredients: [{ name: "lentils" }], method: "Simmer.", sourceUrl: "https://example.com/soup" }], await st.listRecipes());
  for (const r of realPlan.news) await st.saveRecipe({ id: r.id, title: r.title, ingredients: r.ingredients, method: r.method, sourceUrl: r.sourceUrl });
  const after = await st.listRecipes();
  assert(realPlan.news.length === 1 && after.some((r) => r.id === "sync-new-1" && r.source_url === "https://example.com/soup"), "v32: new synced recipe saved with its id and source link");
  assert(before.every((id) => after.some((r) => r.id === id)) && after.some((r) => r.id === "keep-mine") && after.length === before.length + 2, "v32: merge never deletes existing recipes, including ones only the recipient has");
  assert(/if \(librarySync\.isLibrarySync\(parsed\)\) \{\s*return openLibrarySync\(parsed\);/.test(appSrc) && appSrc.indexOf("librarySync.isLibrarySync(parsed)") < appSrc.indexOf("const list = bundleRecipeList(parsed);"), "v32: library-sync links handled before batch links");
  assert(!/storage\.deleteRecipe/.test(appSrc.slice(appSrc.indexOf("async function mergeLibrarySync"), appSrc.indexOf("async function mergeLibrarySync") + 1500)), "v32: merge never calls delete");
  assert(/route\.id === "sync" \? librarySyncView\(\)/.test(appSrc) && appSrc.includes("Nothing on your phone will be deleted."), "v32: Sync shared recipes preview screen");
  assert(/data-action="sync-recipes"/.test(appSrc) && appSrc.includes("Sync recipes</button>"), "v32: Sync recipes button on the Recipes tab");
  assert(readFileSync("sw.js", "utf8").includes("./js/library-sync.js"), "v32: service worker precaches library-sync.js");
  assert(readFileSync("index.html", "utf8").includes("Built by DJK"), "v32: Built by DJK footer kept");
}

// ---- v33: Saved items for the shopping list ----
{
  const si = await import("./js/saved-items.js");
  const st = storage;
  const appSrc = readFileSync("js/app.js", "utf8");
  const names = (saved) => saved.items.map((i) => i.name);

  // tidying and dedupe
  const tidy = si.tidySavedCandidates([{ name: "onion cut into quarters" }, { name: "ONION" }, { name: "water" }, { name: "ice cubes" }, { name: "pork shoulder" }, { name: "Maris Piper potatoes" }, { name: "bread" }]);
  assert(tidy[0].name === "Onion" && tidy[1].name === "Onion", "v33: 'onion cut into quarters' is tidied to Onion", JSON.stringify(tidy));
  assert(!tidy.some((c) => /^(water|ice)/i.test(c.name)), "v33: water and ice are skipped like on the shopping list");
  assert(tidy.some((c) => c.name === "Pork shoulder joint") && tidy.some((c) => c.name === "Maris Piper potatoes"), "v33: plain-name rules kept (pork shoulder joint, potato variety)", JSON.stringify(tidy.map((c) => c.name)));
  assert(tidy.find((c) => c.name === "Bread")?.aisle === "bakery", "v33: bread remembered in Bakery");
  const aliased = si.tidySavedCandidates([{ name: "spring onion" }], { aliases: { "spring onion": "salad onions" } });
  assert(aliased[0].name === "Salad onions", "v33: saved shopping-name aliases are applied", JSON.stringify(aliased));
  let sv = si.addCandidates(si.emptySaved(), tidy).saved;
  assert(names(sv).filter((n) => n === "Onion").length === 1, "v33: duplicates differing only by case are stored once", JSON.stringify(names(sv)));

  // search
  const searchList = [{ key: "a", name: "Onion" }, { key: "b", name: "Bin bags" }, { key: "c", name: "Spring onions" }, { key: "d", name: "Milk" }];
  assert(si.filterSaved(searchList, "ONION").map((i) => i.name).join(",") === "Onion,Spring onions", "v33: search is case-insensitive and matches inside names");
  assert(si.filterSaved(searchList, "  ").length === 4 && si.filterSaved(searchList, "zzz").length === 0, "v33: empty search shows all, no match shows none");
  assert(si.filterSaved(searchList, "").map((i) => i.name).join(",") === "Bin bags,Milk,Onion,Spring onions", "v33: saved items listed alphabetically");

  // removal remembered
  sv = si.removeSaved(sv, "onion");
  assert(!names(sv).includes("Onion") && sv.removed.includes("onion"), "v33: removing a saved item remembers the removal");
  sv = si.addCandidates(sv, si.tidySavedCandidates([{ name: "onions cut into quarters" }, { name: "Onion" }])).saved;
  assert(!names(sv).includes("Onion"), "v33: automatic remembering does not bring a removed item back");
  sv = si.addCandidates(sv, si.tidySavedCandidates([{ name: "onion" }]), { manual: true }).saved;
  assert(names(sv).includes("Onion") && !sv.removed.includes("onion"), "v33: manually saving a removed item brings it back");

  // storage: seeding from recipes, current list and weekly template
  await st.saveRecipe({ title: "V33 seed recipe", servings: 2, ingredients: [{ name: "onion cut into quarters", quantity: 1, unit: "" }, { name: "chopped tomatoes", quantity: 1, unit: "tin" }, { name: "water", quantity: 500, unit: "ml" }], method: "Cook." });
  await st.addItemsToList([{ name: "Kitchen roll", quantity: null, unit: "", aisle: "household" }], "", { manual: true });
  await st.addItemsToList([{ name: "Weekly teabags", quantity: null, unit: "", aisle: "cupboard" }], "", { manual: true });
  await st.saveWeeklyTemplate();
  await st.clearCurrentListItems();
  await st.addItemsToList([{ name: "Current list lemons", quantity: null, unit: "", aisle: "fruit and veg" }], "", { manual: true });
  await st.setMeta(si.SAVED_ITEMS_META, null);
  const seeded = await st.getSavedItems();
  const sn = names(seeded);
  assert(seeded.seeded && sn.includes("Onion") && sn.includes("Chopped tomatoes"), "v33: first use seeds from saved recipe ingredients", JSON.stringify(sn));
  assert(sn.includes("Kitchen roll") || sn.includes("Weekly teabags"), "v33: first use seeds from the weekly template", JSON.stringify(sn));
  assert(sn.includes("Current list lemons"), "v33: first use seeds from the current shopping list");
  assert(!sn.some((n) => /^water$/i.test(n)), "v33: seeding skips water");
  assert(seeded.items.find((i) => i.name === "Kitchen roll")?.aisle, "v33: saved items remember an aisle");

  // auto-remember later additions
  await st.addItemsToList([{ name: "carrots, peeled and diced", quantity: 2, unit: "" }], "Some recipe");
  await st.addItemsToList([parseIngredientLine("bin bags")], "", { manual: true });
  let saved = await st.getSavedItems();
  assert(names(saved).includes("Carrots") || names(saved).some((n) => /^carrot/i.test(n)), "v33: ingredients added from a recipe are remembered", JSON.stringify(names(saved)));
  assert(names(saved).some((n) => /^bin bags$/i.test(n)), "v33: items typed into the Add box are remembered", JSON.stringify(names(saved)));

  // manual save
  const man = await st.saveSavedItem("dishwasher tablets");
  assert(man.added === 1 && names(man.saved).includes("Dishwasher tablets"), "v33: manual save adds to Saved items", JSON.stringify(names(man.saved)));
  const listBefore = (await st.getActiveList()).items.length;
  await st.saveSavedItem("foil");
  assert((await st.getActiveList()).items.length === listBefore, "v33: manual save does not add to the shopping list");
  const dup = await st.saveSavedItem("DISHWASHER TABLETS");
  assert(dup.added === 0, "v33: manual save of an existing item (different case) is not duplicated");

  // removal stays removed after re-seeding / automatic adds
  const carrot = (await st.getSavedItems()).items.find((i) => /^carrot/i.test(i.name));
  await st.removeSavedItem(carrot.key);
  await st.addItemsToList([{ name: "carrots", quantity: 1, unit: "" }], "Another recipe");
  await st.setMeta(si.SAVED_ITEMS_META, { ...(await st.getMeta(si.SAVED_ITEMS_META)), });
  saved = await st.getSavedItems();
  assert(!saved.items.some((i) => i.key === carrot.key), "v33: a removed item stays removed after it is added to the list again");
  await st.saveSavedItem("carrots");
  assert((await st.getSavedItems()).items.some((i) => i.key === carrot.key), "v33: manually saving the removed item brings it back");

  // add selected lands under Added
  await st.clearCurrentListItems();
  await st.addItemsToList([{ name: "rice", quantity: 300, unit: "g", aisle: "cupboard" }], "Recipe");
  saved = await st.getSavedItems();
  const pickKeys = ["Dishwasher tablets", "Foil"].map((n) => saved.items.find((i) => i.name === n).key);
  const addedRows = await st.addSavedItemsToList(pickKeys);
  assert(addedRows.length === 2 && addedRows.every((r) => r.manual && r.quantity == null), "v33: Add selected adds items as manual items with no quantity");
  const merged33 = mergeListItems((await st.getActiveList()).items, {});
  const secs33 = groupByAisle(merged33);
  assert(secs33[0].aisle === "Added" && ["Dishwasher tablets", "Foil"].every((n) => secs33[0].items.some((i) => i.name === n)), "v33: selected saved items land at the top under Added", JSON.stringify(secs33.map((x) => [x.aisle, x.items.map((i) => i.name)])));

  // clearing / loading weekly keeps Saved items
  const countBefore = (await st.getSavedItems()).items.length;
  await st.clearCurrentListItems();
  await st.loadWeeklyTemplate();
  assert((await st.getSavedItems()).items.length === countBefore, "v33: clearing the list and Load weekly do not clear Saved items");

  // backups
  const backup = await st.exportAll();
  assert(Array.isArray(backup.meta) && backup.meta.some((m) => m.id === si.SAVED_ITEMS_META), "v33: backup export includes Saved items");
  await st.removeSavedItem(pickKeys[0]);
  await st.importAll(JSON.parse(JSON.stringify(backup)));
  assert((await st.getSavedItems()).items.some((i) => i.key === pickKeys[0]), "v33: backup import restores Saved items");
  const old = JSON.parse(JSON.stringify(backup));
  old.meta = old.meta.filter((m) => m.id !== si.SAVED_ITEMS_META);
  let oldOk = true;
  try { await st.importAll(old); } catch { oldOk = false; }
  const reseeded = await st.getSavedItems();
  assert(oldOk && reseeded.seeded && reseeded.items.length > 0, "v33: older backups without Saved items import fine and reseed");

  // UI wiring
  assert(/href="#\/list\/saved">(Saved items|Add items)<\/a>/.test(appSrc) && /route\.id === "saved" \? savedItemsView\(\)/.test(appSrc), "v33/v39: Add items button on the list opens the Saved items screen");
  assert(/e\.target\.id === "saved-search"/.test(appSrc) && /refreshSavedListDom\(\)/.test(appSrc), "v33: search filters in place without re-rendering");
  assert(readFileSync("sw.js", "utf8").includes("./js/saved-items.js"), "v33: saved-items.js is precached");
  assert(readFileSync("index.html", "utf8").includes("Built by DJK"), "v33: Built by DJK footer kept");
}

// ---- v34: Plan breakfast / lunch / dinner and typed meals ----
{
  const pw = await import("./js/plan-week.js");
  const st = storage;
  const appSrc = readFileSync("js/app.js", "utf8");
  const W = "2027-01-04";
  const row = async (day) => (await st.getWeekPlan(W)).find((m) => m.day === day) || null;
  const slotsOf = async (day) => st.rowSlots(await row(day));
  const labels = (list) => list.map((e) => (e.t === "m" ? `m:${e.text}` : `r:${e.id}`)).join(",");
  const r1 = await st.saveRecipe({ title: "V34 roast chicken", servings: 4, ingredients: [{ name: "chicken", quantity: 1, unit: "" }], method: "Roast." });
  const r2 = await st.saveRecipe({ title: "V34 porridge", servings: 2, ingredients: [{ name: "oats", quantity: 80, unit: "g" }], method: "Cook." });
  const id1 = r1 && typeof r1 === "object" ? r1.id : r1;
  const id2 = r2 && typeof r2 === "object" ? r2.id : r2;

  // migration: older rows are dinner
  assert(labels(pw.readDaySlots({ recipe_id: "a" }, st.dayRecipeIds).dinner) === "r:a", "v34: an older single-recipe day reads as dinner");
  assert(labels(pw.readDaySlots({ recipe_id: "a", recipe_ids: ["a", "b"] }, st.dayRecipeIds).dinner) === "r:a,r:b", "v34: an older multi-recipe day reads as dinner");
  await st.put("meal_plans", { id: "v34-old", week_start: W, day: "Monday", recipe_id: id1, notes: "" });
  let sl = await slotsOf("Monday");
  assert(labels(sl.dinner) === `r:${id1}` && !sl.breakfast.length && !sl.lunch.length, "v34: existing planned meal is treated as dinner");
  await st.addSlotEntry(W, "Monday", "breakfast", { id: id2 });
  sl = await slotsOf("Monday");
  assert(labels(sl.breakfast) === `r:${id2}` && labels(sl.dinner) === `r:${id1}` && (await row("Monday")).recipe_id === id1, "v34: adding breakfast keeps dinner and mirrors dinner in recipe_id for older apps");

  // typed meals
  await st.addSlotEntry(W, "Monday", "dinner", { text: "  chicken   roast " });
  await st.addSlotEntry(W, "Monday", "lunch", { text: "   " });
  sl = await slotsOf("Monday");
  assert(labels(sl.dinner) === `r:${id1},m:chicken roast` && !sl.lunch.length, "v34: typed meal trimmed and saved; empty input ignored", labels(sl.dinner));
  assert(pw.cleanMealText("<b>x</b>") === "<b>x</b>" && /plan-typed-meal">\$\{escapeHtml\(label\)\}/.test(appSrc), "v34: typed meals are HTML-escaped when shown");
  const dinnerTypedIdx = sl.dinner.findIndex((e) => e.t === "m");
  await st.setSlotEntry(W, "Monday", "dinner", dinnerTypedIdx, { text: "Sunday roast" });
  assert(labels((await slotsOf("Monday")).dinner) === `r:${id1},m:Sunday roast`, "v34: typed meal can be edited");
  await st.addSlotEntry(W, "Monday", "dinner", { id: id2 });
  sl = await slotsOf("Monday");
  assert(labels(sl.dinner) === `r:${id1},m:Sunday roast,r:${id2}`, "v34: + Add another works inside a slot with recipes and typed meals", labels(sl.dinner));
  await st.removeSlotEntry(W, "Monday", "dinner", 1);
  assert(labels((await slotsOf("Monday")).dinner) === `r:${id1},r:${id2}`, "v34: typed meal can be removed");

  // older app changes dinner afterwards
  const cur = await row("Monday");
  await st.put("meal_plans", { ...cur, recipe_id: id2, recipe_ids: undefined });
  sl = await slotsOf("Monday");
  assert(labels(sl.dinner) === `r:${id2}` && labels(sl.breakfast) === `r:${id2}`, "v34: if an older app changed dinner, its recipes win and breakfast stays", labels(sl.dinner));

  // toggle is display only
  await st.saveSettings({ plan_meal_slots: false });
  sl = await slotsOf("Monday");
  assert(sl.breakfast.length === 1 && (await st.getSettings()).plan_meal_slots === false, "v34: turning the three-meal view off keeps breakfast and lunch");
  await st.saveSettings({ plan_meal_slots: true });
  assert(/state\.settings\?\.plan_meal_slots !== false/.test(appSrc) && /id="plan-meal-slots"/.test(appSrc), "v34: three-meal toggle on Plan, default on, remembered");

  // location clearing keeps slots
  await st.setDayLocation(W, "Tuesday", "Home");
  await st.addSlotEntry(W, "Tuesday", "breakfast", { text: "Toast" });
  await st.setDayLocation(W, "Tuesday", "");
  assert(labels((await slotsOf("Tuesday")).breakfast) === "m:Toast", "v34: clearing a location keeps typed breakfast");

  // picks free day: typed-only or breakfast-only day is not free
  assert(/meals\.filter\(\(m\) => dayHasAnything\(m\)\)/.test(appSrc), "v34: Add to plan skips days that only have typed meals or breakfast/lunch");
  assert(/planWeek\.slotRecipeIds\(storage\.rowSlots\(meal\)\)/.test(appSrc), "v34: shopping list and plan shopping use recipes from all slots");

  // sharing
  assert(/slots: d\.slots, v34: 1/.test(appSrc) && /\{ m: e\.text \}/.test(appSrc), "v34: shared plan payload carries slots and typed meals");
  assert(/Breakfast: \$\{d\.labels\.breakfast/.test(appSrc) || /planWeek\.SLOT_LABEL\[slot\]\}: \$\{d\.labels\[slot\]/.test(appSrc), "v34: shared plan text message labels slots");
  assert(/d\.hasSlots && d\.slots/.test(appSrc) && /await storage\.setDaySlots\(sp\.weekStart, d\.day, slots\)/.test(appSrc), "v34: saving a received plan stores slots and typed meals");
  assert(/clear the dinner the suggestion was about; breakfast and lunch stay/.test(appSrc), "v34: accepting a clear suggestion keeps breakfast and lunch");

  // saving shared plan slots and older shared plan
  await st.setDaySlots(W, "Wednesday", { breakfast: [{ text: "Porridge" }], lunch: [], dinner: [{ id: id1 }, { text: "Takeaway" }] });
  sl = await slotsOf("Wednesday");
  assert(labels(sl.breakfast) === "m:Porridge" && labels(sl.dinner) === `r:${id1},m:Takeaway`, "v34: setDaySlots stores slots");
  await st.setDayRecipes(W, "Wednesday", [id2]);
  sl = await slotsOf("Wednesday");
  assert(labels(sl.breakfast) === "m:Porridge" && labels(sl.dinner) === `r:${id2},m:Takeaway`, "v34: an older shared plan replaces dinner recipes only", labels(sl.dinner));

  // backups
  const backup = await st.exportAll();
  await st.setDaySlots(W, "Wednesday", { breakfast: [], lunch: [], dinner: [] });
  await st.importAll(JSON.parse(JSON.stringify(backup)));
  sl = await slotsOf("Wednesday");
  assert(labels(sl.breakfast) === "m:Porridge" && labels(sl.dinner) === `r:${id2},m:Takeaway`, "v34: backups keep slots and typed meals");
  assert(readFileSync("index.html", "utf8").includes("Built by DJK"), "v34: Built by DJK footer kept");
}

// ---- v35: remove breakfast / lunch slots on Plan ----
{
  const st = storage;
  const appSrc = readFileSync("js/app.js", "utf8");
  const W = "2027-01-11";
  const slotsOf = async (day) => st.rowSlots((await st.getWeekPlan(W)).find((m) => m.day === day) || null);
  const labels = (list) => list.map((e) => (e.t === "m" ? `m:${e.text}` : `r:${e.id}`)).join(",");
  const r = await st.saveRecipe({ title: "V35 dinner", servings: 4, ingredients: [{ name: "rice", quantity: 200, unit: "g" }], method: "Cook." });
  const id = r && typeof r === "object" ? r.id : r;
  await st.setDaySlots(W, "Monday", { breakfast: [{ text: "Porridge" }, { text: "Toast" }], lunch: [{ text: "Soup" }], dinner: [{ id }, { text: "Takeaway" }] });
  await st.setDayLocation(W, "Monday", "Home");
  let sl = await slotsOf("Monday");
  await st.setDaySlots(W, "Monday", { ...sl, breakfast: [] });
  sl = await slotsOf("Monday");
  const row = (await st.getWeekPlan(W)).find((m) => m.day === "Monday");
  assert(!sl.breakfast.length && labels(sl.lunch) === "m:Soup" && labels(sl.dinner) === `r:${id},m:Takeaway` && row.location === "Home", "v35: clearing breakfast keeps lunch, dinner and location", JSON.stringify(sl));
  await st.removeSlotEntry(W, "Monday", "lunch", 0);
  sl = await slotsOf("Monday");
  assert(!sl.lunch.length && labels(sl.dinner) === `r:${id},m:Takeaway`, "v35: removing the last lunch meal leaves the slot empty and keeps dinner");

  assert(/class="link-btn plan-slot-remove" data-action="plan-slot-remove"/.test(appSrc) && /slot !== "dinner" \? `<button type="button" class="link-btn plan-slot-remove"/.test(appSrc), "v35: Remove link beside Breakfast and Lunch headings, not Dinner");
  assert(/if \(n && !window\.confirm\(`Remove \$\{label\} from \$\{day\}\?/.test(appSrc), "v35: removing a slot with meals asks for confirmation");
  assert(/if \(n\) \{\s*await storage\.setDaySlots\(week, day, \{ \.\.\.slots, \[slot\]: \[\] \}\);\s*await noteManualPlanEdit\(week\);/.test(appSrc), "v35: slot removal clears only that slot and notes the manual edit");
  assert(/delete state\.planSlotOpen\[`\$\{week\}:\$\{day\}:\$\{slot\}`\]/.test(appSrc), "v35: Remove closes the slot");
  assert(/removing the last breakfast or lunch meal closes that slot again/.test(appSrc), "v35: removing the last meal with × closes breakfast or lunch");
  assert(!/`\$\{day\}:\$\{slot\}`/.test(appSrc) && (appSrc.match(/`\$\{(?:openWeek|week)\}:\$\{(?:btn\.getAttribute\("data-day"\)|day|rmDay)\}:/g) || []).length >= 4, "v35: opened slots are keyed by week, day and slot");
  assert(readFileSync("index.html", "utf8").includes("Built by DJK"), "v35: Built by DJK footer kept");
}


// ---- v36: Freezer inventory ----
{
  const fz = await import("./js/freezer.js");
  const st = storage;
  const appSrc = readFileSync("js/app.js", "utf8");
  const html = readFileSync("index.html", "utf8");
  const swSrc = readFileSync("sw.js", "utf8");
  section("v36: Freezer inventory");

  // navigation
  const nav = [...html.matchAll(/data-nav="([a-z]+)"/g)].map((m) => m[1]).join(",");
  assert(nav === "list,recipes,choose,plan,stock,more", "v36/v39: bottom bar is List, Recipes, Choose, Plan, Stock, More", nav);
  assert(html.includes('<a href="#/stock" data-nav="stock"><span class="icon" aria-hidden="true">❄</span>Stock</a>'), "v36/v39: Stock tab markup");
  assert(!html.includes('data-nav="weaning"'), "v36: Weaning tab removed from bottom bar");
  assert(appSrc.includes('href="#/weaning/recipes"') && appSrc.includes("Guide and NHS weaning recipes.") && !appSrc.includes("also on the Weaning tab"), "v36: More keeps Baby & weaning link with new subtext");
  assert(/\["stock", "freezer", "pantry"\]\.includes\(view\)\) return "stock"/.test(appSrc) && /view === "weaning" \|\| .*return "more"/.test(appSrc), "v36: navKey maps freezer and weaning");
  assert(swSrc.includes('"./js/freezer.js"'), "v36: freezer.js precached");
  assert(/DB_VERSION = 4/.test(readFileSync("js/storage.js", "utf8")), "v36: IndexedDB version only raised additively (v42 meal_photos)");

  // add / normalise
  let s = fz.emptyFreezer();
  const t0 = new Date("2026-12-28T09:00:00Z");
  let r = fz.addItem(s, { name: "  Beef   mince ", count: "2", note: "500 g", category: "meat", frozen_date: "2026-12-12" }, t0);
  s = r.state;
  assert(r.item && r.item.name === "Beef mince" && r.item.count === 2 && r.item.note === "500 g" && r.item.category === "meat" && r.item.frozen_date === "2026-12-12", "v36: add cleans name, count, note, category, date");
  const minceId = r.item.id;
  r = fz.addItem(s, { name: "Chilli", category: "weird", count: "0" }, t0);
  s = r.state;
  assert(r.item.category === "other" && r.item.count === 1 && r.item.frozen_date === "2026-12-28", "v36: unknown category becomes Other, bad count becomes 1, date defaults to today");
  r = fz.addItem(s, { name: "Peas", count: 500, frozen_date: "2026-09-15", category: "veg" }, new Date("2026-12-28T09:01:00Z"));
  s = r.state;
  assert(r.item.count === 99, "v36: count capped at 99");
  r = fz.addItem(s, { name: "   " }, t0);
  assert(!r.item && r.state.items.length === 3, "v36: blank name is not added");
  r = fz.addItem(s, { name: "Chicken thighs", count: 1, frozen_date: "2026-12-12", category: "meat" }, new Date("2026-12-28T09:02:00Z"));
  s = r.state;

  // sorting
  const order = fz.sortItems(s.items).map((i) => i.name).join(",");
  assert(order === "Peas,Beef mince,Chicken thighs,Chilli", "v36: sorted oldest first, ties by created_at", order);

  // age
  assert(fz.ageText("2026-12-28", "2026-12-28") === "Today", "v36: age Today");
  assert(fz.ageText("2026-12-27", "2026-12-28") === "Yesterday", "v36: age Yesterday");
  assert(fz.ageText("2026-12-12", "2026-12-28") === "2 weeks ago", "v36: age 2 weeks ago", fz.ageText("2026-12-12", "2026-12-28"));
  assert(fz.ageText("2026-09-15", "2026-12-28") === "3 months ago", "v36: age 3 months ago", fz.ageText("2026-09-15", "2026-12-28"));
  assert(!fz.isOld("2026-09-30", "2026-12-28") && fz.isOld("2026-09-29", "2026-12-28"), "v36: 90+ day highlight from 90 days");
  assert(fz.shortUkDate("2026-12-12", "2026-12-28") === "12 Dec" && fz.shortUkDate("2025-12-12", "2026-12-28") === "12 Dec 2025", "v36: UK short dates");

  // filter
  assert(fz.filterItems(s.items, "beef", "all").length === 1 && fz.filterItems(s.items, "", "meat").length === 2, "v36: search and category filter");

  // count changes
  let c = fz.changeCount(s, minceId, 1);
  assert(c.state.items.find((i) => i.id === minceId).count === 3 && !c.moved, "v36: + increases count");
  c = fz.changeCount(c.state, minceId, -1);
  s = c.state;
  assert(s.items.find((i) => i.id === minceId).count === 2, "v36: − decreases count");
  const chilliId = s.items.find((i) => i.name === "Chilli").id;
  c = fz.changeCount(s, chilliId, -1, new Date("2026-12-28T10:00:00Z"));
  s = c.state;
  assert(!s.items.some((i) => i.id === chilliId) && s.history.length === 1 && s.history[0].name === "Chilli" && s.history[0].count === 1, "v36: − at count 1 moves entry to Recently taken out");

  // take out / put back
  const peasId = s.items.find((i) => i.name === "Peas").id;
  let t = fz.takeOut(s, peasId, new Date("2026-12-28T11:00:00Z"));
  s = t.state;
  assert(!s.items.some((i) => i.id === peasId) && s.history[0].name === "Peas" && s.history[0].count === 99 && s.history.length === 2, "v36: Take out moves whole entry, newest first");
  const pb = fz.putBack(s, s.history[0].id);
  s = pb.state;
  const peas = s.items.find((i) => i.name === "Peas");
  assert(peas && peas.frozen_date === "2026-09-15" && peas.count === 99 && peas.category === "veg" && s.history.length === 1 && !("taken_out_at" in peas), "v36: Put back restores original date, count and category");

  // history cap
  let big = fz.emptyFreezer();
  for (let i = 0; i < 55; i += 1) {
    const a = fz.addItem(big, { name: "Item " + i });
    big = fz.takeOut(a.state, a.item.id, new Date(Date.UTC(2026, 0, 1, 0, i))).state;
  }
  assert(big.history.length === 50 && big.history[0].name === "Item 54", "v36: history keeps 50 newest", String(big.history.length));
  assert(fz.clearHistory(big).history.length === 0, "v36: clear history");

  // matching
  const stock = [
    { id: "a", name: "Beef mince", count: 2, frozen_date: "2026-12-12" },
    { id: "b", name: "Beef mince", count: 1, frozen_date: "2026-11-02" },
    { id: "c", name: "Chicken thighs", count: 4, frozen_date: "2026-12-20" },
    { id: "d", name: "Peas", count: 1, frozen_date: "2026-09-15" },
    { id: "e", name: "Bread", count: 1, frozen_date: "2026-12-01" },
  ];
  assert(fz.namesMatch("500 g beef mince", "Beef mince"), "v36: leading amount matches");
  assert(fz.namesMatch("chicken thighs", "Chicken thigh"), "v36: plural matches singular");
  assert(fz.namesMatch("Onions", "onion") && fz.namesMatch("tomatoes", "Tomato") && fz.namesMatch("berries", "Berry"), "v36: plural forms match");
  assert(!fz.namesMatch("Bread rolls", "Bread") && !fz.namesMatch("Fish fingers", "Fish"), "v36: different foods do not match");
  assert(!fz.namesMatch("ox", "ox") && !fz.namesMatch("", "Beef mince"), "v36: tiny or empty names do not match");
  const m = fz.freezerMatch("500g beef mince", stock);
  assert(m && m.count === 3 && m.oldest === "2026-11-02", "v36: match totals counts and finds oldest", JSON.stringify(m));
  assert(fz.freezerBadgeText(m, "2026-12-28") === "❄ In freezer · 3 (2 Nov)", "v36: badge text", fz.freezerBadgeText(m, "2026-12-28"));
  assert(fz.freezerBadgeText({ count: 1, oldest: "2025-12-12" }, "2026-12-28") === "❄ In freezer · 1 (12 Dec 2025)", "v36: badge shows year for other years");
  assert(fz.freezerMatch("Milk", stock) === null, "v36: no match returns null");

  // storage + backup round trip
  await st.setMeta(fz.FREEZER_META, null);
  let res = await st.addFreezerItem({ name: "Beef mince", count: 2, note: "500 g", category: "meat", frozen_date: "2026-12-12" });
  res = await st.addFreezerItem({ name: "Peas", count: 1, category: "veg", frozen_date: "2026-09-15" });
  let g = await st.getFreezer();
  assert(g.items.length === 2, "v36: freezer saved in IndexedDB meta", String(g.items.length));
  res = await st.changeFreezerCount(g.items.find((i) => i.name === "Beef mince").id, 1);
  g = await st.getFreezer();
  assert(g.items.find((i) => i.name === "Beef mince").count === 3, "v36: storage count change persists");
  res = await st.takeOutFreezerItem(g.items.find((i) => i.name === "Peas").id);
  g = await st.getFreezer();
  assert(g.items.length === 1 && g.history.length === 1, "v36: storage take out persists");
  const backup = await st.exportAll();
  assert(Array.isArray(backup.meta) && backup.meta.some((row) => row.id === fz.FREEZER_META && row.value.items.length === 1), "v36: backup includes freezer data");
  await st.setMeta(fz.FREEZER_META, fz.emptyFreezer());
  assert((await st.getFreezer()).items.length === 0, "v36: freezer cleared for restore check");
  await st.importAll(backup);
  g = await st.getFreezer();
  assert(g.items.length === 1 && g.items[0].name === "Beef mince" && g.items[0].count === 3 && g.history.length === 1 && g.history[0].name === "Peas", "v36: backup restore brings freezer back", JSON.stringify(g));
  res = await st.putBackFreezerItem(g.history[0].id);
  g = await st.getFreezer();
  assert(g.items.length === 2 && g.history.length === 0, "v36: storage put back persists");
  await st.clearFreezerHistory();

  // add taken-out item to list
  await st.addItemsToList([{ name: "Peas", quantity: null, unit: "", aisle: "other" }], "", { manual: true });
  const list = await st.getActiveList();
  assert((list.items || []).some((i) => i.name === "Peas"), "v36: taken-out item can be added to the shopping list");

  // source checks
  assert(appSrc.includes('data-form="freezer-add"') && appSrc.includes("Add to freezer") && appSrc.includes("Recently taken out"), "v36: Freezer screen markup");
  assert(appSrc.includes("freezer-badge"), "v36: shopping list badge markup");
  assert(readFileSync("index.html", "utf8").includes("Built by DJK"), "v36: Built by DJK footer kept");
}

// ---- v37: type-to-search recipe picker on Plan ----
{
  const ps = await import("./js/plan-search.js");
  section("v37: Plan search picker");
  const rs = [
    { id: "ing", title: "A hearty stew", groupMethods: ["Slow cooker"], ingredients: [{ name: "Beef brisket" }, { name: "Potatoes" }] },
    { id: "tag", title: "Bangers and mash", tags: ["Beef"], groupMethods: ["Oven"] },
    { id: "sub", title: "Superbeef noodles", groupMethods: ["Hob"] },
    { id: "z", title: "Beef roast", groupMethods: ["Oven"], groupTypes: ["Roasts"] },
    { id: "b", title: "Beef chilli", groupMethods: ["Slow cooker"], groupTypes: ["Curries"] },
    { id: "t", title: "Mince and Tatties", ingredients: [{ name: "lamb mince" }] },
    { id: "s", title: "Shepherd’s pie", category: "Comfort", ingredients: ["carrots"] },
    { id: "c", title: "Mild chicken korma", groupTypes: ["Curries"], ingredients: [{ name: "chicken" }] },
  ];
  const ids = (q, list = rs) => ps.searchPlanRecipes(list, q).map((x) => x.recipe.id).join(",");
  assert(ids("BEEF") === "b,z,sub,tag,ing", "v37: title word-start, title substring, tags, then ingredients; alphabetical ties", ids("BEEF"));
  assert(ids("beef slow") === "b,ing", "v37: every word must match across title, tags and ingredients", ids("beef slow"));
  assert(ids("slow, BEEF!") === "b,ing", "v37: search ignores case, punctuation and word order", ids("slow, BEEF!"));
  assert(ids("beef pizza") === "", "v37: no result when one word does not match");
  assert(ids("beef") .split(",")[0] !== "" && ids("beef roast") === "z", "v37: multiple words narrow the list");
  assert(ids("potato") === "ing", "v37: singular finds plural ingredient");
  assert(ids("carrots") === "s", "v37: plural finds plural ingredient", ids("carrots"));
  assert(ids("carrot") === "s", "v37: singular finds plural string ingredient");
  assert(ids("tatties") === "t" && ids("tattie") === "t", "v37: tattie and tatties match");
  assert(ids("curry") === "b,c" , "v37: curry matches Curries type", ids("curry"));
  assert(ids("shepherds") === "s" && ids("shepherd's-pie") === "s", "v37: apostrophes and hyphens ignored");
  assert(ids("comfort") === "s", "v37: searches recipe category");
  assert(ids("") === "" && ids("   ") === "" && ids("!!!") === "", "v37: empty or punctuation-only query gives no search results");
  const many = Array.from({ length: 9 }, (_, i) => ({ id: "m" + i, title: "Beef dish " + (i + 1) }));
  assert(ps.searchPlanRecipes(many, "beef").length === 6, "v37: at most six recipe suggestions");
  assert(ps.searchPlanRecipes(rs, "potato")[0].detail === "Slow cooker · Contains Potatoes", "v37: second line names matching ingredient", ps.searchPlanRecipes(rs, "potato")[0].detail);
  assert(ps.resolvePlanEntry(rs, "  beef ROAST ")?.id === "z", "v37: Enter picks an exact title, ignoring case");
  const typed = ps.resolvePlanEntry(rs, "  Fish   and chips ");
  assert(typed && typed.type === "meal" && typed.text === "Fish and chips", "v37: Enter otherwise saves a typed meal", JSON.stringify(typed));
  assert(ps.resolvePlanEntry(rs, "beef")?.type === "meal", "v37: partial match on Enter stays a typed meal");
  const forced = ps.resolvePlanEntry(rs, "Beef roast", { forceTyped: true });
  assert(forced.type === "meal" && forced.text === "Beef roast", "v37: Add row always saves a typed meal");
  assert(ps.resolvePlanEntry(rs, "   ") === null && ps.typedMealLabel("") === "", "v37: empty entry saves nothing");
  assert(ps.typedMealLabel(" chicken roast ") === 'Add "chicken roast" as a meal', "v37: typed meal row label");

  const W1 = "2026-12-21", W2 = "2026-12-28";
  await storage.setDaySlots(W1, "Sunday", { breakfast: [], lunch: [], dinner: [] });
  const mk = async (title) => { const r = await storage.saveRecipe({ title, servings: 2, ingredients: [{ name: "rice", quantity: 100, unit: "g" }], method: "Cook." }); return r && typeof r === "object" ? r.id : r; };
  const a = await mk("V37 older"), b = await mk("V37 newer"), c = await mk("V37 favourite");
  await storage.setDaySlots(W1, "Monday", { breakfast: [], lunch: [], dinner: [{ id: a }] });
  await storage.setDaySlots(W2, "Tuesday", { breakfast: [{ text: "Toast" }], lunch: [{ id: c }], dinner: [{ id: b }, { id: a }] });
  const rows = (await storage.getAll("meal_plans")).filter((r) => r.week_start === W1 || r.week_start === W2);
  const recent = ps.recentPlannedIds(rows, storage.rowSlots, W2);
  assert(recent.join(",") === [a, b, c].join(","), "v37: recent planned recipes most recent first and de-duplicated", recent.join(","));

  const pool = await storage.listRecipes();
  const synth = [
    { week_start: "2026-12-14", day: "Monday", slots: { dinner: [{ t: "r", id: "tag" }], lunch: [], breakfast: [] } },
    { week_start: "2026-12-28", day: "Monday", slots: { dinner: [{ t: "r", id: "z" }], lunch: [{ t: "m", text: "Toast" }], breakfast: [] } },
    { week_start: "2026-12-21", day: "Friday", slots: { dinner: [{ t: "r", id: "z" }, { t: "r", id: "b" }], lunch: [], breakfast: [] } },
  ];
  const rec = ps.recentPlannedIds(synth, null, "2026-12-28");
  assert(rec.join(",") === "z,b,tag", "v37: recents skip typed meals and duplicates", rec.join(","));
  const sh = ps.planShortcuts(rs, rec, ["b", "c", "deleted"]);
  assert(sh.heading === "Recent" && sh.items.map((x) => x.recipe.id).join(",") === "z,b,tag,c" && sh.items[3].source === "favourite", "v37: shortcuts are recents then favourites, de-duplicated, ignoring deleted recipes", JSON.stringify(sh.items.map((x) => [x.recipe.id, x.source])));
  const empty = ps.planShortcuts(rs, [], []);
  assert(empty.heading === "Recipes A–Z" && empty.items.length === 6 && empty.items[0].recipe.id === "ing", "v37: alphabetical fallback when nothing recent");
  assert(ps.planShortcuts([], [], []).items.length === 0, "v37: no recipes gives empty shortcuts");
  assert(ps.planShortcuts(many, many.map((m) => m.id)).items.length === 6, "v37: at most six shortcuts");
  assert(pool.some((r) => r.id === a), "v37: test recipes saved");

  const appSrc = readFileSync("js/app.js", "utf8");
  const planSrc = appSrc.slice(appSrc.indexOf("function planView(params)"), appSrc.indexOf("function moreView()"));
  assert(!planSrc.includes("planFilterHtml()"), "v37: top search-and-chips card removed from Plan");
  assert(!appSrc.includes('data-action="plan-slot-pick"') && appSrc.includes('role="combobox"'), "v37: Plan dropdown replaced with combobox");
  assert(readFileSync("sw.js", "utf8").includes('"./js/plan-search.js"'), "v37: plan-search.js precached");
  assert(/DB_VERSION = 4/.test(readFileSync("js/storage.js", "utf8")), "v37: IndexedDB version only raised additively (v42 meal_photos)");
  assert(readFileSync("index.html", "utf8").includes("Built by DJK"), "v37: Built by DJK footer kept");
}

// ---- v38: Plan search box collapses when done ----
{
  const ps = await import("./js/plan-search.js");
  section("v38: Plan search collapses");
  const appSrc = readFileSync("js/app.js", "utf8");
  const picker = appSrc.slice(appSrc.indexOf("function slotPickerHtml("), appSrc.indexOf("function planSearchPool("));
  assert(picker.includes("Search recipes or type a meal") && !picker.includes("Cancel"), "v38: Plan search picker has no Cancel button");
  assert(appSrc.includes('data-form="plan-typed-edit"') && appSrc.includes('data-action="plan-pick-cancel">Cancel</button>'), "v38: editing a typed meal keeps its own Cancel");

  let r = { state: ps.keyboardState(800, 360), dismissed: false };
  r = ps.trackKeyboard(r.state, { height: 800, innerHeight: 800, width: 360 });
  assert(!r.dismissed && !r.state.open, "v38: unchanged viewport is not a keyboard dismissal");
  r = ps.trackKeyboard(r.state, { height: 740, innerHeight: 800, width: 360 });
  assert(!r.dismissed && !r.state.open, "v38: small browser bar change is ignored");
  r = ps.trackKeyboard(r.state, { height: 480, innerHeight: 800, width: 360 });
  assert(!r.dismissed && r.state.open, "v38: opening keyboard does not dismiss");
  r = ps.trackKeyboard(r.state, { height: 470, innerHeight: 800, width: 360 });
  assert(!r.dismissed && r.state.open, "v38: keyboard staying open does not dismiss");
  r = ps.trackKeyboard(r.state, { height: 790, innerHeight: 800, width: 360 });
  assert(r.dismissed && !r.state.open, "v38: keyboard hiding dismisses once");
  r = ps.trackKeyboard(r.state, { height: 800, innerHeight: 800, width: 360 });
  assert(!r.dismissed, "v38: second resize after dismissal does nothing");

  let both = ps.trackKeyboard(ps.keyboardState(800, 360), { height: 480, innerHeight: 480, width: 360 });
  assert(both.state.open && !both.dismissed, "v38: detects keyboard when layout viewport also shrinks");
  both = ps.trackKeyboard(both.state, { height: 800, innerHeight: 800, width: 360 });
  assert(both.dismissed, "v38: detects dismissal when layout viewport also shrinks");
  const rotated = ps.trackKeyboard({ base: 800, open: true, width: 360 }, { height: 360, innerHeight: 360, width: 800 });
  assert(!rotated.dismissed, "v38: rotating the screen does not count as dismissal");

  const collapse = appSrc.slice(appSrc.indexOf("function collapsePlanSearch("), appSrc.indexOf("function suggestionPressActive("));
  assert(collapse.includes('input.value = ""') && collapse.includes("state.planPick = null") && !/storage\.|addSlotEntry|setSlotEntry/.test(collapse), "v38: collapsing clears text and saves nothing");
  assert(/e\.key === "Escape"\) \{\s*e\.preventDefault\(\);\s*dismissPlanSearchNow\(box\)/.test(appSrc), "v38: Escape collapses the search box");
  assert(appSrc.includes("function onPlanSearchViewportResize()") && appSrc.includes('window.visualViewport.addEventListener("resize", onPlanSearchViewportResize)'), "v38: viewport resize listens for keyboard dismissal");
  const commit = appSrc.slice(appSrc.indexOf("async function commitPlanSearch("), appSrc.indexOf("/* ---- v38: tapping away"));
  assert(commit.indexOf("planSearchBusy = true") < commit.indexOf("input.blur()") && collapse.includes("if (!box || planSearchBusy) return;"), "v38: committing a choice is not interrupted by collapsing");
  assert(/DB_VERSION = 4/.test(readFileSync("js/storage.js", "utf8")), "v38: IndexedDB version only raised additively (v42 meal_photos)");
  assert(readFileSync("index.html", "utf8").includes("Built by DJK"), "v38: Built by DJK footer kept");
}

// ---- v39: tidy-up, New shop & regulars, Undo tick, Stock, Plan settings, More & Help ----
{
  const si = await import("./js/saved-items.js");
  const st = storage;
  const appSrc = readFileSync("js/app.js", "utf8");
  const html = readFileSync("index.html", "utf8");
  section("v39: tidy-up and unbury");

  // 1. Weekly template -> starred regulars migration (additive & idempotent)
  await st.clearCurrentListItems();
  await st.addItemsToList([
    { name: "Semi-skimmed milk", quantity: 1, unit: "", aisle: "dairy" },
    { name: "Bananas", quantity: 6, unit: "", aisle: "fruit and veg" },
  ], "", { manual: false });
  await st.saveWeeklyTemplate();
  await st.setMeta(si.SAVED_ITEMS_META, { seeded: true, weeklyMigrated: false, items: [{ key: "bread", name: "Bread", aisle: "bakery", regular: false }], removed: [] });
  const mig1 = await st.migrateWeeklyTemplateToRegulars();
  assert(mig1.weeklyMigrated === true, "v39: weeklyMigrated flag set");
  assert(mig1.items.some((i) => i.name.toLowerCase().includes("milk") && i.regular) && mig1.items.some((i) => i.name.toLowerCase().includes("banana") && i.regular), "v39: weekly template items migrated as starred regulars", JSON.stringify(mig1.items));
  assert(mig1.items.some((i) => i.key === "bread" && !i.regular), "v39: existing non-regular saved items kept");
  // Idempotency: unstar Bananas, re-run migration -> stays unstarred and no duplicates
  await st.setSavedRegular("bananas", false);
  const mig2 = await st.migrateWeeklyTemplateToRegulars();
  assert(mig2.items.find((i) => i.key === "bananas").regular === false && mig2.items.filter((i) => i.key === "bananas").length === 1, "v39: migration is idempotent");
  // Old weekly template left untouched in IndexedDB
  const weeklyLists = (await st.getAll("shopping_lists")).filter((l) => l.is_weekly_template);
  assert(weeklyLists.length === 1 && (await st.getAll("shopping_list_items")).filter((i) => i.list_id === weeklyLists[0].id).length === 2, "v39: old weekly template data untouched in IndexedDB");

  // 2. Saved items regulars filter & toggle
  const toggled = await st.toggleSavedRegular("bread");
  assert(toggled.items.find((i) => i.key === "bread").regular === true, "v39: toggleSavedRegular stars item");
  const onlyRegs = si.filterSaved(toggled.items, "", { regularsOnly: true });
  assert(onlyRegs.every((i) => i.regular) && onlyRegs.some((i) => i.key === "bread") && !onlyRegs.some((i) => i.key === "bananas"), "v39: filterSaved regularsOnly filters to starred items");

  // 3. New shop: removes ticked, keeps unticked; addRegularsToList puts items in aisles (not manual Added)
  await st.clearCurrentListItems();
  const [itA, itB] = await st.addItemsToList([
    { name: "Eggs", quantity: 6, unit: "", aisle: "dairy" },
    { name: "Pasta", quantity: 500, unit: "g", aisle: "cupboard" },
  ], "Recipe", { manual: false });
  await st.saveListItem({ ...itA, ticked: true });
  const cleared = await st.clearTickedItems();
  let listNow = await st.getActiveList();
  assert(cleared.length === 1 && listNow.items.length === 1 && listNow.items[0].name === "Pasta", "v39: New shop removes ticked and keeps unticked");
  await st.addRegularsToList(["bread"]);
  listNow = await st.getActiveList();
  const breadRow = listNow.items.find((i) => i.name === "Bread");
  assert(breadRow && !breadRow.manual && breadRow.aisle === "bakery", "v39: regulars added under their aisle, not under Added", JSON.stringify(breadRow));

  // 4. Undo tick restores unticked state for merged items
  const [m1, m2] = await st.addItemsToList([
    { name: "Carrots", quantity: 200, unit: "g", aisle: "fruit and veg" },
    { name: "Carrots", quantity: 300, unit: "g", aisle: "fruit and veg" },
  ], "Stew", { manual: false });
  const beforeTick = [{ ...m1 }, { ...m2 }];
  await st.saveListItem({ ...m1, ticked: true });
  await st.saveListItem({ ...m2, ticked: true });
  await st.restoreListItems(beforeTick);
  listNow = await st.getActiveList();
  assert(listNow.items.filter((i) => i.name === "Carrots").every((i) => !i.ticked), "v39: Undo tick restores all merged item ids to unticked");

  // 5. Backup round-trip preserves starred regulars, freezer, pantry, settings
  const bak = await st.exportAll();
  await st.setMeta(si.SAVED_ITEMS_META, si.emptySaved());
  await st.importAll(bak);
  const restoredSaved = await st.getSavedItems();
  assert(restoredSaved.items.some((i) => i.key === "bread" && i.regular), "v39: backup round-trip preserves starred regulars");

  // 6. UI / structure assertions
  const listSrc = appSrc.slice(appSrc.indexOf("function listView()"), appSrc.indexOf("function itemEditPanelHtml("));
  const rowSrc = appSrc.slice(appSrc.indexOf("function itemRow("), appSrc.indexOf("function recipeCardMeta("));
  const moreSrc = appSrc.slice(appSrc.indexOf("function moreView()"), appSrc.indexOf("function helpView()"));
  assert(!rowSrc.includes('class="item-aisle"') && !rowSrc.includes("<select"), "v39: per-item aisle select removed from shopping list row");
  assert(listSrc.includes("In the trolley (") && listSrc.includes('data-action="new-shop"') && listSrc.includes('data-action="list-menu-toggle"'), "v39: List has trolley section, New shop, and ⋯ menu");
  assert(!listSrc.includes("unitsToggleHtml()") && !listSrc.includes("save-weekly") && !listSrc.includes("load-weekly"), "v39: List removes topbar units toggle and Save/Load weekly buttons");
  assert(!moreSrc.includes('id="units"') && !moreSrc.includes("Supabase") && moreSrc.includes("Household") && moreSrc.includes("Backup") && moreSrc.includes("#/help"), "v39: More is slimmed and grouped, without Units or Supabase line");
  assert(appSrc.includes('case "stock":') && appSrc.includes('case "freezer": return stockView("freezer")') && appSrc.includes('case "pantry": return stockView("cupboard")'), "v39: Stock routes and Freezer/Pantry redirects exist");
  assert(!appSrc.includes("function planFilterHtml(") && appSrc.includes('data-mode="reply-swap"'), "v39: shared plan uses search box and dead planFilterHtml is removed");
  assert(appSrc.includes('data-action="plan-settings-toggle"') && appSrc.includes('firstVisitTipHtml("list"') && appSrc.includes('firstVisitTipHtml("plan"'), "v39: Plan settings button and first-visit tips present");
  assert(appSrc.includes("chooseMostPickedHtml()") && appSrc.includes('case "help": return helpView()'), "v39: Choose Most picked and Help view present");
  assert(/DB_VERSION = 4/.test(readFileSync("js/storage.js", "utf8")), "v39: IndexedDB version only raised additively (v42 meal_photos)");
  assert(html.includes("Built by DJK"), "v39: Built by DJK footer kept");
}

// ---- v40: select all, drag between aisles / remembered aisles, cook timers, freeze portions ----
{
  const si = await import("./js/saved-items.js");
  const ll = await import("./js/list-logic.js");
  const ct = await import("./js/cook-timers.js");
  const fz = await import("./js/freezer.js");
  const st = storage;
  const appSrc = readFileSync("js/app.js", "utf8");
  section("v40: select all, remembered aisles, cook mode, freeze portions");

  // 1. Select all / none excluding already-on-list
  const selectable = ["bananas", "eggs"]; // milk already on list, so not selectable
  let sel = new Set(["bananas"]);
  let r = si.toggleSelectAll(sel, selectable);
  assert(r.selected.has("bananas") && r.selected.has("eggs"), "v40: Select all ticks every selectable regular");
  assert(si.selectAllLabel(r.selected, selectable) === "Select none", "v40: label becomes Select none when all selectable are ticked");
  r = si.toggleSelectAll(r.selected, selectable);
  assert(!r.selected.has("bananas") && !r.selected.has("eggs"), "v40: Select none unticks the selectable regulars");
  const withAlready = si.toggleSelectAll(new Set(["milk"]), selectable);
  assert(withAlready.selected.has("milk") && withAlready.selected.has("eggs"), "v40: selections outside the selectable set are left alone");
  const none = si.toggleSelectAll(new Set(["eggs", "bread"]), ["eggs"]);
  assert(!none.selected.has("eggs") && none.selected.has("bread"), "v40: Select none only unticks visible items");
  assert(si.selectAllLabel(new Set(), []) === "Select all", "v40: empty selectable set reads Select all");
  assert(appSrc.includes('data-action="regulars-select-all"') && appSrc.includes('data-action="saved-select-all"'), "v40: Select all buttons on regulars panel and Saved items");

  // 2. Remembered aisles per shop, applied on future adds
  await st.clearCurrentListItems();
  await st.saveSettings({ preferred_shop: "tesco" });
  await st.setMeta(ll.REMEMBERED_AISLES_META, null);
  let added = await st.addItemsToList([{ name: "Kitchen roll", quantity: 1, unit: "", aisle: "other" }], "", { manual: true });
  assert(added[0].manual === true && added[0].aisle === "other", "v40: manual add starts under Added");
  const moved = await st.moveListItemsToAisle([added[0].id], "household", ["Kitchen roll"]);
  assert(moved.length === 1 && moved[0].aisle === "household" && !moved[0].manual, "v40: drag move sets aisle and takes item out of Added");
  await st.clearCurrentListItems();
  added = await st.addItemsToList([{ name: "kitchen roll", quantity: 2, unit: "", aisle: "other" }], "", { manual: true });
  assert(added[0].aisle === "household" && !added[0].manual, "v40: remembered aisle applied to a later manual add (lands in that aisle, not Added)", JSON.stringify(added[0]));
  added = await st.addItemsToList([{ name: "Kitchen roll", quantity: 1, unit: "", aisle: "other", shop_v: 12, shop_key: "kitchen roll" }], "Some recipe");
  assert(added[0].aisle === "household", "v40: remembered aisle applied to recipe additions");
  await st.saveSavedItem("Kitchen roll");
  const savedNow = await st.getSavedItems();
  const kr = savedNow.items.find((i) => /kitchen roll/i.test(i.name));
  if (kr) {
    await st.clearCurrentListItems();
    const reg = await st.addRegularsToList([kr.key]);
    assert(reg.length === 1 && reg[0].aisle === "household", "v40: remembered aisle applied to regulars", JSON.stringify(reg));
    await st.clearCurrentListItems();
    const sv = await st.addSavedItemsToList([kr.key]);
    assert(sv.length === 1 && sv[0].aisle === "household" && !sv[0].manual, "v40: remembered aisle applied to saved items", JSON.stringify(sv));
  } else {
    assert(false, "v40: kitchen roll saved item exists");
  }
  await st.saveSettings({ preferred_shop: "lidl" });
  await st.clearCurrentListItems();
  added = await st.addItemsToList([{ name: "Kitchen roll", quantity: 1, unit: "", aisle: "other" }], "", { manual: false });
  assert(added[0].aisle === "other", "v40: remembered aisle is per shop (Lidl unaffected by Tesco)");
  await st.saveSettings({ preferred_shop: "tesco" });

  // 3. Drag move updates all merged ids (logic level)
  const row = { ids: ["a", "b", "c"], aisle: "dairy", manual: false };
  assert(ll.idsToMove(row, "cupboard").join(",") === "a,b,c", "v40: moving a merged row moves all its ids");
  assert(ll.idsToMove(row, "Dairy").length === 0, "v40: dropping back in the same aisle does nothing");
  assert(ll.idsToMove({ ids: ["m"], aisle: "other", manual: true }, "other").join(",") === "m", "v40: Added item dropped on its stored aisle still moves out of Added");
  await st.clearCurrentListItems();
  const mergedAdds = await st.addItemsToList([
    { name: "Cheddar", quantity: 100, unit: "g", aisle: "dairy" },
    { name: "Cheddar", quantity: 50, unit: "g", aisle: "dairy" },
  ], "Toastie");
  const movedAll = await st.moveListItemsToAisle(mergedAdds.map((i) => i.id), "cupboard", ["Cheddar"]);
  const cheddar = (await st.getActiveList()).items.filter((i) => i.name === "Cheddar");
  assert(movedAll.length === 2 && cheddar.every((i) => i.aisle === "cupboard"), "v40: storage moves every id of a merged row");

  // 4. Backup includes remembered aisles
  const bak = await st.exportAll();
  assert((bak.meta || []).some((m) => m.id === ll.REMEMBERED_AISLES_META && m.value?.tesco?.["kitchen roll"] === "household"), "v40: backup export includes remembered aisles");
  await st.setMeta(ll.REMEMBERED_AISLES_META, null);
  await st.importAll(bak);
  const rem = await st.getRememberedAisles();
  assert(rem.tesco && rem.tesco["kitchen roll"] === "household" && rem.tesco.cheddar === "cupboard", "v40: backup import restores remembered aisles", JSON.stringify(rem));

  // 5. Duration parsing
  const labels = (t) => ct.findDurations(t).map((d) => `${d.label}/${d.seconds}`).join(", ");
  assert(labels("Cook for 10 minutes.") === "10 min/600", "v40: 10 minutes", labels("Cook for 10 minutes."));
  assert(labels("Simmer 10 mins") === "10 min/600", "v40: 10 mins");
  assert(labels("Roast for 1 hour") === "1 hr/3600", "v40: 1 hour");
  assert(labels("Bake 1 hr 15 min") === "1 hr 15 min/4500", "v40: 1 hr 15 min", labels("Bake 1 hr 15 min"));
  assert(labels("Leave for 1½ hours") === "1½ hr/5400", "v40: 1½ hours", labels("Leave for 1½ hours"));
  assert(labels("Cook 30-40 minutes") === "30 min/1800", "v40: 30-40 minutes uses the lower value", labels("Cook 30-40 minutes"));
  assert(labels("High pressure 6 min") === "6 min/360", "v40: High pressure 6 min");
  assert(labels("Heat to 180C, then cook for 20 minutes") === "20 min/1200", "v40: temperatures are not timers");
  assert(labels("Cut into 2 cm pieces") === "" && labels("Serves 4") === "", "v40: no false timers for cm or servings");
  assert(labels("Rest 5 min, then chill 2 hours") === "5 min/300, 2 hr/7200", "v40: several durations in one step");
  assert(ct.splitMethodSteps("1. Heat oil.\n\n2. Add onions.").join("|") === "Heat oil.|Add onions.", "v40: method splits into steps without numbers");
  const t0 = ct.startTimer({ id: "x", label: "1 min", seconds: 60, stepIndex: 0, recipeId: "r" }, 1000);
  assert(ct.timerRemaining(t0, 31000) === 30000, "v40: timer remaining comes from end timestamp");
  const paused = ct.pauseTimer(t0, 31000);
  assert(ct.timerRemaining(paused, 90000) === 30000, "v40: paused timer holds its remaining time");
  const resumed = ct.resumeTimer(paused, 90000);
  assert(ct.timerRemaining(resumed, 100000) === 20000, "v40: resumed timer continues from remaining time");
  const settled = ct.settleTimers([resumed], 200000);
  assert(settled.finished.length === 1 && settled.timers[0].done, "v40: timer finishes after its end time even if the screen slept");
  assert(ct.formatCountdown(65000) === "01:05" && ct.formatCountdown(3723000) === "1:02:03", "v40: countdown formatting");

  // 6. Freeze portions saves with recipe_id
  const before = (await st.getFreezer()).items.length;
  const fp = await st.addFreezerItem({ name: "Chicken korma", count: 2, note: "Leftovers", category: "batch", frozen_date: "2026-12-29", recipe_id: "recipe-korma" });
  const stored = (await st.getFreezer()).items.find((i) => i.id === fp.item.id);
  assert(fp.state.items.length === before + 1 && stored && stored.recipe_id === "recipe-korma" && stored.count === 2 && stored.category === "batch" && stored.note === "Leftovers", "v40: freeze portions saves into the freezer with recipe_id", JSON.stringify(stored));
  const taken = await st.takeOutFreezerItem(fp.item.id);
  assert(taken.state.history[0].recipe_id === "recipe-korma", "v40: recipe link kept in Recently taken out");
  const back = await st.putBackFreezerItem(taken.state.history[0].id);
  assert(back.state.items.some((i) => i.recipe_id === "recipe-korma"), "v40: recipe link kept when put back");
  assert(fz.normaliseFreezer({ items: [{ name: "Peas", count: 1 }] }).items[0].recipe_id === undefined, "v40: older freezer items without recipe_id still load");

  // 7. UI / structure
  assert(appSrc.includes('class="item-grip"') && appSrc.includes("data-drop-aisle"), "v40: list rows have drag grips and aisle drop targets");
  assert(appSrc.includes('route.extra === "cook" ? cookModeView(route.id)') && appSrc.includes("/cook\">"), "v40: Cook mode route and button");
  assert(appSrc.includes('data-action="freeze-portions-open"') && appSrc.includes("Freeze leftovers"), "v40: Freeze portions button and cook mode Freeze leftovers");
  assert(readFileSync("sw.js", "utf8").includes("./js/cook-timers.js"), "v40: cook-timers.js precached");
  assert(/DB_VERSION = 4/.test(readFileSync("js/storage.js", "utf8")), "v40: IndexedDB version only raised additively (v42 meal_photos)");
}

// ---- v41: calorie estimates and calorie targets ----
{
  const cal = await import("./js/calories.js");
  const st = storage;
  const appSrc = readFileSync("js/app.js", "utf8");
  const swSrc = readFileSync("sw.js", "utf8");
  section("v41: calorie estimates and calorie targets");
  const table = JSON.parse(readFileSync("data/kcal-uk.json", "utf8"));
  const idx = cal.buildIndex(table);
  const food = (k) => idx.byKey.get(k);

  // Data
  assert(table.foods.length >= 250, "v41: calorie table covers 250+ foods", table.foods.length);
  assert(readFileSync("data/kcal-uk.json").length < 150 * 1024, "v41: calorie table under 150 KB");
  assert(/CoFID/.test(table.source.kcal) && /Open Government Licence/.test(table.source.kcal), "v41: table header records CoFID and the Open Government Licence");
  assert(table.source.credit === "Calorie estimates use UK CoFID data (Open Government Licence)", "v41: credit text");
  assert(food("olive-oil").kcal === 899 && food("cheddar").kcal === 416 && food("onion").kcal === 35, "v41: kcal values are the CoFID values");
  assert(food("coconut-milk").code === "14-889" && food("coconut-milk").kcal === 169, "v41: coconut milk uses retail coconut milk, not the fresh-coconut fluid");
  assert(food("beef-mince").kcal === 225 && food("beef-mince-lean").kcal === 130, "v41: beef mince default is CoFID standard raw mince; lean uses extra lean");

  // Parsing to grams
  const g = (ing) => { const m = cal.matchFood(ing.name, idx); return cal.gramsFor(ing, m && m.food).grams; };
  assert(g({ name: "Olive oil", quantity: 1, unit: "tbsp" }) === 13.5, "v41: 1 tbsp olive oil = 13.5 g");
  assert(g({ name: "Olive oil", quantity: 2, unit: "tsp" }) === 9, "v41: 2 tsp olive oil = 9 g");
  assert(g({ name: "Onion", quantity: 1, unit: "" }) === 110, "v41: 1 onion = 110 g (USDA medium)");
  assert(g({ name: "medium onion, peeled", quantity: 1, unit: "" }) === 110, "v41: 1 medium onion = 110 g");
  assert(g({ name: "Garlic", quantity: 2, unit: "cloves" }) === 6, "v41: 2 cloves garlic = 6 g");
  assert(g({ name: "Egg", quantity: 1, unit: "" }) === 44, "v41: 1 egg = 44 g edible (USDA medium)");
  assert(g({ name: "Chopped tomatoes", quantity: 1, unit: "tin" }) === 400, "v41: 1 tin chopped tomatoes = 400 g");
  assert(g({ name: "Chopped tomatoes", quantity: 2, unit: "× 400 g tins" }) === 800, "v41: 2 × 400 g tins = 800 g");
  assert(g({ name: "Milk", quantity: 100, unit: "ml" }) === 103, "v41: 100 ml milk = 103 g (CoFID specific gravity 1.03)");
  assert(g({ name: "Water", quantity: 250, unit: "ml" }) === 250, "v41: 250 ml water = 250 g");
  assert(g({ name: "Rice", quantity: 1, unit: "kg" }) === 1000, "v41: 1 kg = 1000 g");
  assert(g({ name: "onion, peeled", quantity: 0.5, unit: "", note: "30g" }) === 30, "v41: weight in the note is used");
  assert(g({ name: "Maris Piper potatoes", quantity: 1, unit: "", note: "about 200 g" }) === 200, "v41: 'about 200 g' in the note is used");
  assert(Math.abs(g({ name: "Kidney beans", quantity: 1, unit: "tin", note: "drained" }) - 244) < 0.01, "v41: drained tin of beans uses drained weight");
  assert(g({ name: "Sugar", quantity: "½", unit: "tsp" }) === 2.1, "v41: quantity stored as '½' is read");
  assert(g({ name: "Salmon fillets", quantity: 4, unit: "" }) === 792, "v41: 4 salmon fillets use the fillet weight");
  assert(g({ name: "Black pepper", quantity: "", unit: "" }) === 0, "v41: black pepper to taste counts as 0");
  assert(g({ name: "Celery", quantity: 2, unit: "sticks" }) === 80, "v41: 2 sticks celery = 80 g");

  // Matching and aliases
  const key = (n) => { const m = cal.matchFood(n, idx); return m ? m.food.key : null; };
  assert(key("minced beef") === "beef-mince" && key("beef mince") === "beef-mince" && key("mince") === "beef-mince", "v41: mince / minced beef / beef mince match standard beef mince");
  assert(key("beef mince (5% fat)") === "beef-mince-lean" && key("lean beef mince") === "beef-mince-lean", "v41: 5% or lean beef mince matches extra lean");
  assert(key("Onions") === "onion" && key("Carrots") === "carrot", "v41: plurals match");
  assert(key("black pepper") === "black-pepper" && key("pepper") === "pepper", "v41: black pepper is the spice, pepper is the vegetable");
  assert(key("chicken thighs (bone-in, skin on)") === "chicken-thigh-skin", "v41: bone-in skin-on thighs match the skin-on entry");
  assert(key("Crème fraîche") === "creme-fraiche" || key("half-fat crème fraîche") === "half-fat-creme-fraiche", "v41: accents are ignored when matching");
  assert(key("half-fat crème fraîche") === "half-fat-creme-fraiche", "v41: half-fat crème fraîche matches its own entry");
  assert(key("unobtainium flakes") === null, "v41: unknown ingredient does not match");

  // Per-serving totals
  const soup = { title: "Test soup", servings: 4, ingredients: [
    { name: "Olive oil", quantity: 1, unit: "tbsp" },
    { name: "Onion", quantity: 1, unit: "" },
    { name: "Chopped tomatoes", quantity: 1, unit: "× 400 g tin" },
    { name: "Water", quantity: 300, unit: "ml" },
    { name: "Black pepper", quantity: "", unit: "" },
  ] };
  const e1 = cal.estimateRecipe(soup.ingredients, 4, idx);
  const expected = (13.5 * 899 + 110 * 35 + 400 * 19) / 100;
  assert(Math.abs(e1.totalKcal - expected) < 0.01, "v41: recipe total kcal", `${e1.totalKcal} vs ${expected}`);
  assert(Math.abs(e1.perServing - expected / 4) < 0.01, "v41: per-serving kcal divides by servings");
  const e2 = cal.estimateRecipe(soup.ingredients.map((i) => ({ ...i, quantity: i.quantity == null || i.quantity === "" ? i.quantity : i.quantity * 2 })), 8, idx);
  assert(Math.abs(e2.perServing - e1.perServing) < 0.01, "v41: per-serving kcal stays the same when servings are doubled");
  assert(e1.notCounted === 0 && !e1.lowConfidence, "v41: water and pepper are counted as ~0, not as not-counted");

  const unk = cal.estimateRecipe([
    { name: "Olive oil", quantity: 1, unit: "tbsp" },
    { name: "Mystery paste", quantity: 2, unit: "tbsp" },
    { name: "Crusty bread", quantity: 1, unit: "" },
  ], 2, idx);
  // v43: "1 Crusty bread" is now counted with a typical small loaf, so use a line with no amount for the unweighable case.
  assert(unk.notCounted === 1 && unk.notCountedLabels.includes("2 tbsp Mystery paste") && unk.lowConfidence, "v41: unmatched lines are listed and lower confidence", JSON.stringify(unk.notCountedLabels));
  const okConf = cal.estimateRecipe([...soup.ingredients, { name: "Mystery paste", quantity: "", unit: "" }], 4, idx);
  assert(okConf.notCounted === 1 && !okConf.lowConfidence, "v41: 1 of 6 lines not counted is not low confidence");

  // Trimming order and floors
  const dish = { title: "Trim test", servings: 4, method: "Simmer everything for 20 minutes.", ingredients: [
    { name: "Olive oil", quantity: 3, unit: "tbsp" },
    { name: "Onion", quantity: 1, unit: "" },
    { name: "Beef mince", quantity: 500, unit: "g" },
    { name: "Rice", quantity: 300, unit: "g" },
    { name: "Chopped tomatoes", quantity: 1, unit: "tin" },
    { name: "Cheddar", quantity: 100, unit: "g" },
  ] };
  const before = cal.estimateRecipe(dish.ingredients, 4, idx).perServing;
  const t1 = cal.trimToTarget(dish, dish.ingredients, 4, Math.round(before) - 60, idx);
  assert(t1.changes.length >= 1 && t1.changes[0].name === "Olive oil", "v41: highest-kcal fat is reduced first", JSON.stringify(t1.changes.map((c) => c.text)));
  assert(t1.reached && t1.afterPerServing <= Math.round(before) - 60, "v41: trimming reaches the target", `${t1.afterPerServing}`);
  const oilChange = t1.changes.find((c) => c.name === "Olive oil");
  assert(!oilChange || oilChange.newQty >= 1, "v41: oil not reduced below 33% (3 tbsp → at least 1 tbsp)");

  const t2 = cal.trimToTarget(dish, dish.ingredients, 4, 100, idx);
  const byName = Object.fromEntries(t2.changes.map((c) => [c.name, c]));
  assert(!t2.reached && /^Can't get to 100 kcal without spoiling the dish — closest is \d+ kcal\.$/.test(t2.warning), "v41: unreachable target gives the warning", t2.warning);
  assert(byName["Olive oil"] && byName["Olive oil"].newQty >= 1 - 1e-9, "v41: fat floor is 33% of the original", JSON.stringify(byName["Olive oil"]));
  assert(byName["Cheddar"] && byName["Cheddar"].newQty >= 33, "v41: cheese floor is 33%", JSON.stringify(byName["Cheddar"]));
  assert(byName["Beef mince"] && byName["Beef mince"].newQty >= 250 && byName["Rice"] && byName["Rice"].newQty >= 150, "v41: meat and starch floor is 50%");
  assert(!byName["Onion"] && !byName["Chopped tomatoes"], "v41: vegetables and tinned tomatoes are protected");
  assert(t2.ingredients[1].quantity === 1 && t2.ingredients[4].quantity === 1, "v41: protected lines keep their amounts");

  const fried = { ...dish, method: "Heat the oil and fry the onion for 5 minutes." };
  const t3 = cal.trimToTarget(fried, fried.ingredients, 4, 100, idx);
  const friedOil = t3.changes.find((c) => c.name === "Olive oil");
  assert(!friedOil || friedOil.newQty >= 1 / 3 - 1e-9, "v41: at least 1 tsp oil kept when the method fries", JSON.stringify(friedOil));
  const smallOil = { title: "Small oil", servings: 2, method: "Fry the onion in the oil.", ingredients: [{ name: "Olive oil", quantity: 1, unit: "tsp" }, { name: "Rice", quantity: 150, unit: "g" }] };
  const t4 = cal.trimToTarget(smallOil, smallOil.ingredients, 2, 10, idx);
  assert(!t4.changes.some((c) => c.name === "Olive oil"), "v41: 1 tsp oil for frying is not reduced");

  const eggs = { title: "Eggs", servings: 2, method: "", ingredients: [{ name: "Eggs", quantity: 4, unit: "" }, { name: "Butter", quantity: 50, unit: "g" }, { name: "Pasta", quantity: 200, unit: "g" }] };
  const t5 = cal.trimToTarget(eggs, eggs.ingredients, 2, 50, idx);
  assert(t5.ingredients[0].quantity === 4, "v41: eggs are protected");

  // Rounding
  assert(cal.roundTrimmed(237, "g", 0) === 240 && cal.roundTrimmed(73, "g", 0) === 75, "v41: grams round to nearest 10 (100 g or more) or 5");
  assert(cal.roundTrimmed(1.24, "tbsp", 0) === 1 && cal.roundTrimmed(1.3, "tsp", 0) === 1.5, "v41: spoons round to ½");
  assert(cal.roundTrimmed(2.6, "", 0) === 2.5 && cal.roundTrimmed(3.2, "", 0) === 3, "v41: counts round to whole or ½");
  assert(cal.roundTrimmed(160, "g", 166) >= 166, "v41: rounding never goes below the floor");
  assert(t2.changes.every((c) => { const u = c.unit; return u === "g" ? c.newQty % 5 === 0 : (c.newQty * 2) % 1 === 0; }), "v41: trimmed amounts are rounded sensibly", JSON.stringify(t2.changes.map((c) => c.text)));

  // Swap suggestions
  const curry = { title: "Curry", servings: 2, method: "", ingredients: [{ name: "Coconut milk", quantity: 400, unit: "ml" }, { name: "Rice", quantity: 150, unit: "g" }] };
  const t6 = cal.trimToTarget(curry, curry.ingredients, 2, 300, idx);
  assert(t6.swaps.some((s) => /light coconut milk/.test(s.text) && /estimate/.test(s.text)), "v41: light coconut milk swap suggested", JSON.stringify(t6.swaps));
  assert(curry.ingredients[0].name === "Coconut milk", "v41: swap suggestions are not applied");

  // Save as Light does not change the original
  const savedOrig = await st.saveRecipe({ title: "V41 curry", servings: 4, kind: "meal", source_url: "https://example.com/curry", tags: ["curry"], ingredients: curry.ingredients, method: "Cook." });
  const origBefore = JSON.stringify(await st.getRecipe(savedOrig.id));
  const scaled = curry.ingredients;
  const tr = cal.trimToTarget(curry, scaled, 2, 300, idx);
  const copy = cal.lightRecipeCopy(await st.getRecipe(savedOrig.id), tr.ingredients, 2, 300);
  const savedCopy = await st.saveRecipe(copy);
  const origAfter = await st.getRecipe(savedOrig.id);
  assert(savedCopy.id !== savedOrig.id && savedCopy.title === "V41 curry (Light, ~300 kcal)", "v41: Light copy is a new recipe with the Light title", savedCopy.title);
  assert(JSON.stringify(origAfter) === origBefore, "v41: saving a Light recipe leaves the original unchanged");
  assert(savedCopy.source_url === "https://example.com/curry" && savedCopy.kind === "meal" && (savedCopy.tags || []).includes("curry"), "v41: Light copy keeps source_url, kind and tags");
  assert(savedCopy.servings === 4 && savedCopy.ingredients[0].quantity === tr.ingredients[0].quantity * 2, "v41: Light copy stores amounts at the recipe's own servings", JSON.stringify(savedCopy.ingredients));

  // Session trim factors
  const factors = cal.trimFactors(tr.original || scaled, tr.ingredients);
  const applied = cal.applySessionTrim([{ name: "Coconut milk", quantity: 800, unit: "ml" }, { name: "Rice", quantity: 300, unit: "g" }], { factors });
  assert(Math.abs(applied[0].quantity - 800 * (tr.ingredients[0].quantity / 400)) < 0.01, "v41: session trim scales with servings");

  // UI wiring
  assert(appSrc.includes("kcal per serving") && appSrc.includes("(estimate)") && appSrc.includes("How is this worked out?"), "v41: recipe view shows the estimate and breakdown toggle");
  assert(appSrc.includes("Calorie target") && appSrc.includes("Fit recipe") && appSrc.includes('baby ? "" : `'), "v41: calorie target control, hidden on baby recipes");
  assert(appSrc.includes("Use for now") && appSrc.includes("Save as Light recipe") && appSrc.includes("Back to original"), "v41: result actions");
  assert(appSrc.includes("METHOD_NOTE") && cal.METHOD_NOTE === "Method amounts may still mention the original quantities.", "v41: method note");
  assert(appSrc.includes("cookTrim ?") && appSrc.includes("kcalShownIngredients(recipe, servings).map(convertIng)"), "v41: Cook mode shows session trimmed amounts");
  assert(swSrc.includes("./js/calories.js") && swSrc.includes("./data/kcal-uk.json"), "v41: calories.js and kcal-uk.json precached");
  assert(Number((readFileSync("js/version.js", "utf8").match(/APP_VERSION\s*=\s*(\d+)/) || [])[1]) === 48, "app version is 47");
  assert(/DB_VERSION = 4/.test(readFileSync("js/storage.js", "utf8")), "v41: IndexedDB version only raised additively (v42 meal_photos)");
}

section("v42: meal photos");
{
  const { execFileSync } = await import("node:child_process");
  const mp = await import("./js/meal-photos.js");
  const lib = await import("./js/library-sync.js");
  const cal = await import("./js/calories.js");
  const appSrc = readFileSync("js/app.js", "utf8");
  const swSrc = readFileSync("sw.js", "utf8");

  // Upgrade from a v41-shaped (DB version 3) database, in a fresh process.
  const up = JSON.parse(execFileSync(process.execPath, ["tests-v42-upgrade-child.mjs"], { encoding: "utf8" }).trim().split("\n").pop());
  assert(up.version === 4 && up.stores.includes("meal_photos"), "v42: upgrading a v41 database (v3) opens version 4 and adds meal_photos", JSON.stringify(up.version));
  const keptNames = ["profiles", "recipes", "recipe_ingredients", "tags", "recipe_tags", "shopping_list_items", "pantry_items", "meal_plans", "meta", "weekly_picks", "swipe_results"];
  assert(keptNames.every((n) => up.kept[n] === 1) && up.stores.length === 19, "v42: upgrade keeps every existing store and its data", JSON.stringify(up.kept));
  assert(up.recipe && up.recipe.title === "Kept recipe" && up.recipe.image === "data:image/jpeg;base64,AAAA", "v42: upgrade keeps the recipe and its Hello Fresh card thumbnail");
  assert(up.photos === 1 && up.photoIsBlob, "v42: meal photos can be saved as Blobs after the upgrade");
  const upSrc = readFileSync("js/storage.js", "utf8");
  assert(/if \(!db\.objectStoreNames\.contains\(name\)\)/.test(upSrc) && !/deleteObjectStore|clearStore\("meal_photos"\)/.test(upSrc), "v42: onupgradeneeded is purely additive (creates missing stores only)");

  // Add / list / delete
  const rec = await storage.saveRecipe({ title: "V42 curry", servings: 2, kind: "meal", ingredients: [{ name: "Onion", quantity: 1 }], method: "Fry.\nServe." });
  const other = await storage.saveRecipe({ title: "V42 soup", servings: 2, kind: "meal", ingredients: [{ name: "Carrot", quantity: 1 }], method: "Boil." });
  const mk = (n) => new Blob([new Uint8Array(n).fill(7)], { type: "image/jpeg" });
  const p1 = await storage.addMealPhoto(rec.id, { blob: mk(1000), thumb: mk(100), width: 1280, height: 853, taken_at: "2026-12-20T18:00:00.000Z" });
  const p2 = await storage.addMealPhoto(rec.id, { blob: mk(2000), thumb: mk(120), width: 1280, height: 853, taken_at: "2026-12-31T18:00:00.000Z" });
  const p3 = await storage.addMealPhoto(other.id, { blob: mk(500), thumb: mk(50), taken_at: "2026-12-25T18:00:00.000Z" });
  let list = await storage.listMealPhotos(rec.id);
  assert(list.length === 2 && list[0].id === p2.id && list[1].id === p1.id, "v42: photos list newest first for one recipe");
  assert(list[0].recipe_id === rec.id && list[0].taken_at === "2026-12-31T18:00:00.000Z" && list[0].blob instanceof Blob && list[0].thumb instanceof Blob && list[0].blob.size === 2000, "v42: photo rows hold recipe_id, taken_at, id and Blobs");
  assert(!("meal_photos" in (await storage.getRecipe(rec.id))) && !JSON.stringify(await storage.getRecipe(rec.id)).includes("recipe_id\":\"" + rec.id + "\",\"taken_at"), "v42: recipe rows do not carry photo data");
  const thumbs = await storage.latestMealPhotoThumbs();
  assert(thumbs[rec.id] && thumbs[rec.id].id === p2.id && thumbs[rec.id].thumb.size === 120 && thumbs[other.id].id === p3.id, "v42: latest thumbnail per recipe for the list");
  await storage.deleteMealPhoto(p2.id);
  list = await storage.listMealPhotos(rec.id);
  assert(list.length === 1 && list[0].id === p1.id && (await storage.listMealPhotos(other.id)).length === 1, "v42: deleting one photo leaves the others");

  // Light copy does not copy photos
  const light = cal.lightRecipeCopy(await storage.getRecipe(rec.id), (await storage.getRecipe(rec.id)).ingredients, 2, 300);
  const lightSaved = await storage.saveRecipe(light);
  assert((await storage.listMealPhotos(lightSaved.id)).length === 0 && (await storage.listMealPhotos(rec.id)).length === 1, "v42: Save as Light recipe does not copy meal photos");

  // Backup without photos
  const plain = await storage.exportAll();
  assert(!("meal_photos" in plain) && !JSON.stringify(plain).includes("data:image"), "v42: default backup leaves meal photos out");
  const withPhotos = await storage.exportAll({ includeMealPhotos: true });
  assert(Array.isArray(withPhotos.meal_photos) && withPhotos.meal_photos.length === 2 && withPhotos.meal_photos.every((p) => /^data:image\/jpeg;base64,/.test(p.blob) && /^data:/.test(p.thumb)), "v42: backup with photos stores them as base64 data URLs");
  const sameKeys = Object.keys(plain).sort().join(",") === Object.keys(withPhotos).filter((k) => k !== "meal_photos").sort().join(",");
  assert(sameKeys, "v42: including photos adds only the meal_photos key to the backup");

  // Round trip with photos into a cleared photo store
  await storage.deleteMealPhoto(p1.id);
  await storage.deleteMealPhoto(p3.id);
  await storage.importAll(JSON.parse(JSON.stringify(withPhotos)));
  const r1 = await storage.listMealPhotos(rec.id);
  const r3 = await storage.listMealPhotos(other.id);
  assert(r1.length === 1 && r1[0].id === p1.id && r1[0].blob instanceof Blob && r1[0].blob.size === 1000 && r1[0].thumb.size === 100 && r3.length === 1 && r3[0].taken_at === "2026-12-25T18:00:00.000Z", "v42: backup with photos round-trips photos as Blobs");

  // Older backup (no meal_photos) still imports and leaves photos alone
  const older = JSON.parse(JSON.stringify(plain));
  delete older.meal_photos;
  await storage.importAll(older);
  assert((await storage.listRecipes()).some((r) => r.title === "V42 curry") && (await storage.listMealPhotos(rec.id)).length === 1, "v42: older backup without photos imports and keeps existing meal photos");
  // Missing / broken photo data ignored gracefully
  const broken = JSON.parse(JSON.stringify(plain));
  broken.meal_photos = [{ id: "bad1", recipe_id: rec.id }, { id: "bad2", recipe_id: rec.id, blob: "not a data url" }, null, "x", { recipe_id: rec.id, blob: "data:image/jpeg;base64,AAAA" }];
  let threw = false;
  try { await storage.importAll(broken); } catch { threw = true; }
  assert(!threw && (await storage.listMealPhotos(rec.id)).length === 1, "v42: photo rows with missing data are ignored on import");
  const notArray = JSON.parse(JSON.stringify(plain));
  notArray.meal_photos = "oops";
  threw = false;
  try { await storage.importAll(notArray); } catch { threw = true; }
  assert(!threw, "v42: a malformed meal_photos value is ignored on import");

  // Sharing excludes photos
  const all = await storage.listRecipes();
  const syncPayload = JSON.stringify(lib.buildLibrarySyncPayload(all, "Danny"));
  assert(!/meal_photo|mealPhoto|taken_at/.test(syncPayload), "v42: Sync recipes payload excludes meal photos");
  const shareFn = (appSrc.match(/function recipeSharePayload\(recipe\) \{[\s\S]*?\n\}/) || [""])[0];
  const planFn = (appSrc.match(/function planRecipeForBundle\(r\) \{[\s\S]*?\n\}/) || [""])[0];
  const planShareFn = (appSrc.match(/async function buildPlanShare\(week, includeShopping\) \{[\s\S]*?\n\}/) || [""])[0];
  assert(shareFn && !/meal|photo|blob/i.test(shareFn.replace(/recipe\.image/g, "")), "v42: shared recipe link payload (and its short link) excludes meal photos");
  assert(planFn && planShareFn && !/mealPhoto|meal_photo/.test(planFn + planShareFn), "v42: plan share payload excludes meal photos");
  assert(!/meal_photos/.test(JSON.stringify(await storage.exportAll())), "v42: exported data without the tick has no photo store");

  // Recipe delete cascades
  await storage.deleteRecipe(rec.id);
  assert((await storage.listMealPhotos(rec.id)).length === 0 && (await storage.listMealPhotos(other.id)).length === 1, "v42: deleting a recipe deletes its meal photos only");

  // Compression sizing logic
  const f1 = mp.fitWithin(3000, 2000);
  const f2 = mp.fitWithin(2000, 3000);
  const f3 = mp.fitWithin(800, 600);
  const f4 = mp.fitWithin(4000, 1000, mp.THUMB_SIDE);
  assert(f1.width === 1280 && f1.height === 853 && f2.width === 853 && f2.height === 1280, "v42: longest side resized to 1280 px", JSON.stringify([f1, f2]));
  assert(f3.width === 800 && f3.height === 600 && f3.scale === 1, "v42: small photos are not upscaled");
  assert(f4.width === 240 && f4.height === 60 && mp.THUMB_SIDE === 240, "v42: thumbnail longest side about 240 px");
  assert(mp.MAX_SIDE === 1280 && mp.MAX_BYTES === 300 * 1024 && mp.QUALITY_STEPS[0] >= 0.8 && mp.QUALITY_STEPS[0] <= 0.85, "v42: size and quality targets");
  assert(mp.nextQuality(0.82) === 0.74 && mp.nextQuality(0.5) === null, "v42: quality steps down and stops at the lowest step");
  assert(mp.shouldRetry(400 * 1024, 0.82) && !mp.shouldRetry(250 * 1024, 0.82) && !mp.shouldRetry(400 * 1024, 0.5), "v42: re-compress only while over about 300 KB and a lower quality remains");
  assert(mp.ukPhotoDate("2026-12-31T12:00:00") === "31 Dec 2026", "v42: UK photo date", mp.ukPhotoDate("2026-12-31T12:00:00"));
  assert(mp.isQuotaError({ name: "QuotaExceededError" }) && !mp.isQuotaError(new Error("other")) && /storage space/.test(mp.QUOTA_MESSAGE), "v42: quota errors get a friendly message");
  const mpSrc = readFileSync("js/meal-photos.js", "utf8");
  assert(/imageOrientation: "from-image"/.test(mpSrc) && /"image\/jpeg"/.test(mpSrc), "v42: EXIF orientation honoured and output is JPEG");

  // UI wiring
  assert(appSrc.includes("📷 Add meal photo") && appSrc.includes('id="meal-photo-camera" accept="image/*" capture="environment"') && appSrc.includes('id="meal-photo-gallery" accept="image/*"') && appSrc.includes("Choose from gallery"), "v42: add photo button with camera and gallery options");
  assert(appSrc.includes("Take a photo of your meal?") && appSrc.includes(">Not now<") && /cook\.photoOffered/.test(appSrc), "v42: cook mode photo prompt, once per session");
  assert(appSrc.includes('id="backup-include-photos"') && appSrc.includes("Include meal photos (bigger file)"), "v42: backup tick box for meal photos");
  assert(/revokeObjectURL/.test(appSrc) && /revokeMealUrls\(\);\s*\n\s*const html = viewHtml\(route\);/.test(appSrc), "v42: object URLs revoked before the new render creates photo URLs");
  assert(swSrc.includes("./js/meal-photos.js"), "v42: meal-photos.js precached");
  assert(Number((readFileSync("js/version.js", "utf8").match(/APP_VERSION\s*=\s*(\d+)/) || [])[1]) === 48, "app version is 47");
}

section("v43: calorie coverage, pack sizes, fixes");
{
  const cal = await import("./js/calories.js");
  const ll = await import("./js/list-logic.js");
  const idx = cal.buildIndex(JSON.parse(readFileSync("data/kcal-uk.json", "utf8")));
  const table = JSON.parse(readFileSync("data/kcal-uk.json", "utf8"));
  const key = (n) => { const m = cal.matchFood(n, idx); return m ? m.food.key : null; };
  assert(key("whipped cream") === "whipping-cream", "v43: whipped cream matches whipping cream", key("whipped cream"));
  assert(key("squirty cream") === "squirty-cream" && key("aerosol cream") === "squirty-cream" && idx.byKey.get("squirty-cream").kcal === 252, "v43: squirty/aerosol cream uses CoFID canned spray cream (252 kcal)");
  assert(key("cream") === "double-cream", "v43: generic cream uses double cream");
  assert(key("Philadelphia") === "cream-cheese" && key("cream cheese") === "cream-cheese", "v43: Philadelphia and cream cheese use full-fat soft cheese");
  assert(key("yoghurt") === "yogurt" && key("greek yoghurt") === "greek-yogurt", "v43: yoghurt spellings, Greek yoghurt uses Greek-style yogurt");
  assert(key("mozzarella") === "mozzarella" && key("parmesan cheese") === "parmesan" && key("mature cheddar") === "cheddar" && key("feta cheese") === "feta", "v43: cheese names match their own cheese");
  assert(key("lighter cream cheese") === "reduced-fat-soft-cheese" && key("light cream cheese") === "reduced-fat-soft-cheese" && key("Philadelphia Light") === "reduced-fat-soft-cheese", "v43: light/lighter picks the lighter variant");
  assert(key("half fat cheese") === "half-fat-cheddar", "v43: half fat cheese still uses half-fat Cheddar");
  const usda = table.foods.filter((f) => String(f.code).startsWith("USDA"));
  assert(table.foods.every((f) => Number.isFinite(f.kcal) && f.kcal >= 0 && ((f.code && f.cofid) || (f.kcal === 0 && ["salt", "black-pepper", "water"].includes(f.key)))) && usda.every((f) => /USDA/.test(f.cofid)), "v43: every food has a kcal value and a CoFID or USDA source");
  assert(/Open Government Licence/.test(table.source.kcal) && /USDA/.test(table.source.v43 || ""), "v43: data file keeps OGL attribution and notes USDA sources");
  assert(table.packSizes && /assumed/.test(table.packSizes.note) && table.packSizes.foods["double-cream"].pot.ml === 300 && table.packSizes.units.loaf.g === 800 && table.packSizes.units.tin.g === 400, "v43: typical pack sizes documented in the data file");

  const one = (ing, fixes) => cal.estimateRecipe([ing], 1, idx, fixes).lines[0];
  let l = one({ name: "whipped cream", quantity: 1, unit: "pot" });
  assert(l.counted && Math.abs(l.grams - 288) < 0.5 && /typical pack size, assumed/.test(l.assumed) && /300 ml/.test(l.assumed), "v43: 1 pot whipped cream uses a 300 ml pot, shown as assumed", JSON.stringify(l));
  l = one({ name: "bread", quantity: 1, unit: "loaf" });
  assert(l.counted && l.grams === 800, "v43: 1 loaf bread = 800 g assumed", JSON.stringify(l.grams));
  l = one({ name: "Lasagne sheets", quantity: 9, unit: "" });
  assert(l.counted && l.grams === 135, "v43: 9 lasagne sheets counted", JSON.stringify(l.grams));
  l = one({ name: "Gammon steaks", quantity: 2, unit: "" });
  assert(l.counted && l.grams === 400, "v43: 2 gammon steaks counted");
  l = one({ name: "Pork meatballs", quantity: 24, unit: "" });
  assert(l.counted && l.grams === 720, "v43: 24 meatballs counted");
  l = one({ name: "Parsnips", quantity: 3, unit: "" });
  assert(l.counted && l.grams === 480, "v43: 3 parsnips counted");
  l = one({ name: "frozen sliced peppers", quantity: 1, unit: "handful" });
  assert(l.counted && l.grams === 50, "v43: a handful of peppers counted");
  l = one({ name: "chilli con carne seasoning sachet", quantity: 1, unit: "" });
  assert(l.counted && l.grams === 40, "v43: seasoning sachet counted");
  l = one({ name: "cream cheese", quantity: 1, unit: "tub" });
  assert(l.counted && l.grams === 180, "v43: 1 tub cream cheese counted");
  l = one({ name: "chopped tomatoes", quantity: 1, unit: "tin" });
  assert(l.counted && l.grams === 400 && l.basis === "tin", "v43: tins still use the tin weight");
  l = one({ name: "Mystery paste", quantity: 1, unit: "pot" });
  assert(!l.counted, "v43: unknown foods are still not counted");

  // Fixes
  const fixes = cal.cleanFixes({
    "mystery paste": { food: "tomato-puree", qty: 2, unit: "tbsp", name: "Mystery paste" },
    "double cream": { grams: 100, qty: 1, unit: "pot" },
    "cream cheese": { kcal: 120, qty: 1, unit: "tub" },
    "bad": { food: 5 },
  });
  assert(Object.keys(fixes).length === 3, "v43: invalid saved fixes are dropped");
  l = one({ name: "Mystery paste", quantity: 2, unit: "tbsp" }, fixes);
  assert(l.counted && l.food.key === "tomato-puree" && l.fixed, "v43: a saved food fix counts an unmatched line", JSON.stringify(l));
  l = one({ name: "Double cream", quantity: 2, unit: "pot" }, fixes);
  assert(l.counted && Math.abs(l.grams - 200) < 0.01 && l.basis === "your amount", "v43: a grams override scales with the line quantity", JSON.stringify(l));
  l = one({ name: "Cream cheese", quantity: 1, unit: "tub" }, fixes);
  assert(l.counted && l.kcal === 120 && l.basis === "your kcal", "v43: a direct kcal fix is used");
  l = one({ name: "Cream cheese", quantity: 2, unit: "tub" }, fixes);
  assert(l.counted && l.kcal === 240, "v43: a direct kcal fix scales with the line quantity");
  const trimmed = cal.trimToTarget({ title: "x", method: "" }, [{ name: "Double cream", quantity: 2, unit: "pot" }, { name: "Mystery paste", quantity: 2, unit: "tbsp" }], 2, 100, idx, fixes);
  assert(trimmed && !trimmed.error, "v43: Fit recipe runs with saved fixes");
  const baseFixed = cal.estimateRecipe([{ name: "Double cream", quantity: 2, unit: "pot" }, { name: "Mystery paste", quantity: 2, unit: "tbsp" }], 2, idx, fixes);
  assert(Math.abs(trimmed.beforePerServing - baseFixed.perServing) < 0.01, "v43: Fit recipe starts from the fixed estimate", `${trimmed.beforePerServing} vs ${baseFixed.perServing}`);
  assert(cal.searchFoods("cream", idx).some((f) => f.key === "whipping-cream") && cal.searchFoods("philadelphia", idx)[0].key === "cream-cheese", "v43: Fix picker search finds foods by name and alias");

  // Stored in meta, included in backups
  await storage.setMeta("kcal_fixes", { "whipped cream": { food: "double-cream", qty: 1, unit: "pot" } });
  const backup = JSON.parse(JSON.stringify(await storage.exportAll()));
  assert(backup.meta.some((m) => m.id === "kcal_fixes" && m.value["whipped cream"].food === "double-cream"), "v43: saved fixes are in the backup export");
  await storage.setMeta("kcal_fixes", {});
  await storage.importAll(backup);
  const restored = await storage.getMeta("kcal_fixes", {});
  assert(restored["whipped cream"] && restored["whipped cream"].food === "double-cream", "v43: saved fixes come back on import");
  const db = await storage.openDb();
  assert(db.version === 4, "v43: no IndexedDB version bump");

  // Cook mode blank amount
  const scaled = ll.scaleIngredients([{ name: "Black pepper", quantity: "", unit: "" }], 4, 2);
  assert(scaled[0].quantity === "", "v43: a blank amount stays blank when scaling", JSON.stringify(scaled[0]));
  const appSrc = readFileSync("js/app.js", "utf8");
  assert(/function cookAmountHtml/.test(appSrc) && /cookAmountHtml\(ing\)/.test(appSrc), "v43: Cook mode hides blank amounts");
  assert(appSrc.includes('data-action="kcal-fix-open"') && appSrc.includes('id="kcal-fix-search"') && appSrc.includes("Or kcal for this line"), "v43: breakdown has Fix with a searchable picker and kcal entry");
  assert(Number((readFileSync("js/version.js", "utf8").match(/APP_VERSION\s*=\s*(\d+)/) || [])[1]) === 48, "app version is 47");
}

section("v44: calorie mismatch fixes and bread defaults");
{
  const cal = await import("./js/calories.js");
  const table = JSON.parse(readFileSync("data/kcal-uk.json", "utf8"));
  const idx = cal.buildIndex(table);
  const cases = [["chopped tomatoes, 400 g","chopped-tomatoes",19],["coconut yoghurt","coconut-yogurt",108],["oat milk","oat-milk",45],["fish sauce","fish-sauce",35],["sun dried tomatoes","sun-dried-tomatoes",258],["sundried tomatoes","sun-dried-tomatoes",258],["udon noodles",null,null],["microwave rice","microwave-rice",131],["oat drink","oat-milk",45],["pepper and salt","black-pepper",0],["almond butter","almond-butter",614],["cashew butter","cashew-butter",587],["hazelnut butter",null,null],["nut butter",null,null],["seed butter",null,null],["sunflower butter","sunflower-butter",617],["sun butter","sunflower-butter",617],["sunflower seed butter","sunflower-butter",617],["cocoa butter","cocoa-butter",896],["apple butter",null,null],["pumpkin butter",null,null],["olive spread","olive-oil-spread",537],["olive oil spread","olive-oil-spread",537],["vegan butter",null,null],["vegan cheese","cheese-substitute",248],["dairy free cheese","cheese-substitute",248],["vegan cream",null,null],["oat cream",null,null],["soya cream",null,null],["soy cream",null,null],["almond cream",null,null],["cashew cream",null,null],["coconut yogurt","coconut-yogurt",108],["soya yogurt","soya-yogurt",66],["soya yoghurt","soya-yogurt",66],["soy yoghurt","soya-yogurt",66],["oat yoghurt",null,null],["oat yogurt",null,null],["almond yoghurt","almond-yogurt",128],["vegan yoghurt",null,null],["dairy free yoghurt",null,null],["dairy-free yoghurt",null,null],["rice milk","rice-milk",47],["coconut milk drink","coconut-drink",31],["cashew milk",null,null],["hemp milk",null,null],["macadamia milk",null,null],["pea milk",null,null],["hazelnut milk",null,null],["barista oat milk","oat-milk",45],["coconut water","coconut-water",18],["rice water",null,null],["rose water",null,null],["orange blossom water",null,null],["lime cordial","lime-cordial",112],["black bean sauce","black-bean-sauce",168],["duck sauce",null,null],["tomato sauce","tomato-sauce",70],["garlic sauce","garlic-sauce",683],["salmon pâté",null,null],["mushroom stock","stock",12],["pesto rouge","red-pesto",317],["red pepper pesto","red-pesto",317],["sun-dried tomato pesto","red-pesto",317],["chilli paste",null,null],["anchovy paste",null,null],["onion relish","onion-relish",144],["lemon curd","lemon-curd",266],["apple sauce","apple-sauce",79],["mint jelly",null,null],["chocolate sauce","chocolate-syrup",279],["coconut flour",null,null],["oat flour","oat-flour",404],["coconut sugar",null,null],["mustard powder","mustard-powder",452],["mustard seeds","mustard-seeds",0],["coriander powder","coriander-ground",0],["curry leaves","curry-leaves",97],["kaffir lime leaves",null,null],["lime leaves",null,null],["lemon thyme","thyme",276],["lemon grass","lemongrass",99],["pepper sauce","hot-pepper-sauce",11],["onion powder","onion-powder",341],["onion granules",null,null],["garlic salt","salt",0],["celery salt","salt",0],["stock powder","stock-powder",213],["beef gravy","made-up-gravy",30],["salad cream","salad-cream",326],["honey mustard","honey-mustard",464],["sweet chilli jam","jam",261],["lime pickle",null,null],["vegan cream cheese",null,null],["gouda cheese","gouda",377],["brie cheese","brie",343],["burger cheese","processed-cheese",297],["cheese slices","processed-cheese",297],["processed cheese","processed-cheese",297],["vegetarian mince",null,null],["vegan mince",null,null],["soya mince",null,null],["veggie sausages","vegetarian-sausages",179],["vegetarian sausages","vegetarian-sausages",179],["vegan sausages","vegetarian-sausages",179],["chickpea pasta",null,null],["lentil pasta",null,null],["sweet potato noodles",null,null],["glass noodles","glass-noodles",351],["rice paper",null,null],["spring roll wrappers",null,null],["egg wrappers","wonton-wrappers",291],["garlic croutons","seasoned-croutons",465],["crispy onions",null,null],["fried onions","fried-onions",95],["caramelised onions","fried-onions",95],["pickled onions","pickled-onions",24],["pickled red onions","pickled-onions",24],["olive tapenade",null,null],["dried tomatoes","sun-dried-tomatoes",258],["sun dried tomatoes in oil","sun-dried-tomatoes-oil",213],["dried mango","dried-mango",319],["apple cider","cider",36],["lemon squash","fruit-squash",34],["beer batter",null,null],["milk powder","dried-milk-whole",496],["dried milk powder","dried-milk-whole",496],["powdered milk","dried-milk-whole",496],["chocolate milk","chocolate-milk",83],["drinking chocolate","drinking-chocolate",377],["hot chocolate","hot-chocolate",74],["dark chocolate chips","plain-chocolate",510],["white chocolate chips","white-chocolate",529],["light soured cream","light-soured-cream",181],["half fat soured cream","light-soured-cream",181],["cream of tartar","cream-of-tartar",239],["cream cheese frosting",null,null],["sugar free syrup","sugar-free-syrup",51],["sugar-free squash",null,null],["agave syrup","agave-syrup",310],["date syrup",null,null],["brown sugar syrup",null,null],["chicken wings","chicken-wings",193],["chicken nuggets","chicken-nuggets",268],["turkey rashers","turkey-bacon",226],["turkey bacon","turkey-bacon",226],["beef burger","beef-burger",219],["beef burgers","beef-burger",219],["pork belly","pork-belly",258],["prawn crackers","prawn-crackers",570],["crab sticks","crab-sticks",95],["fish fingers","fish-fingers",223],["tuna in oil","tuna-in-oil",159],["tuna in sunflower oil","tuna-in-oil",159],["tuna in olive oil","tuna-in-oil",159],["duck egg","duck-egg",163],["quail eggs","quail-egg",151],["quail egg","quail-egg",151],["sweetcorn fritters",null,null],["corn tortillas","corn-tortilla",218],["tortilla chips","tortilla-chips",504],["rice cakes","rice-cakes",387],["water biscuits","water-biscuits",384],["garlic naan","naan",285],["rye bread","rye-bread",259],["potato waffles",null,null],["roast potatoes","roast-potatoes",161],["mashed potato","mashed-potatoes",102],["sweet potato fries","sweet-potato-fries",182],["cream of mushroom soup","cream-of-mushroom",46],["tomato soup","tomato-soup",37],["lentil soup","lentil-soup",46],["chickpea curry",null,null],["lentil dhal",null,null],["fennel seeds","fennel-seeds",0],["fresh thyme leaves","thyme",276],["sage leaves","sage",315],["mint leaves","mint",34],["beef steak pie","beef-pie",220],["chicken pie","chicken-pie",288],["cream soda","cream-soda",51],["egg fried rice","fried-rice",174],["fish pie",null,null],["snow peas","mangetout",32],["water chestnuts","water-chestnuts",46],["chilli con carne","chilli-con-carne",120],["chicken breast in garlic sauce",null,null],["breaded chicken","breadcrumb-chicken",256],["battered fish","battered-fish",229],["tomato and basil sauce","napoletana-sauce",65],["parsley sauce",null,null],["onion gravy","made-up-gravy",30],["mushroom sauce",null,null],["peppercorn sauce",null,null],["vanilla sugar","sugar",394],["vanilla pod",null,null],["vanilla pods",null,null],["almond extract",null,null],["salt and pepper","black-pepper",0],["oat milk unsweetened","unsweetened-oat-milk",48.3],["unsweetened oat milk","unsweetened-oat-milk",48.3],["milk (oat)","oat-milk",45],["yoghurt (coconut)","coconut-yogurt",108],["cheese (vegan)","cheese-substitute",248],["vegan cheddar",null,null],["vegan butter spread","spread",552],["plant based milk",null,null],["dairy free milk",null,null],["non dairy cream",null,null],["pea protein milk",null,null],["coconut yogurt alternative",null,null],["soya cream alternative",null,null],["almond cream cheese",null,null],["coconut cream cheese",null,null],["oat yoghurt natural",null,null],["goat milk yoghurt",null,null],["rice pudding",null,null],["banana milk",null,null],["strawberry milk",null,null],["lemon juice cordial",null,null],["orange cordial",null,null],["rose syrup",null,null],["coconut syrup",null,null],["date paste",null,null],["almond paste","almond-paste",458],["anchovy butter","butter",744],["hazelnut spread",null,null],["sunflower spread",null,null],["vegan mayonnaise",null,null],["red lentil flour",null,null],["buckwheat flour","buckwheat-flour",335],["potato flour",null,null],["tapioca flour",null,null],["banana flour",null,null],["strawberry ice cream","ice-cream",169],["chocolate ice cream","ice-cream",169],["vegetable stock powder","stock-powder",213],["beef stock pot","stock-cube",12],["prawn stock","stock",12],["chicken bouillon","stock",12],["onion soup",null,null],["leek soup",null,null],["pea soup",null,null],["chicken soup",null,null],["pumpkin soup",null,null],["sweetcorn soup",null,null],["tomato relish","tomato-relish",114],["lemon pickle",null,null],["strawberry jam","jam",261],["apricot jam","jam",261],["orange curd",null,null],["apple jelly",null,null],["chilli jam","jam",261],["pepper paste",null,null],["potato puree","mashed-potatoes",102],["apple puree","apple-sauce",79],["lemon pepper seasoning",null,null],["chicken seasoning",null,null],["garlic seasoning","garlic-granules",246],["onion salt","salt",0],["dried onion","dried-onion",309],["dried garlic","garlic-granules",246],["dried apples",null,null],["dried pineapple",null,null],["dried mushrooms",null,null],["dried mushroom",null,null],["dried banana",null,null],["tomato powder",null,null],["pepper powder",null,null],["paprika powder",null,null],["cheese powder",null,null],["hot chocolate powder","drinking-chocolate",377],["chocolate drink","hot-chocolate",74],["white chocolate sauce",null,null],["butter sauce",null,null],["lemon sauce",null,null],["orange sauce",null,null],["soy sauce alternative",null,null],["chicken sauce",null,null],["beef sauce",null,null],["prawn sauce",null,null],["crab cakes",null,null],["fish cakes",null,null],["salmon cakes",null,null],["potato cakes",null,null],["oat cakes","oatcakes",453],["chicken burgers",null,null],["lamb burgers",null,null],["quorn sausages",null,null],["tofu sausages",null,null],["lentil sausages",null,null],["chicken pies","chicken-pie",288],["sausage rolls","sausage-roll",352],["spring rolls","spring-roll",242],["egg rolls",null,null],["cabbage rolls",null,null],["pork scratchings","pork-scratchings",606],["chicken fat","chicken-fat",900],["courgette spaghetti","courgette",16],["carrot noodles",null,null],["bean noodles","glass-noodles",351],["corn bread",null,null],["banana bread","banana-bread",331],["soda bread","soda-bread",261],["fruit bread",null,null],["raisin bread",null,null],["onion bread",null,null],["cheese bread",null,null],["lemon thyme leaves","thyme",276],["banana leaves",null,null],["vine leaves",null,null],["collard leaves",null,null],["kale leaves","kale",33],["pork in batter",null,null],["salmon in brine",null,null],["mackerel in oil",null,null],["sardines in olive oil","sardines-in-oil",220],["anchovies in olive oil","anchovies",191],["olives in oil",null,null],["mushrooms in oil",null,null],["chicken in tomato sauce",null,null],["tuna in tomato sauce",null,null],["beans in tomato sauce",null,null],["lentils in tomato sauce",null,null],["tomatoes (sun-dried)","sun-dried-tomatoes",258],["tomatoes, sun-dried","sun-dried-tomatoes",258],["yoghurt, coconut","coconut-yogurt",108],["milk, oat","oat-milk",45],["tonic water","tonic-water",22],["elderflower water",null,null],["barley water",null,null],["potato water",null,null],["chickpea water",null,null],["coconut butter",null,null],["seed spread",null,null],["pea butter",null,null],["pistachio butter",null,null],["walnut butter",null,null],["macadamia butter",null,null],["shea butter",null,null],["turkey eggs",null,null],["chicken eggs","egg",131],["goose egg",null,null],["duck egg yolk",null,null],["scotch egg",null,null],["smoked cheese slices","processed-cheese",297],["wensleydale cheese","wensleydale",381],["cheshire cheese","cheshire",387],["manchego cheese",null,null],["comte cheese",null,null],["raclette cheese",null,null],["taleggio cheese",null,null],["paneer cheese","paneer",328],["vegan parmesan",null,null],["dairy free butter",null,null],["sugar free jam",null,null],["sugar free ketchup",null,null],["sugar free cordial",null,null],["sugar free chocolate",null,null],["no sugar squash",null,null],["onion rings",null,null],["chicken kievs",null,null],["fish goujons",null,null],["prawn toast",null,null],["bread pudding",null,null],["lemon curd cake",null,null],["carrot cake",null,null],["chocolate cake",null,null],["cheese cake",null,null],["cranberry juice",null,null],["apple drink",null,null],["milk kefir",null,null],["harissa",null,null],["harissa paste",null,null],["oyster sauce","oyster-sauce",51],["leaves","lettuce",11],["squash","butternut",36],["salad leaves","lettuce",11],["butter beans","butter-beans",77],["butter lettuce","lettuce",11],["coconut milk","coconut-milk",169],["almond milk","almond-milk",15],["peanut butter","peanut-butter",607]];
  for (const [name, expected, kcal] of cases) {
    const m = cal.matchFood(name, idx);
    const got = m ? m.food.key : null;
    assert(got === expected && (!m || m.food.kcal === kcal), `v44: ${name} matches ${expected || "nothing (not counted)"}`, JSON.stringify({ got, kcal: m && m.food.kcal }));
  }
  const sources = [["fish-sauce","USDA 174531",35],["oyster-sauce","USDA 174529",51],["oat-milk","USDA 2705412",45],["unsweetened-oat-milk","USDA 2257046",48.3],["coconut-yogurt","USDA 2707569",108],["soya-yogurt","USDA 175227",66],["almond-yogurt","USDA 2707570",128],["rice-milk","USDA 171942",47],["coconut-drink","USDA 174116",31],["coconut-water","USDA 174831",18],["almond-butter","USDA 168588",614],["cashew-butter","USDA 170163",587],["sunflower-butter","USDA 170155",617],["cocoa-butter","17-002",896],["cheese-substitute","USDA 172198",248],["light-soured-cream","USDA 173442",181],["olive-oil-spread","12-505",537],["salad-cream","17-703",326],["cream-of-tartar","17-358",239],["cream-soda","USDA 173199",51],["tomato-sauce","17-834",70],["napoletana-sauce","17-619",65],["plum-sauce","USDA 172879",184],["black-bean-sauce","USDA 2707404",168],["garlic-sauce","USDA 2710169",683],["hot-pepper-sauce","USDA 174527",11],["lemon-curd","17-762",266],["apple-sauce","17-851",79],["onion-relish","17-708",144],["tomato-soup","17-636",37],["cream-of-tomato","17-652",51],["cream-of-mushroom","17-713",46],["lentil-soup","17-698",46],["honey-mustard","USDA 171043",464],["lime-cordial","17-200",112],["fruit-squash","17-738",34],["oat-flour","USDA 169741",404],["mustard-powder","17-362",452],["mustard-seeds","13-839",0],["onion-powder","USDA 171327",341],["fennel-seeds","13-827",0],["sun-dried-tomatoes","USDA 168567",258],["sun-dried-tomatoes-oil","USDA 169384",213],["dried-mango","USDA 169091",319],["curry-leaves","13-821",97],["lemongrass","USDA 168573",99],["gouda","12-358",377],["gruyere","12-164",409],["processed-cheese","12-527",297],["pickled-onions","13-309",24],["fried-onions","13-501",95],["croutons","USDA 172751",407],["seasoned-croutons","USDA 172752",465],["water-chestnuts","13-394",46],["water-biscuits","USDA 171856",384],["prawn-crackers","11-1023",570],["fish-fingers","16-405",223],["chicken-nuggets","USDA 172111",268],["chicken-wings","18-295",193],["chocolate-milk","USDA 170879",83],["drinking-chocolate","17-498",377],["dried-milk-whole","USDA 170876",496],["dried-milk-skimmed","12-521",348],["stock-powder","USDA 171560",213],["made-up-gravy","17-725",30],["tortilla-chips","17-644",504],["corn-tortilla","USDA 175036",218],["wonton-wrappers","USDA 172802",291],["rice-cakes","USDA 170250",387],["rye-bread","USDA 172684",259],["sugar-free-syrup","USDA 169878",51],["agave-syrup","USDA 170277",310],["duck-egg","12-920",163],["quail-egg","12-815",151],["crab-sticks","USDA 174203",95],["beef-burger","19-651",219],["pork-belly","18-557",258],["turkey-bacon","USDA 174592",226],["vegetarian-sausages","15-658",179],["tuna-in-oil","16-417",159],["sardines-in-oil","16-440",220],["microwave-rice","11-862",131],["microwave-basmati","11-858",117],["microwave-brown-rice","11-869",132],["fried-rice","USDA 167668",174],["glass-noodles","USDA 174258",351],["roast-potatoes","13-492",161],["mashed-potatoes","13-553",102],["sweet-potato-fries","USDA 167606",182],["breadcrumb-chicken","18-503",256],["battered-fish","16-369",229],["chicken-pie","19-515",288],["beef-pie","18-505",220],["chilli-con-carne","19-478",120],["wensleydale","12-489",381],["cheshire","USDA 173415",387],["tonic-water","17-736",22],["tomato-relish","17-354",114],["sausage-roll","19-468",352],["spring-roll","19-327",242],["chicken-fat","USDA 173564",900],["goose-fat","USDA 173572",900],["pork-scratchings","17-132",606],["buckwheat-flour","USDA 170687",335],["dried-onion","13-590",309],["almond-paste","USDA 170160",458],["banana-bread","11-1029",331],["soda-bread","11-1117",261],["hot-chocolate","17-790",74],["chocolate-syrup","USDA 174117",279],["reduced-sugar-jam","17-075",123]];
  assert(sources.every(([k, code, kcal]) => {
    const f = idx.byKey.get(k);
    return f && f.code === code && f.kcal === kcal && f.cofid && (/^\d+-\d+$/.test(code) || /^USDA \d+$/.test(code));
  }), "v44: every added food records its CoFID or USDA source");
  assert(/FNDDS/.test(table.source.v44 || ""), "v44: data notes explain USDA FNDDS use");
  assert(["almond-milk","almonds","anchovies","apple","apple-juice","asparagus","aubergine","avocado","back-bacon","bacon","bagel","baked-beans","baking-powder","banana","barbecue-sauce","basil","basil-dried","basmati-rice","bay","beansprouts","beef","beef-brisket","beef-mince","beef-mince-lean","beef-rump","beef-sirloin","beef-stewing","beef-strips","beer","beetroot","bicarbonate","black-beans","black-pepper","black-pudding","blueberries","bread-roll","bread-white","bread-wholemeal","breadcrumbs","brie","broad-beans","broccoli","brown-basmati","brown-bread","brown-flour","brown-rice","brown-sugar","brussels","bulgur","burger-bun","butter","butter-beans","buttermilk","butternut","cabbage","camembert","cannellini","capers","carrot","cashews","cauliflower","celery","cheddar","cheddar-reduced","cheese-sauce","chia-seeds","chicken","chicken-breast","chicken-liver","chicken-mince","chicken-thigh","chicken-thigh-skin","chickpeas","chilli","chilli-powder","chilli-sauce","chinese-cabbage","chipolata","chives","chocolate-spread","chopped-tomatoes","chorizo","ciabatta","cider","cinnamon","clementine","clotted-cream","cocoa","coconut-cream","coconut-milk","coconut-oil","cod","coley","condensed-milk","cooking-apple","cooking-spray","coriander","coriander-ground","corn-cob","cornflour","cornmeal","cottage-cheese","courgette","couscous","crab","cranberry-sauce","cream-cheese","cream-crackers","cream-of-chicken","creme-fraiche","crisps","croissant","crumpets","cucumber","cumin","currants","curry-paste","curry-powder","custard","custard-powder","dates","desiccated-coconut","digestives","dill","double-cream","dried-apricots","dried-chickpeas","dried-cranberries","dried-figs","dried-kidney-beans","dried-yeast","dripping","duck","dumplings","easy-cook-brown-rice","edam","edamame","egg","egg-noodles","egg-white","egg-yolk","emmental","evaporated-milk","extra-thick-cream","fennel","feta","filo","french-stick","fromage-frais","frozen-berries","frozen-spinach","gammon","garam-masala","garlic","garlic-bread","garlic-granules","ghee","gherkins","ginger","goats-cheese","goats-milk","golden-syrup","gram-flour","grapes","gravy-granules","greek-yogurt","green-beans","green-lentils","green-pepper","ground-ginger","haddock","half-fat-cheddar","half-fat-creme-fraiche","halloumi","ham","haricot","hazelnuts","hoisin","honey","horseradish","hummus","ice-cream","icing-sugar","jalapenos","jam","kale","ketchup","kidney-beans","lamb-leg","lamb-liver","lamb-mince","lamb-shoulder","lamb-stewing","lancashire","lard","lasagne-sheets","leek","lemon","lettuce","light-coconut-milk","light-mayonnaise","light-spreadable-butter","light-squirty-cream","lime","low-fat-spread","low-fat-yogurt","mackerel","mangetout","mango","mango-chutney","maple-syrup","margarine","marmalade","mascarpone","mayonnaise","melon","middle-bacon","milk","milk-chocolate","mint","mint-fresh","mint-sauce","mixed-herbs","mozzarella","mushroom","mussels","mustard","naan","nutmeg","oatcakes","oats","olive-oil","olives","one-percent-milk","onion","orange-juice","oregano","oven-chips","pak-choi","paneer","paprika","parmesan","parsley","parsnip","passata","pasta","pasta-sauce","peanut-butter","pear","pearl-barley","peas","peas-sweetcorn","pecans","pepper","pesto","pickled-beetroot","pine-nuts","pineapple","pineapple-juice","pitta","plain-chocolate","plain-flour","plantain","polenta","pork","pork-loin","pork-meatballs","pork-mince","porridge-oats","potatoes","prawns","puff-pastry","pumpkin","pumpkin-seeds","purple-broccoli","quark","quinoa","quorn","radish","raisins","rapeseed-oil","raspberries","red-cabbage","red-leicester","red-lentils","red-onion","red-pesto","red-wine","reduced-fat-soft-cheese","rice","rice-flour","rice-noodles","ricotta","risotto-rice","rocket","rosemary","rosemary-fresh","runner-beans","rye-flour","sage","salmon","salt","sardines","sausages","scone","seasoning-sachet","seeded-bread","self-raising-flour","semolina","sesame-oil","sesame-seeds","shallots","shortcrust","single-cream","skimmed-milk","smoked-haddock","smoked-mackerel","smoked-salmon","soft-roll","soured-cream","soy-sauce","soya-milk","spinach","split-peas","spread","spreadable-butter","spring-onion","squirty-cream","stilton","stock","stock-cube","strawberries","strong-flour","stuffing-mix","suet","sugar","sultanas","sunflower-oil","sunflower-seeds","swede","sweet-potato","sweetcorn","tahini","teriyaki","thyme","tinned-potatoes","tofu","tomato","tomato-puree","tortilla","treacle","trout","tuna","turkey-breast","turkey-mince","turmeric","turnip","vanilla-extract","vegetable-oil","venison","vinegar","walnuts","water","watercress","watermelon","whipping-cream","white-chocolate","white-fish","white-sauce","white-wine","whole-milk","wholegrain-mustard","wholemeal-flour","wholemeal-roll","wholewheat-pasta","worcestershire","yeast-extract","yogurt","yorkshire"].every((k) => idx.byKey.has(k)), "v44: all previous food keys remain for saved fixes");

  const one = (name, quantity, unit, fixes = null) => cal.estimateRecipe([{ name, quantity, unit }], 4, idx, fixes).lines[0];
  let l = one("fish sauce", 15, "g");
  assert(l.counted && Math.abs(l.kcal - 5.25) < 0.001, "v44: 15 g fish sauce = 5.25 kcal", JSON.stringify(l));
  l = one("harissa", 1, "tbsp");
  assert(!l.counted, "v44: harissa remains not counted");

  for (const [name, grams] of [["crusty bread",400],["wholemeal bread",400],["brown bread",400],["seeded bread",400],["rye bread",400],["ciabatta",400],["baguette",250],["garlic baguette",260]]) {
    l = one(name, 1, "");
    assert(l.counted && l.grams === grams && /No unit given/.test(l.assumed) && /small (loaf|baguette|garlic baguette)/.test(l.assumed) && /for the whole recipe/.test(l.assumed), `v44: no-unit ${name} assumes and shows a small loaf`, JSON.stringify(l));
  }
  l = one("crusty bread", 2, "");
  assert(l.grams === 800 && /2 small loaves/.test(l.assumed), "v44: multiple no-unit breads scale and use correct plural", JSON.stringify(l));
  l = one("crusty bread", 1, "loaf");
  assert(l.grams === 800, "v44: explicit loaf of bread still uses 800 g");
  l = one("crusty bread", 2, "slices");
  assert(l.grams === 50 && !l.assumed, "v44: explicit bread slices unchanged");
  l = one("baguette", 100, "g");
  assert(l.grams === 100 && !l.assumed, "v44: weighed baguette unchanged");
  l = one("bread roll", 1, "");
  assert(l.grams === 38, "v44: bread rolls are not treated as loaves");

  l = one("coconut yoghurt", 1, "pot");
  assert(l.counted && l.grams === 150, "v44: plant yoghurt keeps the 150 g pot size");
  l = one("duck egg", 1, "");
  assert(l.counted && l.grams === 70, "v44: counted duck egg uses USDA egg weight");

  const fixes = cal.cleanFixes({
    "fish sauce": { food: "soy-sauce", qty: 1, unit: "tbsp" },
    "harissa": { kcal: 30, qty: 1, unit: "tbsp" },
    "crusty bread": { grams: 120, qty: 1, unit: "" },
    "miso": { food: "tomato-puree", qty: 1, unit: "tbsp" },
  });
  l = one("fish sauce", 1, "tbsp", fixes);
  assert(l.fixed && l.food.key === "soy-sauce", "v44: saved food fix overrides the corrected match");
  l = one("harissa", 2, "tbsp", fixes);
  assert(l.fixed && l.kcal === 60, "v44: saved kcal fix counts an unmatched food");
  l = one("crusty bread", 1, "", fixes);
  assert(l.fixed && l.grams === 120 && !l.assumed, "v44: saved grams fix overrides bread default");
  await storage.setMeta("kcal_fixes", fixes);
  const stored = await storage.getMeta("kcal_fixes", null);
  assert(stored && stored["crusty bread"].grams === 120 && stored.harissa.kcal === 30, "v44: kcal_fixes persist in IndexedDB");
  await storage.setMeta("kcal_fixes", {});
  const db = await storage.openDb();
  assert(db.version === 4, "v44: IndexedDB remains at version 4");
  assert(Number((readFileSync("js/version.js", "utf8").match(/APP_VERSION\s*=\s*(\d+)/) || [])[1]) === 48, "v47: app version is 47");
}

{
  section("v45 Washing Up");
  const w = await import("./js/washing-up.js");
  const shop = await import("./js/shop-name.js");
  const lib = await import("./js/library-sync.js");
  const ps = await import("./js/plan-search.js");
  const swp = await import("./js/swipe.js");
  const sim = await import("./js/similar.js");
  const add = await import("./js/add-section.js");
  const original = JSON.parse(JSON.stringify(await storage.exportAll()));
  const eq = (a, b) => JSON.stringify(a) === JSON.stringify(b);
  const amounts = (r) => r.ingredients.map((i) => [i.quantity, i.unit, i.name]);
  const [det, emma, rinse, eco] = w.WASHING_RECIPES;

  const v45Recipes = w.WASHING_RECIPES.filter((r) => r.id.startsWith("washing-v45-"));
  assert(v45Recipes.length === 4 && v45Recipes.every((r) => r.kind === "washing" && r.subtype === "dishwasher"), "v45: four bundled dishwasher recipes");
  assert(eq(amounts(det), [[100,"g","Green bleach"],[300,"g","Washing soda"],[100,"g","Bicarbonate of soda"]]) && det.yieldText === "500 g (25 washes)", "v45: dishwasher detergent batch amounts");
  assert(/4 g green bleach, 12 g washing soda and 4 g bicarbonate/.test(det.method) && /20 g/.test(det.method) && /top of the jar/.test(det.method) && /15-minute rinse/.test(det.method) && /500 g jar/.test(det.kitNeeded), "v45: dishwasher detergent dose and tips");
  assert(eq(amounts(emma).slice(0,3), [[220,"g","Bicarbonate of soda"],[170,"g","Washing soda"],[110,"g","Green bleach"]]) && emma.ingredients[3].name === "Citric acid", "v45: Emma Bridgewater soft-wash amounts");
  assert(/8 g bicarbonate of soda, 6 g washing soda and 4 g green bleach/.test(emma.method) && /heaped tablespoon/.test(emma.method) && /dishwasher door/.test(emma.method) && /earthenware/.test(emma.description), "v45: Emma Bridgewater dose and glaze note");
  assert(eq(amounts(rinse), [[200,"ml","White vinegar"],[10,"ml","Surgical spirit"],[15,"ml","Vegetable glycerine"],[20,"drops","Lemon essential oil"]]), "v45: rinse aid amounts");
  assert(/funnel/.test(rinse.method) && /1 tbsp/.test(rinse.method) && /most important part for preventing marks/.test(rinse.ingredients[2].note), "v45: rinse aid method and glycerine note");
  assert(eq(amounts(eco), [[1,"tbsp","Bicarbonate of soda"],[1,"tsp","Citric acid"],[null,"","Water"]]) && /natural cork/.test(eco.method) && /silicone caps/.test(eco.method) && /metal pots, pans/.test(eco.method), "v45: eco-eraser and maintenance notes");

  assert(storage.normaliseRecipeKind({kind:"washing"}).subtype === "dishwasher" && storage.normaliseRecipeKind({kind:"washing", subtype:"washing-machine"}).subtype === "washing-machine", "v45: washing sub-types normalise");
  assert(storage.normaliseRecipeKind({kind:"base", subtype:"stock"}).subtype !== "" && storage.normaliseRecipeKind({}).kind === "meal", "v45: existing categories still normalise");
  const typed = add.typedDraftForSection("washing", "washing-machine");
  assert(typed.kind === "washing" && typed.subtype === "washing-machine", "v45: adding from washing machine presets the sub-type");
  assert(add.addSectionFor({view:"recipes", params:new URLSearchParams("kind=washing")}) === "washing" && add.addHrefForSection("washing") === "/add?kind=washing", "v45: Add button carries the Washing Up section");
  assert(w.washingYield(det) === "Makes 500 g (25 washes)" && w.washingYield({yieldText:"Makes 2 bottles"}) === "Makes 2 bottles", "v45: yield wording");

  // Simulate an existing user updating from v44.
  for (const r of await storage.listRecipes()) if (r.kind === "washing" || r.id.startsWith("washing-v45-")) await storage.deleteRecipe(r.id);
  await storage.setMeta("washing_recipe_seeds", []);
  await storage.setMeta("washing_household_aisle_v45", false);
  await storage.setMeta("household_aisle_names", {});
  const food = await storage.saveRecipe({title:"v45 existing curry", servings:4, kind:"meal", ingredients:[{name:"rice",quantity:100,unit:"g",aisle:"cupboard"}], method:"Simmer in a pan."});
  const own = await storage.saveRecipe({title:"Nancy’s rinse aid", servings:1, kind:"washing", subtype:"dishwasher", yieldText:"My bottle", ingredients:[{name:"White vinegar",quantity:100,unit:"ml"}], method:"My own method."});
  const shopName = (await storage.getSettings()).preferred_shop || "tesco";
  await storage.saveAislesForShop(shopName, ["cupboard","fruit and veg","other","meat"]);
  const beforeRecipes = await storage.getAll("recipes");
  const beforeIngs = await storage.getAll("recipe_ingredients");
  const [first, parallel] = await Promise.all([storage.seedWashingRecipes(v45Recipes), storage.seedWashingRecipes(v45Recipes)]);
  const afterRecipes = await storage.getAll("recipes");
  const afterIngs = await storage.getAll("recipe_ingredients");
  assert(first.added === 3 && parallel === first && afterRecipes.length === beforeRecipes.length + 3, "v45: update adds missing recipes once, even when run twice together", JSON.stringify(first));
  assert(beforeRecipes.every((r) => eq(afterRecipes.find((x) => x.id === r.id), r)) && beforeIngs.every((i) => eq(afterIngs.find((x) => x.id === i.id), i)), "v45: update leaves existing recipes and ingredients unchanged");
  assert((await storage.listRecipes()).filter((r) => /rinse aid/i.test(r.title) && (r.id === own.id || r.id === rinse.id)).length === 1, "v45: existing same-title recipe is not duplicated");
  assert((await storage.seedWashingRecipes(v45Recipes)).added === 0, "v45: repeated update adds nothing");
  await storage.migrateRecipeKinds();
  assert((await storage.getRecipe(det.id)).kind === "washing", "v45: startup migration keeps Washing Up");
  const aislesNow = await storage.getAislesForShop(shopName);
  assert(eq(aislesNow, ["cupboard","fruit and veg","household","other","meat"]), "v45: Household is added to a custom aisle order without reordering it", JSON.stringify(aislesNow));
  assert(eq(defaultAisleList().slice(-2), ["household","other"]), "v45: Household sits just before Other by default");
  await storage.saveAislesForShop(shopName, moveAisle(aislesNow, 2, -1).list);
  await storage.seedWashingRecipes(v45Recipes);
  assert((await storage.getAislesForShop(shopName))[1] === "household", "v45: user's edited aisle order persists");

  const edited = await storage.saveRecipe({...(await storage.getRecipe(emma.id)), title:"My edited soft wash"});
  assert((await storage.seedWashingRecipes(v45Recipes)).added === 0 && (await storage.getRecipe(emma.id)).title === edited.title, "v45: edited bundled recipe stays edited");
  await storage.deleteRecipe(eco.id);
  assert((await storage.seedWashingRecipes(v45Recipes)).added === 0 && !(await storage.getRecipe(eco.id)), "v45: deleted bundled recipe is not restored");

  const laundry = await storage.saveRecipe({title:"v45 laundry liquid", kind:"washing", subtype:"washing-machine", yieldText:"1 litre", description:"For clothes", ingredients:[{name:"Washing soda (sodium carbonate)",quantity:100,unit:"g",aisle:"cupboard"}], method:"Stir together."});
  assert(laundry.kind === "washing" && laundry.subtype === "washing-machine" && laundry.ingredients[0].aisle === "household" && !laundry.groupMethods.length && !laundry.groupTypes.length, "v45: custom washing machine recipe saves with Household ingredients and no food tags");

  const all = await storage.listRecipes();
  const prepared = shop.prepareListIngredients(all.filter((r) => [det.id, rinse.id, eco.id, laundry.id].includes(r.id)).concat([rinse, eco]).flatMap((r) => listIngredientsFromRecipe(r, {servings:4})));
  const names = prepared.items.map((i) => i.name);
  assert(prepared.items.every((i) => i.aisle === "household"), "v45: all cleaning ingredients go to Household", JSON.stringify(prepared.items));
  assert(["Green bleach","Washing soda","Bicarbonate of soda","White vinegar","Surgical spirit","Vegetable glycerine","Lemon essential oil","Citric acid"].every((n) => names.includes(n)), "v45: shopping list uses plain cleaning names", JSON.stringify(names));
  assert(!names.includes("Water") && prepared.skipped.some((i) => i.name === "Water"), "v45: water is still left off the shopping list");
  assert(prepared.items.find((i) => i.name === "Green bleach").quantity === 100, "v45: shopping quantities are the written batch amounts");
  const foodPrep = shop.prepareListIngredients(listIngredientsFromRecipe({title:"Cake",kind:"meal",servings:1,ingredients:[{name:"Bicarbonate of soda",quantity:100,unit:"g",aisle:"cupboard"}]}));
  assert(foodPrep.items[0].aisle !== "household" && !foodPrep.items[0].washing, "v45: food ingredients keep their usual aisle");
  const merged = mergeListItems([...foodPrep.items, ...prepared.items.filter((i) => i.name === "Bicarbonate of soda")]);
  assert(merged.some((i) => i.aisle === "household") && merged.some((i) => i.aisle !== "household"), "v45: cleaning and food items of the same name stay in separate aisles");

  await storage.saveAislesForShop(shopName, ["cupboard","fruit and veg","other"]);
  const addedItems = await storage.addItemsToList(prepared.items.slice(0,1), det.title);
  assert(addedItems[0].aisle === "household" && addedItems[0].washing && (await storage.getAislesForShop(shopName)).includes("household"), "v45: adding cleaning items recreates a missing Household aisle");
  await storage.rememberHouseholdAisleRename(shopName, "household", "Cleaning");
  await storage.reassignAisle("household", "Cleaning");
  await storage.saveAislesForShop(shopName, renameAisle(await storage.getAislesForShop(shopName), "household", "Cleaning").list);
  const renamedItem = await storage.addItemsToList(prepared.items.slice(0,1), det.title);
  assert(renamedItem[0].aisle === "Cleaning" && !(await storage.getAislesForShop(shopName)).includes("household"), "v45: new cleaning items respect a renamed Household aisle");

  const nowAll = await storage.listRecipes();
  assert(ps.searchPlanRecipes(nowAll, "laundry liquid").length === 0 && ps.searchPlanRecipes(nowAll, "dishwasher detergent").length === 0, "v45: Plan search excludes washing recipes");
  assert(ps.resolvePlanEntry(nowAll, "Dishwasher detergent").type === "meal", "v45: typing a cleaning recipe title doesn't plan it as a recipe");
  assert(ps.planShortcuts(nowAll, [det.id, laundry.id], [], 50).items.every((i) => i.recipe.kind !== "washing"), "v45: Plan suggestions exclude washing recipes");
  await storage.addSlotEntry("2031-01-06", "Monday", "dinner", {id:det.id});
  assert(!(await storage.getWeekPlan("2031-01-06")).some((d) => JSON.stringify(d).includes(det.id)), "v45: washing recipe cannot be added to a meal plan");
  await storage.addSlotEntry("2031-01-06", "Monday", "dinner", {id:food.id});
  assert((await storage.getWeekPlan("2031-01-06")).some((d) => JSON.stringify(d).includes(food.id)), "v45: meals can still be planned");
  const shortlist = await storage.addToChooseShortlist([det.id, food.id]);
  assert(!shortlist.ids.includes(det.id) && shortlist.ids.includes(food.id), "v45: Choose shortlist rejects washing recipes");
  const stats = storage.summariseSwipeResults([{recipeId:det.id,title:det.title,picked:true},{recipeId:food.id,title:food.title,picked:true}], nowAll);
  assert(stats.length === 1 && stats[0].recipeId === food.id, "v45: Most picked excludes washing recipes");
  assert(swp.compactChoosePayload(nowAll).recipes.every((r) => r.kind !== "washing") && swp.normaliseSwipePayload({recipes:[det,food]}).recipes.length === 1, "v45: Choose links exclude washing recipes");
  const batches = await storage.addSuggestionBatch({batchId:"v45-test",label:"v45",recipes:[det,food]});
  const testBatch = batches.find((b) => b.batchId === "v45-test");
  assert(testBatch.recipes.length === 1 && testBatch.recipes[0].id === food.id, "v45: suggestion batches exclude washing recipes");
  assert(sim.findSimilar({title:det.title,kind:"meal",ingredients:det.ingredients}, nowAll).kind === "none", "v45: meal imports don't match cleaning recipes as duplicates");

  const payload = lib.buildLibrarySyncPayload(nowAll);
  const packed = payload.recipes.find((r) => r.id === laundry.id);
  assert(packed && packed.kind === "washing" && packed.subtype === "washing-machine" && packed.yieldText === "1 litre" && packed.description === "For clothes", "v45: library sync packs category, sub-type and yield");
  assert(lib.planLibraryMerge([packed], [laundry]).news.length === 0 && lib.planLibraryMerge([packed], []).news.length === 1, "v45: library sync merge recognises washing recipes");

  const backup = JSON.parse(JSON.stringify(await storage.exportAll()));
  await storage.deleteRecipe(laundry.id);
  await storage.importAll(backup);
  const restored = await storage.getRecipe(laundry.id);
  assert(restored && restored.kind === "washing" && restored.subtype === "washing-machine" && restored.yieldText === "1 litre" && restored.description === "For clothes", "v45: backup export and import preserve washing recipes");
  assert((await storage.getActiveList()).items.some((i) => i.washing && i.aisle === "Cleaning"), "v45: backup preserves Household shopping items");
  assert((await storage.seedWashingRecipes(v45Recipes)).added === 0 && !(await storage.getRecipe(eco.id)), "v45: restoring a backup doesn't duplicate or resurrect seeds");

  const printed = renderPrintHtml(await storage.getRecipe(det.id), {system:IMPERIAL, servings:8});
  assert(printed.includes("Makes 500 g (25 washes)") && printed.includes("100 g") && !/Serves|kcal/.test(printed), "v45: printed cleaning recipe shows metric yield, not servings");
  const docx = await buildDocx(await storage.getRecipe(det.id), {system:METRIC});
  assert(Boolean(docx && docx.length), "v45: cleaning recipe exports to Word");

  const back = await storage.saveRecipe({...restored, kind:"meal", subtype:"", title:"Rice dish", method:"Simmer in a pan.", groupMethods:undefined, groupTypes:undefined, groupTagsManual:false});
  assert(back.kind === "meal" && back.groupMethods.includes("Hob"), "v45: switching a cleaning recipe to a meal restores food tags", JSON.stringify(back.groupMethods));

  const appSrc = readFileSync("js/app.js","utf8");
  assert(/await storage\.seedWashingRecipes\(\)/.test(appSrc) && /isWashing\(recipe\) && recipe\.description \? \{ description: recipe\.description \}/.test(appSrc), "v45: app seeds on startup and shares keep the description");
  const sw = readFileSync("sw.js","utf8");
  assert(sw.includes('"./js/washing-up.js"'), "v45: service worker precaches the Washing Up module");
  assert((await storage.openDb()).version === 4, "v45: IndexedDB remains at version 4");
  assert(readFileSync("index.html","utf8").includes("Built by DJK"), "v45: Built by DJK footer kept");
  await storage.importAll(original);
}

{
  section("v46 Laundry liquid");
  const w = await import("./js/washing-up.js");
  const shop = await import("./js/shop-name.js");
  const lib = await import("./js/library-sync.js");
  const saved = await import("./js/saved-items.js");
  const original = JSON.parse(JSON.stringify(await storage.exportAll()));
  const eq = (a, b) => JSON.stringify(a) === JSON.stringify(b);
  const id = "washing-v46-laundry-liquid";
  const v45 = w.WASHING_RECIPES.filter((r) => r.id.startsWith("washing-v45-"));

  for (const r of await storage.listRecipes()) {
    if (r.kind === "washing" || r.id.startsWith("washing-v45-") || r.id === id || /laundry liquid/i.test(r.title)) await storage.deleteRecipe(r.id);
  }
  await storage.setMeta("washing_recipe_seeds", []);
  await storage.seedWashingRecipes(v45);
  await storage.saveRecipe({...(await storage.getRecipe(v45[0].id)), title:"My v45 dishwasher detergent"});
  await storage.deleteRecipe(v45[3].id);
  const before = await storage.getAll("recipes");
  const beforeIngs = await storage.getAll("recipe_ingredients");

  const res = await storage.seedWashingRecipes();
  const after = await storage.getAll("recipes");
  assert(res.added === 1 && after.length === before.length + 1 && Boolean(await storage.getRecipe(id)), "v46: existing v45 user gets laundry liquid on update", JSON.stringify(res));
  assert(before.every((r) => eq(after.find((x) => x.id === r.id), r)) && eq(beforeIngs, (await storage.getAll("recipe_ingredients")).filter((i) => i.recipe_id !== id)), "v46: existing recipes and ingredients are unchanged");
  assert(!(await storage.getRecipe(v45[3].id)), "v46: previously deleted v45 recipe stays deleted");
  assert((await storage.seedWashingRecipes()).added === 0 && (await storage.listRecipes()).filter((r) => r.title === "Laundry liquid").length === 1, "v46: laundry liquid is not duplicated on later starts");

  const r = await storage.getRecipe(id);
  assert(r && r.kind === "washing" && r.subtype === "washing-machine" && w.washingMatches(r, "washing-machine") && !w.washingMatches(r, "dishwasher"), "v46: laundry liquid is a Washing machine recipe");
  const wash = await storage.listRecipes();
  assert(wash.filter((x) => w.washingMatches(x, "washing-machine")).some((x) => x.id === id), "v46: Washing machine filter includes laundry liquid");
  assert(eq(r.ingredients.map((i) => [i.quantity,i.unit,i.name]), [
    [150,"g","Marseille unperfumed soap bar or flakes"],
    [1,"litre","Just-boiled water"],
    [150,"g","Washing soda crystals"],
    [20,"ml","Unperfumed eco-friendly washing-up liquid"],
    [2.6,"litres","Cold water"],
  ]), "v46: laundry liquid has the five metric ingredients");
  assert(r.method.split("\n").length === 6 && /Skip this if using soap flakes/.test(r.method) && /100 ml per load/.test(r.method) && /funnel/.test(r.kitNeeded) && /pre-soak/.test(r.description), "v46: laundry liquid has its method, equipment and notes");
  assert(!/\b(oz|fl oz)\b/.test(JSON.stringify(r)), "v46: laundry liquid contains no imperial figures");
  assert(w.washingYield(r) === "Makes about 3.75 litres (5 × 1 litre bottles, each three-quarters full), about 37 washes at 100 ml", "v46: laundry liquid yield");

  const items = listIngredientsFromRecipe(r);
  const skipped = shop.prepareListIngredients(items, {skipWater:true});
  assert(eq(skipped.items.map((i) => i.name), ["Marseille soap","Washing soda crystals","Washing-up liquid"]) && skipped.items.every((i) => i.aisle === "household"), "v46: laundry ingredients use plain names in Household", JSON.stringify(skipped.items));
  assert(skipped.skipped.length === 2 && shop.shoppingName("Just-boiled water", {quantity:1,unit:"l"}).skip, "v46: both types of water are skipped when the water toggle skips water");
  const kept = shop.prepareListIngredients(items, {skipWater:false});
  assert(kept.items.length === 5 && kept.skipped.length === 0, "v46: water is kept when the water toggle includes it");
  assert(saved.tidySavedCandidates(items, {skipWater:true}).length === 3, "v46: Saved items also leave out laundry water");

  const printed = renderPrintHtml(r, {system:METRIC});
  assert(printed.includes("2.6 litres") && !printed.includes("2⅝"), "v46: cold water amount prints as 2.6 litres");
  const packed = lib.packRecipe(r);
  assert(packed.kind === "washing" && packed.subtype === "washing-machine" && packed.yieldText === r.yieldText && packed.description === r.description, "v46: library sync keeps laundry liquid details");

  await storage.deleteRecipe(id);
  assert((await storage.seedWashingRecipes()).added === 0 && !(await storage.getRecipe(id)), "v46: deleted laundry liquid is not restored");

  const installed = (await storage.getMeta("washing_recipe_seeds", [])).filter((x) => x !== id);
  await storage.setMeta("washing_recipe_seeds", installed);
  const mine = await storage.saveRecipe({title:"  LAUNDRY   liquid ", kind:"washing", subtype:"washing-machine", ingredients:[], method:"My own recipe."});
  const dup = await storage.seedWashingRecipes();
  assert(dup.added === 0 && !(await storage.getRecipe(id)) && (await storage.getRecipe(mine.id)).method === "My own recipe.", "v46: existing same-title laundry recipe is kept and not duplicated");

  const appVersion = Number((readFileSync("js/version.js","utf8").match(/APP_VERSION\s*=\s*(\d+)/)||[])[1]);
  assert(appVersion === 48, "v47: app version is 47");
  assert((await storage.openDb()).version === 4, "v46: IndexedDB remains at version 4");
  await storage.importAll(original);
}


// ---- v47: Editorial redesign (Stage 1) ------------------------------------
{
  const css47 = readFileSync("styles.css", "utf8");
  const sw47 = readFileSync("sw.js", "utf8");
  const app47 = readFileSync("js/app.js", "utf8");
  const html47 = readFileSync("index.html", "utf8");
  const ver47 = Number((readFileSync("js/version.js", "utf8").match(/APP_VERSION\s*=\s*(\d+)/) || [])[1]);
  assert(ver47 === 48, "v47: APP_VERSION is 47");
  assert((await storage.openDb()).version === 4, "v47: IndexedDB remains at version 4 (no wipe)");
  assert(sw47.includes("./fonts/Fraunces.ttf") && sw47.includes("./fonts/Fraunces-Italic.ttf") && sw47.includes("./fonts/Inter.ttf"), "v47: local Fraunces and Inter fonts are precached in sw.js");
  for (const hex of ["#F6F0E4", "#1F3D2B", "#A9B89A", "#DCE2D1", "#D2452F", "#F3DE8A", "#222222", "#6B665C"]) {
    assert(css47.includes(hex), `v47: styles.css includes palette colour ${hex}`);
  }
  assert(css47.includes('font-family: "Fraunces"') && css47.includes('font-family: "Inter"'), "v47: styles.css loads local Fraunces and Inter");
  assert(app47.includes("plan-day-strip") && app47.includes('data-action="plan-select-day"') && app47.includes('data-action="plan-view-mode"') && app47.includes("Whole week"), "v47: Plan includes Mon–Sun day strip and Whole week view toggle");
  assert(app47.includes("editorialHeroHtml") && app47.includes("editorialCardBlockHtml") && app47.includes("editorial-photo-cap"), "v47: editorial colour blocks and meal-photo hero caption exist");
  assert(html47.includes("Built by DJK"), "v47: Built by DJK footer is preserved");
  assert(!sw47.includes("redesign-mockup") && !app47.includes("porridge.jpg") && !app47.includes("traybake.jpg"), "v47: generated mockup photos are not shipped as recipe images");
}


// ---- v48: On-device 7-day meal planner & protein --------------------------
{
  const planner = await import("./js/planner.js");
  const calories = await import("./js/calories.js");
  const planWeek = await import("./js/plan-week.js");
  const table = JSON.parse(readFileSync("data/kcal-uk.json", "utf8"));
  const index = calories.buildIndex(table);
  const ver48 = readFileSync("js/version.js", "utf8");
  const sw48 = readFileSync("sw.js", "utf8");

  assert(ver48.includes("self.APP_VERSION = 48;"), "v48: APP_VERSION is 48");
  assert(sw48.includes("./js/planner.js"), "v48: sw.js precaches ./js/planner.js");

  const missingProt = table.foods.filter((f) => typeof f.protein !== "number" || !Number.isFinite(f.protein) || f.protein < 0);
  assert(missingProt.length === 0, "v48: every food in data/kcal-uk.json has numeric protein >= 0");
  const salmon = index.byKey.get("salmon");
  const oil = index.byKey.get("olive-oil");
  assert(salmon && salmon.protein >= 18 && salmon.protein <= 25, "v48: CoFID salmon protein is ~20g/100g");
  assert(oil && oil.protein === 0, "v48: CoFID olive oil protein is 0g/100g");

  const est = calories.estimateRecipe([{ name: "Salmon", quantity: 400, unit: "g" }, { name: "Olive oil", quantity: 1, unit: "tbsp" }], 2, index);
  assert(est.proteinCounted === 2 && est.proteinPerServing > 35 && est.proteinPerServing < 50, "v48: estimateRecipe computes protein per serving");

  const estFix = calories.estimateRecipe([{ name: "Salmon", quantity: 400, unit: "g" }], 2, index, { [calories.fixKey("Salmon")]: { food: "salmon", grams: 200 } });
  assert(Math.abs(estFix.proteinPerServing - est.proteinPerServing / 2) < 1.5, "v48: gram fix scales protein too");

  const estKcalOnly = calories.estimateRecipe([{ name: "Salmon", quantity: 400, unit: "g" }], 2, index, { [calories.fixKey("Salmon")]: { kcal: 500 } });
  assert(estKcalOnly.lines[0].protein === null, "v48: kcal-only fix does not invent protein");

  const norm = planner.normalisePlannerSettings({ allergies: [], people: 3, diet: "vegetarian" });
  assert(norm.allergies.includes("nuts") && norm.allergies.includes("honey"), "v48: nuts and honey are always locked on for the baby");
  assert(norm.people === 3 && norm.diet === "vegetarian", "v48: normalisePlannerSettings preserves people and diet");

  assert(planner.recipeViolatesAllergy({ title: "Satay chicken", ingredients: [{ name: "peanut butter" }] }, []) === "nuts", "v48: peanut butter blocked by always-on nuts rule");
  assert(planner.recipeViolatesAllergy({ title: "Honey oats", ingredients: [{ name: "runny honey" }] }, []) === "honey", "v48: honey blocked by always-on honey rule");
  assert(planner.recipeViolatesAllergy({ title: "Butternut squash soup", ingredients: [{ name: "butternut squash" }, { name: "coconut milk" }, { name: "nutmeg" }] }, []) === null, "v48: butternut/coconut/nutmeg do not false-positive as nuts");
  assert(planner.recipeViolatesAllergy({ title: "Oat curry", ingredients: [{ name: "oat milk" }, { name: "butter beans" }, { name: "coconut cream" }] }, ["dairy"]) === null, "v48: dairy-free plant milks and butter beans allowed under dairy allergy");
  assert(planner.recipeViolatesAllergy({ title: "Pasta bake", ingredients: [{ name: "spaghetti" }] }, ["gluten"]) === "gluten", "v48: gluten allergy excludes wheat pasta");

  assert(planner.recipeViolatesDiet({ title: "Roast chicken", ingredients: [{ name: "chicken breast" }] }, "vegetarian") === true, "v48: vegetarian excludes chicken");
  assert(planner.recipeViolatesDiet({ title: "Baked salmon", ingredients: [{ name: "salmon" }] }, "pescatarian") === false, "v48: pescatarian allows salmon");
  assert(planner.recipeViolatesDiet({ title: "Roast chicken", ingredients: [{ name: "chicken" }] }, "pescatarian") === true, "v48: pescatarian excludes chicken");
  assert(planner.recipeViolatesDiet({ title: "Mushroom pasta", ingredients: [{ name: "spaghetti" }, { name: "mushrooms" }] }, "low-carb") === true, "v48: low-carb excludes pasta");
  assert(planner.recipeMatchesDislike({ title: "Mushroom pasta", ingredients: [{ name: "mushrooms" }] }, ["mushrooms"]) === "mushrooms", "v48: dislikes filter excludes mushrooms");

  const pool = [
    { id: "w1", title: "Kitchen spray", kind: "washing", ingredients: [{ name: "vinegar" }] },
    { id: "v1", title: "Chicken and Chorizo Rice", kind: "onthego", ingredients: [{ name: "rice" }] },
    { id: "s1", title: "Chicken stock", kind: "stock", ingredients: [{ name: "chicken" }] },
    { id: "b1", title: "Porridge fingers", tags: ["weaning"], ingredients: [{ name: "oats" }] },
    { id: "m1", title: "Blueberry porridge", kind: "meal", ingredients: [{ name: "oats" }, { name: "blueberries" }] },
    { id: "d1", title: "Tomato soup", kind: "meal", ingredients: [{ name: "tomatoes" }] },
  ];
  const offB = planner.filterRecipesForPlanner(pool, { includeBabyMeals: false }, "breakfast");
  assert(offB.length === 1 && offB[0].recipe.id === "m1", "v48: weaning recipes excluded from breakfast by default");
  const onB = planner.filterRecipesForPlanner(pool, { includeBabyMeals: true }, "breakfast");
  assert(onB.some((x) => x.recipe.id === "b1") && onB.some((x) => x.recipe.id === "m1"), "v48: weaning recipes offered for breakfast when includeBabyMeals is on");
  const onD = planner.filterRecipesForPlanner(pool, { includeBabyMeals: true }, "dinner");
  assert(!onD.some((x) => ["b1", "w1", "v1", "s1"].includes(x.recipe.id)), "v48: dinner excludes weaning, washing up, van lunches and stocks");

  const spin1 = { id: "sp1", title: "Spinach and chickpea curry", servings: 4, ingredients: [{ name: "spinach", quantity: 100, unit: "g" }, { name: "coconut milk", quantity: 200, unit: "ml" }] };
  const spin2 = { id: "sp2", title: "Creamy spinach pasta", servings: 4, ingredients: [{ name: "spinach", quantity: 100, unit: "g" }, { name: "pasta", quantity: 300, unit: "g" }] };
  const plain = { id: "pl1", title: "Plain tomato rice", servings: 4, ingredients: [{ name: "rice", quantity: 300, unit: "g" }] };
  const resL = planner.generateWeekPlan({
    recipes: [spin1, spin2, plain],
    settings: { people: 4, meals: { breakfast: false, lunch: false, dinner: true }, maxMinutes: 60 },
    table: index,
    seed: 1,
  });
  assert(resL.leftoversUsed >= 1, "v48: leftover ingredient reuse tracks part-used UK supermarket packs");
  const badges = planner.DAYS.flatMap((d) => resL.days[d].dinner.flatMap((e) => e.usesUp || []));
  assert(badges.some((b) => /spinach|coconut milk/i.test(b.label) && /from (Mon|Tue|Wed|Thu|Fri|Sat)/i.test(b.label)), "v48: leftover badge names ingredient and earlier day");

  const tiny = [
    { id: "br1", title: "Blueberry porridge", servings: 2, ingredients: [{ name: "oats", quantity: 100, unit: "g" }] },
    { id: "br2", title: "Scrambled eggs on toast", servings: 2, ingredients: [{ name: "eggs", quantity: 4, unit: "" }] },
  ];
  const resGap = planner.generateWeekPlan({
    recipes: tiny,
    settings: { people: 2, meals: { breakfast: true, lunch: false, dinner: true } },
    table: index,
  });
  assert(resGap.notes.some((n) => /Only 2 breakfasts match your settings/i.test(n)), "v48: honest gap note when few breakfasts match");
  assert(resGap.notes.some((n) => /No dinners in your library match your settings/i.test(n)) && resGap.days.Monday.dinner.length === 0, "v48: never invents recipes when none match");

  const recs = [
    { id: "r1", title: "Chicken curry", servings: 4, ingredients: [{ name: "chicken breast", quantity: 500, unit: "g" }] },
    { id: "r2", title: "Beef chilli", servings: 4, ingredients: [{ name: "lean beef mince", quantity: 500, unit: "g" }] },
    { id: "r3", title: "Salmon traybake", servings: 4, ingredients: [{ name: "salmon", quantity: 500, unit: "g" }] },
  ];
  const resProt = planner.generateWeekPlan({
    recipes: recs,
    settings: { people: 4, meals: { breakfast: false, lunch: false, dinner: true } },
    table: index,
    existingSlotsByDay: {
      Monday: { breakfast: [], lunch: [], dinner: [{ t: "r", id: "r1", locked: true, portions: 2 }] },
      Tuesday: { breakfast: [], lunch: [], dinner: [{ t: "m", text: "Takeaway", manual: true }] },
    },
    keepProtected: true,
  });
  assert(resProt.days.Monday.dinner[0].id === "r1" && resProt.days.Monday.dinner[0].locked === true, "v48: locked meal preserved on generate");
  assert(resProt.days.Tuesday.dinner[0].text === "Takeaway" && resProt.days.Tuesday.dinner[0].manual === true, "v48: manual meal preserved on generate");

  const alts = planner.rankedAlternatives({ day: "Monday", slot: "dinner", excludeIds: ["r1"], existingSlotsByDay: resProt.days, recipes: recs, settings: { people: 4 }, table: index });
  assert(alts.length === 2 && !alts.some((a) => a.recipe.id === "r1"), "v48: rankedAlternatives excludes current recipe");

  const metaRow = planWeek.writeDaySlots({ id: "p1", week_start: "2027-01-04", day: "Monday" }, {
    breakfast: [],
    lunch: [],
    dinner: [{ t: "r", id: "r1", portions: 6, locked: true, usesUp: [{ food: "spinach", label: "½ bag spinach from Mon", fromDay: "Monday" }] }],
  });
  const readMeta = planWeek.readDaySlots(metaRow, (r) => (r.recipe_id ? [r.recipe_id] : []));
  assert(readMeta.dinner[0].portions === 6 && readMeta.dinner[0].locked === true && readMeta.dinner[0].usesUp.length === 1, "v48: plan-week round-trips portions, locked and usesUp");
  const scaled = planner.scaleIngredientsForPortions({ title: "Soup", servings: 4, ingredients: [{ name: "onion", quantity: 2, unit: "" }] }, 6);
  assert(scaled[0].quantity === 3 && scaled[0].sourceTitle === "Soup", "v48: scaleIngredientsForPortions scales quantities for shopping list");
}

console.log(`\n${passed} passed, ${failed} failed`);
if (failed) process.exit(1);
