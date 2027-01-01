/**
 * Shopping names (v12): turn recipe wording into what you actually buy.
 *
 * Pure and on-device. Used only when ingredients are added to the shopping list
 * from a recipe, and when the list is displayed. Recipes themselves are never changed.
 *
 *   "Onion cut into quarters"               -> "Onion"
 *   "Boneless pork shoulder or pork butt roast" -> "Pork shoulder joint"
 *   "Unsalted chicken broth or water"       -> "Chicken stock"
 */

import { guessAisle } from "./parse-recipe.js";
import { washingShopName } from "./washing-up.js";

/* ---------------------------------------------------------------- helpers */

function clean(text) {
  return String(text || "")
    .replace(/[\u2018\u2019\u02BC]/g, "'")
    .replace(/[\u201C\u201D]/g, '"')
    .replace(/\s+/g, " ")
    .trim();
}

const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** Case-insensitive whole-phrase replace that keeps the rest of the text. */
function replacePhrase(text, from, to) {
  const re = new RegExp("(?<![a-z])" + esc(from).replace(/ /g, "\\s+") + "(?![a-z])", "gi");
  return text.replace(re, to);
}

export function sentenceCase(name) {
  const n = clean(name);
  if (!n) return "";
  return n.charAt(0).toUpperCase() + n.slice(1);
}

/* ------------------------------------------------------- prep and state */

// Words that describe how the ingredient is prepared, not what you buy.
const PREP_ADJ = [
  "finely chopped", "roughly chopped", "coarsely chopped", "thinly sliced", "finely sliced", "finely diced",
  "finely grated", "finely minced", "roughly diced", "thickly sliced", "freshly grated", "freshly ground",
  "chopped", "diced", "sliced", "grated", "crushed", "peeled", "deseeded", "seeded", "trimmed", "quartered",
  "halved", "cubed", "shredded", "julienned", "minced", "mashed", "rinsed", "drained", "washed", "beaten",
  "softened", "melted", "sifted", "zested", "juiced", "pitted", "stoned", "cored", "deveined", "butterflied",
  "scored", "torn", "snipped", "crumbled", "whisked", "cut", "squeezed", "split", "hulled", "topped",
  "boneless", "skinless", "bone-in", "bone in", "skin-on", "skin on", "deboned", "trimmed of fat",
  "room temperature", "at room temperature", "softened", "cold", "warm", "ripe", "very ripe",
];

const PREP_TAIL = /^(?:to taste|for garnish|to garnish|for serving|to serve|for serving|to finish|for decoration|to decorate|plus extra(?:\s+(?:to serve|for serving|for garnish|to garnish))?|optional|divided|cut into .*$|cut in .*$|cut lengthwise.*$|cut into|for frying|for drizzling|for dusting|for greasing|for the tin|at room temperature|room temperature|softened|melted|beaten|drained|rinsed|peeled|chopped|diced|sliced|grated|crushed|minced|trimmed|halved|quartered|cubed|shredded|deseeded|seeded|pitted|stoned|cored|thinly sliced|finely chopped|roughly chopped|juiced|zested|skin on|skin off|boneless|skinless|bone in|bone-in|including .*|plus .*|or more.*|about .*|approx.*|approximately.*|such as .*|if .*|see .*|weight .*|drained weight.*|tinned|canned|jarred|in .*|with .*|from .*|preferably .*|or equivalent.*|to season|for seasoning|seasoning|garnish|to sprinkle|for sprinkling|roughly|finely|thinly|thickly|coarsely)$/i;

// Leading phrases like "juice of 1 lemon" are handled separately.
const LEAD_PREP = new RegExp(
  "^(?:" + PREP_ADJ.slice().sort((a, b) => b.length - a.length).map(esc).join("|") + ")\\s+(?=[a-z])",
  "i",
);

const TRAIL_STATE = /,?\s*\b(?:at room temperature|room temperature|to taste|for garnish|to garnish|for serving|to serve|plus extra(?: to serve| for serving)?|optional|divided|cut into [\w\s-]+|cut in half|or to taste|for the (?:tin|pan|dish)|to finish|softened|melted)\s*$/i;

/* --------------------------------------------------------- dictionary */

/**
 * US names, cut names and recipe phrasing -> the product on a UK shelf.
 * Longest phrases are applied first. [from, to]
 */
