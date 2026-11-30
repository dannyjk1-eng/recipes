import { normaliseUnit, isConvertible, convertQuantity, formatQuantity, roundQty, METRIC } from "./units.js";
import { DEFAULT_AISLES, guessAisle } from "./parse-recipe.js";

/** Scale a recipe's ingredients to a target number of servings. */
export function scaleIngredients(ingredients, fromServings, toServings) {
  const from = Number(fromServings) || 1;
  const to = Number(toServings) || from;
  const factor = to / from;
  return (ingredients || []).map((ing) => {
    if (ing.quantity == null || !Number.isFinite(Number(ing.quantity))) return { ...ing };
    return { ...ing, quantity: roundQty(Number(ing.quantity) * factor) };
  });
}

/**
 * Merge items with the same normalised name and compatible units.
 * Returns aisle-grouped rows with source recipe titles.
 */
export function mergeListItems(items, options = {}) {
  const system = options.system || METRIC;
  const groups = new Map();
  for (const item of items || []) {
    if (!item || item.skipped) continue;
    const key = mergeKey(item, system);
    const existing = groups.get(key);
    const converted = convertForMerge(item, system);
    if (!existing) {
      groups.set(key, {
        key,
        name: displayName(item.name),
        quantity: converted.quantity,
        unit: converted.unit,
        aisle: item.aisle || guessAisle(item.name),
        ticked: Boolean(item.ticked),
        sources: item.sourceTitle ? [item.sourceTitle] : [],
        ids: item.id ? [item.id] : [],
        notes: item.notes || "",
      });
    } else {
      existing.quantity = addQuantities(existing.quantity, existing.unit, converted.quantity, converted.unit);
      if (item.sourceTitle && !existing.sources.includes(item.sourceTitle)) {
        existing.sources.push(item.sourceTitle);
      }
      if (item.id) existing.ids.push(item.id);
      existing.ticked = existing.ticked && Boolean(item.ticked);
    }
  }
  return Array.from(groups.values()).map((row) => {
    // Merge happens in metric; convert the total for display only.
    const shown = convertQuantity(row.quantity, row.unit, system, row.name);
    return {
      ...row,
      display: formatQuantity(shown.quantity, shown.unit, { approx: shown.approx }),
      sourceText: row.sources.join(", "),
    };
  });
}

export function groupByAisle(mergedItems, aisleOrder = DEFAULT_AISLES) {
  const order = aisleOrder && aisleOrder.length ? aisleOrder : DEFAULT_AISLES;
  const buckets = new Map(order.map((a) => [a, []]));
  const ticked = [];
  for (const item of mergedItems) {
    if (item.ticked) {
      ticked.push(item);
      continue;
    }
    const aisle = order.includes(item.aisle) ? item.aisle : "other";
    if (!buckets.has(aisle)) buckets.set(aisle, []);
    buckets.get(aisle).push(item);
  }
  const sections = [];
  for (const aisle of [...order, ...[...buckets.keys()].filter((a) => !order.includes(a))]) {
    const items = buckets.get(aisle) || [];
    if (items.length) sections.push({ aisle, items });
  }
  if (ticked.length) sections.push({ aisle: "ticked off", items: ticked, ticked: true });
  return sections;
}

export function mergeKey(item, system = METRIC) {
  const name = normaliseName(item.name);
  const converted = convertForMerge(item, system);
  const unitFamily = unitFamilyOf(converted.unit, converted.approx);
  return name + "|" + unitFamily;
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
    return conv;
  }
  if (item.quantity == null || !isConvertible(unit)) {
    return { quantity: item.quantity == null ? null : Number(item.quantity), unit };
  }
  return convertQuantity(item.quantity, unit, METRIC, item.name);
}

function unitFamilyOf(unit, approx) {
  const u = normaliseUnit(unit);
  if (approx && u === "cup") return "cup";
  if (["g", "kg", "oz", "lb"].includes(u)) return "weight";
  if (["ml", "l", "fl oz", "pint"].includes(u)) return "volume";
  if (["cm", "mm", "inch"].includes(u)) return "length";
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
  const scaled = scaleIngredients(recipe.ingredients, recipe.servings, servings)
    .map((ing, i) => ({ ing, i }))
    .filter(({ i }) => indexes == null || indexes.includes(i))
    .map(({ ing }) => ({ ...ing, sourceTitle: recipe.title }));
  const extras = [];
  for (const id of includeBaseIds) {
    const base = recipes.find((r) => r.id === id);
    if (!base) continue;
    const batch = scaleIngredients(base.ingredients, base.servings || 1, base.servings || 1)
      .map((ing) => ({ ...ing, sourceTitle: base.title }));
    extras.push(...batch);
  }
  return scaled.concat(extras);
}
