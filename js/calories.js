// v41: calorie estimates and calorie-target trimming.
// Pure functions, no DOM and no storage. kcal values come from data/kcal-uk.json (UK CoFID, Open Government Licence; USDA FoodData Central, public domain), with the source recorded on each food.
// (UK CoFID, Open Government Licence); per-unit weights from USDA SR Legacy (public domain).
import { normaliseUnit, toBaseAmount, parseNumber } from "./units.js";

export const CREDIT = "Calorie estimates use UK CoFID data (Open Government Licence) and USDA FoodData Central data (public domain)";
export const METHOD_NOTE = "Method amounts may still mention the original quantities.";

const TBSP_ML = 15;
const TSP_ML = 5;

/** Lower case, no accents, no punctuation, single spaces. Same idea as the shopping alias key. */
export function normaliseName(name) {
  return String(name || "")
    .normalize("NFD").replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/[^a-z0-9%/' ]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function singular(word) {
  if (word.length > 4 && /ies$/.test(word)) return word.slice(0, -3) + "y";
  if (word.length > 4 && /(ch|sh|ss|x)es$/.test(word)) return word.slice(0, -2);
  if (word.length > 3 && /oes$/.test(word)) return word.slice(0, -2);
  if (word.length > 3 && /s$/.test(word) && !/ss$/.test(word)) return word.slice(0, -1);
  return word;
}

function singularPhrase(s) {
  return s.split(" ").map(singular).join(" ");
}

const PREP_WORDS = new Set([
  "peeled", "chopped", "diced", "sliced", "grated", "crushed", "minced", "finely", "roughly", "thinly",
  "deseeded", "cored", "trimmed", "drained", "rinsed", "halved", "quartered", "cubed", "cut", "into",
  "wedges", "chunks", "pieces", "strips", "optional", "fresh", "freshly", "large", "medium", "small",
  "ripe", "skinless", "boneless", "cooked", "raw", "washed", "and", "or", "the", "a", "of", "plus",
  "extra", "to", "serve", "for", "garnish", "beaten", "softened", "melted", "room", "temperature",
  "fillet", "fillets", "whole", "baby", "good", "quality", "heaped", "level", "packed",
]);

let INDEX = null;

/** Build lookup maps from the calorie table. */
export function buildIndex(table) {
  const foods = (table && table.foods) || [];
  const byKey = new Map();
  const alias = new Map();
  for (const f of foods) {
    byKey.set(f.key, f);
    const names = [f.key.replace(/-/g, " "), ...(f.aliases || [])];
    for (const a of names) {
      const n = normaliseName(a);
      if (!n) continue;
      if (!alias.has(n)) alias.set(n, f);
      const s = singularPhrase(n);
      if (!alias.has(s)) alias.set(s, f);
    }
  }
  for (const f of foods) f._packs = (table && table.packSizes) || null;
  return { table, foods, byKey, alias, swaps: (table && table.swaps) || [], packs: (table && table.packSizes) || null };
}

const LIGHT_WORDS = /\b(light|lighter|lite|reduced fat|reduced-fat|half fat|half-fat|low fat|low-fat|less fat|fat free|fat-free)\b/;

/** v43: "lighter cream cheese" etc. use the lighter food when the table has one. */
function preferLight(food, text, index) {
  if (!food || !food.lightVariant || !index.byKey.has(food.lightVariant)) return food;
  const t = normaliseName(text).replace(/-/g, " ");
  if (!LIGHT_WORDS.test(t) && !LIGHT_WORDS.test(normaliseName(text))) return food;
  // Already a light food (e.g. "light coconut milk" matched directly).
  if (/\b(light|reduced|half|low)\b/.test(normaliseName(food.name))) return food;
  return index.byKey.get(food.lightVariant);
}

function lookup(index, text) {
  const n = normaliseName(text);
  if (!n) return null;
  return index.alias.get(n) || index.alias.get(singularPhrase(n)) || null;
}

// ---------- v44: stop partial matches turning one kind of food into another ----------

// Aliases that are fine on their own but too generic to match inside a longer name.
const EXACT_ONLY_ALIASES = new Set(["leaves", "leave", "leaf", "squash"]);

const DAIRY_MEAT = new Set([
  "butter", "spreadable-butter", "light-spreadable-butter", "ghee", "lard", "dripping", "suet",
  "double-cream", "single-cream", "soured-cream", "light-soured-cream", "creme-fraiche",
  "half-fat-creme-fraiche", "whipping-cream", "clotted-cream", "squirty-cream", "light-squirty-cream",
  "extra-thick-cream", "cheddar", "cheddar-reduced", "half-fat-cheddar", "mozzarella", "parmesan",
  "feta", "halloumi", "cream-cheese", "reduced-fat-soft-cheese", "cottage-cheese", "red-leicester",
  "lancashire", "brie", "camembert", "stilton", "edam", "emmental", "goats-cheese", "mascarpone",
  "ricotta", "quark", "paneer", "gouda", "gruyere", "processed-cheese",
  "milk", "whole-milk", "skimmed-milk", "evaporated-milk", "one-percent-milk", "goats-milk",
  "condensed-milk", "buttermilk", "yogurt", "low-fat-yogurt", "greek-yogurt", "fromage-frais",
  "custard", "ice-cream", "milk-chocolate", "white-chocolate", "white-sauce", "cheese-sauce",
  "dried-milk-whole", "dried-milk-skimmed", "chocolate-milk", "honey", "mayonnaise", "light-mayonnaise",
]);

const hasPhrase = (hay, phrase) => hay.includes(" " + phrase + " ");

function foodVocabulary(food) {
  return " " + singularPhrase(normaliseName([food.key.replace(/-/g, " "), food.name, ...(food.aliases || [])]
    .join(" ").replace(/[()]/g, " "))) + " ";
}

// Words that name a processed product. If the ingredient ends in one of these, a partial
// match to a different base ingredient is wrong (fish sauce is not fish).
const PRODUCT_WORDS = new Set(singularPhrase([
  "sauce", "soup", "stock", "broth", "bouillon", "gravy", "dressing", "relish", "chutney",
  "jam", "jelly", "curd", "marmalade", "preserve", "syrup", "cordial", "juice", "squash drink",
  "flour", "powder", "granule", "extract", "essence", "paste", "puree", "purée",
  "milk", "drink", "beverage", "water", "soda", "cider", "liqueur", "wine", "vinegar",
  "butter", "cream", "cheese", "yogurt", "yoghurt", "custard",
  "oil", "spread", "mayo", "mayonnaise", "dip", "pesto", "tapenade", "pate", "pâté",
  "cake", "biscuit", "cracker", "crisp", "chip", "bread", "loaf", "bun", "roll", "naan",
  "pie", "pasty", "pastry", "batter", "dough", "wrapper", "paper", "noodle", "pasta",
  "nugget", "fritter", "burger", "sausage", "waffle", "fry", "fries", "egg",
  "sugar", "salt", "seasoning", "substitute", "alternative",
  "kefir", "scratchings", "ring", "kiev", "goujon", "toast", "fat", "frosting", "icing", "pudding", "curry", "dhal", "dal", "stew", "pickle", "glaze", "marinade",
].join(" ")).split(" "));

// Interchangeable words for the same kind of food.
const EQUIVALENT_WORDS = [
  ["yogurt", "yoghurt", "yogourt"],
  ["milk", "drink", "beverage"],
  ["stock", "broth", "bouillon"],
  ["powder", "granule", "ground"],
  ["bread", "loaf"],
  ["chip", "fry", "frie"],
  ["sugar", "demerara", "muscovado"],
  ["paste", "puree"],
  ["mayonnaise", "mayo"],
  ["bun", "roll"],
];


// Generic foods that become something else when a different ingredient modifies them.
const MODIFIER_GUARDS = [
  { foods: ["water"], allow: /^(cold|hot|warm|boiling|boiled|tap|filtered|drinking|plain|fresh|mineral|sparkling|still|lukewarm|tepid|iced|ice|cooled|running|chilled|clean|and|or|of|with|in|plus|some|carbonated)$/ },
  { foods: ["plain-flour"], deny: /^(coconut|lentil|buckwheat|potato|tapioca|banana|almond|oat|oats|rye|rice|corn|maize|gram|chickpea|soy|soya|spelt|barley|chestnut|cassava|sorghum|quinoa|semolina|khorasan|pea|hazelnut|walnut|millet|arrowroot|tapioca)$/ },
  { foods: ["bread-roll"], deny: /^(sausage|spring|egg|cabbage|swiss|cinnamon|prawn|pancake|mince|beef|chicken|pork|lamb|vegetable|veggie|rice|seaweed|sea|sushi|summer|turkish|stock)$/ },
  { foods: ["golden-syrup"], deny: /^(rose|coconut|date|sugar|maple|agave|chocolate|elderflower|strawberry|raspberry|lemon|ginger|corn|rice|malt|cane|pomegranate|caramel|toffee)$/ },
  { foods: ["spread", "low-fat-spread"], deny: /^(hazelnut|sunflower|seed|seeds|nut|nuts|chocolate|almond|cashew|peanut|pea|coconut|salmon|cheese|garlic|tofu|lentil|avocado|beef)$/ },
  { foods: ["pasta", "egg-noodles", "rice-noodles", "wholewheat-pasta"], deny: /^(chickpea|lentil|potato|courgette|zucchini|carrot|bean|konjac|shirataki|kelp|oat|buckwheat|soy|soya|pea|edamame|quinoa|cucumber|broccoli|cauliflower|sweet|udon|vermicelli)$/ },
  { foods: ["sausages", "beef-mince", "pork-meatballs", "beef-burger"], deny: /^(tofu|lentil|bean|beans|chickpea|quorn|soy|soya|mushroom|walnut|vegetable|pea|seitan|tempeh|falafel)$/ },
  { foods: ["bread-white"], deny: /^(banana|corn|soda|fruit|raisin|cheese|onion|date|pumpkin|ginger|almond|coconut|gluten|rye|flat|crisp|spelt)$/ },
  { foods: ["milk", "whole-milk", "skimmed-milk"], deny: /^(banana|strawberry|chocolate|oat|soy|soya|coconut|almond|cashew|rice|hemp|pea|hazelnut|macadamia|nut|walnut|pistachio|potato|quinoa|barley|tiger|seed|sesame|plant)$/ },
  { foods: ["cheddar", "cheddar-reduced"], deny: /^(manchego|comte|comté|raclette|taleggio|camembert|brie|parmesan|pecorino|gorgonzola|roquefort|stilton|havarti|edam|gouda|gruyere|asiago|paneer|quark|burrata|provolone|jarlsberg|monterey|leerdammer|cauliflower|nut|cashew)$/ },
  { foods: ["egg", "egg-yolk", "egg-white"], deny: /^(duck|quail|goose|turkey|ostrich|scotch|flax|flaxseed|chia|vegan|fish)$/ },
  { foods: ["yogurt", "greek-yogurt", "low-fat-yogurt"], deny: /^(goat|goats|goat's|sheep|sheeps|oat|soy|soya|coconut|almond|cashew)$/ },
  { foods: ["milk-chocolate"], deny: /^(hot)$/ },
];

function deniedModifier(t, food) {
  const words = t.split(" ");
  for (const rule of MODIFIER_GUARDS) {
    if (!rule.foods.includes(food.key)) continue;
    let heads;
    if (rule.foods.includes("water")) heads = ["water"];
    else if (rule.foods[0] === "plain-flour") heads = ["flour"];
    else if (rule.foods[0] === "bread-roll") heads = ["roll"];
    else if (rule.foods[0] === "golden-syrup") heads = ["syrup"];
    else if (rule.foods[0] === "spread") heads = ["spread"];
    else if (rule.foods[0] === "pasta") heads = ["pasta", "noodle", "spaghetti", "vermicelli"];
    else if (rule.foods[0] === "sausages") heads = ["sausage", "mince", "meatball", "burger"];
    else if (rule.foods[0] === "bread-white") heads = ["bread", "loaf"];
    else if (rule.foods[0] === "milk") heads = ["milk"];
    else if (rule.foods[0] === "cheddar") heads = ["cheese"];
    else if (rule.foods[0] === "egg") heads = ["egg", "egg yolk", "egg white"];
    else if (rule.foods[0] === "yogurt") heads = ["yogurt", "yoghurt"];
    else heads = ["chocolate"];

    // If the modifier is part of this food's own name, it is intentional.
    for (let i = 1; i < words.length; i++) {
      const head = words[i];
      const pair = head + " " + (words[i + 1] || "");
      if (!heads.includes(head) && !heads.includes(pair)) continue;
      const prev = words[i - 1];
      if (/^\d/.test(prev)) continue;
      if (rule.allow) {
        // Water in phrases such as "stock or water" is still water.
        if (!rule.allow.test(prev)) return true;
      } else if (rule.deny.test(prev)) {
        const own = " " + singularPhrase(normaliseName(food.key.replace(/-/g, " "))) + " ";
        if (own.includes(" " + prev + " ")) continue;
        // "red" only blocks red cheeses when followed by Leicester etc.; keep generic red cheese? 
        return true;
      }
    }
  }
  return false;
}
/** Return true when a partial match is a different kind of food from the ingredient. */
function unsafePartial(text, food, alias) {
  const t = singularPhrase(text);
  const hay = " " + t + " ";
  const vocab = foodVocabulary(food);
  const fv = (w) => hasPhrase(vocab, singularPhrase(w));

  if (deniedModifier(t, food)) return true;

  // Sugar-free products must not inherit the full-sugar value.
  if (/\b(sugar free|no sugar|zero sugar|diet)\b/.test(t) && !/\b(sugar free|no sugar|zero sugar|diet)\b/.test(vocab)
      && (food.tier === "sugar" || ["sugar", "golden-syrup", "ketchup", "fruit-squash"].includes(food.key) || /chocolate|jam|syrup|squash/.test(food.key))) return true;

  // Extra qualifiers that describe a different product.
  if (/\bcrispy (onion|onions|shallot|shallots)\b/.test(t) && ["onion", "red-onion", "spring-onion", "shallots"].includes(food.key)) return true;
  if (/\bvanilla (pod|pods|bean|beans)\b/.test(t) && food.key === "vanilla-extract") return true;
  if (/\bhot chocolate\b/.test(t) && ["milk-chocolate", "plain-chocolate", "white-chocolate"].includes(food.key)) return true;
  if (/\bcoconut (sugar|flour|butter)\b/.test(t) && ["sugar", "plain-flour", "butter"].includes(food.key)) return true;

  // Plant-based or vegetarian alternatives must not become the dairy or meat they replace.
  const animal = food.tier === "meat" || DAIRY_MEAT.has(food.key);
  if (animal && /\b(vegan|vegetarian|veggie|plant based|dairy free|non dairy|nondairy|meat free|meatless|mock|imitation)\b/.test(t)) return true;
  if (animal) {
    const re = /\b(oat|oats|soy|soya|coconut|almond|cashew|rice|hemp|pea|nut|macadamia|hazelnut|quorn)\b(?: protein)?(?: (?:double|single|sour|soured|whipping|whipped|cream|soft|hard|greek|plain|natural|natural style))* (milk|cream|yogurt|yoghurt|butter|cheese|custard|mince|sausage|bacon|burger|meatball|chicken|beef|frappe|ice cream)\b/g;
    let m;
    while ((m = re.exec(t))) {
      if (!fv(m[1])) return true;
    }
  }

  // The reverse mistake: "oat yoghurt natural" is neither dairy yoghurt nor dry oats.
  {
    const re = /\b(oat|oats|soy|soya|coconut|almond|cashew|rice|hemp|pea|nut|macadamia|hazelnut|sunflower|seed)\b(?: seed| seeds| protein)? (milk|cream|yogurt|yoghurt|butter|cheese|drink)\b/g;
    let m;
    while ((m = re.exec(t))) {
      const head = singular(m[2]);
      const heads = head === "yogurt" || head === "yoghurt" ? ["yogurt", "yoghurt"]
        : head === "milk" || head === "drink" ? ["milk", "drink", "beverage"] : [head];
      if (!heads.some((h) => fv(h))) return true;
    }
  }

  // Leaves used as herbs or wrappers are not the fruit of the same plant.
  if (/\b(lime|lemon|banana|vine|orange|cherry|pandan|kaffir|makrut)\b.*\b(leaf|leave|leaves)\b/.test(t)
      && ["lime","lemon","banana","clementine","grapes"].includes(food.key)) return true;
  if (/\bwhite chocolate\b/.test(t) && food.key === "chocolate-syrup") return true;
  if (/\b(goat|goats|goat's|sheep|sheeps|buffalo)\b.*\b(yogurt|yoghurt)\b/.test(t)
      && ["yogurt","greek-yogurt","low-fat-yogurt"].includes(food.key)) return true;
  if (/\b(duck|quail|goose|turkey)\b.*\begg (yolk|white)\b/.test(t)) return true;

  // Nut, seed and fruit "butters" are not dairy butter.
  if (food.key === "butter" && /\b(almond|cashew|hazelnut|walnut|pecan|pistachio|nut|seed|sunflower|sesame|cocoa|cacao|apple|pumpkin|peanut|shea|macadamia)\b/.test(t)) return true;

  // A flavoured or dried product is different from the fresh food.
  if (hasPhrase(hay, "dried") && !fv("dried") && !/\b(dry|dried|dehydrated)\b/.test(vocab)) {
    // Dried herbs/chillies are still dried forms; block dried fruit and vegetables.
    if (/\b(tomato|tomatoes|mango|apricot|apple|pear|banana|pineapple|strawberry|strawberries|cranberry|cranberries|fig|figs|cherry|cherries|peach|plum|mushroom|milk|egg|onion|garlic)\b/.test(t)) return true;
  }

  // Look at the main product, ignoring trailing preparation notes and quantities.
  const main = t.replace(/\b(\d\S*|g|kg|ml|l)\b/g, " ").replace(/\s+/g, " ").trim();
  let words = main.split(" ").filter(Boolean);
  const ignoreEnd = new Set([
    ...PREP_WORDS, "finely", "sliced", "melted", "softened", "cold", "warm", "hot", "organic",
    "unsweetened", "sweetened", "plain", "smooth", "crunchy", "reduced", "fat", "light", "lighter",
    "low", "full", "no", "added", "plus", "needed", "as", "required", "taste", "according",
    "slice", "slices", "leaf", "leaves", "piece", "pieces", "bit", "bits", "amount", "some",
    "thick", "thin", "thinly", "rough", "jar", "tin", "tinned", "pack", "packet", "pot",
  ]);
  // "orange juice" ends in juice; keep it. Only trailing preparation words are removed.
  while (words.length > 1 && ignoreEnd.has(words[words.length - 1])) words.pop();
  // "Fat free" etc.
  const last = singular(words[words.length - 1] || "");
  if (!last) return false;

  const compatible = (word) => {
    if (fv(word)) return true;
    for (const group of EQUIVALENT_WORDS) {
      if (group.includes(word) && group.some((g) => fv(g))) return true;
    }
    // Cheeses: "Brie cheese" is still Brie.
    if (word === "cheese" && /\bcheese\b|\b(cheddar|mozzarella|parmesan|feta|halloumi|brie|camembert|stilton|edam|emmental|leicester|lancashire|mascarpone|ricotta|paneer|gouda|gruyere)\b/.test(vocab)) return true;
    if (word === "flour" && (food.key === "almonds" || food.key === "cornflour")) return true;
    if (word === "butter" && food.key === "ghee") return true;
    if ((word === "bread" || word === "loaf") && ["naan", "pitta", "french-stick", "ciabatta", "sourdough"].includes(food.key)) return true;
    if (word === "paste" && ["curry-paste", "tomato-puree", "tahini"].includes(food.key)) return true;
    if (word === "spread" && ["chocolate-spread", "peanut-butter", "marmite"].includes(food.key)) return true;
    return false;
  };

  if (PRODUCT_WORDS.has(last) && !compatible(last)) return true;

  // "cream of tartar", "cream soda": the first part changes the meaning.
  if (/^cream of (?!.*soup)/.test(t) || /^cream of /.test(t)) {
    if (!/\bcream of\b/.test(vocab)) return true;
  }
  return false;
}

/**
 * Match an ingredient name to a food. Returns { food, how } or null.
 * Tries the whole name, then the name without preparation words, then the longest alias
 * that appears as whole words inside the name.
 */
export function matchFood(name, index) {
  const m = matchFoodRaw(name, index);
  if (!m) return null;
  const food = preferLight(m.food, name, index);
  return food === m.food ? m : { food, how: m.how, light: true };
}

/** Separate a main ingredient from bracketed notes and text after the first comma. */
function mainIngredient(name) {
  return normaliseName(String(name || "").replace(/\([^)]*\)|\[[^\]]*\]/g, " ").split(/[,;]/)[0]);
}

function stripPrep(text) {
  return text.split(" ").filter((w) => w && !PREP_WORDS.has(w) && !/^\d/.test(w) && !/^(g|kg|ml|l)$/.test(w)).join(" ");
}

function matchFoodRaw(name, index) {
  const raw = normaliseName(name);
  if (!raw) return null;
  // "pepper" on its own is ambiguous: black pepper is a spice, a pepper is a vegetable.
  let hit = lookup(index, raw);
  if (hit) return { food: hit, how: "exact" };

  // Harissa and sun-dried tomato paste have no verified generic calorie value.
  // Leave them uncounted unless the user saves a Fix.
  if (/\bharissa\b/.test(raw) || /\b(sun dried|sundried|dried) tomato(es)? paste\b/.test(raw)) return null;

  // v44: normaliseName removes punctuation, so split the original text before normalising.
  // "chopped tomatoes, 400 g" should keep "chopped tomatoes" rather than become fresh tomato.
  const main = mainIngredient(name);
  if (main && main !== raw) {
    const qualifier = /\b(vegan|vegetarian|veggie|plant based|dairy free|non dairy|nondairy|meat free|meatless|mock|imitation|dried|sundried|sugar free|in oil|in brine|oat|soya|soy|coconut|almond|cashew|rice milk)\b/;
    // Separate the notes from the main ingredient using the original punctuation.
    const original = String(name || "");
    const suffixParts = [];
    for (const m of original.matchAll(/\(([^)]*)\)|\[([^\]]*)\]/g)) suffixParts.push(m[1] ?? m[2] ?? "");
    const outside = original.replace(/\([^)]*\)|\[[^\]]*\]/g, " ").split(/[,;]/).slice(1);
    suffixParts.push(...outside);
    const meaningful = suffixParts.map(normaliseName).filter((x) => x && qualifier.test(x));
    if (meaningful.length) {
      const q = meaningful.join(" ");
      for (const candidate of [`${q} ${main}`, `${main} ${q}`]) {
        hit = lookup(index, candidate);
        if (hit) return { food: hit, how: "stripped" };
      }
      hit = lookup(index, main);
      if (hit) {
        // An unknown but meaningful qualifier: don't silently use the unqualified food.
        if (!unsafePartial(raw, hit, main)) {
          // Plant name written only as a note, e.g. "milk (oat)".
          const plantNote = /\b(oat|soya|soy|coconut|almond|cashew|rice milk)\b/.test(q);
          if (!(plantNote && (hit.tier === "meat" || DAIRY_MEAT.has(hit.key))) && !/\bin (olive |sunflower )?oil\b/.test(q)) {
            return { food: hit, how: "exact" };
          }
        }
        return null;
      }
    } else {
      hit = lookup(index, main);
      if (hit) return { food: hit, how: "exact" };
    }
  }

  // Drop bracketed notes and text after a comma.
  const noBrackets = raw.replace(/\([^)]*\)/g, " ").split(",")[0].replace(/\s+/g, " ").trim();
  hit = lookup(index, noBrackets);
  if (hit) return { food: hit, how: "exact" };

  const stripped = stripPrep(noBrackets);
  hit = lookup(index, stripped);
  if (hit) {
    return unsafePartial(noBrackets, hit, stripped) ? null : { food: hit, how: "stripped" };
  }
  if (main && main !== raw) {
    const sm = stripPrep(main);
    hit = lookup(index, sm);
    if (hit && !unsafePartial(main, hit, sm)) return { food: hit, how: "stripped" };
  }

  // Longest alias contained in the name, as whole words.
  const candidates = [];
  const hay = " " + singularPhrase(noBrackets) + " ";
  const hay2 = " " + noBrackets + " ";
  for (const [a, f] of index.alias) {
    if (a.length < 3 || EXACT_ONLY_ALIASES.has(a)) continue;
    if (hay.includes(" " + a + " ") || hay2.includes(" " + a + " ")) candidates.push({ a, f });
  }
  // Stable sort: equal lengths keep the table's original order.
  candidates.sort((x, y) => y.a.length - x.a.length);

  // Stock cubes are counted using their special cube convention, even when a longer
  // alias such as "mushroom stock" is also present.
  if (/\b(stock|bouillon) (cube|cubes|pot|pots)\b/.test(noBrackets) && index.byKey.has("stock-cube")) {
    const cube = index.byKey.get("stock-cube");
    return unsafePartial(noBrackets, cube, "stock cube") ? null : { food: cube, how: "contains" };
  }

  // "chicken breast in garlic sauce": the main food comes before "in".
  // Specific packed foods (e.g. tuna in oil) already matched exactly above.
  const packed = /^(.+?) in (.+)$/.exec(stripped);
  if (packed) {
    const prefix = packed[1].trim();
    const medium = packed[2].trim();
    const pre = lookup(index, prefix);
    if (pre) {
      // Unknown combination with a different medium: don't count the medium as the food,
      // and don't ignore a medium that changes the food substantially.
      if (/\b(oil|brine|sauce|syrup|gravy|batter|juice|water|tomato|tomatoes|cream|butter|vinegar|stock|curry|marinade|pickle)\b/.test(medium)) {
        return null;
      }
    } else {
      // Still prevent the packing medium alone from becoming the matched food.
      const prefixHay = " " + singularPhrase(prefix) + " ";
      for (let i = candidates.length - 1; i >= 0; i--) {
        const c = candidates[i];
        if (!prefixHay.includes(" " + singularPhrase(c.a) + " ")) candidates.splice(i, 1);
      }
    }
  }

  for (const c of candidates) {
    if (!unsafePartial(noBrackets, c.f, c.a)) return { food: c.f, how: "contains" };
  }
  return null;
}