export const SHOP_DICTIONARY = [
  // pork
  ["boneless pork shoulder roast", "pork shoulder joint"],
  ["pork shoulder or pork butt roast", "pork shoulder joint"],
  ["pork butt roast", "pork shoulder joint"],
  ["boston butt", "pork shoulder joint"],
  ["pork butt", "pork shoulder joint"],
  ["pork shoulder joint", "pork shoulder joint"],
  ["pork shoulder roast", "pork shoulder joint"],
  ["pork shoulder", "pork shoulder joint"],
  ["pork blade roast", "pork shoulder joint"],
  ["pork leg roast", "pork leg joint"],
  ["pork loin roast", "pork loin joint"],
  ["pork tenderloin", "pork fillet"],
  ["pork belly slices", "pork belly slices"],
  // beef and lamb
  ["beef chuck roast", "braising steak"],
  ["chuck roast", "braising steak"],
  ["beef chuck", "braising steak"],
  ["chuck steak", "braising steak"],
  ["beef stew meat", "stewing steak"],
  ["stew meat", "stewing steak"],
  ["stewing beef", "stewing steak"],
  ["beef tenderloin", "beef fillet"],
  ["beef brisket", "beef brisket"],
  ["ground beef", "beef mince"],
  ["ground chuck", "beef mince"],
  ["hamburger meat", "beef mince"],
  ["minced beef", "beef mince"],
  ["beef, minced", "beef mince"],
  ["pork, minced", "pork mince"],
  ["lamb, minced", "lamb mince"],
  ["ground pork", "pork mince"],
  ["minced pork", "pork mince"],
  ["ground turkey", "turkey mince"],
  ["minced turkey", "turkey mince"],
  ["ground lamb", "lamb mince"],
  ["minced lamb", "lamb mince"],
  ["ground chicken", "chicken mince"],
  ["lamb shoulder roast", "lamb shoulder joint"],
  ["leg of lamb", "leg of lamb"],
  // chicken
  ["chicken breast halves", "chicken breasts"],
  ["chicken breast fillets", "chicken breasts"],
  ["chicken thigh fillets", "chicken thighs"],
  // vegetables and herbs
  ["scallions", "spring onions"],
  ["scallion", "spring onion"],
  ["green onions", "spring onions"],
  ["green onion", "spring onion"],
  ["cilantro", "coriander"],
  ["fresh cilantro", "coriander"],
  ["zucchini", "courgettes"],
  ["zucchinis", "courgettes"],
  ["eggplant", "aubergine"],
  ["eggplants", "aubergines"],
  ["bell peppers", "peppers"],
  ["bell pepper", "pepper"],
  ["red bell pepper", "red pepper"],
  ["green bell pepper", "green pepper"],
  ["yellow bell pepper", "yellow pepper"],
  ["orange bell pepper", "orange pepper"],
  ["capsicum", "pepper"],
  ["arugula", "rocket"],
  ["rutabaga", "swede"],
  ["beets", "beetroot"],
  ["beet", "beetroot"],
  ["snow peas", "mangetout"],
  ["snap peas", "sugar snap peas"],
  ["garbanzo beans", "chickpeas"],
  ["garbanzos", "chickpeas"],
  ["fava beans", "broad beans"],
  ["lima beans", "butter beans"],
  ["navy beans", "haricot beans"],
  ["romaine lettuce", "cos lettuce"],
  ["romaine", "cos lettuce"],
  ["sweet potato", "sweet potato"],
  ["corn starch", "cornflour"],
  ["cornstarch", "cornflour"],
  // dairy and eggs
  ["heavy cream", "double cream"],
  ["heavy whipping cream", "double cream"],
  ["half and half", "single cream"],
  ["half-and-half", "single cream"],
  ["light cream", "single cream"],
  ["skim milk", "skimmed milk"],
  ["whole milk", "whole milk"],
  ["greek yogurt", "Greek yoghurt"],
  ["yogurt", "yoghurt"],
  // stock
  ["chicken broth", "chicken stock"],
  ["beef broth", "beef stock"],
  ["vegetable broth", "vegetable stock"],
  ["veggie broth", "vegetable stock"],
  ["veg broth", "vegetable stock"],
  ["lamb broth", "lamb stock"],
  ["fish broth", "fish stock"],
  ["bone broth", "bone stock"],
  ["broth", "stock"],
  ["bouillon cubes", "stock cubes"],
  ["bouillon cube", "stock cube"],
  ["bouillon", "stock"],
  ["stock pot", "stock pot"],
  // baking and cupboard
  ["all-purpose flour", "plain flour"],
  ["all purpose flour", "plain flour"],
  ["self-rising flour", "self-raising flour"],
  ["self rising flour", "self-raising flour"],
  ["whole wheat flour", "wholemeal flour"],
  ["whole-wheat flour", "wholemeal flour"],
  ["bread flour", "strong white bread flour"],
  ["powdered sugar", "icing sugar"],
  ["confectioners' sugar", "icing sugar"],
  ["confectioners sugar", "icing sugar"],
  ["confectioner's sugar", "icing sugar"],
  ["superfine sugar", "caster sugar"],
  ["baking soda", "bicarbonate of soda"],
  ["bicarb soda", "bicarbonate of soda"],
  ["canola oil", "rapeseed oil"],
  ["vegetable shortening", "vegetable shortening"],
  ["molasses", "black treacle"],
  ["golden raisins", "sultanas"],
  ["tomato paste", "tomato purée"],
  ["catsup", "ketchup"],
  ["chili powder", "chilli powder"],
  ["chili flakes", "chilli flakes"],
  ["red pepper flakes", "chilli flakes"],
  ["crushed red pepper", "chilli flakes"],
  ["chile", "chilli"],
  ["chili", "chilli"],
  ["shrimp", "prawns"],
  ["shrimps", "prawns"],
  ["crawfish", "crayfish"],
  ["canned", "tinned"],
  ["cans of", "tins of"],
  ["aluminum foil", "foil"],
  ["plastic wrap", "cling film"],
];

