/**
 * v48: Free, on-device seven-day meal planner using the user's own recipes.
 * Pure functions, no DOM, no storage, no network calls, no paid AI.
 */
import * as calories from "./calories.js";
import { autoTypeTags, recipeTypeTags } from "./recipe-groups.js";
import { MEAL_SLOTS } from "./plan-week.js";
import { isWashing } from "./washing-up.js";

export const DAYS = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];
export const SHORT_DAY = { Monday: "Mon", Tuesday: "Tue", Wednesday: "Wed", Thursday: "Thu", Friday: "Fri", Saturday: "Sat", Sunday: "Sun" };

/** Baby safety: no nuts and no honey are ALWAYS on and cannot be turned off. */
export const LOCKED_ALLERGIES = ["nuts", "honey"];

export const BUILTIN_ALLERGIES = [
  { id: "nuts", label: "Nuts", locked: true },
  { id: "honey", label: "Honey", locked: true },
  { id: "gluten", label: "Gluten", locked: false },
  { id: "dairy", label: "Dairy", locked: false },
  { id: "eggs", label: "Eggs", locked: false },
  { id: "shellfish", label: "Shellfish", locked: false },
  { id: "soy", label: "Soya", locked: false },
  { id: "sesame", label: "Sesame", locked: false },
];

export const DIET_OPTIONS = [
  { id: "everything", label: "Everything" },
  { id: "pescatarian", label: "Pescatarian" },
  { id: "vegetarian", label: "Vegetarian" },
  { id: "vegan", label: "Vegan" },
  { id: "low-carb", label: "Low-carb" },
];

export const DEFAULT_PLANNER_SETTINGS = Object.freeze({
  people: 4,
  diet: "everything",
  allergies: ["nuts", "honey"],
  dislikes: [],
  maxMinutes: 45,
  kcalTarget: 2000,
  proteinTarget: 90,
  meals: { breakfast: true, lunch: true, dinner: true },
  includeBabyMeals: false,
});

function cleanTag(s) {
  return String(s || "").replace(/\s+/g, " ").trim().slice(0, 40);
}

function uniqueStrings(list) {
  const seen = new Set();
  const out = [];
  for (const raw of Array.isArray(list) ? list : []) {
    const t = cleanTag(raw);
    if (!t) continue;
    const k = t.toLowerCase();
    if (seen.has(k)) continue;
    seen.add(k);
    out.push(t);
  }
  return out;
}

/** Normalise planner settings and ALWAYS enforce nuts + honey allergies for the baby. */
export function normalisePlannerSettings(raw = null) {
  const s = raw && typeof raw === "object" ? raw : {};
  const people = Math.min(12, Math.max(1, Math.round(Number(s.people) || DEFAULT_PLANNER_SETTINGS.people)));
  const validDiet = DIET_OPTIONS.some((d) => d.id === s.diet) ? s.diet : DEFAULT_PLANNER_SETTINGS.diet;
  const rawAllergies = uniqueStrings(Array.isArray(s.allergies) ? s.allergies : DEFAULT_PLANNER_SETTINGS.allergies);
  const allergies = [...LOCKED_ALLERGIES];
  for (const a of rawAllergies) {
    const low = a.toLowerCase();
    if (!allergies.some((x) => x.toLowerCase() === low)) {
      const builtin = BUILTIN_ALLERGIES.find((b) => b.id === low || b.label.toLowerCase() === low);
      allergies.push(builtin ? builtin.id : a);
    }
  }
  const dislikes = uniqueStrings(s.dislikes || []);
  const maxMinRaw = Number(s.maxMinutes);
  const maxMinutes = Number.isFinite(maxMinRaw)
    ? (maxMinRaw <= 0 ? 0 : Math.min(180, Math.max(15, Math.round(maxMinRaw))))
    : DEFAULT_PLANNER_SETTINGS.maxMinutes;
  const kcalRaw = Number(s.kcalTarget);
  const kcalTarget = Number.isFinite(kcalRaw) && kcalRaw > 0
    ? Math.min(3500, Math.max(1000, Math.round(kcalRaw)))
    : DEFAULT_PLANNER_SETTINGS.kcalTarget;
  const protRaw = Number(s.proteinTarget);
  const proteinTarget = Number.isFinite(protRaw) && protRaw > 0
    ? Math.min(220, Math.max(30, Math.round(protRaw)))
    : DEFAULT_PLANNER_SETTINGS.proteinTarget;
  const m = s.meals && typeof s.meals === "object" ? s.meals : DEFAULT_PLANNER_SETTINGS.meals;
  const meals = {
    breakfast: m.breakfast !== undefined ? Boolean(m.breakfast) : true,
    lunch: m.lunch !== undefined ? Boolean(m.lunch) : true,
    dinner: m.dinner !== undefined ? Boolean(m.dinner) : true,
  };
  if (!meals.breakfast && !meals.lunch && !meals.dinner) meals.dinner = true;
  return {
    people,
    diet: validDiet,
    allergies,
    dislikes,
    maxMinutes,
    kcalTarget,
    proteinTarget,
    meals,
    includeBabyMeals: Boolean(s.includeBabyMeals),
  };
}