function sizeWord(text) {
  const m = normaliseName(text).match(/\b(small|medium|large)\b/);
  return m ? m[1] : "";
}

function gramsInText(text) {
  const s = String(text || "").toLowerCase();
  const m = s.match(/(\d+(?:[.,]\d+)?)\s*(kg|g|grams?)\b/);
  if (m) {
    const n = Number(m[1].replace(",", "."));
    return m[2] === "kg" ? n * 1000 : n;
  }
  return null;
}

function mlInText(text) {
  const s = String(text || "").toLowerCase();
  const m = s.match(/(\d+(?:[.,]\d+)?)\s*(ml|litres?|l)\b/);
  if (!m) return null;
  const n = Number(m[1].replace(",", "."));
  return m[2] === "ml" ? n : n * 1000;
}

function densityOf(food) {
  if (food && Number.isFinite(food.density)) return food.density;
  return 1;
}

function spoonGrams(food, unit) {
  const p = (food && food.portions) || {};
  if (unit === "tbsp" && Number.isFinite(p.tbsp)) return p.tbsp;
  if (unit === "tsp" && Number.isFinite(p.tsp)) return p.tsp;
  if (unit === "tbsp" && Number.isFinite(p.tsp)) return p.tsp * 3;
  if (unit === "tsp" && Number.isFinite(p.tbsp)) return p.tbsp / 3;
  const ml = unit === "tbsp" ? TBSP_ML : TSP_ML;
  return ml * densityOf(food);
}