const DICT_SORTED = SHOP_DICTIONARY.slice().sort((a, b) => b[0].length - a[0].length);

function applyDictionary(text) {
  let out = text;
  const held = [];
  for (const [from, to] of DICT_SORTED) {
    // Hold each replacement so a later, shorter rule cannot rewrite it again
    // ("pork shoulder" inside "pork shoulder joint").
    out = replacePhrase(out, from, `\u0001${held.length}\u0001`);
    held.push(to);
  }
  return out.replace(/\u0001(\d+)\u0001/g, (_, i) => held[Number(i)]);
}

/* ------------------------------------------- product names that look like prep */

// "chopped tomatoes" is a tin, "grated cheese" is sold grated, "sliced peppers" are frozen.
const PRODUCT_PHRASES = [
  [/\bchopped tomatoes\b/gi, "zzchoppedtomzz"],
  [/\bgrated (cheese|cheddar|mozzarella|parmesan)\b/gi, "zzgratedzz $1"],
  [/\bsliced (peppers|pepper)\b/gi, "zzslicedzz $1"],
  [/\b(cooked|smoked|sliced) (ham|bacon|chicken|turkey|sausages|salmon|mackerel)\b/gi, "$1 zzkeepzz$2"],
];

function guardProducts(text) {
  const saved = [];
  let out = text;
  for (const [re, to] of PRODUCT_PHRASES) out = out.replace(re, to);
  return { text: out, saved };
}

function unguardProducts(text) {
  return text
    .replace(/zzchoppedtomzz/g, "chopped tomatoes")
    .replace(/zzgratedzz/g, "grated")
    .replace(/zzslicedzz/g, "sliced")
    .replace(/zzkeepzz/g, "");
}

/* --------------------------------------------------- minor descriptors */

// Size words that do not change what you buy for these foods.
const SIZE_FOODS = /\b(onions?|shallots?|eggs?|garlic|leeks?|carrots?|potatoes|potato|tomatoes|tomato|courgettes?|aubergines?|peppers?|apples?|oranges?|lemons?|limes?|bananas?|mushrooms?|avocados?|sweet potatoes|beetroot|cucumbers?|pears?|bananas?|plantains?|mango|mangoes|heads? of lettuce|butternut squash)\b/i;

