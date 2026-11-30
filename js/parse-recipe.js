import { parseNumber, normaliseUnit } from "./units.js";

const UNIT_WORDS = [
  "fluid ounces", "fluid ounce", "fl oz", "floz",
  "tablespoons", "tablespoon", "tbsp", "teaspoons", "teaspoon", "tsp",
  "kilograms", "kilogram", "kg", "grams", "gram", "g",
  "millilitres", "millilitres", "milliliters", "milliliter", "ml",
  "litres", "litre", "liters", "liter", "l",
  "pounds", "pound", "lbs", "lb", "ounces", "ounce", "oz",
  "pints", "pint", "pt", "cups", "cup",
  "cloves", "clove", "cans", "can", "tins", "tin", "packs", "pack",
  "slices", "slice", "bunches", "bunch", "handfuls", "handful",
  "pinches", "pinch", "dashes", "dash",
];

/**
 * Parse schema.org Recipe JSON-LD (object, array, or @graph) into a plain recipe.
 */
export function parseJsonLd(data) {
  const recipe = findRecipe(data);
  if (!recipe) return null;
  const ingredients = asArray(recipe.recipeIngredient).map(parseIngredientLine);
  const method = extractMethod(recipe.recipeInstructions);
  const servings = extractServings(recipe.recipeYield ?? recipe.yield);
  const images = extractImages(recipe.image);
  return {
    title: textOf(recipe.name) || "Untitled recipe",
    servings: servings || 4,
    method,
    ingredients,
    sourceUrl: recipe.url || recipe.mainEntityOfPage?.["@id"] || recipe.mainEntityOfPage || "",
    sourceName: textOf(recipe.author?.name) || "",
    description: textOf(recipe.description) || "",
    image: images[0] || "",
    tags: inferTags(recipe),
  };
}

export function parseJsonLdFromHtml(html) {
  if (!html) return null;
  const scripts = [];
  const re = /<script[^>]*type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi;
  let m;
  while ((m = re.exec(html))) scripts.push(m[1].trim());
  for (const block of scripts) {
    try {
      const data = JSON.parse(block);
      const parsed = parseJsonLd(data);
      if (parsed) return parsed;
    } catch {
      // Some sites wrap JSON-LD in comments or include invalid trailing commas.
      try {
        const cleaned = block.replace(/^\/\*/, "").replace(/\*\/$/, "");
        const parsed = parseJsonLd(JSON.parse(cleaned));
        if (parsed) return parsed;
      } catch {
        continue;
      }
    }
  }
  return null;
}

/**
 * Fallback when a URL cannot be fetched: parse pasted page text or a JSON-LD blob.
 */