function isSpiceLike(food) {
  if (!food) return false;
  const flags = food.flags || [];
  return food.tier === "spice" || food.tier === "zero" || flags.includes("spice") || flags.includes("herb");
}

/**
 * Work out the grams for one ingredient line.
 * Returns { grams, basis } or { grams: null, reason }.
 */
export function gramsFor(ing, food) {
  const qty = ing.quantity == null || ing.quantity === "" ? null : (typeof ing.quantity === "number" ? ing.quantity : parseNumber(String(ing.quantity)));
  const unitRaw = String(ing.unit || "").trim();
  const unit = normaliseUnit(unitRaw);
  const note = String(ing.note || "");
  const name = String(ing.name || "");
  const original = String(ing.originalText || ing.original_text || "");
  const allText = [unitRaw, note, name, original].join(" ");
  const portions = (food && food.portions) || {};

  // A weight written on the line itself ("(30g)", "about 200 g", "325 g, drained", "× 400 g tin").
  const unitGrams = /(\d+(?:[.,]\d+)?)\s*(kg|g)\b/i.exec(unitRaw);
  if (unitGrams && qty != null) {
    const g = Number(unitGrams[1].replace(",", ".")) * (unitGrams[2].toLowerCase() === "kg" ? 1000 : 1);
    return { grams: qty * g, basis: "weight on the line" };
  }
  if (!["g", "kg"].includes(unit)) {
    const noteG = gramsInText(note) ?? gramsInText(original);
    if (noteG != null) return { grams: noteG, basis: "weight in the note" };
    const nameG = gramsInText(name);
    if (nameG != null && qty != null && qty <= 1.5) return { grams: nameG, basis: "weight in the name" };
    if (nameG != null && qty == null) return { grams: nameG, basis: "weight in the name" };
  }

  if (qty != null && Number.isFinite(qty)) {
    // "400 g tin kidney beans, drained": the grams are the tin size, so use the drained share.
    if ((unit === "g" || unit === "kg") && /\b(tin|tins|can|cans|tinned|canned)\b/.test(normaliseName(name + " " + note)) && /\bdrained\b/i.test(name + " " + note)) {
      const t = food && food.tin;
      const grams = unit === "kg" ? qty * 1000 : qty;
      if (t && Number.isFinite(t.drained) && Number.isFinite(t.tin)) return { grams: grams * (t.drained / t.tin), basis: "drained tin" };
    }
    if (unit === "g") return { grams: qty, basis: "g" };
    if (unit === "kg") return { grams: qty * 1000, basis: "kg" };
    if (unit === "oz" || unit === "lb") {
      const base = toBaseAmount(qty, unit);
      if (base) return { grams: base.quantity, basis: unit };
    }
    if (unit === "ml") return { grams: qty * densityOf(food), basis: "ml" };
    if (unit === "l") return { grams: qty * 1000 * densityOf(food), basis: "l" };
    if (unit === "fl oz" || unit === "pint") {
      const base = toBaseAmount(qty, unit);
      if (base) return { grams: base.quantity * densityOf(food), basis: unit };
    }
    if (unit === "tbsp" || unit === "tsp") return { grams: qty * spoonGrams(food, unit), basis: unit };
    if (unit === "cup") {
      const base = toBaseAmount(qty, unit);
      if (base) return { grams: base.quantity * densityOf(food), basis: "cup" };
    }
    if (unit === "clove" || unit === "cloves") {
      if (Number.isFinite(portions.clove)) return { grams: qty * portions.clove, basis: "clove" };
    }
    if (unit === "tin" || /\btins?\b/.test(unitRaw.toLowerCase()) || /\btins?\b/.test(normaliseName(name))) {
      const t = tinGrams(food, allText);
      if (t != null) return { grams: qty * t, basis: "tin" };
      const pk = packGrams(food, "tin", qty);
      if (pk) return pk;
    }
    if (unit === "stick" || unit === "sticks") {
      if (Number.isFinite(portions.stick)) return { grams: qty * portions.stick, basis: "stick" };
    }
    if (unit === "rasher" || unit === "rashers") {
      if (Number.isFinite(portions.rasher)) return { grams: qty * portions.rasher, basis: "rasher" };
    }
    if (unit === "slice" || unit === "slices") {
      if (Number.isFinite(portions.slice)) return { grams: qty * portions.slice, basis: "slice" };
    }
    if (unit === "leaf" || unit === "leaves") {
      if (Number.isFinite(portions.leaf)) return { grams: qty * portions.leaf, basis: "leaf" };
      if (isSpiceLike(food)) return { grams: 0, basis: "small herb" };
    }
    if (unit === "pinch" || unit === "dash" || unit === "to taste") return { grams: 0, basis: "pinch" };
    if (unit === "" || unit === "each" || unit === "item" || unit === "items") {
      // Garlic written as a count means cloves.
      if (food && food.key === "garlic" && Number.isFinite(portions.clove)) {
        return { grams: qty * portions.clove, basis: "clove" };
      }
      if (food && (food.flags || []).includes("cube") && Number.isFinite(portions.cube)) {
        return { grams: qty * portions.cube, basis: "cube" };
      }
      if (/\bfillets?\b/.test(normaliseName(name + " " + original)) && Number.isFinite(portions.fillet)) {
        return { grams: qty * portions.fillet, basis: "fillet" };
      }
      const size = sizeWord(name + " " + original);
      if (/\bslices?\b/.test(normaliseName(name + " " + original)) && Number.isFinite(portions.slice)) {
        const small = size === "small" && Number.isFinite(portions["small slice"]) ? portions["small slice"] : portions.slice;
        return { grams: qty * small, basis: "slice" };
      }
      if (size && Number.isFinite(portions[size])) return { grams: qty * portions[size], basis: size };
      if (Number.isFinite(portions.each)) return { grams: qty * portions.each, basis: "each" };
      if (/\btins?\b|\bcans?\b/.test(normaliseName(allText))) {
        const t = tinGrams(food, allText);
        if (t != null) return { grams: qty * t, basis: "tin" };
      }
      // v44: a bread or baguette count with no unit means a small loaf for the whole recipe.
      if (unit === "" && food && BREAD_LOAVES.has(food.key)) {
        const breadText = normaliseName(name + " " + original);
        if (!/\b(loaf|loaves|slices?|packs?|packets?)\b/.test(breadText)) {
          const e = packEntry(food, "each");
          if (e && Number.isFinite(e.g)) {
            const label = e.label || "small loaf";
            const plural = qty === 1 ? label : label.replace(/loaf$/, "loaves").replace(/baguette$/, "baguettes");
            return {
              grams: qty * e.g,
              basis: PACK_BASIS,
              assumed: `No unit given — assumed ${formatAmount(qty)} ${plural} (${formatAmount(e.g)} g${qty === 1 ? "" : " each"}) ≈ ${formatAmount(qty * e.g)} g for the whole recipe. Use Fix to change.`,
            };
          }
        }
      }
      // v43: typical pack sizes / counts (sheets, steaks, meatballs, sachets, small loaf...).
      {
        const pk = countPack(food, qty, name, original, unitRaw);
        if (pk) return pk;
      }
      // A whole seasoning sachet has no known weight, so list it as not counted.
      if (food && food.key === "seasoning-sachet") return { grams: null, reason: "no weight for a sachet" };
      // Count of a spice or herb with no weight: small, counted as ~0.
      if (isSpiceLike(food)) return { grams: 0, basis: "small amount" };
      return { grams: null, reason: "no weight for a count" };
    }
    // v43: typical UK pack sizes and counts (pot, tub, pack, loaf, sheet, steak, meatball...).
    const packUnit = packUnitOf(unitRaw, name, original);
    if (packUnit) {
      const pk = packGrams(food, packUnit.unit, qty, packUnit.index);
      if (pk) return pk;
    }
    if (unit === "handful" || unit === "handfuls" || unit === "bunch" || unit === "nest" || unit === "loaf" || unit === "pack") {
      if (isSpiceLike(food)) return { grams: 0, basis: "small amount" };
      return { grams: null, reason: "no weight for " + unit };
    }
    // Count with no unit: a pack word in the name ("1 garlic baguette" is not a pack) or item words.
    if (unit === "" || unit === "each" || unit === "item" || unit === "items") {
      const pk = countPack(food, qty, name, original, unitRaw);
      if (pk) return pk;
    }
    return { grams: null, reason: "unit not understood" };
  }

  // No quantity.
  if (isSpiceLike(food)) return { grams: 0, basis: "to taste" };
  if (/\bslices?\b/.test(normaliseName(name + " " + original)) && Number.isFinite(portions.slice)) {
    const small = sizeWord(name) === "small" && Number.isFinite(portions["small slice"]) ? portions["small slice"] : portions.slice;
    return { grams: small, basis: "slice" };
  }
  if (/\btins?\b|\bcans?\b/.test(normaliseName(allText))) {
    const t = tinGrams(food, allText);
    if (t != null) return { grams: t, basis: "tin" };
  }
  return { grams: null, reason: "no amount" };
}