function dropMinorDescriptors(text) {
  let out = text;
  // "unsalted" / "low sodium" only for stock and broth: unsalted butter is a different product.
  if (/\b(stock|broth|bouillon)\b/i.test(out)) {
    out = out.replace(/\b(?:unsalted|low[- ]sodium|low[- ]salt|reduced[- ]sodium|salt[- ]free|no[- ]salt[- ]added)\s+/gi, "");
  }
  if (SIZE_FOODS.test(out)) {
    out = out.replace(/\b(?:extra[- ]large|extra large|large|medium|small|medium-sized|medium sized|big)\s+/gi, "");
  out = out.replace(/\b(?:ripe|very ripe)\s+/gi, "");
  }
  // "fresh" does not change the purchase for most things, but keep it for pasta, yeast and herbs sold dried.
  if (!/\b(pasta|yeast|noodles|gnocchi|tortellini)\b/i.test(out)) {
    out = out.replace(/^fresh\s+/i, "");
  }
  return out.replace(/\s+/g, " ").trim();
}

/* ------------------------------------------------------------- water */

export function isPlainWaterOrIce(name) {
  const n = clean(name).toLowerCase().replace(/[.,]$/, "");
  return /^(?:(?:cold|hot|boiling|boiled|warm|iced|tap|filtered|lukewarm|cool|freshly boiled|freshly-boiled|just boiled|just-boiled|kettle)\s+)*(?:water|ice|ice cubes?|crushed ice)$/.test(n);
}

/* --------------------------------------------------------------- main */

function stripParentheticals(text) {
  return text.replace(/\([^)]*\)/g, " ").replace(/\[[^\]]*\]/g, " ").replace(/\s+/g, " ").trim();
}

function keepFirstAlternative(text) {
  // "X or Y": keep X, unless X is plain water and Y is not.
  const m = text.match(/^(.+?)\s+or\s+(.+)$/i);
  if (!m) return text;
  const first = m[1].trim();
  const second = m[2].replace(/\s+or\s+.*$/i, "").trim();
  if (isPlainWaterOrIce(first) && second && !isPlainWaterOrIce(second)) return second;
  // v25: "X or Y Z" where Z is the shared product word: "vegetable or rapeseed oil" -> "vegetable oil",
  // "chicken or vegetable stock" -> "chicken stock", "basmati or long-grain rice" -> "basmati rice".
  const shared = sharedProductTail(first, second);
  return shared ? `${first} ${shared}` : first;
}

// Product words that the alternatives share in "X or Y Z".
const SHARED_PRODUCT_WORDS = new Set([
  "oil", "stock", "broth", "rice", "flour", "milk", "cream", "vinegar", "sauce", "paste", "cheese", "sugar",
  "juice", "yoghurt", "yogurt", "butter", "noodles", "pasta", "bread", "mince", "fillets", "syrup", "honey",
  "wine", "peas", "beans", "lentils", "seeds", "flakes", "powder", "passata", "puree", "purée", "couscous", "quinoa",
]);

function sharedProductTail(first, second) {
  const fw = first.toLowerCase().split(/\s+/);
  const sw = second.toLowerCase().replace(/[,.;]+$/, "").split(/\s+/);
  if (sw.length < 2) return "";
  // The second alternative ends in a product word ("rapeseed oil", "dark soy sauce", "red wine").
  const last = sw[sw.length - 1];
  const lastIsProduct = SHARED_PRODUCT_WORDS.has(last) || SHARED_PRODUCT_WORDS.has(last.replace(/s$/, ""));
  // "vegetable or chicken stock cubes": the product word is followed by its container.
  const containerAfter = sw.length >= 3 && /^(?:cubes?|sachets?|pots?)$/.test(last)
    && (SHARED_PRODUCT_WORDS.has(sw[sw.length - 2]) || SHARED_PRODUCT_WORDS.has(sw[sw.length - 2].replace(/s$/, "")));
  if (!lastIsProduct && !containerAfter) return "";
  // "mangetout or sugar snap peas": mangetout is already the product.
  if (/^mangetout$/.test(first.toLowerCase())) return "";
  // Drop the second alternative's own variety word: "dark soy sauce" -> "soy sauce".
  let from = 1;
  if (sw.length >= 3 && ALT_VARIETY_WORDS.has(sw[0])) from = 1 + (ALT_VARIETY_WORDS.has(sw[1]) && sw.length >= 4 ? 1 : 0);
  const tail = sw.slice(from);
  // Nothing to add if the first alternative already has the product word.
  if (fw.some((w) => tail.includes(w) && (SHARED_PRODUCT_WORDS.has(w) || SHARED_PRODUCT_WORDS.has(w.replace(/s$/, ""))))) return "";
  // "white wine or cider vinegar": wine is not the product here, vinegar is.
  if (fw.some((w) => SHARED_PRODUCT_WORDS.has(w)) && !(tail.includes("vinegar") && !fw.includes("vinegar"))) return "";
  return tail.join(" ");
}