/* ---- Recipe classification & exclusions ---- */

export function isWeaningRecipe(recipe) {
  if (!recipe) return false;
  if (recipe.kind === "weaning" || recipe.weaning === true) return true;
  if (/^nhs-/i.test(String(recipe.id || ""))) return true;
  return (recipe.tags || []).some((t) => /\b(weaning|baby)\b/i.test(String(t)));
}

export function isVanLunchRecipe(recipe) {
  if (!recipe) return false;
  return recipe.kind === "onthego" || /^van-lunch-/i.test(String(recipe.id || ""));
}

export function isStockRecipe(recipe) {
  if (!recipe) return false;
  return recipe.kind === "stock";
}

function recipeTexts(recipe) {
  const ings = (recipe?.ingredients || []).map((i) =>
    [i?.name || "", i?.originalText || i?.original_text || ""].join(" ")
  );
  return {
    title: calories.normaliseName(recipe?.title || ""),
    ings: ings.map((t) => calories.normaliseName(t)).filter(Boolean),
  };
}

function stripSafePhrases(text, safeList) {
  let out = " " + text + " ";
  for (const re of safeList) out = out.replace(re, " ");
  return out;
}

const ALLERGEN_RULES = {
  nuts: {
    safe: [
      /\bbutternut\b/g, /\bcoconut\b/g, /\bnutmeg\b/g, /\bdoughnut\b/g, /\bdonut\b/g,
      /\bwater chestnut\b/g, /\bnut[- ]?free\b/g,
    ],
    match: /\b(peanuts?|groundnuts?|almonds?|walnuts?|pecans?|cashews?|pistachios?|hazelnuts?|macadamias?|brazil nuts?|pine nuts?|chestnuts?|praline|marzipan|satay|frangipane|nutella|nut butter|mixed nuts|chopped nuts|nuts?|pesto)\b/,
  },
  honey: {
    safe: [/\bhoneydew\b/g],
    match: /\b(honey|honeycomb|manuka)\b/,
  },
  gluten: {
    safe: [
      /\bgluten[- ]?free\b/g, /\brice noodles?\b/g, /\bglass noodles?\b/g, /\bcourgette noodles?\b/g,
      /\bcornflour\b/g, /\bcorn flour\b/g, /\brice flour\b/g, /\bchickpea flour\b/g, /\bgram flour\b/g,
      /\bbuckwheat flour\b/g, /\bpotato flour\b/g, /\balmond flour\b/g, /\bcoconut flour\b/g,
      /\boat flour\b/g, /\btamari\b/g,
    ],
    match: /\b(wheat|flour|pasta|spaghetti|penne|fusilli|macaroni|lasagne|lasagna|tagliatelle|linguine|rigatoni|orzo|noodles?|bread|baguette|ciabatta|pitta|pita|naan|tortillas?|wraps?|couscous|bulgur|barley|rye|breadcrumbs?|panko|soy sauce|pastry|croutons?|brioche|bun|buns|gnocchi)\b/,
  },
  dairy: {
    safe: [
      /\boat milk\b/g, /\bsoy milk\b/g, /\bsoya milk\b/g, /\bcoconut milk\b/g, /\balmond milk\b/g,
      /\brice milk\b/g, /\bplant milk\b/g, /\bcoconut cream\b/g, /\bcream of tartar\b/g,
      /\bpeanut butter\b/g, /\balmond butter\b/g, /\bcashew butter\b/g, /\bnut butter\b/g,
      /\bcocoa butter\b/g, /\bbutternut\b/g, /\bbutter beans?\b/g, /\bcoconut yog[hu]*rt\b/g,
      /\bsoya? yog[hu]*rt\b/g, /\balmond yog[hu]*rt\b/g, /\bdairy[- ]?free\b/g, /\bvegan cheese\b/g,
    ],
    match: /\b(milk|cream|butter|cheese|cheddar|mozzarella|parmesan|pecorino|feta|halloumi|ricotta|mascarpone|brie|camembert|stilton|gouda|gruyere|edam|paneer|quark|yog[hu]*rt|creme fraiche|fromage frais|buttermilk|ghee|custard|whey)\b/,
  },
  eggs: {
    safe: [/\beggplant\b/g, /\begg[- ]?free\b/g, /\bvegan mayo\b/g],
    match: /\b(eggs?|egg yolks?|egg whites?|mayonnaise|mayo|aioli|meringue|hollandaise)\b/,
  },
  shellfish: {
    safe: [],
    match: /\b(prawns?|shrimps?|crabs?|lobsters?|mussels?|clams?|oysters?|scallops?|squids?|calamari|octopus|langoustines?|crayfish|scampi|shellfish)\b/,
  },
  soy: {
    safe: [],
    match: /\b(soy|soya|tofu|tempeh|edamame|miso|tamari|teriyaki|hoisin)\b/,
  },
  sesame: {
    safe: [],
    match: /\b(sesame|tahini|halva|gomashio)\b/,
  },
};