// ---------- v43: typical pack sizes and counts ----------
const PACK_BASIS = "typical pack size, assumed";
const BREAD_LOAVES = new Set(["bread-white", "bread-wholemeal", "brown-bread", "seeded-bread", "rye-bread", "ciabatta", "french-stick", "garlic-bread"]);

function packsOf(food) {
  return (food && food._packs) || null;
}

function canonPackUnit(word, packs) {
  const w = String(word || "").toLowerCase().trim();
  if (!w) return "";
  if (packs.units && packs.units[w]) return w;
  if (packs.unitAliases && packs.unitAliases[w]) return packs.unitAliases[w];
  const singularW = w.replace(/s$/, "");
  if (packs.units && packs.units[singularW]) return singularW;
  if (["sheet", "steak", "meatball", "ball", "nest"].includes(singularW)) return singularW;
  return "";
}

/** Pack unit written in the unit field, e.g. "pot", "× 400 g tin" is handled earlier. */
function packUnitOf(unitRaw, name, original) {
  const u = String(unitRaw || "").toLowerCase().replace(/[^a-z ]+/g, " ").trim();
  if (!u) return null;
  const words = u.split(/\s+/);
  for (const w of words) {
    const c = canonPackUnit(w, { units: PACK_UNIT_NAMES, unitAliases: PACK_UNIT_ALIASES });
    if (c) return { unit: c };
  }
  return null;
}