// Variety words that describe one alternative, not the product itself.
const ALT_VARIETY_WORDS = new Set([
  "dark", "light", "white", "red", "brown", "green", "plain", "fresh", "frozen", "dried", "tinned", "canned",
  "single", "double", "whole", "semi-skimmed", "skimmed", "full-fat", "low-fat", "half-fat", "unsalted", "salted",
  "long-grain", "short-grain", "smoked", "cooked", "raw",
]);

function dropPrepAfterComma(text) {
  const parts = text.split(",").map((p) => p.trim()).filter(Boolean);
  if (parts.length <= 1) return text;
  const kept = [parts[0]];
  for (const part of parts.slice(1)) {
    if (PREP_TAIL.test(part) || /^(?:cut|chopped|diced|sliced|peeled|grated|crushed|minced|trimmed|halved|quartered|cubed|shredded|deseeded|drained|rinsed|beaten|softened|melted|boneless|skinless|skin on|juiced|zested|pitted|stoned|cored|roughly chopped|finely chopped|thinly sliced|at room temperature|room temperature|to taste|for garnish|to serve|for serving|optional|divided)\b/i.test(part)) {
      continue;
    }
    // A short trailing fragment that is only prep words.
    const words = part.toLowerCase().split(/\s+(?:and\s+)?/);
    if (words.every((w) => PREP_ADJ.includes(w))) continue;
    kept.push(part);
  }
  return kept.join(", ");
}

function stripLeadingPrep(text) {
  let out = text;
  for (let i = 0; i < 4; i += 1) {
    const next = out.replace(LEAD_PREP, "");
    if (next === out) break;
    out = next;
  }
  return out;
}

function stripTrailingPrep(text) {
  let out = text;
  for (let i = 0; i < 4; i += 1) {
    const next = out.replace(TRAIL_STATE, "").replace(/\s+(?:chopped|diced|sliced|grated|crushed|peeled|minced|quartered|halved|cubed|shredded|trimmed|deseeded|drained|rinsed|beaten|softened|melted|boneless|skinless)$/i, (m, offset) => {
      // Keep product names that end in these words: "beef mince" is handled elsewhere; "grated" after cheese is prep.
      return "";
    });
    if (next === out) break;
    out = next.trim();
  }
  return out;
}

const CITRUS = /\b(lemons?|limes?|oranges?)\b/i;

// Fresh produce sold loose or in bags, not in tins: container words are dropped.
const FRESH_PRODUCE = /\b(potatoes|potato|carrots?|onions?|apples?|oranges?|bananas?|pears?|parsnips?|swede|beetroot|leeks?|cabbage|broccoli|cauliflower|mushrooms?|courgettes?|peppers?|shallots?|garlic|sprouts|kale|spinach|lettuce|avocado|avocados|sweet potatoes|sweet potato|plantains?|mango|mangoes|lemons?|limes?|clementines?|satsumas?|grapes|berries|strawberries|salad)\b/i;
const CONTAINER = "(?:tins?|cans?|jars?|packs?|packets?|bags?|punnets?|boxes?)";

/** Potato varieties keep their capitals: "Maris Piper potatoes". */
const POTATO_VARIETIES = ["maris piper", "maris peer", "king edward", "charlotte", "rooster", "any a", "desiree", "wilja", "sorrento", "marfona", "nicola", "jersey royal", "pink fir apple", "international kidney", "vito"];

function dropContainersForProduce(text) {
  if (!FRESH_PRODUCE.test(text)) return text;
  // Preserved produce is bought in the jar or tin: roasted, sun-dried, pickled, in oil or brine.
  if (/\b(roasted|sun[- ]dried|pickled|preserved|in oil|in brine|antipasti|chargrilled in)\b/i.test(text)) return text;
  let out = text;
  // "tin of new potatoes", "300 g tin new potatoes", "pack of baby potatoes"
  out = out.replace(new RegExp("^" + CONTAINER + "\\s+(?:of\\s+)?", "i"), "");
  out = out.replace(new RegExp("\\s+" + CONTAINER + "\\s+(?:of\\s+)?", "gi"), " ");
  out = out.replace(new RegExp("\\s+" + CONTAINER + "$", "i"), "");
  return out.replace(/\s+/g, " ").trim();
}

