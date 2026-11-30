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

const QTY = "(?:\\d+\\s+)?(?:\\d+\\s*\\/\\s*\\d+|[\\d.]+|[½¼¾⅓⅔⅛⅜⅝⅞])";
const MODIFIERS = "heaped|level|rounded|packed|scant|generous";

const UK_NAME_SWAPS = [
  [/\bgreen onions\b/gi, "spring onions"],
  [/\bgreen onion\b/gi, "spring onion"],
  [/\bscallions\b/gi, "spring onions"],
  [/\bscallion\b/gi, "spring onion"],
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
    sourceUrl: textOf(recipe.url) || recipe.mainEntityOfPage?.["@id"] || textOf(recipe.mainEntityOfPage) || "",
    sourceName: textOf(recipe.author?.name) || "",
    description: textOf(recipe.description) || "",
    image: images[0] || "",
    tags: inferTags(recipe),
  };
}

export function parseJsonLdFromHtml(html) {
  if (!html) return null;
  const decoded = decodeEntities(String(html));
  const scripts = [];
  const re = /<script[^>]*type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi;
  let m;
  while ((m = re.exec(decoded))) scripts.push(m[1].trim());
  // Also try the raw HTML in case entities sat only in the script text
  if (!scripts.length) {
    const reRaw = /<script[^>]*type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi;
    while ((m = reRaw.exec(String(html)))) scripts.push(decodeEntities(m[1].trim()));
  }
  for (const block of scripts) {
    try {
      const parsed = parseJsonLd(JSON.parse(block));
      if (parsed) return parsed;
    } catch {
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
  const raw = decodeEntities(String(text)).trim();
  if (raw.startsWith("{") || raw.startsWith("[")) {
    try {
      const parsed = parseJsonLd(JSON.parse(raw));
      if (parsed) return parsed;
    } catch {
      /* fall through */
    }
  }
  const htmlParsed = /<script/i.test(raw) ? parseJsonLdFromHtml(raw) : null;
  if (htmlParsed) return htmlParsed;
  return parseOcrText(raw);
}

/**
 * Heuristic parser for OCR or typed recipe text: title, ingredients and method.
 */
export function parseOcrText(text) {
  if (!text || !String(text).trim()) return null;
  const raw = decodeEntities(String(text)).replace(/\r\n/g, "\n").trim();
  const lines = raw.split(/\n/).map((l) => tidyOcrLine(l)).filter(Boolean);
  if (!lines.length) return null;
  let title = lines[0].replace(/^#\s*/, "");
  if (/^(ingredients?|method|instructions?|directions?|serves?)\b/i.test(title) || looksLikeIngredient(title)) {
    title = "Untitled recipe";
  }
  const servings = findServingsInLines(lines) || 4;
  const rest = (title === "Untitled recipe" ? lines : lines.slice(1))
    .filter((l) => !/^(serves?\s+[\d½¼¾⅓⅔]+|\d+\s+servings)\b/i.test(l));
  const { ingredients, method } = splitIngredientsAndMethod(rest);
  if (!ingredients.length && !method) return null;
  return {
    title,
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
  const decoded = decodeEntities(original).replace(/\s+/g, " ").trim();
  if (!decoded) {
    return { name: "", quantity: null, unit: "", originalText: original, aisle: "other", note: "" };
  }
  const pulled = pullNotes(decoded);
  let work = pulled.text;
  const notes = [];
  if (pulled.note) notes.push(pulled.note);

  const unitPattern = UNIT_WORDS.slice().sort((a, b) => b.length - a.length).map(esc).join("|");
  const rangeRe = new RegExp(
    "^(" + QTY + ")(?:\\s*[-–—]\\s*|\\s+to\\s+)(" + QTY + ")\\s*(?:(?:" + MODIFIERS + ")\\s+)?(?:(" + unitPattern + ")(?![A-Za-z]))?\\s*(?:of\\s+)?(.*)$",
    "i"
  );
  const plainRe = new RegExp(
    "^(" + QTY + ")\\s*(?:(?:" + MODIFIERS + ")\\s+)?(?:(" + unitPattern + ")(?![A-Za-z]))?\\s*(?:of\\s+)?(.*)$",
    "i"
  );

  let quantity = null;
  let unit = "";
  let name = work;
  const range = work.match(rangeRe);
  if (range) {
    quantity = parseNumber(range[1]);
    const high = range[2];
    unit = range[3] ? normaliseUnit(range[3]) : "";
    name = (range[4] || "").trim() || work;
    const lowLabel = String(range[1]).trim();
    const highLabel = String(high).trim();
    const unitLabel = range[3] ? String(range[3]).trim() : "";
    notes.unshift(("range " + lowLabel + "–" + highLabel + (unitLabel ? " " + unitLabel : "")).trim());
  } else {
    const m = work.match(plainRe);
    if (m) {
      quantity = parseNumber(m[1]);
      unit = m[2] ? normaliseUnit(m[2]) : "";
      name = (m[3] || "").trim() || work;
    }
  }

  name = applyUkNames(name).replace(/[ ,;]+$/g, "").trim();
  if (!name) name = applyUkNames(work);
  return {
    name,
    quantity,
    unit,
    originalText: original,
    aisle: guessAisle(name),
    note: notes.filter(Boolean).join("; "),
  };
}

export function extractRecipeUrl(text) {
  if (!text) return "";
  const raw = decodeEntities(String(text)).trim();
  if (/^https?:\/\/\S+$/i.test(raw)) return raw.replace(/[.,);>\]]+$/g, "");
  const matches = raw.match(/https?:\/\/[^\s<>"'\\\]]+/gi) || [];
  const cleaned = matches.map((u) => u.replace(/[.,);:]+$/g, "")).filter((u) => /^https?:\/\//i.test(u));
  if (cleaned.length) return cleaned[0];
  if (/^www\.[^\s]+\.[^\s]+/i.test(raw)) return "https://" + raw.replace(/[.,);>\]]+$/g, "");
  return "";
}

export function decodeEntities(str) {
  if (str == null) return "";
  const named = {
    amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ",
    ndash: "–", mdash: "—", rsquo: "’", lsquo: "‘", rdquo: "”", ldquo: "“",
    frac12: "½", frac14: "¼", frac34: "¾",
  };
  return String(str).replace(/&(#x[0-9a-f]+|#\d+|[a-z][a-z0-9]+);/gi, (_, ent) => {
    const e = ent.toLowerCase();
    if (e.startsWith("#x")) {
      const n = parseInt(e.slice(2), 16);
      return Number.isFinite(n) ? String.fromCodePoint(n) : _;
    }
    if (e.startsWith("#")) {
      const n = parseInt(e.slice(1), 10);
      return Number.isFinite(n) ? String.fromCodePoint(n) : _;
    }
    return Object.prototype.hasOwnProperty.call(named, e) ? named[e] : _;
  });
}

export function guessAisle(name) {
  const n = (name || "").toLowerCase();
  const groups = [
    ["cupboard", /(\bsalt and pepper\b|\bblack pepper\b|\bwhite pepper\b|\bpepper to taste\b|\bcrushed red pepper\b|\bred pepper flakes\b|\bchilli flakes\b|\bchili flakes\b|\bchilli powder\b|\bchili powder\b|\bpowder\b|\bsalt\b|\bcan\b|\btin\b|canned|purée|puree|passata|paste|stock cube|tomato puree|chopped tomato)/],
    ["fruit and veg", /(onion|garlic|bell pepper|red pepper|green pepper|yellow pepper|sweet pepper|chilli|chili|tomato|carrot|celery|leek|potato|mushroom|spinach|lettuce|salad|courgette|zucchini|aubergine|eggplant|cucumber|apple|banana|lemon|lime|orange|herb|parsley|coriander|cilantro|basil|mint|ginger|avocado|cabbage|broccoli|pea|bean sprout|spring onion|shallot)/],
    ["meat", /(beef|mince|minced|steak|pork|lamb|chicken|turkey|bacon|sausage|ham|pancetta|chorizo|duck|meat)/],
    ["fish", /(fish|salmon|cod|tuna|prawn|shrimp|haddock|mackerel|anchov)/],
    ["dairy", /(milk|cream|butter|cheese|yoghurt|yogurt|creme fraiche|crème fraîche|egg|parmesan|cheddar|mozzarella)/],
    ["bakery", /(bread|roll|bun|baguette|tortilla|wrap|pitta|pita|flour|pastry|naan)/],
    ["frozen", /(frozen|ice cream)/],
    ["household", /(bin bag|bin liner|kitchen roll|foil|cling film|washing up|sponge|cleaner)/],
    ["cupboard", /(oil|stock|spice|cumin|paprika|cinnamon|sugar|rice|pasta|noodle|bean|lentil|chickpea|sauce|vinegar|soy|honey|mustard|ketchup|mayon|coconut|chocolate|cocoa|baking|yeast|couscous|quinoa|oat|cereal)/],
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

function applyUkNames(name) {
  let out = name || "";
  for (const [re, to] of UK_NAME_SWAPS) out = out.replace(re, to);
  return out.trim();
}


function tidyOcrLine(line) {
  let l = String(line).replace(/\s+/g, " ").trim();
  l = l.replace(/^(?:[^\w\d½¼¾⅓⅔]+|[a-z]\s+)(?=[\d½¼¾⅓⅔])/i, "");
  return l.trim();
}

function pullNotes(text) {
  const notes = [];
  let s = String(text);
  s = s.replace(/\(\(([^()]*)\)\)/g, (_, inner) => {
    if (inner.trim()) notes.push(inner.trim());
    return " ";
  });
  let prev;
  do {
    prev = s;
    s = s.replace(/\(([^()]*)\)/g, (_, inner) => {
      if (inner.trim()) notes.push(inner.trim());
      return " ";
    });
  } while (s !== prev);
  return { text: s.replace(/\s+/g, " ").replace(/[ ,;]+$/g, "").trim(), note: notes.filter(Boolean).join("; ") };
}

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
  if (typeof instructions === "string") return decodeEntities(instructions).trim();
  const steps = [];
  for (const item of asArray(instructions)) {
    if (typeof item === "string") steps.push(decodeEntities(item).trim());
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
    } else if (mode === "ing") {
      if (methodHead.test(line)) { mode = "method"; continue; }
      ingredients.push(line);
    } else method.push(line);
  }
  if (!ingredients.length && method.length) {
    const maybe = method.filter(looksLikeIngredient);
    if (maybe.length >= 3) {
      return { ingredients: maybe, method: method.filter((l) => !looksLikeIngredient(l)).join("\n\n") };
    }
  }
  return { ingredients, method: method.join("\n\n") };
}

function looksLikeIngredient(line) {
  if (!line || line.length > 160) return false;
  if (/^(ingredients?|method|instructions?|directions?|steps?|serves?)\b/i.test(line)) return false;
  if (new RegExp("^" + QTY).test(line)) return true;
  if (/^(a\s+)?(pinch|dash|handful|splash|knob)\b/i.test(line)) return true;
  if (new RegExp("^(" + UNIT_WORDS.map(esc).join("|") + ")\\b", "i").test(line)) return true;
  if (/^salt and pepper\b/i.test(line)) return true;
  return false;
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
  if (typeof value === "string") return decodeEntities(value).trim();
  if (Array.isArray(value)) return value.map(textOf).filter(Boolean).join(", ");
  if (typeof value === "object") return textOf(value.name || value.text || value["@value"] || "");
  return decodeEntities(String(value));
}

function asArray(value) {
  if (value == null) return [];
  return Array.isArray(value) ? value : [value];
}

function esc(s) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}
