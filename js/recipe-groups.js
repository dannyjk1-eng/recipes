/**
 * v24: recipe groups as tags (not folders). Rule-based, on-device, no paid AI.
 * A recipe can have several method tags and several dish-type tags.
 * Tags are stored on the recipe record as groupMethods / groupTypes, with
 * groupTagsManual=true once the recipe's tags have been changed by hand.
 */

export const METHOD_TAGS = ["Instant Pot", "Slow cooker", "Oven", "Hob", "No-cook"];

export const TYPE_TAGS = [
  "Curries",
  "Stews and casseroles",
  "Soups",
  "Roasts",
  "Pasta",
  "Stir-fries",
  "Traybakes",
  "Pies",
  "Rice dishes",
  "Salads",
  "Bakes and desserts",
  "Breakfast",
];

const lc = (s) => String(s || "").toLowerCase();

function methodText(recipe) {
  const method = Array.isArray(recipe.method) ? recipe.method.join("\n") : (recipe.method || "");
  return lc([recipe.title, method, recipe.kitNeeded || recipe.kit || "", recipe.pressureRelease || "", (recipe.tags || []).join(" ")].join(" \n "));
}

/** Method tags from title, method steps, equipment and existing tags. */
export function autoMethodTags(recipe = {}) {
  const text = methodText(recipe);
  const kit = lc(recipe.kitNeeded || recipe.kit || "");
  const title = lc(recipe.title);
  const out = new Set();
  const kind = recipe.kind || "";
  if (kind === "onthego" || /instant pot|pressure cook|pressure release|natural release|quick release/.test(text) || String(recipe.pressureRelease || "").trim()) out.add("Instant Pot");
  if (/slow[- ]?cook|crock[- ]?pot/.test(text)) out.add("Slow cooker");
  if (/\boven\b|\bbake[sd]?\b|\bbaking\b|\broast(ed|ing)?\b|traybake|tray bake|gas mark/.test(text)) out.add("Oven");
  if (/\bhob\b|frying pan|saucepan|skillet|wok\b|stock ?pot|\bpan\b/.test(kit) || /\bhob\b|frying pan|saucepan|stir[- ]?fry|skillet|\b(in|into) a (large |small |medium )?pan\b|pan of (water|boiling)|\bsimmer|bring .* to the boil/.test(text)) out.add("Hob");
  // A slow cooker or Instant Pot recipe only gets Hob if the hob is really used (e.g. browning).
  if (out.has("Slow cooker") && !/\bhob\b|frying pan|saucepan|\bbrown|saut[eé]|fry the|soften/.test(text)) out.delete("Hob");
  // Instant Pot "Sauté" and "simmer" happen in the pot, not on the hob.
  if (out.has("Instant Pot") && !/\bhob\b|frying pan|saucepan|skillet/.test(text)) out.delete("Hob");
  if (/no[- ]cook/.test(text) || (!out.size && /\bsmash|mix together|stir together|assemble/.test(text) && !/cook|heat|boil|steam/.test(text))) out.add("No-cook");
  if (!out.size && /porridge/.test(title)) out.add("Hob");
  return METHOD_TAGS.filter((t) => out.has(t));
}

const TYPE_RULES = [
  ["Curries", /\bcurr(y|ies)\b|\bdhal?\b|\bdaal\b|korma|tikka masala|\bmasala\b|jalfrezi|balti/],
  ["Stews and casseroles", /\bstew|casserole|hotpot|hot pot|\bchilli\b|\bchili\b|stroganoff|\bragu\b|\bragù\b|pulled (pork|chicken|beef)|meatballs? in/],
  ["Soups", /\bsoups?\b|chowder|broth/],
  ["Roasts", /\broast(ed)?\b/],
  ["Pasta", /\bpasta\b|spaghetti|penne|fusilli|orzo|lasagne|lasagna|macaroni|tagliatelle|linguine|rigatoni|bolognese|carbonara|gnocchi|noodles?/],
  ["Stir-fries", /stir[- ]?fr(y|ies|ied)/],
  ["Traybakes", /tray[- ]?bake|sheet[- ]pan/],
  ["Pies", /\bpies?\b|pasty|pasties|pastry|quiche|tart\b/],
  ["Rice dishes", /\brice\b|risotto|pilaf|pilau|biryani|paella/],
  ["Salads", /\bsalads?\b/],
  ["Bakes and desserts", /\bcakes?\b|crumble|puddings?\b|brownies?|biscuits?\b|muffins?\b|cookies?\b|bakewell|traybake.*(sweet|chocolate)|flapjack/],
  ["Breakfast", /porridge|breakfast|granola|overnight oats|\boats\b|pancakes?|omelette|scrambled eggs?|\bhash\b/],
];

/** Dish-type tags, mainly from the title (then tags and description). */
export function autoTypeTags(recipe = {}) {
  const title = lc(recipe.title);
  const extra = lc([(recipe.tags || []).join(" "), recipe.description || ""].join(" "));
  const out = new Set();
  for (const [tag, re] of TYPE_RULES) {
    if (re.test(title)) out.add(tag);
  }
  // Tags such as "soups" / "roasts" on the recipe.
  for (const [tag, re] of TYPE_RULES) {
    if (!out.size && re.test(extra)) out.add(tag);
  }
  // A savoury traybake isn't a dessert.
  if (/tray[- ]?bake/.test(title) && /\bsweet\b(?! potato)|chocolate|clementine|orange|lemon|berr(y|ies)|raspberry|cake|banana|toffee|caramel/.test(title)) out.add("Bakes and desserts");
  // Roasted vegetables in a soup don't make it a roast dinner.
  if (out.has("Soups")) out.delete("Roasts");
  // "Roast chicken" is a roast; "chicken with roast potatoes" is too, but a roast vegetable soup stays a soup.
  return TYPE_TAGS.filter((t) => out.has(t));
}

export function autoGroupTags(recipe = {}) {
  if (recipe && recipe.kind === "washing") return { methods: [], types: [] };
  return { methods: autoMethodTags(recipe), types: autoTypeTags(recipe) };
}

const onlyKnown = (list, known) => (Array.isArray(list) ? known.filter((k) => list.includes(k)) : []);

export function recipeMethodTags(recipe = {}) {
  return onlyKnown(recipe.groupMethods, METHOD_TAGS);
}

export function recipeTypeTags(recipe = {}) {
  return onlyKnown(recipe.groupTypes, TYPE_TAGS);
}

/** True when a recipe still needs automatic tags (never tagged, and not edited by hand). */
export function needsAutoTags(recipe = {}) {
  if (recipe.groupTagsManual) return false;
  return !Array.isArray(recipe.groupMethods) || !Array.isArray(recipe.groupTypes);
}

/** Search text: title, ingredients, tags and group tags. */
export function recipeSearchText(recipe = {}) {
  const ings = (recipe.ingredients || []).map((i) => [i && i.name, i && (i.originalText || i.original_text)].filter(Boolean).join(" ")).join(" ");
  return lc([recipe.title, ings, (recipe.tags || []).join(" "), recipeMethodTags(recipe).join(" "), recipeTypeTags(recipe).join(" ")].join(" "));
}

export function matchesSearch(recipe, query) {
  const words = lc(query).split(/\s+/).filter(Boolean);
  if (!words.length) return true;
  const text = recipeSearchText(recipe);
  return words.every((w) => text.includes(w));
}

/** Filter by one method chip and one type chip (either may be empty). */
export function matchesGroups(recipe, method, type) {
  if (method && !recipeMethodTags(recipe).includes(method)) return false;
  if (type && !recipeTypeTags(recipe).includes(type)) return false;
  return true;
}