const MEAT_SAFE = [
  /\bveggie\b/g, /\bvegetarian\b/g, /\bvegan\b/g, /\bplant[- ]?based\b/g, /\bmeat[- ]?free\b/g,
  /\bquorn\b/g, /\btofu\b/g, /\blentil\b/g, /\bbean\b/g, /\bvegetable stock\b/g, /\bveg stock\b/g,
  /\bbeef tomato(es)?\b/g, /\bplum tomato(es)?\b/g,
];
const MEAT_RE = /\b(beef|pork|lamb|chicken|turkey|duck|venison|veal|bacon|ham|gammon|sausages?|chorizo|mince|steak|salami|pepperoni|pancetta|prosciutto|meatballs?|brisket|ribs?|lardon|lardons|liver|kidney|mutton|goose|pheasant|chicken stock|beef stock|lamb stock)\b/;
const FISH_RE = /\b(salmon|cod|haddock|tuna|mackerel|trout|sardines?|anchov(y|ies)|sea bass|seabass|pollock|plaice|hake|halibut|kippers?|herring|fish|fish sauce|prawns?|shrimps?|crabs?|lobsters?|mussels?|clams?|oysters?|scallops?|squids?|calamari|octopus|scampi)\b/;
const LOW_CARB_SAFE = [
  /\bcauliflower rice\b/g, /\bcourgette noodles?\b/g, /\bkonjac\b/g, /\blow[- ]?carb\b/g,
  /\brice vinegar\b/g, /\brice wine\b/g,
];
const LOW_CARB_RE = /\b(pasta|spaghetti|penne|fusilli|macaroni|lasagne|lasagna|orzo|tagliatelle|linguine|noodles?|rice|risotto|potato(es)?|bread|baguette|ciabatta|pitta|pita|naan|tortillas?|wraps?|couscous|bulgur|oats?|porridge|pastry|gnocchi|chips|fries)\b/;

function wordBoundaryRegex(term) {
  const esc = calories.normaliseName(term).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  if (!esc) return null;
  return new RegExp(`\\b${esc}s?\\b`);
}

/** Returns the first violated allergy id/name, or null if safe. */
export function recipeViolatesAllergy(recipe, allergies) {
  const list = uniqueStrings([...LOCKED_ALLERGIES, ...(allergies || [])]);
  const { title, ings } = recipeTexts(recipe);
  const texts = [title, ...ings];
  for (const allergy of list) {
    const key = allergy.toLowerCase();
    const rule = ALLERGEN_RULES[key];
    if (rule) {
      for (const t of texts) {
        const cleaned = stripSafePhrases(t, rule.safe);
        if (rule.match.test(cleaned)) return allergy;
      }
    } else {
      const re = wordBoundaryRegex(key);
      if (re && texts.some((t) => re.test(t))) return allergy;
    }
  }
  return null;
}

/** Returns true if the recipe violates the chosen diet. */
export function recipeViolatesDiet(recipe, diet) {
  if (!diet || diet === "everything") return false;
  const { title, ings } = recipeTexts(recipe);
  const texts = [title, ...ings];
  const hasMeat = texts.some((t) => MEAT_RE.test(stripSafePhrases(t, MEAT_SAFE)));
  const hasFish = texts.some((t) => FISH_RE.test(t));
  if (diet === "pescatarian") return hasMeat;
  if (diet === "vegetarian") return hasMeat || hasFish;
  if (diet === "vegan") {
    if (hasMeat || hasFish) return true;
    return Boolean(recipeViolatesAllergy(recipe, ["dairy", "eggs", "honey"]));
  }
  if (diet === "low-carb") {
    return texts.some((t) => LOW_CARB_RE.test(stripSafePhrases(t, LOW_CARB_SAFE)));
  }
  return false;
}

/** Returns the first disliked keyword matched, or null. */
export function recipeMatchesDislike(recipe, dislikes) {
  const list = uniqueStrings(dislikes || []);
  if (!list.length) return null;
  const { title, ings } = recipeTexts(recipe);
  const texts = [title, ...ings];
  for (const d of list) {
    const re = wordBoundaryRegex(d);
    if (re && texts.some((t) => re.test(t))) return d;
  }
  return null;
}