const PACK_UNIT_NAMES = Object.fromEntries(["pot", "tub", "carton", "pack", "packet", "punnet", "bag", "jar", "tin", "can", "loaf", "sachet", "handful", "block", "bottle", "sheet", "steak", "meatball", "ball", "nest"].map((u) => [u, 1]));
const PACK_UNIT_ALIASES = { pots: "pot", tubs: "tub", cartons: "carton", packs: "pack", packets: "packet", pkt: "pack", punnets: "punnet", bags: "bag", jars: "jar", tins: "tin", cans: "can", loaves: "loaf", sachets: "sachet", handfuls: "handful", blocks: "block", bottles: "bottle", sheets: "sheet", steaks: "steak", meatballs: "meatball", balls: "ball", nests: "nest" };

function packEntry(food, unit) {
  const packs = packsOf(food);
  if (!packs || !food) return null;
  const perFood = (packs.foods && packs.foods[food.key]) || {};
  if (perFood[unit]) return perFood[unit];
  if (unit === "can" && perFood.tin) return perFood.tin;
  if (unit === "tin" && perFood.can) return perFood.can;
  if (unit === "packet" && perFood.pack) return perFood.pack;
  if (unit === "pack" && perFood.packet) return perFood.packet;
  // Item words only make sense for the foods that define them.
  if (["sheet", "steak", "meatball", "ball", "nest", "each"].includes(unit)) return null;
  return (packs.units && packs.units[unit]) || null;
}

