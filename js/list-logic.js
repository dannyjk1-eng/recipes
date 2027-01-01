import { normaliseUnit, isConvertible, convertQuantity, formatQuantity, roundQty, roundConverted, toBaseAmount, METRIC } from "./units.js";
import { DEFAULT_AISLES, guessAisle } from "./parse-recipe.js";
import { isWashing, washingShopName } from "./washing-up.js";
import { aliasKey, garlicBulbs, prepareListIngredients, shoppingAisle, shoppingName } from "./shop-name.js";

/** Scale a recipe's ingredients to a target number of servings. */
export function scaleIngredients(ingredients, fromServings, toServings) {
  const from = Number(fromServings) || 1;
  const to = Number(toServings) || from;
  const factor = to / from;
  return (ingredients || []).map((ing) => {
    // v43: a blank amount ("") is "no amount", not 0 (it showed as "0 Black pepper" in Cook mode).
    if (ing.quantity == null || (typeof ing.quantity === "string" && ing.quantity.trim() === "") || !Number.isFinite(Number(ing.quantity))) return { ...ing };
    return { ...ing, quantity: roundQty(Number(ing.quantity) * factor) };
  });
}

/**
 * Merge items with the same normalised name and compatible units.
 * Returns aisle-grouped rows with source recipe titles.
 *
 * v12: items added from a recipe since v12 (shop_v) merge on their streamlined
 * shopping name. Older items keep the old key, so existing lists look the same.
 */
export function mergeListItems(items, options = {}) {
  const system = options.system || METRIC;
  const aliases = options.aliases || {};
  const groups = new Map();
  for (const item of items || []) {
    if (!item || item.skipped) continue;
    const key = mergeKey(item, system, aliases);
    const existing = groups.get(key);
    const converted = convertForMerge(item, system);
    const origin = originText(item);
    if (!existing) {
      groups.set(key, {
        key,
        name: displayName(shownName(item, aliases)),
        quantity: converted.quantity,
        unit: converted.unit,
        aisle: item.aisle || guessAisle(item.name),
        ticked: Boolean(item.ticked),
        sources: item.sourceTitle ? [item.sourceTitle] : [],
        ids: item.id ? [item.id] : [],
        notes: item.notes || "",
        shopV: item.shop_v === 12,
        shopKey: item.shop_v === 12 ? (item.shop_key || aliasKey(item.name)) : "",
        origins: origin ? [origin] : [],
        garlicCloves: Boolean(item.garlic_cloves),
        manual: Boolean(item.manual),
        addedAt: item.manual ? String(item.added_at || "") : "",
        manualSort: item.manual ? Number(item.sort_order) || 0 : 0,
      });
    } else {
      existing.quantity = addQuantities(existing.quantity, existing.unit, converted.quantity, converted.unit);
      if (item.sourceTitle && !existing.sources.includes(item.sourceTitle)) {
        existing.sources.push(item.sourceTitle);
      }
      if (origin && !existing.origins.includes(origin)) existing.origins.push(origin);
      if (item.id) existing.ids.push(item.id);
      existing.ticked = existing.ticked && Boolean(item.ticked);
      if (item.shop_v === 12) existing.shopV = true;
      if (item.manual) {
        existing.manual = true;
        const at = String(item.added_at || "");
        if (at > (existing.addedAt || "")) existing.addedAt = at;
        existing.manualSort = Math.max(existing.manualSort || 0, Number(item.sort_order) || 0);
      }
    }
  }
  return Array.from(groups.values()).map((row) => {
    let quantity = row.quantity;
    let unit = row.unit;
    const name = row.name;
    // Garlic cloves roll up to bulbs once there are 3 or more.
    if (row.garlicCloves && (unitFamilyOf(unit) === "clove" || !unit) && quantity != null) {
      const bulbs = garlicBulbs(quantity);
      if (bulbs != null) {
        quantity = bulbs;
        unit = bulbs === 1 ? "bulb" : "bulbs";
      } else if (!unit || unit === "clove" || unit === "cloves") {
        unit = Number(quantity) === 1 ? "clove" : "cloves";
      }
    }
    // Merge happens in metric; convert the total for display only.
    if (quantity != null && ["g", "ml", "cm"].includes(unit)) quantity = roundConverted(Number(quantity), unit);
    const shown = convertQuantity(quantity, unit, system, name);
    let display = formatQuantity(shown.quantity, shown.unit, { approx: shown.approx });
    if (unit === "bulb" || unit === "bulbs") display = `${quantity} ${unit}`;
    return {
      ...row,
      quantity,
      unit,
      name,
      display,
      sourceText: row.sources.join(", "),
      originText: row.origins.join("; "),
    };
  });
}