/** Estimate total cooking/prep minutes from recipe fields or method text, or null if unknown. */
export function extractCookMinutes(recipe) {
  if (!recipe) return null;
  const num = (v) => (Number.isFinite(Number(v)) && Number(v) > 0 ? Number(v) : 0);
  const total = num(recipe.totalMinutes || recipe.total_minutes);
  if (total) return total;
  const prep = num(recipe.prepMinutes || recipe.prep_minutes);
  const cook = num(recipe.cookMinutes || recipe.cook_minutes || recipe.timeMinutes);
  if (prep + cook > 0) return prep + cook;
  const title = String(recipe.title || "").toLowerCase();
  if (/slow[- ]?cook/.test(title)) return 240;
  const method = Array.isArray(recipe.method) ? recipe.method.join(" ") : String(recipe.method || "");
  let mins = 0;
  const hrMatches = method.matchAll(/(\d+(?:\.\d+)?)\s*(?:-\s*(\d+(?:\.\d+)?)\s*)?(?:hours?|hrs?)\b/gi);
  for (const m of hrMatches) mins += Math.round(Number(m[2] || m[1]) * 60);
  const minMatches = method.matchAll(/(\d+)\s*(?:-\s*(\d+)\s*)?(?:minutes?|mins?)\b/gi);
  for (const m of minMatches) mins += Number(m[2] || m[1]);
  if (mins > 0) return Math.min(480, mins);
  if (/instant pot|pressure cook/.test(title + " " + method.toLowerCase())) return 35;
  if (/stir[- ]?fry/.test(title)) return 20;
  if (/soup/.test(title)) return 35;
  if (/traybake|tray bake/.test(title)) return 40;
  return null;
}

/** Classify whether a recipe suits breakfast, lunch, or dinner. */
export function recipeSlotSuitability(recipe, slot, settings) {
  const types = recipeTypeTags(recipe).length ? recipeTypeTags(recipe) : autoTypeTags(recipe);
  const title = String(recipe?.title || "").toLowerCase();
  const tags = (recipe?.tags || []).map((t) => String(t).toLowerCase());
  const isBreakfast =
    types.includes("Breakfast") ||
    tags.some((t) => /\bbreakfast\b/.test(t)) ||
    /\b(porridge|pancakes?|granola|overnight oats|omelette|scrambled eggs?|poached eggs?|toast|smoothie|breakfast|waffles?|muesli|weetabix|french toast)\b/.test(title);
  const isWeaning = isWeaningRecipe(recipe);

  if (slot === "breakfast") {
    if (isWeaning) return settings.includeBabyMeals ? 2 : 0;
    if (isBreakfast) return 3;
    return 0;
  }
  if (isWeaning) return 0; // Weaning recipes are ONLY offered for breakfast when toggle is on
  if (slot === "lunch") {
    if (isBreakfast) return 0;
    const isLunchy =
      types.includes("Soups") ||
      types.includes("Salads") ||
      tags.some((t) => /\b(lunch|quick|light|soup|salad|wrap|sandwich)\b/.test(t)) ||
      /\b(soup|salad|wrap|sandwich|toastie|pitta|quesadilla|frittata|hash|orzo|pasta|stir[- ]?fry|noodles?)\b/.test(title);
    return isLunchy ? 3 : 1; // 1 = fallback main meal if library has few lunch-specific dishes
  }
  // dinner
  if (isBreakfast) return 0;
  if (types.includes("Bakes and desserts")) return 0;
  return 3;
}

/** Filter the user's recipe library for a given slot according to all hard rules. */
export function filterRecipesForPlanner(recipes, settings, slot = "dinner") {
  const s = normalisePlannerSettings(settings);
  const eligible = [];
  for (const r of recipes || []) {
    if (!r || !r.id || !r.title) continue;
    if (isWashing(r) || isVanLunchRecipe(r) || isStockRecipe(r)) continue;
    if (isWeaningRecipe(r) && !(slot === "breakfast" && s.includeBabyMeals)) continue;
    if (recipeViolatesAllergy(r, s.allergies)) continue;
    if (recipeViolatesDiet(r, s.diet)) continue;
    if (recipeMatchesDislike(r, s.dislikes)) continue;
    const suit = recipeSlotSuitability(r, slot, s);
    if (suit <= 0) continue;
    eligible.push({ recipe: r, suitability: suit });
  }
  return eligible;
}

/* ---- Pack-size leftover reuse engine (uses v43 packSizes in data/kcal-uk.json) ---- */

const NON_LEFTOVER_TIERS = new Set(["zero", "fat", "sugar"]);
const PANTRY_EXCLUDE_KEYS = new Set([
  "water", "salt", "black-pepper", "olive-oil", "vegetable-oil", "rapeseed-oil", "sunflower-oil",
  "plain-flour", "self-raising-flour", "wholemeal-flour", "cornflour", "sugar", "brown-sugar",
  "icing-sugar", "rice", "basmati-rice", "brown-rice", "pasta", "wholewheat-pasta", "soy-sauce",
  "oats", "porridge-oats", "stock", "stock-cube", "tomato-puree", "vinegar", "garlic", "onion",
]);