function packGrams(food, unit, qty, _index) {
  const e = packEntry(food, unit);
  if (!e) return null;
  const label = e.label || unit;
  if (Number.isFinite(e.g)) return { grams: qty * e.g, basis: PACK_BASIS, assumed: `${formatAmount(qty)} ${label}${qty === 1 ? "" : "s"} ≈ ${formatAmount(qty * e.g)} g, ${PACK_BASIS}` };
  if (Number.isFinite(e.ml)) {
    const g = qty * e.ml * densityOf(food);
    return { grams: g, basis: PACK_BASIS, assumed: `${formatAmount(qty)} ${label}${qty === 1 ? "" : "s"} ≈ ${formatAmount(qty * e.ml)} ml, ${PACK_BASIS}` };
  }
  if (Number.isFinite(e.each)) {
    const inner = packEntry(food, "each");
    if (inner && Number.isFinite(inner.g)) {
      const g = qty * e.each * inner.g;
      return { grams: g, basis: PACK_BASIS, assumed: `${formatAmount(qty)} ${label} ≈ ${formatAmount(qty * e.each)} × ${formatAmount(inner.g)} g, ${PACK_BASIS}` };
    }
  }
  return null;
}

/** Count with no unit: look for item words (sheets, steaks, meatballs, nest, loaf, sachet) or use the food's "each". */
function countPack(food, qty, name, original, unitRaw) {
  const text = normaliseName([name, original, unitRaw].join(" "));
  const words = [["sheets?", "sheet"], ["steaks?", "steak"], ["meatballs?", "meatball"], ["nests?", "nest"], ["balls?", "ball"], ["loaf|loaves", "loaf"], ["sachets?", "sachet"], ["packs?|packets?", "pack"]];
  for (const [re, unit] of words) {
    if (new RegExp("\\b(" + re + ")\\b").test(text)) {
      const pk = packGrams(food, unit, qty);
      if (pk) return pk;
    }
  }
  const e = packEntry(food, "each");
  if (e && Number.isFinite(e.g)) {
    const label = e.label || "";
    return { grams: qty * e.g, basis: PACK_BASIS, assumed: `${formatAmount(qty)}${label ? " " + label + (qty === 1 ? "" : "s") : ""} ≈ ${formatAmount(qty * e.g)} g, ${PACK_BASIS}` };
  }
  return null;
}

function tinGrams(food, text) {
  const stated = gramsInText(text);
  const drained = /\bdrained\b/i.test(text);
  if (stated != null && !drained) return stated;
  const t = food && food.tin;
  if (stated != null && drained) {
    if (t && Number.isFinite(t.drained) && Number.isFinite(t.tin)) return stated * (t.drained / t.tin);
    return stated;
  }
  if (!t) return null;
  if (drained && Number.isFinite(t.drained)) return t.drained;
  return Number.isFinite(t.tin) ? t.tin : null;
}

function lineLabel(ing) {
  const q = ing.quantity == null ? "" : formatAmount(ing.quantity);
  const u = String(ing.unit || "").trim();
  return [q, u, ing.name].filter(Boolean).join(" ").trim();
}

export function formatAmount(n) {
  if (n == null || !Number.isFinite(Number(n))) return "";
  const v = Math.round(Number(n) * 100) / 100;
  const whole = Math.floor(v + 1e-9);
  const frac = v - whole;
  const fr = [[0.25, "¼"], [0.5, "½"], [0.75, "¾"], [0.33, "⅓"], [0.67, "⅔"]];
  for (const [f, ch] of fr) {
    if (Math.abs(frac - f) < 0.02) return (whole ? whole : "") + ch;
  }
  return String(v);
}

/**
 * Estimate kcal for a list of ingredient lines (already scaled to `servings`).
 */