/** The name shown for a stored list item. A saved alias wins for v12 items. */
function shownName(item, aliases) {
  if (item.shop_v === 12 && !item.renamed) {
    const alias = aliases[item.shop_key || aliasKey(item.name)];
    if (alias) return alias;
  }
  return item.name;
}

/** Small print under a v12 item: "For: Instant Pot Roast Pork – onion cut into quarters". */
function originText(item) {
  if (item.shop_v !== 12) return "";
  const original = String(item.original_name || "").trim();
  const source = String(item.sourceTitle || "").trim();
  if (!original && !source) return "";
  const wording = original ? original.charAt(0).toLowerCase() + original.slice(1) : "";
  if (source && wording) return `For: ${source} – ${wording}`;
  if (source) return `For: ${source}`;
  return `Recipe says: ${wording}`;
}

export function groupByAisle(mergedItems, aisleOrder = DEFAULT_AISLES) {
  const order = aisleOrder && aisleOrder.length ? aisleOrder : DEFAULT_AISLES;
  const buckets = new Map(order.map((a) => [a, []]));
  const ticked = [];
  // v31: unticked items typed into the Add box go in an "Added" section at the very top, newest first.
  const added = mergedItems
    .filter((item) => item.manual && !item.ticked)
    .sort((a, b) => String(b.addedAt || "").localeCompare(String(a.addedAt || "")) || (b.manualSort || 0) - (a.manualSort || 0));
  for (const item of mergedItems) {
    if (item.ticked) {
      ticked.push(item);
      continue;
    }
    if (item.manual) continue;
    const aisle = order.includes(item.aisle) ? item.aisle : "other";
    if (!buckets.has(aisle)) buckets.set(aisle, []);
    buckets.get(aisle).push(item);
  }
  const sections = [];
  if (added.length) sections.push({ aisle: "Added", items: added, manual: true });
  for (const aisle of [...order, ...[...buckets.keys()].filter((a) => !order.includes(a))]) {
    const items = buckets.get(aisle) || [];
    if (items.length) sections.push({ aisle, items });
  }
  if (ticked.length) sections.push({ aisle: "ticked off", items: ticked, ticked: true });
  return sections;
}

export function mergeKey(item, system = METRIC, aliases = {}) {
  const name = item.shop_v === 12
    ? (item.renamed ? aliasKey(item.name) : aliasKey(aliases[item.shop_key] || "") || item.shop_key || aliasKey(item.name))
    : normaliseName(item.name);
  const converted = convertForMerge(item, system);
  const unitFamily = unitFamilyOf(converted.unit, converted.approx);
  return name + "|" + unitFamily + (item.washing ? "|washing" : "");
}