// Typical UK supermarket pack sizes for perishable ingredients that commonly leave part-used packs
const EXTRA_PERISHABLE_PACKS = {
  "spinach": { grams: 240, unit: "bag" },
  "rocket": { grams: 70, unit: "bag" },
  "coconut-milk": { grams: 400, unit: "tin" },
  "light-coconut-milk": { grams: 400, unit: "tin" },
  "double-cream": { grams: 300, unit: "pot" },
  "single-cream": { grams: 300, unit: "pot" },
  "soured-cream": { grams: 300, unit: "pot" },
  "light-soured-cream": { grams: 300, unit: "pot" },
  "creme-fraiche": { grams: 300, unit: "pot" },
  "half-fat-creme-fraiche": { grams: 300, unit: "pot" },
  "cream-cheese": { grams: 180, unit: "tub" },
  "reduced-fat-soft-cheese": { grams: 180, unit: "tub" },
  "mascarpone": { grams: 250, unit: "tub" },
  "ricotta": { grams: 250, unit: "tub" },
  "cottage-cheese": { grams: 300, unit: "tub" },
  "feta": { grams: 200, unit: "pack" },
  "halloumi": { grams: 225, unit: "pack" },
  "mozzarella": { grams: 125, unit: "ball" },
  "cheddar": { grams: 350, unit: "block" },
  "cheddar-reduced": { grams: 350, unit: "block" },
  "chopped-tomatoes": { grams: 400, unit: "tin" },
  "passata": { grams: 500, unit: "carton" },
  "mushrooms": { grams: 250, unit: "punnet" },
  "strawberries": { grams: 400, unit: "punnet" },
  "blueberries": { grams: 150, unit: "punnet" },
  "raspberries": { grams: 150, unit: "punnet" },
  "yogurt": { grams: 500, unit: "tub" },
  "greek-yogurt": { grams: 500, unit: "tub" },
  "low-fat-yogurt": { grams: 500, unit: "tub" },
  "tomato": { grams: 250, unit: "punnet" },
  "cherry-tomatoes": { grams: 250, unit: "punnet" },
  "coriander": { grams: 30, unit: "bunch" },
  "parsley": { grams: 30, unit: "bunch" },
  "basil": { grams: 30, unit: "bunch" },
  "spring-onion": { grams: 100, unit: "bunch" },
  "leek": { grams: 400, unit: "pack" },
  "celery": { grams: 400, unit: "pack" },
  "broccoli": { grams: 350, unit: "head" },
  "pepper": { grams: 450, unit: "pack" },
  "sweetcorn": { grams: 325, unit: "tin" },
  "kidney-beans": { grams: 400, unit: "tin" },
  "chickpeas": { grams: 400, unit: "tin" },
  "butter-beans": { grams: 400, unit: "tin" },
  "black-beans": { grams: 400, unit: "tin" },
  "cannellini-beans": { grams: 400, unit: "tin" },
  "red-lentils": { grams: 500, unit: "bag" },
  "chorizo": { grams: 225, unit: "ring" },
  "bacon": { grams: 300, unit: "pack" },
};

/** Look up the primary UK supermarket pack size in grams for a food using v43 packSizes. */
export function primaryPackForFood(food, table) {
  if (!food || !food.key) return null;
  if (NON_LEFTOVER_TIERS.has(food.tier) || PANTRY_EXCLUDE_KEYS.has(food.key)) return null;
  const packs = table?.packSizes?.foods?.[food.key];
  if (packs && typeof packs === "object") {
    const preferredOrder = ["bag", "tin", "pot", "tub", "punnet", "carton", "pack", "block", "ball"];
    for (const unit of preferredOrder) {
      const spec = packs[unit];
      if (!spec) continue;
      if (spec.g) return { grams: Number(spec.g), unit };
      if (spec.ml) return { grams: Number(spec.ml) * (Number(food.density) || 1), unit };
    }
  }
  return EXTRA_PERISHABLE_PACKS[food.key] || null;
}

function fractionLabel(ratio) {
  if (ratio >= 0.65) return "¾";
  if (ratio >= 0.35) return "½";
  if (ratio >= 0.18) return "⅓";
  return "leftover";
}

/** Format a friendly butter badge label, e.g. "½ bag spinach from Mon". */
export function formatLeftoverLabel(foodName, leftoverGrams, pack, fromDay) {
  const shortFood = String(foodName || "").toLowerCase().replace(/\s*\(.*?\)\s*/g, "").trim();
  const shortDay = SHORT_DAY[fromDay] || fromDay;
  if (!pack || !pack.grams) return `leftover ${shortFood} from ${shortDay}`;
  const frac = fractionLabel(leftoverGrams / pack.grams);
  if (frac === "leftover") return `leftover ${shortFood} from ${shortDay}`;
  return `${frac} ${pack.unit} ${shortFood} from ${shortDay}`;
}

/** Extract scaled ingredient gram usages per matched food for a recipe at `portions` servings. */
export function recipeFoodUsages(recipe, portions, index, fixes = null) {
  const baseServings = Number(recipe?.servings) > 0 ? Number(recipe.servings) : 4;
  const scale = (Number(portions) > 0 ? Number(portions) : baseServings) / baseServings;
  const est = calories.estimateRecipe(recipe?.ingredients || [], baseServings, index, fixes);
  const usages = [];
  for (const line of est.lines) {
    if (!line.counted || !line.food || !(line.grams > 0)) continue;
    const pack = primaryPackForFood(line.food, index.table);
    if (!pack) continue;
    usages.push({
      key: line.food.key,
      name: line.food.name,
      grams: line.grams * scale,
      pack,
    });
  }
  return { est, usages };
}