export function estimateRecipe(ingredients, servings, table, fixes = null) {
  const index = table && table.byKey ? table : buildIndex(table);
  const lines = [];
  let total = 0;
  let totalProtein = 0;
  let proteinCounted = 0;
  let counted = 0;
  let notCounted = 0;
  (ingredients || []).forEach((ing, i) => {
    if (!ing || !String(ing.name || "").trim()) return;
    const label = lineLabel(ing);
    // v43: a saved Fix for this ingredient name (global, by normalised name).
    const fix = fixes ? fixes[fixKey(ing.name)] : null;
    if (fix && Number.isFinite(Number(fix.kcal)) && fix.kcal !== null && fix.kcal !== "") {
      const kcal = Number(fix.kcal) * fixScale(ing, fix);
      counted += 1;
      total += kcal;
      lines.push({ index: i, ing, label, food: null, grams: null, kcal, protein: null, counted: true, basis: "your kcal", fixed: true });
      return;
    }
    let food = null;
    if (fix && fix.food && index.byKey.has(fix.food)) food = index.byKey.get(fix.food);
    else {
      const m = matchFood(ing.name, index);
      food = m ? m.food : null;
    }
    const fixedFood = Boolean(fix && fix.food && food && fix.food === food.key);
    if (!food) {
      notCounted += 1;
      lines.push({ index: i, ing, label, food: null, grams: null, kcal: null, protein: null, counted: false, reason: "not in the calorie table" });
      return;
    }
    let g;
    if (fix && Number.isFinite(Number(fix.grams)) && fix.grams !== null && fix.grams !== "" && Number(fix.grams) > 0) {
      const grams = Number(fix.grams) * fixScale(ing, fix);
      g = { grams, basis: "your amount" };
    } else {
      g = gramsFor(ing, food);
    }
    if (g.grams == null) {
      notCounted += 1;
      lines.push({ index: i, ing, label, food, grams: null, kcal: null, protein: null, counted: false, reason: g.reason, fixed: fixedFood });
      return;
    }
    let kcal = (g.grams * (Number(food.kcal) || 0)) / 100;
    let protein = food.protein != null && Number.isFinite(Number(food.protein))
      ? (g.grams * Number(food.protein)) / 100
      : null;
    // Water, salt, pepper, herbs and spices count as ~0 when small.
    if (food.tier === "zero") {
      kcal = 0;
      if (protein != null) protein = 0;
    }
    counted += 1;
    total += kcal;
    if (protein != null) {
      totalProtein += protein;
      proteinCounted += 1;
    }
    lines.push({ index: i, ing, label, food, grams: g.grams, kcal, protein, counted: true, basis: g.basis, assumed: g.assumed || "", fixed: fixedFood || g.basis === "your amount" });
  });
  const n = counted + notCounted;
  const s = Number(servings) > 0 ? Number(servings) : 1;
  return {
    lines,
    totalKcal: total,
    totalProtein,
    proteinPerServing: totalProtein / s,
    proteinCounted,
    servings: s,
    perServing: total / s,
    counted,
    notCounted,
    notCountedLabels: lines.filter((l) => !l.counted).map((l) => l.label),
    lowConfidence: n > 0 && notCounted / n > 0.2,
    unmatchedShare: n ? notCounted / n : 0,
  };
}

export function roundKcal(n) {
  return Math.round(Number(n) || 0);
}

export function roundProtein(n) {
  return Math.round(Number(n) || 0);
}

// ---------- trimming ----------

const FAT_KEYS_EXTRA = new Set(["curry-paste", "olives", "pesto", "red-pesto", "hummus", "peanut-butter"]);

export function trimTier(food) {
  if (!food) return "protected";
  if (food.tier === "fat" || food.tier === "sugar" || FAT_KEYS_EXTRA.has(food.key)) return "fat";
  if (food.tier === "starch" || food.tier === "meat") return "main";
  return "protected";
}

function isOil(food) {
  return Boolean(food) && /oil$/.test(food.key);
}

export function methodFries(method) {
  const text = Array.isArray(method) ? method.join(" ") : String(method || "");
  return /\b(fry|fries|fried|frying|saut[eé]|stir[- ]fry|brown(ed)? the|seal)\b/i.test(text);
}

/** Round a trimmed amount sensibly, never below the floor. */
export function roundTrimmed(qty, unit, floorQty) {
  const u = normaliseUnit(unit);
  let r;
  if (u === "g" || u === "ml") {
    const step = qty >= 100 ? 10 : 5;
    r = Math.round(qty / step) * step;
    if (r === 0) r = Math.round(qty);
  } else if (u === "kg" || u === "l") {
    r = Math.round(qty * 100) / 100;
  } else if (u === "tbsp" || u === "tsp") {
    r = Math.round(qty * 2) / 2;
    if (r === 0 && qty > 0) r = 0.5;
  } else {
    r = Math.round(qty * 2) / 2;
    if (r === 0 && qty > 0) r = 0.5;
  }
  if (floorQty != null && r < floorQty - 1e-9) {
    // Round the floor up to the same step so the floor is respected.
    if (u === "g" || u === "ml") {
      const step = floorQty >= 100 ? 10 : 5;
      r = Math.ceil(floorQty / step - 1e-9) * step;
    } else {
      r = Math.ceil(floorQty * 2 - 1e-9) / 2;
    }
  }
  return Math.round(r * 1000) / 1000;
}

function tspInUnit(unit, food) {
  const u = normaliseUnit(unit);
  if (u === "tsp") return 1;
  if (u === "tbsp") return 1 / 3;
  const g = spoonGrams(food, "tsp");
  if (u === "g") return g;
  if (u === "ml") return TSP_ML;
  return null;
}

/**
 * Trim a recipe towards a per-person kcal target.
 * `ingredients` are the lines as shown (scaled to `servings`).
 */
export function trimToTarget(recipe, ingredients, servings, target, table, fixes = null) {
  const index = table && table.byKey ? table : buildIndex(table);
  const s = Number(servings) > 0 ? Number(servings) : 1;
  const goal = Number(target);
  const base = estimateRecipe(ingredients, s, index, fixes);
  const fries = methodFries(recipe && recipe.method);
  const work = base.lines.map((l) => ({
    ...l,
    tier: l.counted ? trimTier(l.food) : "protected",
    qty: l.ing.quantity == null ? null : Number(l.ing.quantity),
    factor: 1,
  }));

  const reducible = (w) => w.counted && w.qty != null && w.qty > 0 && w.grams > 0 && (w.tier === "fat" || w.tier === "main") && w.kcal > 0;

  const floorFactor = (w) => {
    let floor = w.tier === "fat" ? 1 / 3 : 0.5;
    if (isOil(w.food) && fries) {
      const oneTsp = tspInUnit(w.ing.unit, w.food);
      if (oneTsp != null) floor = Math.max(floor, Math.min(1, oneTsp / w.qty));
    }
    return floor;
  };

  const perServing = () => work.reduce((sum, w) => sum + (w.counted ? w.kcal * w.factor : 0), 0) / s;

  const STEP = 0.05;
  let guard = 0;
  while (perServing() > goal + 1e-9 && guard < 2000) {
    guard += 1;
    const open = work.filter((w) => reducible(w) && w.factor > floorFactor(w) + 1e-9);
    if (!open.length) break;
    const tier1 = open.filter((w) => w.tier === "fat");
    const pool = tier1.length ? tier1 : open;
    pool.sort((a, b) => b.kcal * b.factor - a.kcal * a.factor);
    const w = pool[0];
    w.factor = Math.max(floorFactor(w), w.factor - STEP);
  }

  // Round, then check the target again; if rounding pushed it over, step the biggest changed line down.
  const changes = [];
  for (const w of work) {
    if (w.factor >= 1 - 1e-9) continue;
    const floor = floorFactor(w) * w.qty;
    let next = roundTrimmed(w.qty * w.factor, w.ing.unit, floor);
    // Counts that started as whole items stay whole (4 fillets → 3, not 2½).
    if (next >= w.qty) continue;
    w.newQty = next;
  }
  const kcalAfter = () => work.reduce((sum, w) => {
    if (!w.counted) return sum;
    const f = w.newQty != null ? w.newQty / w.qty : 1;
    return sum + w.kcal * f;
  }, 0) / s;

  guard = 0;
  while (kcalAfter() > goal + 1e-9 && guard < 200) {
    guard += 1;
    const candidates = work.filter((w) => w.newQty != null && reducible(w));
    let moved = false;
    candidates.sort((a, b) => (a.tier === b.tier ? b.kcal - a.kcal : a.tier === "fat" ? -1 : 1));
    for (const w of candidates) {
      const floor = floorFactor(w) * w.qty;
      const u = normaliseUnit(w.ing.unit);
      const step = (u === "g" || u === "ml") ? (w.newQty > 100 ? 10 : 5) : 0.5;
      const lower = w.newQty - step;
      if (lower >= floor - 1e-9 && lower > 0) {
        w.newQty = Math.round(lower * 1000) / 1000;
        moved = true;
        break;
      }
    }
    if (!moved) break;
  }

  const out = (ingredients || []).map((ing) => ({ ...ing }));
  for (const w of work) {
    if (w.newQty == null) continue;
    const before = w.kcal;
    const after = w.kcal * (w.newQty / w.qty);
    out[w.index] = { ...out[w.index], quantity: w.newQty };
    changes.push({
      index: w.index,
      name: w.ing.name,
      unit: w.ing.unit || "",
      oldQty: w.qty,
      newQty: w.newQty,
      oldKcal: before,
      newKcal: after,
      text: changeText(w.ing, w.qty, w.newQty),
    });
  }
  const after = kcalAfter();
  const reached = after <= goal + 1e-9;
  const before = base.perServing;
  return {
    target: goal,
    servings: s,
    beforePerServing: before,
    afterPerServing: after,
    reached,
    alreadyUnder: before <= goal + 1e-9,
    changes,
    ingredients: out,
    warning: reached ? "" : `Can't get to ${roundKcal(goal)} kcal without spoiling the dish — closest is ${roundKcal(after)} kcal.`,
    swaps: swapSuggestions(work, s, index),
    estimate: base,
  };
}