function restoreVarietyCase(text) {
  let out = text;
  for (const v of POTATO_VARIETIES) {
    out = out.replace(new RegExp("\\b" + v + "\\b", "gi"), v.replace(/\b\w/g, (c) => c.toUpperCase()));
  }
  return out;
}

/**
 * Juice or zest of a citrus fruit means you buy the fruit.
 * Returns the fruit name, or "" if this is not a juice/zest phrase.
 */
function citrusFromJuiceOrZest(text) {
  const n = text.toLowerCase();
  if (!/\b(juice|zest)\b/.test(n)) return "";
  if (/\b(bottled|carton|cordial|squash|concentrate)\b/.test(n)) return "";
  const m = n.match(CITRUS);
  if (!m) return "";
  return m[1].replace(/s$/, "");
}

/**
 * @param {string} rawName ingredient name as written in the recipe
 * @param {{quantity?:number|null, unit?:string}} [opts]
 * @returns {{name:string, key:string, original:string, skip:boolean, quantity:number|null, unit:string, citrus:boolean, garlicCloves:boolean}}
 */
export function shoppingName(rawName, opts = {}) {
  const original = clean(rawName);
  let quantity = opts.quantity == null || opts.quantity === "" ? null : Number(opts.quantity);
  if (!Number.isFinite(quantity)) quantity = null;
  let unit = clean(opts.unit || "").toLowerCase();

  let text = stripParentheticals(original).toLowerCase();
  text = text.replace(/^of\s+/, "");

  // "juice of 1 lemon", "zest and juice of 2 limes"
  const juiceOf = text.match(/^(?:the\s+)?(?:finely grated\s+)?(?:juice|zest)(?:\s+and\s+(?:juice|zest))?\s+(?:of|from)\s+(?:(a|an|one|\d+|half a|½)\s+)?(.+)$/);
  let wasJuiceOrZest = false;
  if (juiceOf) {
    text = juiceOf[2];
    wasJuiceOrZest = true;
    const count = juiceOf[1] ? (/^\d+$/.test(juiceOf[1]) ? Number(juiceOf[1]) : /^(?:a|an|one)$/.test(juiceOf[1]) ? 1 : null) : null;
    if (count != null && (quantity == null || /^(tbsp|tsp|ml)s?$/.test(unit))) {
      quantity = count;
      unit = "";
    }
  }
  // A quantity left in the name ("2 garlic cloves") is not part of the product.
  const leadWeight = text.match(/^(\d+(?:\.\d+)?)\s*(kg|g|ml|l)\s+(?=[a-z])/);
  if (leadWeight && quantity == null) {
    quantity = Number(leadWeight[1]);
    unit = leadWeight[2];
    text = text.slice(leadWeight[0].length);
  }
  const lead = text.match(/^(\d+(?:[./]\d+)?)\s+(?=[a-z])/);
  if (lead && !/^\d+\s+spice\b/.test(text)) {
    text = text.slice(lead[0].length);
    if (quantity == null) quantity = Number(lead[1]);
  }

  text = keepFirstAlternative(text);
  text = applyDictionary(text);
  text = dropPrepAfterComma(text);
  text = text.replace(TRAIL_STATE, "");
  const guard = guardProducts(text);
  text = stripLeadingPrep(guard.text);
  text = stripTrailingPrep(text);
  text = text.replace(/\s+/g, " ").replace(/^[\s,;-]+|[\s,;:-]+$/g, "").trim();

  let citrus = false;
  const fruit = citrusFromJuiceOrZest(wasJuiceOrZest ? text + " juice" : text);
  if (fruit) {
    text = fruit;
    citrus = true;
    // Juice measured in spoons or ml does not tell you how many fruits: buy 1.
    if (quantity == null || /^(tbsp|tsp|ml|l|cup|fl oz|tablespoon|teaspoon)s?$/.test(unit)) {
      quantity = 1;
      unit = "";
    } else if (!unit) {
      unit = "";
    }
  }

  text = dropMinorDescriptors(text);
  text = unguardProducts(text, guard.saved);
  text = dropMinorDescriptors(text);
  text = text.replace(/\s+/g, " ").replace(/^[\s,;-]+|[\s,;:-]+$/g, "").trim();

  // Garlic: cloves roll up to bulbs when there are 3 or more.
  let garlicCloves = false;
  const cloveInName = text.match(/^(?:garlic\s+cloves?|cloves?\s+(?:of\s+)?garlic|garlic)$/);
  if (cloveInName) {
    const isCloves = /cloves?/.test(text) || /^cloves?$/.test(unit);
    text = "garlic";
    if (isCloves) {
      garlicCloves = true;
      unit = "clove";
    }
  } else if (/^cloves?$/.test(unit) && /^garlic\b/.test(text)) {
    garlicCloves = true;
  }

  text = dropContainersForProduce(text);
  if (!text) text = original.toLowerCase();
  const skip = isPlainWaterOrIce(text) || isPlainWaterOrIce(original);
  return {
    name: restoreVarietyCase(sentenceCase(text)),
    key: aliasKey(text),
    original,
    skip,
    quantity,
    unit: unit === "cloves" ? "clove" : unit,
    citrus,
    garlicCloves,
  };
}