/**
 * Given a recipe's food usages and the current fridge leftover pool (Map<foodKey, { grams, name, pack, fromDay }>),
 * compute which leftovers it uses up and what new part-used leftovers it leaves behind.
 */
export function evaluateLeftovers(usages, pool, day) {
  const usesUp = [];
  const nextPool = new Map();
  for (const [k, v] of pool.entries()) nextPool.set(k, { ...v });

  for (const u of usages) {
    let needed = u.grams;
    const existing = nextPool.get(u.key);
    if (existing && existing.grams >= Math.min(20, u.pack.grams * 0.12)) {
      const used = Math.min(needed, existing.grams);
      usesUp.push({
        food: u.key,
        label: formatLeftoverLabel(existing.name, existing.grams, existing.pack, existing.fromDay),
        fromDay: existing.fromDay,
        usedGrams: used,
      });
      existing.grams -= used;
      needed -= used;
      if (existing.grams < Math.min(20, u.pack.grams * 0.1)) nextPool.delete(u.key);
    }
    if (needed > 0 && u.pack.grams > 0) {
      const remainder = (u.pack.grams - (needed % u.pack.grams)) % u.pack.grams;
      // Only record a meaningful part-used leftover (at least 15% of pack and <= 85% of pack)
      if (remainder >= u.pack.grams * 0.15 && remainder <= u.pack.grams * 0.85) {
        const cur = nextPool.get(u.key);
        nextPool.set(u.key, {
          name: u.name,
          grams: (cur ? cur.grams : 0) + remainder,
          pack: u.pack,
          fromDay: day,
        });
      }
    }
  }
  return { usesUp, nextPool };
}

/* ---- Scoring & 7-day generation ---- */

const SLOT_SHARE = {
  breakfast: 0.25,
  lunch: 0.30,
  dinner: 0.45,
};

function slotTargetShare(slot, activeSlots) {
  const sum = activeSlots.reduce((a, s) => a + (SLOT_SHARE[s] || 0.33), 0) || 1;
  return (SLOT_SHARE[slot] || 0.33) / sum;
}

function hashSeed(str) {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0) / 4294967296;
}

/** Score a candidate recipe for a specific day and slot. Higher is better. */
export function scoreCandidate({
  recipe,
  suitability = 3,
  slot,
  dayIndex,
  activeSlots,
  settings,
  est,
  usesUp,
  recentHistory,
  usedCount,
  seed = 0,
}) {
  let score = suitability * 12;

  // 1. Time limit fit
  const mins = extractCookMinutes(recipe);
  if (settings.maxMinutes > 0 && mins != null) {
    if (mins <= settings.maxMinutes) score += 18;
    else score -= Math.min(40, (mins - settings.maxMinutes) * 0.4);
  }

  // 2. Ingredient reuse bonus (strong preference for using up open packs from earlier in the week!)
  if (usesUp && usesUp.length) {
    score += usesUp.length * 32;
  }

  // 3. Variety: avoid repeating within 3 days (and prefer unused recipes overall)
  const lastDay = recentHistory.get(recipe.id);
  if (lastDay != null) {
    const gap = dayIndex - lastDay;
    if (gap === 0) score -= 200; // never same recipe twice on same day
    else if (gap <= 3) score -= 90 - gap * 10;
    else score -= 18;
  }
  const times = usedCount.get(recipe.id) || 0;
  if (times > 0) score -= times * 14;

  // 4. Daily calorie & protein target closeness (per adult serving)
  const share = slotTargetShare(slot, activeSlots);
  const targetKcal = settings.kcalTarget * share;
  const targetProt = settings.proteinTarget * share;
  if (est && est.counted > 0) {
    const kcalDiff = Math.abs(est.perServing - targetKcal) / Math.max(150, targetKcal);
    score += Math.max(-20, 22 - kcalDiff * 28);
    if (est.proteinCounted > 0) {
      const protDiff = Math.abs(est.proteinPerServing - targetProt) / Math.max(10, targetProt);
      score += Math.max(-15, 18 - protDiff * 22);
    }
  }

  // 5. Small deterministic tie-breaker so Regenerate can vary cleanly
  if (seed) score += hashSeed(`${seed}:${dayIndex}:${slot}:${recipe.id}`) * 6;
  return score;
}

/** Check whether any locked or manual entries exist in the given days. */
export function countProtectedEntries(existingSlotsByDay, daysToCheck = DAYS) {
  let count = 0;
  for (const day of daysToCheck) {
    const slots = existingSlotsByDay?.[day];
    if (!slots) continue;
    for (const s of MEAL_SLOTS) {
      for (const e of slots[s] || []) {
        if (e && (e.locked || e.manual)) count += 1;
      }
    }
  }
  return count;
}

