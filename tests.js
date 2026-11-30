import { readFileSync } from "node:fs";
import { parseJsonLd, parseJsonLdFromHtml, parsePastedText, parseIngredientLine, guessAisle } from "./js/parse-recipe.js";
import { scaleIngredients, mergeListItems, groupByAisle, normaliseName } from "./js/list-logic.js";
import { convertQuantity, formatQuantity, parseNumber, METRIC, IMPERIAL } from "./js/units.js";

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

console.log(`\n${passed} passed, ${failed} failed`);
if (failed) process.exit(1);