export function parsePastedText(text) {
  if (!text || !String(text).trim()) return null;
  const raw = String(text).trim();
  if (raw.startsWith("{") || raw.startsWith("[")) {
    try {
      const parsed = parseJsonLd(JSON.parse(raw));
      if (parsed) return parsed;
    } catch {
      /* fall through */
    }
  }
  const htmlParsed = raw.includes("<script") ? parseJsonLdFromHtml(raw) : null;
  if (htmlParsed) return htmlParsed;

  const lines = raw.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  const title = lines[0] || "Untitled recipe";
  const servings = findServingsInLines(lines) || 4;
  const { ingredients, method } = splitIngredientsAndMethod(lines.slice(1));
  if (!ingredients.length && !method) return null;
  return {
    title: title.replace(/^#\s*/, ""),
    servings,
    method,
    ingredients: ingredients.map(parseIngredientLine),
    sourceUrl: "",
    sourceName: "",
    description: "",
    image: "",
    tags: [],
  };
}

export function parseIngredientLine(line) {
  const original = typeof line === "string" ? line : textOf(line);
  const text = original.replace(/\s+/g, " ").trim();
  if (!text) {
    return { name: "", quantity: null, unit: "", originalText: original, aisle: "other" };
  }
  const modifiers = "heaped|level|rounded|packed|scant|generous|rounded";
  const qtyUnit = new RegExp(
    "^((?:\\d+\\s+)?(?:\\d+\\s*\\/\\s*\\d+|[\\d\\.]+|[½¼¾⅓⅔⅛⅜⅝⅞]))\\s*" +
      "(?:(?:" + modifiers + ")\\s+)?" +
      "(?:(" + UNIT_WORDS.sort((a, b) => b.length - a.length).map(esc).join("|") + ")(?![A-Za-z]))?\\s*(?:of\\s+)?(.*)$",
    "i"
  );
  const m = text.match(qtyUnit);
  if (m) {
    const quantity = parseNumber(m[1]);
    const unit = m[2] ? normaliseUnit(m[2]) : "";
    const name = (m[3] || "").trim() || text;
    return { name, quantity, unit, originalText: original, aisle: guessAisle(name) };
  }
  return { name: text, quantity: null, unit: "", originalText: original, aisle: guessAisle(text) };
}

export function guessAisle(name) {
  const n = (name || "").toLowerCase();
  const groups = [
    ["cupboard", /(\bcan\b|\btin\b|canned|purée|puree|passata|paste|stock cube|tomato puree|chopped tomato|chilli powder|chili powder|\bpowder\b)/],
    ["fruit and veg", /(onion|garlic|pepper|chilli|chili|tomato|carrot|celery|leek|potato|mushroom|spinach|lettuce|salad|courgette|zucchini|aubergine|eggplant|cucumber|apple|banana|lemon|lime|orange|herb|parsley|coriander|cilantro|basil|mint|ginger|avocado|cabbage|broccoli|pea|bean sprout|spring onion|shallot)/],
    ["meat", /(beef|mince|minced|steak|pork|lamb|chicken|turkey|bacon|sausage|ham|pancetta|chorizo|duck|meat|turkey)/],
    ["fish", /(fish|salmon|cod|tuna|prawn|shrimp|haddock|mackerel|anchov)/],
    ["dairy", /(milk|cream|butter|cheese|yoghurt|yogurt|creme fraiche|crème fraîche|egg|parmesan|cheddar|mozzarella)/],
    ["bakery", /(bread|roll|bun|baguette|tortilla|wrap|pitta|pita|flour|pastry|naan)/],
    ["frozen", /(frozen|ice cream)/],
    ["household", /(bin bag|bin liner|kitchen roll|foil|cling film|washing up|sponge|cleaner)/],
    ["cupboard", /(oil|stock|spice|cumin|paprika|cinnamon|salt|pepper|sugar|flour|rice|pasta|noodle|bean|lentil|chickpea|tin|can |canned|purée|puree|paste|sauce|vinegar|soy|honey|mustard|ketchup|mayon|coconut|chocolate|cocoa|baking|yeast|couscous|quinoa|oat|cereal)/],
  ];
  for (const [aisle, re] of groups) {
    if (re.test(n)) return aisle;
  }
  return "other";
}

export const DEFAULT_AISLES = [
  "fruit and veg",
  "meat",
  "fish",
  "dairy",
  "bakery",
  "frozen",
  "cupboard",
  "household",
  "other",
];

function findRecipe(data) {
  if (!data) return null;
  if (isRecipe(data)) return data;
  if (Array.isArray(data)) {
    for (const item of data) {
      const found = findRecipe(item);
      if (found) return found;
    }
  }
  if (typeof data === "object") {
    if (data["@graph"]) return findRecipe(data["@graph"]);
    if (data.mainEntity) return findRecipe(data.mainEntity);
  }
  return null;
}

function isRecipe(obj) {
  if (!obj || typeof obj !== "object") return false;
  const t = obj["@type"];
  const types = Array.isArray(t) ? t : [t];
  return types.some((x) => String(x).toLowerCase().includes("recipe"));
}

function extractMethod(instructions) {
  if (!instructions) return "";
  if (typeof instructions === "string") return instructions.trim();
  const steps = [];
  for (const item of asArray(instructions)) {
    if (typeof item === "string") steps.push(item.trim());
    else if (item && item["@type"] === "HowToSection") {
      const heading = textOf(item.name);
      const inner = extractMethod(item.itemListElement || item.steps);
      steps.push([heading, inner].filter(Boolean).join("\n"));
    } else if (item) {
      const text = textOf(item.text || item.name);
      if (text) steps.push(text);
    }
  }
  return steps.filter(Boolean).join("\n\n");
}

function extractServings(value) {
  if (value == null) return null;
  if (Array.isArray(value)) return extractServings(value[0]);
  if (typeof value === "object") return extractServings(value.value || value.text || value.name);
  const n = parseNumber(String(value).match(/[\d½¼¾⅓⅔⅛.,\/]+/)?.[0] || String(value));
  return n ? Math.round(n) || n : null;
}

function extractImages(image) {
  return asArray(image).map((img) => {
    if (!img) return "";
    if (typeof img === "string") return img;
    return img.url || img.contentUrl || "";
  }).filter(Boolean);
}

function inferTags(recipe) {
  const tags = [];
  const blob = [
    textOf(recipe.recipeCategory),
    textOf(recipe.recipeCuisine),
    textOf(recipe.keywords),
    textOf(recipe.name),
    textOf(recipe.description),
  ].join(" ").toLowerCase();
  const map = [
    ["batch cooking", /batch|leftover|freezer/],
    ["Instant Pot / pressure cooker", /instant pot|pressure cooker|pressure-cook/],
    ["slow cooker", /slow cooker|crockpot|slow-cook/],
    ["one pot", /one pot|one-pot|one pan|one-pan/],
    ["soups", /soup/],
    ["roasts", /roast/],
  ];
  for (const [tag, re] of map) {
    if (re.test(blob)) tags.push(tag);
  }
  return tags;
}

function splitIngredientsAndMethod(lines) {
  const ingHead = /^(ingredients?|you will need|shopping list)\b/i;
  const methodHead = /^(method|instructions?|directions?|steps?|to make|preparation)\b/i;
  let mode = "unknown";
  const ingredients = [];
  const method = [];
  for (const line of lines) {
    if (ingHead.test(line)) { mode = "ing"; continue; }
    if (methodHead.test(line)) { mode = "method"; continue; }
    if (mode === "unknown") {
      if (looksLikeIngredient(line)) ingredients.push(line);
      else if (ingredients.length) { mode = "method"; method.push(line); }
      else method.push(line);
    } else if (mode === "ing") ingredients.push(line);
    else method.push(line);
  }
  // If we never found a method heading and treated everything as method first, swap if needed.
  if (!ingredients.length && method.length) {
    const maybe = method.filter(looksLikeIngredient);
    if (maybe.length >= 3) {
      return { ingredients: maybe, method: method.filter((l) => !looksLikeIngredient(l)).join("\n\n") };
    }
  }
  return { ingredients, method: method.join("\n\n") };
}

function looksLikeIngredient(line) {
  if (line.length > 140) return false;
  return /^((?:\d+\s+)?(?:\d+\s*\/\s*\d+|[\d\.]+|[½¼¾⅓⅔⅛⅜⅝⅞])|\d)/.test(line);
}

function findServingsInLines(lines) {
  for (const line of lines.slice(0, 8)) {
    const m = line.match(/serves?\s+([\d½¼¾⅓⅔]+)/i) || line.match(/([\d½¼¾⅓⅔]+)\s+servings/i);
    if (m) return extractServings(m[1]);
  }
  return null;
}

function textOf(value) {
  if (value == null) return "";
  if (typeof value === "string") return value.trim();
  if (Array.isArray(value)) return value.map(textOf).filter(Boolean).join(", ");
  if (typeof value === "object") return textOf(value.name || value.text || value["@value"] || "");
  return String(value);
}

function asArray(value) {
  if (value == null) return [];
  return Array.isArray(value) ? value : [value];
}

function esc(s) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}