/**
 * Generate a 7-day plan (Monday–Sunday) using the user's own recipes.
 * Returns { days: { Monday: { breakfast, lunch, dinner }, ... }, leftoversUsed, notes }.
 */
export function generateWeekPlan({
  recipes = [],
  settings = DEFAULT_PLANNER_SETTINGS,
  table,
  fixes = null,
  existingSlotsByDay = {},
  keepProtected = true,
  onlyDays = null,
  seed = 1,
} = {}) {
  const s = normalisePlannerSettings(settings);
  const index = table && table.byKey ? table : calories.buildIndex(table || { foods: [] });
  const activeSlots = MEAL_SLOTS.filter((slot) => s.meals[slot]);
  const targetDaySet = onlyDays ? new Set(onlyDays) : new Set(DAYS);
  const byId = new Map((recipes || []).map((r) => [r.id, r]));

  // Pre-filter and pre-estimate per slot
  const pools = {};
  const cache = new Map();
  const getInfo = (recipe, portions) => {
    const key = `${recipe.id}:${portions}`;
    if (!cache.has(key)) cache.set(key, recipeFoodUsages(recipe, portions, index, fixes));
    return cache.get(key);
  };

  const notes = [];
  for (const slot of activeSlots) {
    pools[slot] = filterRecipesForPlanner(recipes, s, slot);
    const n = pools[slot].length;
    const label = slot === "breakfast" ? "breakfasts" : slot === "lunch" ? "lunches" : "dinners";
    if (n === 0) {
      notes.push(`No ${label} in your library match your settings.`);
    } else if (n < 7 && !onlyDays) {
      notes.push(`Only ${n} ${n === 1 ? label.replace(/e?s$/, "") : label} ${n === 1 ? "matches" : "match"} your settings, so some repeat during the week.`);
    }
  }

  // Check if maxMinutes is tighter than available recipes
  if (s.maxMinutes > 0 && !onlyDays) {
    for (const slot of activeSlots) {
      if (!pools[slot].length) continue;
      const under = pools[slot].filter(({ recipe }) => {
        const m = extractCookMinutes(recipe);
        return m == null || m <= s.maxMinutes;
      });
      if (under.length === 0) {
        notes.push(`No ${slot} recipes fit under ${s.maxMinutes} min, so longer recipes were included.`);
      }
    }
  }

  const outDays = {};
  let fridgePool = new Map();
  const recentHistory = new Map();
  const usedCount = new Map();
  let leftoversUsed = 0;

  DAYS.forEach((day, dayIndex) => {
    const existing = existingSlotsByDay[day] || { breakfast: [], lunch: [], dinner: [] };
    const daySlots = { breakfast: [], lunch: [], dinner: [] };

    for (const slot of MEAL_SLOTS) {
      const curEntries = Array.isArray(existing[slot]) ? existing[slot] : [];

      // If this day is NOT being regenerated, keep its existing entries and update fridge/history
      if (!targetDaySet.has(day)) {
        daySlots[slot] = curEntries.map((e) => ({ ...e }));
        for (const e of daySlots[slot]) {
          if (e.t === "r" && byId.has(e.id)) {
            const r = byId.get(e.id);
            const info = getInfo(r, e.portions || s.people);
            const ev = evaluateLeftovers(info.usages, fridgePool, day);
            fridgePool = ev.nextPool;
            if (e.usesUp && e.usesUp.length) leftoversUsed += e.usesUp.length;
            recentHistory.set(r.id, dayIndex);
            usedCount.set(r.id, (usedCount.get(r.id) || 0) + 1);
          }
        }
        continue;
      }

      // Respect locked / manual entries when keepProtected is true
      const protectedEntries = keepProtected ? curEntries.filter((e) => e && (e.locked || e.manual)) : [];
      if (protectedEntries.length) {
        daySlots[slot] = protectedEntries.map((e) => ({ ...e }));
        for (const e of daySlots[slot]) {
          if (e.t === "r" && byId.has(e.id)) {
            const r = byId.get(e.id);
            const info = getInfo(r, e.portions || s.people);
            const ev = evaluateLeftovers(info.usages, fridgePool, day);
            fridgePool = ev.nextPool;
            recentHistory.set(r.id, dayIndex);
            usedCount.set(r.id, (usedCount.get(r.id) || 0) + 1);
          }
        }
        continue;
      }

      if (!s.meals[slot]) {
        daySlots[slot] = [];
        continue;
      }

      const candidates = pools[slot] || [];
      if (!candidates.length) {
        daySlots[slot] = [];
        continue;
      }

      let best = null;
      for (const { recipe, suitability } of candidates) {
        const info = getInfo(recipe, s.people);
        const ev = evaluateLeftovers(info.usages, fridgePool, day);
        const sc = scoreCandidate({
          recipe,
          suitability,
          slot,
          dayIndex,
          activeSlots,
          settings: s,
          est: info.est,
          usesUp: ev.usesUp,
          recentHistory,
          usedCount,
          seed,
        });
        if (!best || sc > best.score) {
          best = { recipe, score: sc, ev };
        }
      }

      if (best) {
        fridgePool = best.ev.nextPool;
        const usesUp = best.ev.usesUp.map((u) => ({ food: u.food, label: u.label, fromDay: u.fromDay }));
        leftoversUsed += usesUp.length;
        const entry = { t: "r", id: best.recipe.id, portions: s.people };
        if (usesUp.length) entry.usesUp = usesUp;
        daySlots[slot] = [entry];
        recentHistory.set(best.recipe.id, dayIndex);
        usedCount.set(best.recipe.id, (usedCount.get(best.recipe.id) || 0) + 1);
      }
    }

    outDays[day] = daySlots;
  });

  return { days: outDays, leftoversUsed, notes };
}