/** Key used for aliases and merging: lower case, punctuation removed. */
export function aliasKey(name) {
  return clean(name).toLowerCase().replace(/[^a-z0-9+&' ]+/g, " ").replace(/\s+/g, " ").trim();
}

/** Garlic cloves to bulbs: 3 or more cloves become bulbs (about 10 cloves a bulb). */
export function garlicBulbs(cloves) {
  const n = Number(cloves);
  if (!Number.isFinite(n) || n < 3) return null;
  return Math.max(1, Math.ceil(n / 10));
}

/**
 * Aisle for a shopping name. Stock, broth and stock cubes are cupboard items,
 * so "chicken stock" is not sent to the meat aisle.
 */
export function shoppingAisle(name, fallback) {
  const n = clean(name).toLowerCase();
  if (/\b(stock|broth|bouillon|stocks)\b/.test(n) && !/\bstockfish\b/.test(n)) return "cupboard";
  if (/\bseasoning sachet|\bspice mix|\bcurry paste|\bpasta sauce\b/.test(n)) return "cupboard";
  if (/\bcoconut milk\b/.test(n)) return "cupboard";
  return fallback || guessAisle(n);
}

/**
 * Prepare recipe ingredients for the shopping list.
 * @param {Array} ingredients recipe ingredients ({name, quantity, unit, aisle, sourceTitle})
 * @param {{aliases?:Object<string,string>, skipWater?:boolean}} [options]
 * @returns {{items:Array, skipped:Array}}
 */
export function prepareListIngredients(ingredients, options = {}) {
  const aliases = options.aliases || {};
  const skipWater = options.skipWater !== false;
  const items = [];
  const skipped = [];
  for (const ing of ingredients || []) {
    if (!ing || !clean(ing.name)) continue;
    if (ing.washing) {
      const name = washingShopName(ing.name);
      if (!name) continue;
      if (skipWater && isPlainWaterOrIce(name)) {
        skipped.push(ing);
        continue;
      }
      items.push({
        ...ing,
        name,
        quantity: ing.quantity ?? null,
        unit: ing.unit || "",
        aisle: "household",
        shop_key: aliasKey(name),
        shop_v: 12,
        original_name: "",
        notes: "",
        washing: true,
      });
      continue;
    }
    const shop = shoppingName(ing.name, { quantity: ing.quantity, unit: ing.unit });
    if (skipWater && shop.skip) {
      skipped.push(ing);
      continue;
    }
    const alias = aliases[shop.key];
    const name = alias ? sentenceCase(alias) : shop.name;
    const originalDiffers = aliasKey(shop.original) !== aliasKey(name);
    items.push({
      ...ing,
      name,
      quantity: shop.quantity,
      unit: shop.unit,
      aisle: shoppingAisle(shop.name, guessAisle(shop.name)),
      shop_key: shop.key,
      shop_v: 12,
      original_name: originalDiffers ? shop.original : "",
      garlic_cloves: shop.garlicCloves || undefined,
    });
  }
  return { items, skipped };
}
