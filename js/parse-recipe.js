import { parseNumber, normaliseUnit, tempsToCelsius, isConvertible } from "./units.js";


function withCelsiusMethod(recipe) {
  if (!recipe) return recipe;
  if (recipe.method) recipe.method = tempsToCelsius(recipe.method);
  return recipe;
}

const UNIT_WORDS = [
  "fluid ounces", "fluid ounce", "fl oz", "floz",
  "tablespoons", "tablespoon", "tbsp", "teaspoons", "teaspoon", "tsp",
  "kilograms", "kilogram", "kgs", "kg", "grams", "gram", "gms", "gm", "g",
  "millilitres", "millilitres", "milliliters", "milliliter", "ml",
  "litres", "litre", "liters", "liter", "l",
  "pounds", "pound", "lbs", "lb", "ounces", "ounce", "ozs", "oz",
  "fl ozs", "pts", // v31 plural abbreviations
  "pints", "pint", "pt", "cups", "cup",
  "cloves", "clove", "cans", "can", "tins", "tin", "packs", "pack",
  "slices", "slice", "bunches", "bunch", "handfuls", "handful",
  "pinches", "pinch", "dashes", "dash",
];

const QTY = "(?:\\d+\\s+)?(?:\\d+\\s*\\/\\s*\\d+|\\d+\\s*[½¼¾⅓⅔⅛⅜⅝⅞]|[\\d.]+|[½¼¾⅓⅔⅛⅜⅝⅞])";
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
  return withCelsiusMethod({
    title: textOf(recipe.name) || "Untitled recipe",
    servings: servings || 4,
    method,
    ingredients,
    sourceUrl: textOf(recipe.url) || recipe.mainEntityOfPage?.["@id"] || textOf(recipe.mainEntityOfPage) || "",
    sourceName: textOf(recipe.author?.name) || "",
    description: textOf(recipe.description) || "",
    image: images[0] || "",
    tags: inferTags(recipe),
  });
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

const RECIPE_BATCH_SEPARATOR = /^\s*={5,}\s*$/m;

/** Split a paste that holds several recipes, separated by lines of =====. */
export function splitRecipeBatch(text) {
  const raw = String(text || "").replace(/\r\n/g, "\n");
  if (!RECIPE_BATCH_SEPARATOR.test(raw)) return [raw.trim()].filter(Boolean);
  return raw.split(RECIPE_BATCH_SEPARATOR).map((part) => part.trim()).filter(Boolean);
}

/** Parse one recipe, or several separated by ===== lines. */
export function parsePastedRecipes(text) {
  const parts = splitRecipeBatch(text);
  if (parts.length <= 1) {
    const one = parsePastedText(text);
    return one ? [one] : [];
  }
  return parts.map((part) => parsePastedText(part)).filter(Boolean);
}

export function stripVanLunchPrefix(title) {
  return String(title || "").replace(/^van lunch\s*[:\-–]\s*/i, "").trim();
}

/**
 * Optional "Kit: spoon, tin opener" line, normally right after "Serves N".
 * Only lines before the Ingredients or Method heading are treated as kit,
 * so a method sentence is never swallowed.
 */
function extractKitLines(lines) {
  const kept = [];
  const kits = [];
  let inBody = false;
  for (const line of lines) {
    if (/^(ingredients?|method|instructions?|directions?|steps?)\b/i.test(line)) inBody = true;
    const m = !inBody && line.match(/^kit(?:\s+needed)?\s*[:\-–]\s*(.+)$/i);
    if (m) {
      kits.push(m[1].replace(/\s+/g, " ").trim());
      continue;
    }
    kept.push(line);
  }
  return { lines: kept, kitNeeded: kits.filter(Boolean).join(", ") };
}

function minutesLabel(phrase) {
  const t = String(phrase || "").trim();
  if (!t) return "";
  const m = t.match(/^(\d+(?:\.\d+)?)\s*(minutes?|mins?|min)\b/i);
  if (m) return `${m[1]} min`;
  return t.replace(/\bminutes\b/gi, "min").replace(/\bmins\b/gi, "min");
}