function changeText(ing, oldQty, newQty) {
  const unit = String(ing.unit || "").trim();
  const u = unit ? " " + unit : "";
  return `${ing.name} ${formatAmount(oldQty)}${u} → ${formatAmount(newQty)}${u}`;
}

function swapSuggestions(work, servings, index) {
  const out = [];
  for (const [from, to, label] of index.swaps || []) {
    const a = index.byKey.get(from);
    const b = index.byKey.get(to);
    if (!a || !b) continue;
    for (const w of work) {
      if (!w.counted || !w.food || w.food.key !== from) continue;
      const grams = w.grams * (w.newQty != null ? w.newQty / w.qty : 1);
      const saving = (grams * (a.kcal - b.kcal)) / 100 / servings;
      if (saving < 5) continue;
      out.push({ index: w.index, from, to, label, name: w.ing.name, savingPerServing: saving, text: `Swap to ${label} saves ≈ ${roundKcal(saving)} kcal per serving (estimate)` });
    }
  }
  return out;
}

/** Build the new "Light" recipe copy. The original object is not modified. */
export function lightRecipeCopy(recipe, trimmedIngredients, servings, target) {
  const copy = JSON.parse(JSON.stringify(recipe));
  delete copy.id;
  delete copy.created_at;
  delete copy.updated_at;
  const base = Number(recipe.servings) || Number(servings) || 1;
  const shown = Number(servings) || base;
  const factor = base / shown; // trimmed lines are scaled to `servings`; store them at the recipe's own servings.
  copy.title = `${recipe.title} (Light, ~${roundKcal(target)} kcal)`;
  copy.servings = base;
  copy.ingredients = (trimmedIngredients || []).map((ing) => {
    const c = { ...ing };
    delete c.id;
    delete c.display;
    if (c.quantity != null && Number.isFinite(Number(c.quantity)) && Math.abs(factor - 1) > 1e-9) {
      c.quantity = Math.round(Number(c.quantity) * factor * 100) / 100;
    }
    return c;
  });
  if (recipe.source_url || recipe.sourceUrl) copy.source_url = recipe.source_url || recipe.sourceUrl;
  return copy;
}

/** Apply a session trim (stored at the recipe's own servings) to scaled lines. */
export function applySessionTrim(scaledIngredients, trim) {
  if (!trim || !Array.isArray(trim.factors)) return scaledIngredients;
  return (scaledIngredients || []).map((ing, i) => {
    const f = trim.factors[i];
    if (f == null || f >= 1 || ing.quantity == null) return ing;
    return { ...ing, quantity: Math.round(Number(ing.quantity) * f * 1000) / 1000, _trimmed: true };
  });
}

/** Factors (new / old) per ingredient index, from a trim result at any scaling. */
export function trimFactors(originalIngredients, trimmedIngredients) {
  return (originalIngredients || []).map((ing, i) => {
    const a = ing.quantity == null ? null : Number(ing.quantity);
    const b = trimmedIngredients && trimmedIngredients[i] && trimmedIngredients[i].quantity != null ? Number(trimmedIngredients[i].quantity) : null;
    if (a == null || b == null || !(a > 0)) return 1;
    return Math.round((b / a) * 10000) / 10000;
  });
}

export { parseNumber };

// ---------- v43: tap-to-fix mappings ----------

/** Key used to remember a Fix globally: the normalised ingredient name. */
export function fixKey(name) {
  return normaliseName(name);
}

function qtyOf(ing) {
  if (!ing || ing.quantity == null || ing.quantity === "") return null;
  const q = typeof ing.quantity === "number" ? ing.quantity : parseNumber(String(ing.quantity));
  return Number.isFinite(q) && q > 0 ? q : null;
}

/**
 * A Fix amount or kcal is stored for the line as it was when saved (fix.qty / fix.unit).
 * If the line's quantity has since been scaled (servings changed), scale the Fix the same way.
 */
export function fixScale(ing, fix) {
  if (!fix) return 1;
  const now = qtyOf(ing);
  const then = fix.qty == null || fix.qty === "" ? null : Number(fix.qty);
  if (now == null || then == null || !(then > 0)) return 1;
  const u1 = normaliseUnit(String(ing.unit || ""));
  const u2 = normaliseUnit(String(fix.unit || ""));
  if (u1 !== u2) return 1;
  return now / then;
}

/** Clean a stored fixes object (drops invalid entries). */
export function cleanFixes(raw) {
  const out = {};
  if (!raw || typeof raw !== "object") return out;
  for (const [k, v] of Object.entries(raw)) {
    if (!k || !v || typeof v !== "object") continue;
    const f = {};
    if (typeof v.food === "string" && v.food) f.food = v.food;
    if (v.grams != null && Number.isFinite(Number(v.grams)) && Number(v.grams) > 0) f.grams = Number(v.grams);
    if (v.kcal != null && v.kcal !== "" && Number.isFinite(Number(v.kcal)) && Number(v.kcal) >= 0) f.kcal = Number(v.kcal);
    if (!f.food && f.grams == null && f.kcal == null) continue;
    f.qty = v.qty == null || v.qty === "" ? null : (Number.isFinite(Number(v.qty)) ? Number(v.qty) : null);
    f.unit = typeof v.unit === "string" ? v.unit : "";
    if (typeof v.name === "string") f.name = v.name;
    out[normaliseName(k)] = f;
  }
  return out;
}

/** Search the calorie table for the Fix picker. */
export function searchFoods(query, table, limit = 30) {
  const index = table && table.byKey ? table : buildIndex(table);
  const q = normaliseName(query);
  const foods = index.foods.filter((f) => !f.hidden);
  if (!q) return [...foods].sort((a, b) => a.name.localeCompare(b.name, "en-GB")).slice(0, limit);
  const words = q.split(" ").filter(Boolean);
  const scored = [];
  for (const f of foods) {
    const hay = normaliseName([f.name, f.key.replace(/-/g, " "), ...(f.aliases || [])].join(" | "));
    if (!words.every((w) => hay.includes(w))) continue;
    const name = normaliseName(f.name);
    const score = name === q ? 0 : name.startsWith(q) ? 1 : (f.aliases || []).some((a) => normaliseName(a) === q) ? 1 : 2;
    scored.push({ f, score });
  }
  scored.sort((a, b) => a.score - b.score || a.f.name.localeCompare(b.f.name, "en-GB"));
  return scored.slice(0, limit).map((x) => x.f);
}