/**
 * Ranked alternative recipes for Replace (next-best) and Swap (ranked picker list).
 */
export function rankedAlternatives({
  day,
  slot,
  excludeIds = [],
  existingSlotsByDay = {},
  recipes = [],
  settings = DEFAULT_PLANNER_SETTINGS,
  table,
  fixes = null,
  limit = 12,
} = {}) {
  const s = normalisePlannerSettings(settings);
  const index = table && table.byKey ? table : calories.buildIndex(table || { foods: [] });
  const activeSlots = MEAL_SLOTS.filter((sl) => s.meals[sl]);
  const dayIndex = Math.max(0, DAYS.indexOf(day));
  const byId = new Map((recipes || []).map((r) => [r.id, r]));
  const excluded = new Set(excludeIds || []);

  // Build fridge pool & history from earlier days in the week
  let fridgePool = new Map();
  const recentHistory = new Map();
  const usedCount = new Map();
  for (let i = 0; i < DAYS.length; i++) {
    const d = DAYS[i];
    const slots = existingSlotsByDay[d] || { breakfast: [], lunch: [], dinner: [] };
    for (const sl of MEAL_SLOTS) {
      if (d === day && sl === slot) continue;
      for (const e of slots[sl] || []) {
        if (e.t === "r" && byId.has(e.id)) {
          const r = byId.get(e.id);
          if (i < dayIndex || (i === dayIndex && MEAL_SLOTS.indexOf(sl) < MEAL_SLOTS.indexOf(slot))) {
            const info = recipeFoodUsages(r, e.portions || s.people, index, fixes);
            fridgePool = evaluateLeftovers(info.usages, fridgePool, d).nextPool;
          }
          if (i <= dayIndex) recentHistory.set(r.id, i);
          usedCount.set(r.id, (usedCount.get(r.id) || 0) + 1);
        }
      }
    }
  }

  const candidates = filterRecipesForPlanner(recipes, s, slot);
  const ranked = [];
  for (const { recipe, suitability } of candidates) {
    if (excluded.has(recipe.id)) continue;
    const info = recipeFoodUsages(recipe, s.people, index, fixes);
    const ev = evaluateLeftovers(info.usages, fridgePool, day);
    const score = scoreCandidate({
      recipe,
      suitability,
      slot,
      dayIndex,
      activeSlots,
      settings: s,
      est: info.est,
      usesUp: ev.usesUp,
      recentHistory,
      usedCount,
      seed: 0,
    });
    ranked.push({
      recipe,
      score,
      kcalPerServing: info.est.counted > 0 ? calories.roundKcal(info.est.perServing) : null,
      proteinPerServing: info.est.proteinCounted > 0 ? calories.roundProtein(info.est.proteinPerServing) : null,
      minutes: extractCookMinutes(recipe),
      usesUp: ev.usesUp.map((u) => ({ food: u.food, label: u.label, fromDay: u.fromDay })),
    });
  }
  ranked.sort((a, b) => b.score - a.score || String(a.recipe.title).localeCompare(String(b.recipe.title)));
  return ranked.slice(0, limit);
}

/** Count total leftover badges across a week's slots. */
export function countWeekLeftovers(slotsByDay) {
  let total = 0;
  for (const day of DAYS) {
    const slots = slotsByDay?.[day];
    if (!slots) continue;
    for (const s of MEAL_SLOTS) {
      for (const e of slots[s] || []) {
        if (Array.isArray(e?.usesUp)) total += e.usesUp.length;
      }
    }
  }
  return total;
}

/** Scale a recipe's ingredients to `portions` servings for the shopping list. */
export function scaleIngredientsForPortions(recipe, portions) {
  const base = Number(recipe?.servings) > 0 ? Number(recipe.servings) : 4;
  const target = Number(portions) > 0 ? Number(portions) : base;
  const ratio = target / base;
  return (recipe?.ingredients || []).map((ing) => {
    if (!ing || ing.quantity == null || ing.quantity === "" || !Number.isFinite(Number(ing.quantity)) || ratio === 1) {
      return { ...ing, sourceTitle: recipe.title };
    }
    const scaled = Math.round(Number(ing.quantity) * ratio * 100) / 100;
    return { ...ing, quantity: scaled, sourceTitle: recipe.title };
  });
}