export function normaliseName(name) {
  return String(name || "")
    .toLowerCase()
    .replace(/\b(fresh|large|small|medium|lean|heaped|level|dried|ground|optional)\b/g, "")
    .replace(/minced beef|beef mince/g, "beef mince")
    .replace(/[^a-z0-9+& ]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function displayName(name) {
  const n = String(name || "").trim();
  if (!n) return "Item";
  return n.charAt(0).toUpperCase() + n.slice(1);
}

function convertForMerge(item, system = METRIC) {
  const unit = normaliseUnit(item.unit || "");
  if (unit === "cup") {
    // Imperial keeps cups as cups, so they do not merge with grams or ml.
    if (system !== METRIC) {
      return { quantity: item.quantity == null ? null : Number(item.quantity), unit: "cup" };
    }
    const conv = convertQuantity(item.quantity, "cup", METRIC, item.name);
    // Unknown solids stay in the cup family so they are not mixed with liquids.
    if (conv.approx) return { quantity: item.quantity == null ? null : Number(item.quantity), unit: "cup", approx: true };
    // v31: cups converted to metric join the base g / ml totals exactly.
    const base = toBaseAmount(conv.quantity, conv.unit);
    return base || conv;
  }
  if (item.quantity == null || !isConvertible(unit)) {
    return { quantity: item.quantity == null ? null : Number(item.quantity), unit };
  }
  // v31: merge in exact base units (g, ml, cm); the display unit is chosen once at the end.
  const base = toBaseAmount(item.quantity, unit);
  if (base) return base;
  return convertQuantity(item.quantity, unit, METRIC, item.name);
}

function unitFamilyOf(unit, approx) {
  const u = normaliseUnit(unit);
  if (approx && u === "cup") return "cup";
  if (["g", "kg", "oz", "lb"].includes(u)) return "weight";
  if (["ml", "l", "fl oz", "pint"].includes(u)) return "volume";
  if (["cm", "mm", "inch"].includes(u)) return "length";
  if (u === "clove" || u === "cloves") return "clove";
  return u || "count";
}

function addQuantities(aQty, aUnit, bQty, bUnit) {
  if (aQty == null) return bQty;
  if (bQty == null) return aQty;
  if (!aUnit && !bUnit) return roundQty(Number(aQty) + Number(bQty));
  if (normaliseUnit(aUnit) === normaliseUnit(bUnit) || unitFamilyOf(aUnit) === unitFamilyOf(bUnit)) {
    return roundQty(Number(aQty) + Number(bQty));
  }
  return aQty;
}

export { DEFAULT_AISLES };

/**
 * Ingredients to add to the shopping list from a recipe, plus any opted-in
 * linked base recipes (stocks, sauces, spice mixes). Base ingredients are
 * added at their written quantities, unscaled.
 */
export function listIngredientsFromRecipe(recipe, options = {}) {
  const servings = options.servings || recipe.servings || 4;
  const indexes = options.includeIngredientIndexes;
  const recipes = options.recipes || [];
  const includeBaseIds = options.includeBaseIds || [];
  const scaled = scaleIngredients(recipe.ingredients, recipe.servings, recipe.kind === "washing" ? recipe.servings : servings)
    .map((ing, i) => ({ ing, i }))
    .filter(({ i }) => indexes == null || indexes.includes(i))
    .map(({ ing }) => ({ ...ing, sourceTitle: recipe.title, ...(isWashing(recipe) ? { washing: true } : {}) }));
  const extras = [];
  for (const id of includeBaseIds) {
    const base = recipes.find((r) => r.id === id);
    if (!base) continue;
    const batch = scaleIngredients(base.ingredients, base.servings || 1, base.servings || 1)
      .map((ing) => ({ ...ing, sourceTitle: base.title, ...(isWashing(base) ? { washing: true } : {}) }));
    extras.push(...batch);
  }
  return scaled.concat(extras);
}

/* ---- v40: remembered aisles (per supermarket) ---------------------------- */

export const REMEMBERED_AISLES_META = "remembered_aisles_v40";

/** Key for a remembered aisle: the name shown on the list, tidied. */
export function rememberedAisleKey(name) {
  return aliasKey(name);
}

/** Clean stored shape: { [shop]: { [nameKey]: aisle } }. */
export function normaliseRememberedAisles(raw) {
  const out = {};
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return out;
  for (const [shop, map] of Object.entries(raw)) {
    if (!map || typeof map !== "object" || Array.isArray(map)) continue;
    const clean = {};
    for (const [key, aisle] of Object.entries(map)) {
      const k = rememberedAisleKey(key);
      const a = String(aisle || "").trim();
      if (k && a) clean[k] = a;
    }
    if (Object.keys(clean).length) out[String(shop)] = clean;
  }
  return out;
}

/** Remembered aisle for any of the given names in this shop, or "" if none. */
export function rememberedAisleFor(map, shop, names) {
  const shopMap = (map && map[shop]) || {};
  for (const n of names || []) {
    const k = rememberedAisleKey(n);
    if (k && shopMap[k]) return shopMap[k];
  }
  return "";
}

/** Return a new map with the aisle remembered for each name in this shop. */
export function withRememberedAisle(map, shop, names, aisle) {
  const next = normaliseRememberedAisles(map);
  const a = String(aisle || "").trim();
  if (!shop || !a) return next;
  const shopMap = { ...(next[shop] || {}) };
  for (const n of names || []) {
    const k = rememberedAisleKey(n);
    if (k) shopMap[k] = a;
  }
  next[shop] = shopMap;
  return next;
}

/**
 * Ids of a merged row that should move to `aisle`.
 * A manual ("Added") row dropped on an aisle always moves out of Added.
 */
export function idsToMove(row, aisle) {
  if (!row) return [];
  const same = String(row.aisle || "").toLowerCase() === String(aisle || "").toLowerCase();
  if (same && !row.manual) return [];
  return (row.ids || []).slice();
}