/**
 * Pull pressure level, cook time and release from a method.
 * Examples: "High 5 min + 10 min natural", "High 8 min + natural release fully".
 */
export function extractPressureRelease(method) {
  const text = String(method || "").replace(/\s+/g, " ");
  const sentenceMatch = text.match(/pressure cook\b[^.\n]*/i);
  const scope = sentenceMatch ? sentenceMatch[0] : text;
  if (!/pressure cook|natural release|quick release/i.test(scope)) return "";

  const levelMatch = scope.match(/pressure cook(?:\s+on)?\s+(high|low)\b/i);
  const level = levelMatch ? levelMatch[1][0].toUpperCase() + levelMatch[1].slice(1).toLowerCase() : "";

  let time = "";
  const half = scope.match(/for\s+(half the time on the pasta packet(?:\s*\(usually\s+\d+\s*minutes?\))?)/i);
  if (half) {
    time = half[1].replace(/minutes/gi, "min").replace(/\s+/g, " ").trim();
  } else {
    const timed = scope.match(/pressure cook(?:\s+on\s+(?:high|low))?\s+for\s+([^,]*?)(?=,|\s+then\b|$)/i);
    if (timed) time = minutesLabel(timed[1]);
  }

  let release = "";
  if (/natural release fully/i.test(scope)) {
    release = "natural release fully";
  } else {
    const natural = scope.match(/natural release(?:\s+for)?\s+(\d+(?:\.\d+)?)\s*(minutes?|mins?)/i);
    if (natural) release = `${natural[1]} min natural`;
    else if (/quick release/i.test(scope)) release = "quick release";
    else if (/natural release/i.test(scope)) release = "natural release";
  }

  const cook = [level, time].filter(Boolean).join(" ");
  if (cook && release) return `${cook} + ${release}`;
  return cook || release;
}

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
  if (/<[a-z][\s\S]*>/i.test(raw)) {
    const fromHtml = parseRecipeFromHtml(raw);
    if (fromHtml) return fromHtml;
  }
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
  const body = title === "Untitled recipe" ? lines : lines.slice(1);
  const { lines: withoutKit, kitNeeded } = extractKitLines(body);
  const rest = withoutKit
    .filter((l) => !/^(serves?\s+[\d½¼¾⅓⅔]+|\d+\s+servings)\b/i.test(l));
  const { ingredients, method } = splitIngredientsAndMethod(rest);
  if (!ingredients.length && !method) return null;
  return withCelsiusMethod({
    title: stripVanLunchPrefix(title),
    servings,
    method,
    ingredients: ingredients.map(parseIngredientLine),
    sourceUrl: "",
    sourceName: "",
    description: "",
    image: "",
    tags: [],
    kitNeeded,
    pressureRelease: extractPressureRelease(method),
  });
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
  // v31: "8oz (225g) flour" – a bracketed amount in the other system is not a note.
  if (pulled.note && !(isBareMeasure(pulled.note) && leadIsMeasure(decoded))) notes.push(pulled.note);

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

  // v31: a second amount in the other system, e.g. "225g / 8oz flour", is dropped from the name.
  if (unit) {
    const dual = name.match(/^(?:\/|or)\s*(?:\d+\s+)?(?:\d+\s*\/\s*\d+|[\d.,]+|[½¼¾⅓⅔⅛⅜⅝⅞])\s*([a-zA-Z]+(?:\s+oz)?)\b\s*(.*)$/i);
    if (dual && isConvertible(dual[1]) && dual[2].trim()) {
      const a = normaliseUnit(unit);
      const b = normaliseUnit(dual[1]);
      const fam = (u) => (["g", "kg", "oz", "lb"].includes(u) ? "w" : ["ml", "l", "fl oz", "pint"].includes(u) ? "v" : u);
      if (fam(a) === fam(b) && a !== b) name = dual[2].trim();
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

/**
 * Bread words. An item with one of these is bakery even if it also names a meat
 * ("sausage buns", "sausage rolls", "chicken wrap", "hot dog rolls").
 */
export const BREAD_WORDS = /\b(?:buns?|rolls?|baps?|brioche|wraps?|tortillas?|pitta|pittas|pita|pitas|bread|baguettes?|croissants?|crumpets?|muffins?|bagels?|flatbreads?)\b/;

export function guessAisle(name) {
  const n = (name || "").toLowerCase();
  // Kitchen roll and foil-type items are household, not bread.
  if (/\b(?:kitchen|toilet|loo)\s+rolls?\b|\brolling pin\b/.test(n)) return "household";
  if (BREAD_WORDS.test(n)) return "bakery";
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

function leadIsMeasure(text) {
  const lead = String(text).match(new RegExp("^\\s*" + QTY + "\\s*([a-zA-Z]+(?:\\s+oz)?)?", "i"));
  const leadUnit = lead && lead[1] ? normaliseUnit(lead[1]) : "";
  return ["g", "kg", "oz", "lb", "ml", "l", "fl oz", "pint"].includes(leadUnit);
}

function isBareMeasure(note) {
  return /^\s*(?:\d+\s+)?(?:\d+\s*\/\s*\d+|[\d.,]+|[½¼¾⅓⅔⅛⅜⅝⅞])\s*(?:kg|kgs|g|grams?|oz|ozs|ounces?|lbs?|pounds?|ml|l|litres?|fl\.? ?oz)\.?\s*$/i.test(String(note || ""));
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

const ING_HEAD = /^(ingredients?|you['’]?ll need|you will need|shopping list|what you need)\b/i;
const METH_HEAD = /^(method|instructions?|directions?|steps?|preparation|to (?:make|cook|prepare)|how to(?: make| cook)?)\b/i;
const STOP_HEAD = /^(share|print|related|you may also(?: like| love)?|more recipes|browse all|similar(?: recipes)?|leave a (?:comment|reply)|comments?|nutrition(?:al)?(?: information)?|subscribe|follow us|pin it|shop this|recent posts|popular|tags?|categories|leave a comment)\b/i;

const METHOD_VERBS =
  "add|heat|mix|stir|cook|pour|slice|combine|whisk|turn|continue|check|serve|place|put|remove|bring|reduce|cover|season|sprinkle|brown|drain|bake|roast|simmer|fry|saute|sauté|grill|boil|preheat|transfer|toss|rub|marinate|set|leave|repeat|divide|spread|brush|flip|return|blitz|blend|taste|adjust|garnish|scatter|top|fold|knead|roll|cut|chop|dice|mince|crush|grate|squeeze|drizzle|wipe|pat|dry|oil|line|grease|arrange|layer|press|tip|take|make|keep|let|allow|rest|cool|chill|refrigerate|freeze|thaw|reheat|warm|melt|dissolve|beat|cream|whisk|return|stir-fry";

function stripNoise(html) {
  let s = String(html || "");
  s = s.replace(/<!--[\s\S]*?-->/g, "");
  s = s.replace(/<(script|style|noscript|svg|iframe|form|button)\b[\s\S]*?<\/\1>/gi, "");
  s = s.replace(/<(nav|footer)\b[\s\S]*?<\/\1>/gi, " ");
  // Related blocks by class/id/heading-ish wrappers
  s = s.replace(/<[^>]+(?:class|id)=["'][^"']*(?:related[-_ ]?posts?|related[-_ ]?recipes?|you-may-also)[^"']*["'][^>]*>[\s\S]*$/i, " ");
  return s;
}

function extractOpenClose(html, startTagIndex, tagName) {
  const name = tagName.toLowerCase();
  const re = new RegExp(`<(\\/)?${esc(name)}\\b[^>]*>`, "gi");
  re.lastIndex = startTagIndex;
  const first = re.exec(html);
  if (!first) return null;
  const innerStart = first.index + first[0].length;
  if (/\/\s*>$/.test(first[0])) return { start: first.index, innerStart, end: first.index + first[0].length, innerEnd: first.index + first[0].length };
  let depth = 1;
  let m;
  while ((m = re.exec(html))) {
    if (m[1]) {
      depth -= 1;
      if (depth === 0) {
        return { start: first.index, innerStart, end: m.index + m[0].length, innerEnd: m.index };
      }
    } else if (!/\/\s*>$/.test(m[0])) {
      depth += 1;
    }
  }
  return { start: first.index, innerStart, end: html.length, innerEnd: html.length };
}

function extractBySelector(html, regex) {
  const m = regex.exec(html);
  if (!m) return null;
  const tag = (m[1] || m[0].match(/<([a-z][a-z0-9]*)/i)?.[1] || "").toLowerCase();
  if (!tag) return null;
  const found = extractOpenClose(html, m.index, tag);
  if (!found) return null;
  return html.slice(found.innerStart, found.innerEnd);
}

function preferContentBlock(html) {
  const source = String(html || "");
  const articleBody =
    extractBySelector(source, /<([a-z][a-z0-9]*)\b[^>]*\bitemprop\s*=\s*["']articleBody["'][^>]*>/i);
  if (articleBody && articleBody.length > 40) return articleBody;
  // Prefer the <article> that looks most like a recipe (contains Serves or lists or many paragraphs)
  const articles = [];
  const artRe = /<article\b[^>]*>/gi;
  let m;
  while ((m = artRe.exec(source))) {
    const found = extractOpenClose(source, m.index, "article");
    if (found) articles.push(source.slice(found.innerStart, found.innerEnd));
  }
  if (articles.length === 1) return articles[0];
  if (articles.length > 1) {
    const scored = articles.slice().sort((a, b) => scoreContent(b) - scoreContent(a));
    return scored[0];
  }
  const main = extractBySelector(source, /<main\b[^>]*>/i);
  if (main && main.length > 40) return main;
  return source;
}

function scoreContent(s) {
  let n = 0;
  if (/\bserves\s+\d+|\bmakes\s+\d+/i.test(s)) n += 8;
  if (ING_HEAD.test(s) || /<ul\b/i.test(s) || /<ol\b/i.test(s)) n += 4;
  n += Math.min(10, (s.match(/<p\b/gi) || []).length);
  return n;
}

function innerText(html) {
  let s = String(html || "");
  s = s.replace(/<br\s*\/?>/gi, "\n");
  s = s.replace(/<\/(p|div|li|h[1-6]|tr|blockquote)\s*>/gi, "\n");
  s = s.replace(/<[^>]+>/g, " ");
  s = decodeEntities(s);
  s = s.replace(/\u00a0/g, " ");
  s = s.replace(/[ \t]+\n/g, "\n").replace(/\n[ \t]+/g, "\n");
  s = s.replace(/[ \t]{2,}/g, " ");
  s = s.replace(/\n{3,}/g, "\n\n");
  return s.trim();
}

function looksLikeIngredientLine(line) {
  const t = String(line || "").replace(/\s+/g, " ").trim();
  if (!t || t.length > 180) return false;
  if (ING_HEAD.test(t) || METH_HEAD.test(t) || STOP_HEAD.test(t)) return false;
  if (/^(serves?|makes)\s+\d+\b/i.test(t)) return false;
  // Long punctuated sentences and imperative verbs ("Slice the chicken…") are method, not ingredients.
  // "slice" is also a unit word, so this check must come first.
  if (/[.!?]$/.test(t) && t.length >= 40) return false;
  if (new RegExp("^(" + METHOD_VERBS + ")\\b", "i").test(t) && !new RegExp("^" + QTY).test(t)) return false;
  if (new RegExp("^" + QTY).test(t)) return true;
  if (/^(a\s+)?(pinch|dash|handful|splash|knob|drizzle)\b/i.test(t)) return true;
  if (new RegExp("^(" + UNIT_WORDS.map(esc).join("|") + ")\\b", "i").test(t)) return true;
  if (/^salt and pepper\b/i.test(t)) return true;
  if (/^(optional[:—–-]?|to (serve|taste|finish)|neutral (cooking )?oil|olive oil|vegetable oil|sea salt|black pepper)\b/i.test(t) && t.length < 80) return true;
  return false;
}

function looksLikeMethodStep(line) {
  const t = String(line || "").replace(/\s+/g, " ").trim();
  if (!t || t.length < 12) return false;
  if (ING_HEAD.test(t) || METH_HEAD.test(t) || STOP_HEAD.test(t)) return false;
  if (/^(serves?|makes)\s+\d+\b/i.test(t)) return false;
  if (looksLikeIngredientLine(t) && t.length < 90 && !/[.!?]$/.test(t)) return false;
  if (/^(if|when|once|after|meanwhile|then|while|until|before|to serve|for the|at this point)\b/i.test(t)) return true;
  if (/^(in a |into a |on a |onto a |using |with the |from the |over (?:a|the) )/i.test(t)) return true;
  if (new RegExp("^(" + METHOD_VERBS + ")\\b", "i").test(t)) return true;
  if (t.length >= 40 && /[.!?]$/.test(t) && /\b(the|and|until|minutes?|heat|pan|bowl|over|into|chicken|sauce)\b/i.test(t) && !/^(a|an|the|this|these|it)\b/i.test(t)) {
    // "The classic fiery Thai..." starts with The — exclude
    // Wait, I just excluded "the". Good for related blurbs.
  }
  if (t.length >= 40 && /[.!?]$/.test(t) && /\b(minutes?|until|heat|whisk|stir|cook|bowl|oven|saucepan)\b/i.test(t) && !/^(a |an |the |this |these |it )/i.test(t)) return true;
  return false;
}

function isStopText(line) {
  const t = String(line || "").replace(/\s+/g, " ").trim();
  return STOP_HEAD.test(t);
}

function extractTitleFromHtml(fullHtml, contentHtml) {
  const headline = attrText(fullHtml, "headline") || attrText(contentHtml, "headline");
  const h1 = firstHeading(contentHtml, "h1") || firstHeading(fullHtml, "h1");
  const og = metaContent(fullHtml, "og:title");
  const docTitle = tagText(fullHtml, "title");
  const h2 = firstHeading(contentHtml, "h2");
  const raw = pickTitle([h1, headline, og, docTitle, h2]);
  return tidyTitle(raw) || "Untitled recipe";
}

function pickTitle(cands) {
  for (const c of cands) {
    const t = tidyTitle(c);
    if (!t) continue;
    if (ING_HEAD.test(t) || METH_HEAD.test(t) || STOP_HEAD.test(t)) continue;
    if (/^serves?\s+\d+/i.test(t)) continue;
    return t;
  }
  return "";
}

function tidyTitle(s) {
  let t = String(s || "").replace(/\s+/g, " ").trim();
  if (!t) return "";
  t = t.replace(/\s+[|].*$/, "").trim();
  return t;
}

function metaContent(html, prop) {
  const re = new RegExp(`<meta\\b[^>]*property=["']${esc(prop)}["'][^>]*>`, "i");
  const m = String(html || "").match(re) || String(html || "").match(new RegExp(`<meta\\b[^>]*name=["']${esc(prop)}["'][^>]*>`, "i"));
  if (!m) return "";
  const c = m[0].match(/content=["']([^"']*)["']/i);
  return c ? decodeEntities(c[1]).trim() : "";
}

function attrText(html, itemprop) {
  const re = new RegExp(`<([a-z][a-z0-9]*)\\b[^>]*\\bitemprop\\s*=\\s*["']${esc(itemprop)}["'][^>]*>`, "i");
  const inner = extractBySelector(html || "", re);
  if (!inner && html) {
    // maybe the text is in the tag itself like <h1 itemprop="headline">Title</h1> — extractBySelector should work
  }
  return inner ? innerText(inner).split("\n")[0].trim() : "";
}

function tagText(html, tag) {
  const m = String(html || "").match(new RegExp(`<${tag}\\b[^>]*>([\\s\\S]*?)</${tag}>`, "i"));
  return m ? innerText(m[1]) : "";
}

function firstHeading(html, tag) {
  const m = String(html || "").match(new RegExp(`<${tag}\\b[^>]*>([\\s\\S]*?)</${tag}>`, "i"));
  return m ? innerText(m[1]) : "";
}

function extractServingsFromHtml(text) {
  const s = String(text || "");
  const m =
    s.match(/\bserves\s+(\d+)\b/i) ||
    s.match(/\bmakes\s+(\d+)\b/i) ||
    s.match(/\b(\d+)\s+servings?\b/i);
  if (!m) return null;
  const n = Number(m[1]);
  return Number.isFinite(n) && n > 0 ? Math.round(n) : null;
}

function blocksFromHtml(html) {
  const blocks = [];
  const re = /<(h[1-6]|ul|ol|p)\b([^>]*)>([\s\S]*?)<\/\1>/gi;
  let m;
  while ((m = re.exec(html))) {
    const tag = m[1].toLowerCase();
    const inner = m[3];
    if (tag.startsWith("h")) {
      const text = innerText(inner);
      if (!text) continue;
      let kind = "heading";
      if (ING_HEAD.test(text)) kind = "ing-head";
      else if (METH_HEAD.test(text)) kind = "method-head";
      else if (STOP_HEAD.test(text) || isStopText(text)) kind = "stop";
      blocks.push({ kind, tag, text, items: [text] });
      continue;
    }
    if (tag === "ul" || tag === "ol") {
      const items = [];
      const liRe = /<li\b[^>]*>([\s\S]*?)<\/li>/gi;
      let li;
      while ((li = liRe.exec(inner))) {
        const t = innerText(li[1]);
        if (t) items.push(t);
      }
      if (!items.length) continue;
      const ingCount = items.filter(looksLikeIngredientLine).length;
      const mostlyIng = items.length >= 2 && ingCount / items.length >= 0.5;
      blocks.push({
        kind: mostlyIng ? "ing-list" : (tag === "ol" ? "method-list" : "list"),
        tag,
        text: items.join("\n"),
        items,
      });
      continue;
    }
    // p — may contain br-separated ingredient lines
    const text = innerText(inner);
    if (!text) continue;
    if (isStopText(text)) {
      blocks.push({ kind: "stop", tag, text, items: [text] });
      continue;
    }
    const lines = text.split(/\n+/).map((l) => l.replace(/\s+/g, " ").trim()).filter(Boolean);
    if (lines.length >= 2) {
      const ingCount = lines.filter(looksLikeIngredientLine).length;
      if (ingCount >= 2 && ingCount / lines.length >= 0.5) {
        blocks.push({ kind: "ing-list", tag, text, items: lines });
        continue;
      }
    }
    if (lines.length === 1 && /^(serves?|makes)\s+\d+\b/i.test(lines[0])) {
      blocks.push({ kind: "servings", tag, text: lines[0], items: lines });
      continue;
    }
    if (lines.length === 1 && looksLikeIngredientLine(lines[0])) {
      blocks.push({ kind: "ing-line", tag, text: lines[0], items: lines });
      continue;
    }
    if (looksLikeMethodStep(text) || (lines.length >= 2 && lines.every(looksLikeMethodStep))) {
      blocks.push({ kind: "method", tag, text, items: lines.length > 1 && lines.every(looksLikeMethodStep) ? lines : [text.replace(/\n+/g, " ").trim()] });
      continue;
    }
    blocks.push({ kind: "para", tag, text: text.replace(/\n+/g, " ").trim(), items: [text.replace(/\n+/g, " ").trim()] });
  }
  return mergeIngRuns(blocks);
}

function mergeIngRuns(blocks) {
  const out = [];
  for (const b of blocks) {
    if (b.kind === "ing-line" && out.length && (out[out.length - 1].kind === "ing-line" || out[out.length - 1].kind === "ing-list")) {
      const prev = out[out.length - 1];
      prev.items = prev.items.concat(b.items);
      prev.text = prev.items.join("\n");
      prev.kind = "ing-list";
      continue;
    }
    out.push({ ...b, items: b.items.slice() });
  }
  return out;
}

function extractByHeadings(blocks) {
  let mode = "scan";
  const ingredients = [];
  const method = [];
  let sawIngHead = false;
  let sawMethHead = false;
  for (const b of blocks) {
    if (b.kind === "stop") {
      if (mode === "method") break;
      continue;
    }
    if (b.kind === "ing-head") {
      mode = "ing";
      sawIngHead = true;
      continue;
    }
    if (b.kind === "method-head") {
      mode = "method";
      sawMethHead = true;
      continue;
    }
    if (mode === "ing") {
      if (b.kind === "heading") {
        // unexpected heading — if it looks like end, stop ing
        continue;
      }
      ingredients.push(...b.items.filter((l) => !/^(serves?|makes)\s+\d+/i.test(l)));
      continue;
    }
    if (mode === "method") {
      if (b.kind === "heading") break;
      method.push(...b.items);
    }
  }
  if (sawIngHead && ingredients.length >= 2) {
    return { ingredients, method, via: "headings" };
  }
  return null;
}

function extractByClusters(blocks) {
  // Find first substantial ingredient cluster
  let ingIndex = -1;
  for (let i = 0; i < blocks.length; i++) {
    const b = blocks[i];
    if (b.kind === "ing-list" && b.items.length >= 2) {
      ingIndex = i;
      break;
    }
  }
  if (ingIndex < 0) {
    // maybe a run already merged
    for (let i = 0; i < blocks.length; i++) {
      if (blocks[i].kind === "ing-line") {
        ingIndex = i;
        break;
      }
    }
  }
  if (ingIndex < 0) return null;
  const ingredients = blocks[ingIndex].items.slice();
  const method = [];
  for (let i = ingIndex + 1; i < blocks.length; i++) {
    const b = blocks[i];
    if (b.kind === "stop") break;
    if (b.kind === "heading" || b.kind === "ing-head") break;
    if (b.kind === "method-head") continue;
    if (b.kind === "method" || b.kind === "method-list") {
      method.push(...b.items);
      continue;
    }
    if (b.kind === "list" || b.kind === "ing-list") {
      // a following list of longer items — treat as method if not ingredient-like
      if (b.items.filter(looksLikeMethodStep).length >= Math.ceil(b.items.length / 2)) {
        method.push(...b.items);
        continue;
      }
      break;
    }
    if (b.kind === "ing-line") {
      if (looksLikeMethodStep(b.text)) { method.push(...b.items); continue; }
      if (!method.length) { ingredients.push(...b.items); continue; }
      break;
    }
    if (b.kind === "servings") continue;
    if (b.kind === "para") {
      if (looksLikeMethodStep(b.text)) {
        method.push(...b.items);
        continue;
      }
      if (method.length) break;
      continue;
    }
    if (method.length) break;
  }
  return { ingredients, method, via: "clusters" };
}

export function parseHtmlRecipeHeuristic(html, pageUrl) {
  if (!html) return null;
  const full = String(html);
  const cleanedFull = stripNoise(full);
  const content = stripNoise(preferContentBlock(cleanedFull) || cleanedFull);
  const title = extractTitleFromHtml(cleanedFull, content);
  const servings = extractServingsFromHtml(content) || extractServingsFromHtml(cleanedFull);
  const blocks = blocksFromHtml(content);
  const headed = extractByHeadings(blocks);
  const clustered = extractByClusters(blocks);
  let picked = null;
  if (headed && headed.ingredients.length >= 2) picked = headed;
  else if (clustered && clustered.ingredients.length >= 2) picked = clustered;
  if (!picked) return null;
  const ingredients = picked.ingredients.map((line) => line.replace(/\s+/g, " ").trim()).filter(Boolean);
  const methodSteps = picked.method.map((line) => line.replace(/\s+/g, " ").trim()).filter(Boolean);
  if (ingredients.length < 2) return null;
  return withCelsiusMethod({
    title: title || "Untitled recipe",
    servings: servings || 4,
    method: methodSteps.join("\n\n"),
    ingredients: ingredients.map(parseIngredientLine),
    sourceUrl: pageUrl || "",
    sourceName: "",
    description: "",
    image: "",
    tags: [],
    confidence: "low",
  });
}


/**
 * Parse a recipe page: schema.org Recipe JSON-LD first, then the HTML heuristic.
 */
export function parseRecipeFromHtml(html, pageUrl) {
  if (!html) return null;
  const fromLd = parseJsonLdFromHtml(html);
  if (fromLd) {
    if (pageUrl && !fromLd.sourceUrl) fromLd.sourceUrl = pageUrl;
    return fromLd;
  }
  return parseHtmlRecipeHeuristic(html, pageUrl);
}
