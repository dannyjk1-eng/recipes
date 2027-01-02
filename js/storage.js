/**
 * Local IndexedDB store, shaped to match the Supabase tables.
 * Sync can be plugged in later without changing callers.
 */

import { autoGroupTags, needsAutoTags } from "./recipe-groups.js";
import { isWashing, washingSubtype, washingLabel, WASHING_RECIPES, withHouseholdAisle } from "./washing-up.js";
import * as savedItems from "./saved-items.js";
import * as freezer from "./freezer.js";
import { readDaySlots, writeDaySlots, slotHasEntries, cleanMealText, MEAL_SLOTS } from "./plan-week.js";
import { defaultAisleList, isOtherAisle, normaliseAisleList, normaliseAisleName, OTHER_AISLE } from "./aisles.js";
import { REMEMBERED_AISLES_META, normaliseRememberedAisles, rememberedAisleFor, withRememberedAisle } from "./list-logic.js";
import { aliasKey } from "./shop-name.js";

const DB_NAME = "djk-recipes";
const DB_VERSION = 4; // v17 adds weekly_picks and swipe_results; v42 adds meal_photos. Existing stores are only created when missing.

const STORES = [
  "profiles",
  "recipes",
  "recipe_ingredients",
  "tags",
  "recipe_tags",
  "shopping_lists",
  "shopping_list_items",
  "pantry_items",
  "meal_plans",
  "recipe_shares",
  "aisle_orders",
  "price_book",
  "receipt_aliases",
  "scan_log",
  "pending_shares",
  "meta",
  "weekly_picks",
  "swipe_results",
  "meal_photos", // v42: meal photos (Blobs), kept out of normal backups
];

let dbPromise = null;

export function openDb() {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      for (const name of STORES) {
        if (!db.objectStoreNames.contains(name)) {
          const store = db.createObjectStore(name, { keyPath: "id" });
          if (name !== "meta" && name !== "profiles") {
            try { store.createIndex("updated_at", "updated_at"); } catch { /* ignore */ }
          }
        }
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  return dbPromise;
}

function txDone(tx) {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error || new Error("aborted"));
  });
}

async function withStore(name, mode, fn) {
  const db = await openDb();
  const tx = db.transaction(name, mode);
  const result = fn(tx.objectStore(name));
  await txDone(tx);
  return result;
}

function req(r) {
  return new Promise((resolve, reject) => {
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  });
}

export function nowIso() {
  return new Date().toISOString();
}

export function newId() {
  if (globalThis.crypto?.randomUUID) return crypto.randomUUID();
  return "id-" + Math.random().toString(36).slice(2) + Date.now().toString(36);
}

/**
 * Normalise recipe comments. Migrates a leftover string `notes` field into
 * a single comment so older backups still load.
 */
export function normaliseComments(raw, fallbackCreatedAt) {
  if (Array.isArray(raw)) {
    return raw.map((c) => ({
      id: c.id || newId(),
      text: String(c.text || "").trim(),
      author: String(c.author || "").trim(),
      createdAt: c.createdAt || c.created_at || fallbackCreatedAt || nowIso(),
      updatedAt: c.updatedAt || c.updated_at || null,
    })).filter((c) => c.text);
  }
  if (typeof raw === "string" && raw.trim()) {
    return [{
      id: newId(),
      text: raw.trim(),
      author: "",
      createdAt: fallbackCreatedAt || nowIso(),
      updatedAt: null,
    }];
  }
  return [];
}

export function formatCommentDate(iso) {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  return new Intl.DateTimeFormat("en-GB", {
    timeZone: "Europe/London",
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).format(d);
}



export const BASE_SUBTYPES = [
  { value: "stock", label: "Stock", plural: "Stocks" },
  { value: "sauce", label: "Sauce", plural: "Sauces" },
  { value: "spice-mix", label: "Spice mix", plural: "Spice mixes" },
];

export const BABY_STAGES = [
  { id: "around-6-months", label: "Around 6 months" },
  { id: "7-to-9-months", label: "7 to 9 months" },
  { id: "10-to-12-months", label: "10 to 12 months" },
  { id: "over-12-months", label: "12 months and over" },
];

export const WEANING_RECIPES_URL = "./data/weaning-recipes.json";

export function normaliseRecipeKind(recipe = {}) {
  const kind = recipe.kind === "base" || recipe.kind === "baby" || recipe.kind === "onthego" || recipe.kind === "hellofresh" || recipe.kind === "washing" ? recipe.kind : "meal";
  const allowed = new Set(BASE_SUBTYPES.map((s) => s.value));
  const subtype = kind === "washing" ? washingSubtype(recipe.subtype) : kind === "base" && allowed.has(recipe.subtype) ? recipe.subtype : (kind === "base" ? "sauce" : "");
  const componentIds = Array.isArray(recipe.componentIds)
    ? recipe.componentIds.filter(Boolean)
    : (Array.isArray(recipe.component_ids) ? recipe.component_ids.filter(Boolean) : []);
  const stageAllowed = new Set(BABY_STAGES.map((s) => s.id));
  const stageId = stageAllowed.has(recipe.stageId) ? recipe.stageId : (stageAllowed.has(recipe.stage_id) ? recipe.stage_id : "");
  const ageLabel = String(recipe.ageLabel || recipe.age_label || "").trim();
  return {
    kind,
    subtype,
    yieldText: String(recipe.yieldText || recipe.yield_text || "").trim(),
    storageNote: String(recipe.storageNote || recipe.storage_note || "").trim(),
    componentIds,
    stageId,
    ageLabel,
    checkedDate: String(recipe.checkedDate || recipe.checked_date || "").trim(),
    potSize: String(recipe.potSize || recipe.pot_size || "").trim(),
    pressureRelease: String(recipe.pressureRelease || recipe.pressure_release || "").trim(),
    kitNeeded: String(recipe.kitNeeded || recipe.kit_needed || "").trim(),
    cookTime: String(recipe.cookTime || recipe.cook_time || "").trim(),
  };
}

export const HELLO_FRESH_TAG = "hello fresh";
export const MAX_IMAGE_DATA_URL = 140 * 1024;

/** Only keep small embedded photos (the card thumbnail). Never a full-size photo or a remote URL. */
export function cleanRecipeImage(image) {
  const s = typeof image === "string" ? image : "";
  if (!/^data:image\/(jpeg|jpg|png|webp);base64,/.test(s)) return "";
  return s.length <= MAX_IMAGE_DATA_URL ? s : "";
}

export const DEFAULT_POT_SIZE = "2.8 L";
export const ON_THE_GO_TAGS = ["Instant Pot / pressure cooker", "one pot"];

export function potSizeLabel(recipe) {
  const info = normaliseRecipeKind(recipe);
  return info.potSize || (info.kind === "onthego" ? DEFAULT_POT_SIZE : "");
}

export function fitsDefaultPot(recipe) {
  const pot = potSizeLabel(recipe).toLowerCase().replace(/\s+/g, "");
  return pot === "2.8l" || pot === "2.8litre" || pot === "2.8litres";
}

export function kindLabel(recipe) {
  const { kind, subtype } = normaliseRecipeKind(recipe);
  if (kind === "base") return (BASE_SUBTYPES.find((s) => s.value === subtype) || { label: "Sauce" }).label;
  if (kind === "baby") return "Weaning recipe";
  if (kind === "onthego") return "Instant Pot On the Go";
  if (kind === "hellofresh") return "Hello Fresh";
  if (kind === "washing") return "Washing Up · " + washingLabel({ subtype });
  return "Meal";
}

export function babyStageLabel(stageId, fallback = "") {
  return (BABY_STAGES.find((s) => s.id === stageId) || {}).label || fallback || "";
}

export function linkedBases(recipe, recipes = []) {
  const { componentIds } = normaliseRecipeKind(recipe);
  return componentIds.map((id) => recipes.find((r) => r.id === id)).filter(Boolean);
}

/** Persist kind=meal on older recipes that have no kind yet. */
export async function migrateRecipeKinds() {
  const recipes = await getAll("recipes");
  let n = 0;
  for (const r of recipes) {
    if (r.kind === "meal" || r.kind === "base" || r.kind === "baby" || r.kind === "onthego" || r.kind === "hellofresh" || r.kind === "washing") continue;
    const extra = normaliseRecipeKind({ ...r, kind: "meal" });
    await put("recipes", { ...r, kind: "meal", subtype: extra.subtype, yieldText: extra.yieldText, storageNote: extra.storageNote, componentIds: extra.componentIds });
    n += 1;
  }
  return n;
}

export async function getAll(store) {
  return withStore(store, "readonly", (s) => req(s.getAll()));
}

export async function getById(store, id) {
  if (!id) return null;
  return withStore(store, "readonly", (s) => req(s.get(id)));
}

export async function put(store, value) {
  const row = { ...value, updated_at: value.updated_at || nowIso() };
  if (!row.id) row.id = newId();
  await withStore(store, "readwrite", (s) => s.put(row));
  return row;
}

export async function remove(store, id) {
  await withStore(store, "readwrite", (s) => s.delete(id));
}

export async function clearStore(store) {
  await withStore(store, "readwrite", (s) => s.clear());
}

export async function getSettings() {
  const row = await getById("profiles", "local");
  return row || {
    id: "local",
    units: "metric",
    preferred_shop: "tesco",
    receipt_reminder: true,
    display_name: "",
  };
}

export async function saveSettings(patch) {
  const current = await getSettings();
  return put("profiles", { ...current, ...patch, id: "local" });
}

export async function listRecipes() {
  const recipes = await getAll("recipes");
  const ingredients = await getAll("recipe_ingredients");
  const tags = await getAll("tags");
  const links = await getAll("recipe_tags");
  const tagById = Object.fromEntries(tags.map((t) => [t.id, t.name]));
  return recipes
    .map((r) => hydrateRecipe(r, ingredients, links, tagById))
    .sort((a, b) => (b.updated_at || "").localeCompare(a.updated_at || ""));
}

export async function getRecipe(id) {
  const all = await listRecipes();
  return all.find((r) => r.id === id) || null;
}

function hydrateRecipe(r, ingredients, links, tagById) {
  return {
    ...r,
    ingredients: ingredients
      .filter((i) => i.recipe_id === r.id)
      .sort((a, b) => (a.position ?? 0) - (b.position ?? 0)),
    tags: links.filter((l) => l.recipe_id === r.id).map((l) => tagById[l.tag_id]).filter(Boolean),
    comments: normaliseComments(
      r.comments != null ? r.comments : r.notes,
      r.created_at,
    ),
    ...normaliseRecipeKind(r),
    image: cleanRecipeImage(r.image),
  };
}

export async function saveRecipe(recipe) {
  const id = recipe.id || newId();
  const timestamp = nowIso();
  const existingIngs = (await getAll("recipe_ingredients")).filter((i) => i.recipe_id === id);
  const existingLinks = (await getAll("recipe_tags")).filter((l) => l.recipe_id === id);
  for (const ing of existingIngs) await remove("recipe_ingredients", ing.id);
  for (const link of existingLinks) await remove("recipe_tags", link.id);

  const kindInfo = normaliseRecipeKind(recipe);
  await put("recipes", {
    id,
    title: recipe.title,
    servings: kindInfo.kind === "base" || kindInfo.kind === "onthego" || kindInfo.kind === "washing" ? (recipe.servings || 1) : (recipe.servings || 4),
    method: recipe.method || "",
    source: recipe.source || "typed",
    source_url: recipe.sourceUrl || recipe.source_url || "",
    notes: "",
    comments: normaliseComments(
      recipe.comments != null ? recipe.comments : recipe.notes,
      recipe.created_at,
    ),
    description: recipe.description || "",
    kind: kindInfo.kind,
    subtype: kindInfo.subtype,
    yieldText: kindInfo.yieldText,
    storageNote: kindInfo.storageNote,
    componentIds: kindInfo.componentIds,
    stageId: kindInfo.stageId,
    ageLabel: kindInfo.ageLabel,
    checkedDate: kindInfo.checkedDate,
    potSize: kindInfo.potSize || (kindInfo.kind === "onthego" ? DEFAULT_POT_SIZE : ""),
    pressureRelease: kindInfo.pressureRelease,
    kitNeeded: kindInfo.kitNeeded,
    cookTime: kindInfo.cookTime,
    image: cleanRecipeImage(recipe.image),
    // v24: group tags. New recipes are tagged on arrival; hand-edited tags are kept as they are.
    ...groupFieldsForSave(recipe, await getById("recipes", id)),
    created_at: recipe.created_at || timestamp,
    updated_at: timestamp,
  });

  const ingredients = recipe.ingredients || [];
  for (let i = 0; i < ingredients.length; i += 1) {
    const ing = ingredients[i];
    await put("recipe_ingredients", {
      id: ing.id || newId(),
      recipe_id: id,
      name: ing.name,
      quantity: ing.quantity,
      unit: ing.unit || "",
      aisle: kindInfo.kind === "washing" ? "household" : (ing.aisle || "other"),
      optional: Boolean(ing.optional),
      original_text: ing.originalText || ing.original_text || "",
      note: ing.note || "",
      position: ing.position != null ? ing.position : i,
    });
  }

  const tagNames = [...(recipe.tags || [])];
  if (kindInfo.kind === "hellofresh" && !tagNames.some((t) => String(t).toLowerCase() === HELLO_FRESH_TAG)) tagNames.push(HELLO_FRESH_TAG);
  for (const tagName of tagNames) {
    const tag = await ensureTag(tagName);
    await put("recipe_tags", { id: newId(), recipe_id: id, tag_id: tag.id });
  }
  return getRecipe(id);
}

export async function deleteRecipe(id) {
  const ings = (await getAll("recipe_ingredients")).filter((i) => i.recipe_id === id);
  const links = (await getAll("recipe_tags")).filter((l) => l.recipe_id === id);
  const shares = (await getAll("recipe_shares")).filter((s) => s.recipe_id === id);
  // v30: a deleted recipe is taken off every day; other recipes on that day stay.
  const meals = (await getAll("meal_plans")).filter((m) => dayRecipeIds(m).includes(id));
  for (const row of [...ings, ...links, ...shares]) {
    const store = row.recipe_id && row.name !== undefined ? "recipe_ingredients"
      : row.tag_id ? "recipe_tags"
      : row.token ? "recipe_shares"
      : "meal_plans";
    await remove(store, row.id);
  }
  for (const m of meals) {
    const rest = dayRecipeIds(m).filter((x) => x !== id);
    if (!rest.length && !m.location) await remove("meal_plans", m.id);
    else await put("meal_plans", withDayRecipes(m, rest));
  }
  // Remove leftover ingredients/links more carefully
  for (const ing of ings) await remove("recipe_ingredients", ing.id);
  for (const link of links) await remove("recipe_tags", link.id);
  for (const share of shares) await remove("recipe_shares", share.id);
  await remove("recipes", id);
  // v42: a deleted recipe loses its meal photos.
  try { await deleteMealPhotosForRecipe(id); } catch { /* photos store missing on very old databases */ }
}

export async function listTags() {
  return getAll("tags");
}

export async function ensureTag(name) {
  const clean = String(name || "").trim();
  const all = await getAll("tags");
  const found = all.find((t) => t.name.toLowerCase() === clean.toLowerCase());
  if (found) return found;
  return put("tags", { id: newId(), name: clean, user_id: "local" });
}

export const DEFAULT_TAGS = [
  "batch cooking",
  "Instant Pot / pressure cooker",
  "slow cooker",
  "one pot",
  "soups",
  "roasts",
  "baby friendly",
];

export async function ensureDefaultTags() {
  for (const name of DEFAULT_TAGS) await ensureTag(name);
}

export async function getActiveList() {
  const lists = await getAll("shopping_lists");
  let list = lists.find((l) => !l.is_weekly_template && l.name === "current");
  if (!list) {
    list = await put("shopping_lists", {
      id: newId(),
      name: "current",
      is_weekly_template: false,
      created_at: nowIso(),
    });
  }
  const items = (await getAll("shopping_list_items"))
    .filter((i) => i.list_id === list.id)
    .sort((a, b) => (a.sort_order || 0) - (b.sort_order || 0));
  return { ...list, items };
}

export async function saveListItem(item) {
  return put("shopping_list_items", item);
}

export async function deleteListItem(id) {
  return remove("shopping_list_items", id);
}

/* ---- v12: shopping-name aliases (IndexedDB meta) ---------------------- */

const ALIAS_META = "shop_name_aliases";

/** Saved shopping-name aliases: { [normalised shopping key]: "Name you prefer" }. */
export async function getShopAliases() {
  const value = await getMeta(ALIAS_META, {});
  return value && typeof value === "object" && !Array.isArray(value) ? value : {};
}

export async function setShopAlias(key, name) {
  const k = String(key || "").trim().toLowerCase();
  const n = String(name || "").trim();
  if (!k || !n) return getShopAliases();
  const aliases = { ...(await getShopAliases()) };
  aliases[k] = n;
  await setMeta(ALIAS_META, aliases);
  return aliases;
}

export async function deleteShopAlias(key) {
  const aliases = { ...(await getShopAliases()) };
  delete aliases[String(key || "").trim().toLowerCase()];
  await setMeta(ALIAS_META, aliases);
  return aliases;
}

export async function addItemsToList(items, sourceTitle, options = {}) {
  const list = await getActiveList();
  const start = list.items.length;
  const added = [];
  // v40: aisles the user chose by dragging or in the edit panel, remembered per supermarket.
  const remembered = await getRememberedAisles();
  const shop = (await getSettings())?.preferred_shop || "tesco";
  const aliases = await getShopAliases();
  for (let i = 0; i < items.length; i += 1) {
    const item = items[i];
    const names = [item.name];
    if (item.shop_key) names.push(item.shop_key, aliases[item.shop_key]);
    names.push(aliases[aliasKey(item.name)]);
    const householdAisle = item.washing ? await ensureHouseholdAisle(shop) : "";
    const rememberedAisle = item.washing ? "" : rememberedAisleFor(remembered, shop, names.filter(Boolean));
    const row = await put("shopping_list_items", {
      id: newId(),
      list_id: list.id,
      name: item.name,
      quantity: item.quantity,
      unit: item.unit || "",
      aisle: householdAisle || rememberedAisle || item.aisle || "other",
      ...(item.washing ? { washing: true } : {}),
      ticked: false,
      source_recipe: sourceTitle || item.sourceTitle || "",
      sort_order: start + i,
      notes: item.notes || "",
      // v31: items typed into the Shopping list Add box sit at the top, newest first.
      // v40: a remembered aisle puts the item straight into that aisle instead.
      ...(options.manual && !rememberedAisle ? { manual: true, added_at: new Date(Date.now() + i).toISOString() } : {}),
      // v12 shopping-name fields, only present on items added from a recipe since v12.
      ...(item.shop_v === 12 ? {
        shop_v: 12,
        shop_key: item.shop_key || "",
        original_name: item.original_name || "",
        ...(item.garlic_cloves ? { garlic_cloves: true } : {}),
      } : {}),
    });
    added.push(row);
  }
  // v33: remember everything added to the shopping list in Saved items.
  try { await rememberSavedItems(added); } catch { /* Saved items must never block adding to the list */ }
  return added;
}

/* ---- v33: Saved items (stored in meta so backups include them) ---------- */

async function readSaved() {
  return savedItems.normaliseSaved(await getMeta(savedItems.SAVED_ITEMS_META, null));
}

async function writeSaved(saved) {
  await setMeta(savedItems.SAVED_ITEMS_META, saved);
  return saved;
}

async function savedOptions() {
  const settings = await getSettings();
  return { aliases: await getShopAliases(), skipWater: settings?.skip_water_ice !== false };
}

/** Remember list items / names in Saved items (automatic: removed items stay removed). */
export async function rememberSavedItems(raws) {
  const saved = await readSaved();
  if (!saved.seeded) return saved; // first open seeds from recipes, list and weekly template
  const candidates = savedItems.tidySavedCandidates(raws, await savedOptions());
  const { saved: next, added } = savedItems.addCandidates(saved, candidates);
  return added ? writeSaved(next) : saved;
}

/**
 * v39: additive, idempotent migration — every item in the old weekly template becomes a starred
 * regular in Saved items. The weekly template itself is left untouched in IndexedDB.
 */
export async function migrateWeeklyTemplateToRegulars() {
  let saved = await readSaved();
  if (saved.weeklyMigrated) return saved;
  const lists = await getAll("shopping_lists");
  const weekly = lists.find((l) => l.is_weekly_template);
  if (weekly) {
    const items = (await getAll("shopping_list_items")).filter((i) => i.list_id === weekly.id);
    if (items.length) {
      const raws = items.map((i) => ({ name: i.name, aisle: i.aisle }));
      const candidates = savedItems.tidySavedCandidates(raws, await savedOptions());
      saved = savedItems.addCandidates(saved, candidates, { regular: true }).saved;
    }
  }
  saved.weeklyMigrated = true;
  return writeSaved(saved);
}

/** Load Saved items, seeding once from saved recipes, the current list and the weekly template. */
export async function getSavedItems() {
  let saved = await readSaved();
  if (!saved.seeded) {
    const raws = [];
    for (const r of await listRecipes()) for (const ing of r.ingredients || []) raws.push(isWashing(r) ? { name: ing.name, aisle: "household", washing: true } : { name: ing.name, aisle: ing.aisle });
    for (const item of await getAll("shopping_list_items")) raws.push({ name: item.name, aisle: item.aisle });
    const candidates = savedItems.tidySavedCandidates(raws, await savedOptions());
    saved = savedItems.addCandidates(saved, candidates).saved;
    saved.seeded = true;
    saved = await writeSaved(saved);
  }
  if (!saved.weeklyMigrated) saved = await migrateWeeklyTemplateToRegulars();
  return saved;
}

/** Manually save a new item to Saved items (brings back a removed item). */
export async function saveSavedItem(name) {
  const saved = await getSavedItems();
  const candidates = savedItems.tidySavedCandidates([{ name }], await savedOptions());
  if (!candidates.length) return { saved, added: 0, item: null };
  const { saved: next, added } = savedItems.addCandidates(saved, candidates, { manual: true });
  await writeSaved(next);
  return { saved: next, added, item: candidates[0] };
}

export async function removeSavedItem(key) {
  const saved = await getSavedItems();
  return writeSaved(savedItems.removeSaved(saved, key));
}

export async function toggleSavedRegular(key) {
  const saved = await getSavedItems();
  return writeSaved(savedItems.toggleRegular(saved, key));
}

export async function setSavedRegular(key, value) {
  const saved = await getSavedItems();
  return writeSaved(savedItems.setRegular(saved, key, value));
}

/** v39: Add chosen regular items directly into their supermarket aisles (not under Added). */
export async function addRegularsToList(keys) {
  const saved = await getSavedItems();
  const want = new Set((keys || []).map((k) => String(k)));
  const chosen = savedItems.sortSaved(saved.items.filter((i) => want.has(i.key)));
  if (!chosen.length) return [];
  const rows = chosen.map((i) => ({ name: i.name, quantity: null, unit: "", aisle: i.aisle || "other", ...(i.washing ? { washing: true } : {}) }));
  return addItemsToList(rows, "", { manual: false });
}

/** Add chosen Saved items to the current shopping list at the top under Added. */
export async function addSavedItemsToList(keys) {
  const saved = await getSavedItems();
  const want = new Set((keys || []).map((k) => String(k)));
  const chosen = savedItems.sortSaved(saved.items.filter((i) => want.has(i.key)));
  if (!chosen.length) return [];
  const rows = chosen.map((i) => ({ name: i.name, quantity: null, unit: "", aisle: i.aisle || "other", ...(i.washing ? { washing: true } : {}) }));
  // Newest first under Added: add in reverse so the first chosen ends up on top.
  return addItemsToList(rows.reverse(), "", { manual: true });
}

export async function clearTickedItems() {
  const list = await getActiveList();
  const removed = list.items.filter((i) => i.ticked);
  for (const item of removed) {
    await remove("shopping_list_items", item.id);
  }
  return removed;
}

/**
 * Remove every item from the current shopping list only.
 * The saved weekly template is left untouched.
 * Returns the removed items so the caller can offer Undo.
 */
export async function clearCurrentListItems() {
  const list = await getActiveList();
  const removed = list.items.map((item) => ({ ...item }));
  for (const item of removed) {
    await remove("shopping_list_items", item.id);
  }
  return removed;
}

/** Put previously removed shopping-list items back (used by Undo). */
export async function restoreListItems(items) {
  const restored = [];
  for (const item of items || []) {
    if (!item || !item.id) continue;
    restored.push(await put("shopping_list_items", { ...item }));
  }
  return restored;
}


export async function saveWeeklyTemplate() {
  const current = await getActiveList();
  const lists = await getAll("shopping_lists");
  let weekly = lists.find((l) => l.is_weekly_template);
  if (weekly) {
    const old = (await getAll("shopping_list_items")).filter((i) => i.list_id === weekly.id);
    for (const item of old) await remove("shopping_list_items", item.id);
  } else {
    weekly = await put("shopping_lists", {
      id: newId(),
      name: "weekly",
      is_weekly_template: true,
    });
  }
  for (const item of current.items) {
    await put("shopping_list_items", {
      ...item,
      id: newId(),
      list_id: weekly.id,
      ticked: false,
    });
  }
  return weekly;
}

export async function loadWeeklyTemplate() {
  const lists = await getAll("shopping_lists");
  const weekly = lists.find((l) => l.is_weekly_template);
  if (!weekly) return null;
  const current = await getActiveList();
  for (const item of current.items) await remove("shopping_list_items", item.id);
  const items = (await getAll("shopping_list_items")).filter((i) => i.list_id === weekly.id);
  for (const item of items) {
    await put("shopping_list_items", {
      ...item,
      id: newId(),
      list_id: current.id,
      ticked: false,
    });
  }
  return getActiveList();
}

export async function listPantry() {
  const items = await getAll("pantry_items");
  return items.sort((a, b) => a.name.localeCompare(b.name));
}

export async function savePantryItem(item) {
  return put("pantry_items", { ...item, id: item.id || newId() });
}

export async function deletePantryItem(id) {
  return remove("pantry_items", id);
}

export function pantryHas(pantry, ingredientName) {
  const target = String(ingredientName || "").toLowerCase();
  return pantry.some((p) => {
    const n = p.name.toLowerCase();
    return target.includes(n) || n.includes(target);
  });
}

/**
 * v30: recipe ids planned on one day row, in order. Older rows only have recipe_id.
 * If an older app changed recipe_id after v30 wrote recipe_ids, recipe_id wins for the first recipe.
 */
export function dayRecipeIds(row) {
  if (!row) return [];
  const primary = row.recipe_id || "";
  if (!Array.isArray(row.recipe_ids)) return primary ? [primary] : [];
  const ids = row.recipe_ids.filter((x) => typeof x === "string" && x);
  if (!primary) return []; // cleared by an older app
  if (ids[0] !== primary) return [primary, ...ids.slice(1).filter((x) => x !== primary)];
  return [...new Set(ids)];
}

/** Write a day's recipe list onto its row, keeping recipe_id = first recipe for older apps. */
function withDayRecipes(row, ids) {
  const clean = [...new Set((ids || []).filter(Boolean))];
  const next = { ...row, recipe_id: clean[0] || "" };
  if (clean.length > 1) next.recipe_ids = clean;
  else delete next.recipe_ids;
  if (!clean.length) next.notes = "";
  return next;
}

export async function getWeekPlan(weekStart) {
  const all = await getAll("meal_plans");
  return all.filter((m) => m.week_start === weekStart);
}

async function dayRow(weekStart, day) {
  const all = await getAll("meal_plans");
  return all.find((m) => m.week_start === weekStart && m.day === day) || null;
}

/** v30: add a recipe to a day (appends). The same recipe isn't added twice to one day. */
export async function addMealToDay(weekStart, day, recipeId) {
  if (!recipeId) return null;
  return addSlotEntry(weekStart, day, "dinner", { id: recipeId });
}

/** v30: swap the recipe at `index` on a day for another recipe. Other recipes on the day stay. */
export async function swapMealOnDay(weekStart, day, index, recipeId) {
  const existing = await dayRow(weekStart, day);
  if (!existing || !recipeId) return existing;
  const slots = rowSlots(existing);
  const positions = slots.dinner.map((e, i) => (e.t === "r" ? i : -1)).filter((i) => i >= 0);
  if (index < 0 || index >= positions.length) return existing;
  slots.dinner = slots.dinner.map((e, i) => (i === positions[index] ? { t: "r", id: recipeId } : e));
  return saveDaySlots(weekStart, day, existing, slots);
}

/** v30: remove the recipe at `index` from a day. Keeps the others and the day's location. */
export async function removeMealFromDay(weekStart, day, index) {
  const existing = await dayRow(weekStart, day);
  if (!existing) return null;
  const slots = rowSlots(existing);
  const positions = slots.dinner.map((e, i) => (e.t === "r" ? i : -1)).filter((i) => i >= 0);
  if (index < 0 || index >= positions.length) return existing;
  slots.dinner = slots.dinner.filter((_, i) => i !== positions[index]);
  return saveDaySlots(weekStart, day, existing, slots);
}

/** v30: replace a whole day's recipes (used when saving a shared plan). Keeps the location. */
export async function setDayRecipes(weekStart, day, recipeIds) {
  // v34: replaces the dinner recipes; breakfast, lunch and typed dinner meals stay.
  const existing = await dayRow(weekStart, day);
  const slots = rowSlots(existing);
  const ids = [...new Set((recipeIds || []).filter(Boolean))];
  slots.dinner = [...ids.map((id) => ({ t: "r", id })), ...slots.dinner.filter((e) => e.t === "m")];
  return saveDaySlots(weekStart, day, existing, slots);
}

export async function setMeal(weekStart, day, recipeId, notes) {
  // v34: sets the dinner recipes; breakfast, lunch and typed dinner meals stay.
  const existing = await dayRow(weekStart, day);
  const slots = rowSlots(existing);
  slots.dinner = [...(recipeId ? [{ t: "r", id: recipeId }] : []), ...slots.dinner.filter((e) => e.t === "m")];
  const row = await saveDaySlots(weekStart, day, existing, slots);
  if (row && notes) return put("meal_plans", { ...row, notes });
  return row;
}

export async function clearMeal(weekStart, day) {
  const existing = await dayRow(weekStart, day);
  if (!existing) return;
  await saveDaySlots(weekStart, day, existing, { breakfast: [], lunch: [], dinner: [] });
}

export async function getAisleOrder(shop) {
  const all = await getAll("aisle_orders");
  return all.filter((a) => a.shop === shop).sort((a, b) => a.sort_order - b.sort_order);
}

export async function setAisleOrder(shop, aisles) {
  const existing = await getAisleOrder(shop);
  for (const row of existing) await remove("aisle_orders", row.id);
  let i = 0;
  for (const aisle of aisles) {
    await put("aisle_orders", { id: newId(), shop, aisle, sort_order: i });
    i += 1;
  }
}

export async function getAislesForShop(shop) {
  const settings = await getSettings();
  const byShop = settings.aisles_by_shop || {};
  const fromSettings = byShop[shop];
  if (Array.isArray(fromSettings) && fromSettings.length) {
    return normaliseAisleList(fromSettings);
  }
  const rows = await getAisleOrder(shop);
  if (rows.length) return normaliseAisleList(rows.map((r) => r.aisle));
  return defaultAisleList();
}

export async function saveAislesForShop(shop, aisles) {
  const list = normaliseAisleList(aisles);
  const settings = await getSettings();
  const byShop = { ...(settings.aisles_by_shop || {}), [shop]: list };
  await saveSettings({ aisles_by_shop: byShop });
  await setAisleOrder(shop, list);
  return list;
}

export async function reassignAisle(from, to = OTHER_AISLE) {
  if (isOtherAisle(from)) return 0;
  const fromKey = normaliseAisleName(from).toLowerCase();
  const dest = isOtherAisle(to) ? OTHER_AISLE : normaliseAisleName(to);
  if (!fromKey || !dest) return 0;
  let moved = 0;
  for (const item of await getAll("shopping_list_items")) {
    if (normaliseAisleName(item.aisle).toLowerCase() === fromKey) {
      await put("shopping_list_items", { ...item, aisle: dest });
      moved += 1;
    }
  }
  for (const ing of await getAll("recipe_ingredients")) {
    if (normaliseAisleName(ing.aisle).toLowerCase() === fromKey) {
      await put("recipe_ingredients", { ...ing, aisle: dest });
      moved += 1;
    }
  }
  return moved;
}

export async function createRecipeShare(recipeId) {
  const token = newId().replace(/-/g, "").slice(0, 12);
  return put("recipe_shares", {
    id: newId(),
    recipe_id: recipeId,
    token,
    created_at: nowIso(),
  });
}

export async function getShareByToken(token) {
  const all = await getAll("recipe_shares");
  return all.find((s) => s.token === token) || null;
}

export async function savePendingShare(payload) {
  return put("pending_shares", { id: "latest", ...payload, created_at: nowIso() });
}

export async function getPendingShare() {
  return getById("pending_shares", "latest");
}

export async function clearPendingShare() {
  return remove("pending_shares", "latest");
}

export async function loadWeaningRecipesData(url = WEANING_RECIPES_URL) {
  const res = await fetch(url);
  if (!res.ok) throw new Error("Could not load weaning recipes.");
  return res.json();
}

export function seedRecipeFromGuide(seed) {
  const kindInfo = normaliseRecipeKind({ ...seed, kind: "baby" });
  return {
    id: seed.id,
    title: seed.title,
    servings: seed.servings || 4,
    method: seed.method || "",
    ingredients: seed.ingredients || [],
    tags: seed.tags || ["baby friendly"],
    comments: [],
    description: seed.description || "",
    kind: "baby",
    stageId: kindInfo.stageId || seed.stageId || "",
    ageLabel: kindInfo.ageLabel || seed.ageLabel || "",
    checkedDate: seed.checkedDate || "",
    source: "nhs-seed",
    sourceUrl: seed.sourceUrl || seed.source_url || "",
    source_url: seed.sourceUrl || seed.source_url || "",
  };
}

/**
 * Install built-in NHS weaning recipes once each. Existing rows (including
 * user edits) are left alone. A seed that the user later deletes is not put back.
 */
export async function seedWeaningRecipes(data) {
  const seeds = Array.isArray(data?.recipes) ? data.recipes : [];
  let installed = await getMeta("weaning_recipe_seeds", []);
  if (!Array.isArray(installed)) installed = [];
  const installedSet = new Set(installed);
  const existing = await listRecipes();
  const byId = new Set(existing.map((r) => r.id));
  const byUrl = new Set(existing.map((r) => r.source_url || r.sourceUrl).filter(Boolean));
  let added = 0;
  const nextInstalled = [...installedSet];
  for (const seed of seeds) {
    if (!seed?.id) continue;
    if (installedSet.has(seed.id)) continue;
    const url = seed.sourceUrl || seed.source_url || "";
    if (byId.has(seed.id) || (url && byUrl.has(url))) {
      nextInstalled.push(seed.id);
      continue;
    }
    await saveRecipe(seedRecipeFromGuide(seed));
    nextInstalled.push(seed.id);
    added += 1;
  }
  await setMeta("weaning_recipe_seeds", nextInstalled);
  return { added, installed: nextInstalled.length };
}


export const VAN_LUNCHES_URL = "./data/van-lunches.json";

export async function loadVanLunchesData(url = VAN_LUNCHES_URL) {
  const res = await fetch(url);
  if (!res.ok) throw new Error("Could not load van lunches.");
  return res.json();
}

export function seedRecipeFromVanLunch(seed) {
  const kindInfo = normaliseRecipeKind({ ...seed, kind: "onthego" });
  const tags = Array.from(new Set([...(seed.tags || []), ...ON_THE_GO_TAGS]));
  return {
    id: seed.id,
    title: seed.title,
    servings: seed.servings || 1,
    method: seed.method || "",
    ingredients: seed.ingredients || [],
    tags,
    comments: [],
    description: seed.description || "",
    kind: "onthego",
    potSize: kindInfo.potSize || DEFAULT_POT_SIZE,
    pressureRelease: kindInfo.pressureRelease || "",
    kitNeeded: kindInfo.kitNeeded || "",
    source: "van-lunch-seed",
    sourceUrl: "",
    source_url: "",
  };
}

/**
 * Install Instant Pot On the Go van lunches once each.
 * Existing rows (including user edits) are left alone.
 * A seed the user later deletes is not put back.
 */
export async function seedVanLunches(data) {
  const seeds = Array.isArray(data?.recipes) ? data.recipes : [];
  let installed = await getMeta("van_lunch_seeds", []);
  if (!Array.isArray(installed)) installed = [];
  const installedSet = new Set(installed);
  const existing = await listRecipes();
  const byId = new Set(existing.map((r) => r.id));
  let added = 0;
  const nextInstalled = [...installedSet];
  for (const seed of seeds) {
    if (!seed?.id) continue;
    if (installedSet.has(seed.id)) continue;
    if (byId.has(seed.id)) {
      nextInstalled.push(seed.id);
      continue;
    }
    await saveRecipe(seedRecipeFromVanLunch(seed));
    nextInstalled.push(seed.id);
    added += 1;
  }
  await setMeta("van_lunch_seeds", nextInstalled);
  return { added, installed: nextInstalled.length };
}

/** Ensure a shop has the Household aisle, preserving its existing aisle order. */
export async function ensureHouseholdAisle(shop) {
  shop = shop || (await getSettings())?.preferred_shop || "tesco";
  const current = await getAislesForShop(shop);
  const existing = current.find((a) => String(a).trim().toLowerCase() === "household");
  if (existing) return existing;
  const renamed = await getMeta("household_aisle_names", {});
  const target = renamed && renamed[shop];
  if (target) {
    const found = current.find((a) => String(a).trim().toLowerCase() === String(target).trim().toLowerCase());
    if (found) return found;
  }
  const list = normaliseAisleList(withHouseholdAisle(current));
  const settings = await getSettings();
  await saveSettings({ aisles_by_shop: { ...(settings.aisles_by_shop || {}), [shop]: list } });
  await setAisleOrder(shop, list);
  return "household";
}

export async function rememberHouseholdAisleRename(shop, from, to) {
  const names = { ...((await getMeta("household_aisle_names", {})) || {}) };
  const f = String(from || "").trim().toLowerCase();
  const t = String(to || "").trim();
  if (!f) return;
  if (f === "household" || (names[shop] && String(names[shop]).toLowerCase() === f)) {
    if (t && t.toLowerCase() !== "household") names[shop] = t;
    else delete names[shop];
    await setMeta("household_aisle_names", names);
  }
}

const washTitleKey = (s) => String(s || "").toLowerCase().replace(/[’']/g, "").replace(/[^a-z0-9]+/g, " ").trim();
const WASH_TITLE_ALIASES = {
  "washing-v45-dishwasher-detergent": ["Homemade dishwasher detergent"],
  "washing-v45-emma-bridgewater-soft-wash": ["Emma Bridgewater soft-wash detergent", "Emma Bridgewater glaze care plan", "Dishwasher Detergent - Emma Bridgewater Glaze Care Plan", "Soft-wash dishwasher detergent"],
  "washing-v45-nancys-rinse-aid": ["Rinse aid"],
  "washing-v46-laundry-liquid": ["Homemade laundry liquid"],
  "washing-v45-eco-eraser": ["Eco-eraser", "The Eco-Eraser", "Eco-Eraser (To remove silvery metallic marks)"],
};

/** v45 onwards: add the bundled cleaning recipes once. Never changes or removes existing recipes. */
let washingSeedRun = null;
export function seedWashingRecipes(seeds = WASHING_RECIPES) {
  if (washingSeedRun) return washingSeedRun;
  washingSeedRun = (async () => {
    const raw = await getMeta("washing_recipe_seeds", []);
    const installed = new Set(Array.isArray(raw) ? raw : []);
    const existing = await getAll("recipes");
    const byId = new Set(existing.map((r) => r.id));
    const titles = new Set(existing.map((r) => washTitleKey(r.title)));
    let added = 0;
    for (const seed of seeds) {
      if (!seed?.id || installed.has(seed.id)) continue;
      const names = [seed.title, ...(WASH_TITLE_ALIASES[seed.id] || [])].map(washTitleKey);
      // Record before the next boot; a deleted seed stays deleted.
      if (!byId.has(seed.id) && !names.some((n) => titles.has(n))) {
        await saveRecipe(structuredClone(seed));
        byId.add(seed.id);
        titles.add(washTitleKey(seed.title));
        added += 1;
      }
      installed.add(seed.id);
      await setMeta("washing_recipe_seeds", [...installed]);
    }
    if (!(await getMeta("washing_household_aisle_v45", false))) {
      const settings = await getSettings();
      const shops = new Set([settings.preferred_shop || "tesco", ...Object.keys(settings.aisles_by_shop || {})]);
      for (const row of await getAll("aisle_orders")) if (row.shop) shops.add(row.shop);
      for (const shop of shops) await ensureHouseholdAisle(shop);
      await setMeta("washing_household_aisle_v45", true);
    }
    return { added, installed: installed.size };
  })().finally(() => { washingSeedRun = null; });
  return washingSeedRun;
}

export async function exportAll(options = {}) {
  const data = {};
  for (const name of STORES) {
    if (name === "pending_shares" || name === "meal_photos") continue;
    data[name] = await getAll(name);
  }
  // v42: meal photos only when asked for, as base64 data URLs.
  if (options.includeMealPhotos) {
    const photos = await getAll("meal_photos");
    data.meal_photos = [];
    for (const p of photos) {
      if (!p || !p.blob) continue;
      data.meal_photos.push({
        id: p.id,
        recipe_id: p.recipe_id,
        taken_at: p.taken_at,
        width: p.width,
        height: p.height,
        blob: await blobToDataUrlSafe(p.blob),
        thumb: p.thumb ? await blobToDataUrlSafe(p.thumb) : "",
      });
    }
  }
  data.exported_at = nowIso();
  data.app = "djk-recipes";
  return data;
}

export async function importAll(data) {
  if (!data || data.app !== "djk-recipes") throw new Error("This file is not a Recipes backup.");
  for (const name of STORES) {
    if (!data[name] || name === "pending_shares" || name === "meal_photos") continue;
    await clearStore(name);
    for (const row of data[name]) await withStore(name, "readwrite", (s) => s.put(row));
  }
  // v42: restore meal photos only if the backup has them. Older backups leave existing photos alone.
  if (Array.isArray(data.meal_photos)) {
    for (const row of data.meal_photos) {
      if (!row || !row.id || !row.recipe_id) continue;
      const blob = typeof row.blob === "string" ? dataUrlToBlobSafe(row.blob) : (row.blob instanceof Blob ? row.blob : null);
      if (!blob) continue;
      const thumb = typeof row.thumb === "string" && row.thumb ? dataUrlToBlobSafe(row.thumb) : (row.thumb instanceof Blob ? row.thumb : null);
      await put("meal_photos", {
        id: String(row.id),
        recipe_id: String(row.recipe_id),
        taken_at: row.taken_at || nowIso(),
        width: row.width || null,
        height: row.height || null,
        blob,
        thumb: thumb || blob,
      });
    }
  }
}

async function blobToDataUrlSafe(blob) {
  if (typeof FileReader !== "function") {
    const bytes = new Uint8Array(await blob.arrayBuffer());
    let bin = "";
    for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
    return `data:${blob.type || "image/jpeg"};base64,${btoa(bin)}`;
  }
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ""));
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });
}

function dataUrlToBlobSafe(dataUrl) {
  const m = /^data:([^;,]+)?(;base64)?,(.*)$/s.exec(String(dataUrl || ""));
  if (!m) return null;
  try {
    if (m[2]) {
      const bin = atob(m[3]);
      const bytes = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i += 1) bytes[i] = bin.charCodeAt(i);
      return new Blob([bytes], { type: m[1] || "image/jpeg" });
    }
    return new Blob([decodeURIComponent(m[3])], { type: m[1] || "image/jpeg" });
  } catch {
    return null;
  }
}

// ---------- v42: meal photos ----------
export async function addMealPhoto(recipeId, photo) {
  const row = {
    id: photo.id || newId(),
    recipe_id: recipeId,
    taken_at: photo.taken_at || nowIso(),
    width: photo.width || null,
    height: photo.height || null,
    blob: photo.blob,
    thumb: photo.thumb || photo.blob,
  };
  await put("meal_photos", row);
  return row;
}

export async function listMealPhotos(recipeId) {
  const all = await getAll("meal_photos");
  return all
    .filter((p) => p.recipe_id === recipeId)
    .sort((a, b) => String(b.taken_at || "").localeCompare(String(a.taken_at || "")));
}

/** Latest photo per recipe, thumbnails only (no full blobs kept in memory). */
export async function latestMealPhotoThumbs() {
  const all = await getAll("meal_photos");
  const latest = {};
  for (const p of all) {
    if (!p || !p.recipe_id) continue;
    const cur = latest[p.recipe_id];
    if (!cur || String(p.taken_at || "") > String(cur.taken_at || "")) {
      latest[p.recipe_id] = { id: p.id, taken_at: p.taken_at, thumb: p.thumb || p.blob };
    }
  }
  return latest;
}

export async function deleteMealPhoto(id) {
  await remove("meal_photos", id);
}

export async function deleteMealPhotosForRecipe(recipeId) {
  const all = await getAll("meal_photos");
  for (const p of all) if (p.recipe_id === recipeId) await remove("meal_photos", p.id);
}

export async function getMeta(key, fallback = null) {
  const row = await getById("meta", key);
  return row ? row.value : fallback;
}

export async function setMeta(key, value) {
  return put("meta", { id: key, value });
}

/* ---- v17: weekly picks from "Choose your recipes" swipe links ---------- */

export async function listWeeklyPicks() {
  const all = await getAll("weekly_picks");
  return all.sort((a, b) => String(b.weekStart || "").localeCompare(String(a.weekStart || "")) || String(b.created_at || "").localeCompare(String(a.created_at || "")));
}

export async function getWeeklyPick(id) {
  return (await getAll("weekly_picks")).find((p) => p.id === id) || null;
}

/** Save a week's picks. Re-importing the same week replaces that week's record instead of adding another. */
export async function saveWeeklyPick(record) {
  const all = await getAll("weekly_picks");
  const existing = record.id
    ? all.find((p) => p.id === record.id)
    : all.find((p) => p.weekStart === record.weekStart && String(p.from || "") === String(record.from || ""));
  const timestamp = nowIso();
  const saved = {
    ...(existing || {}),
    ...record,
    id: existing ? existing.id : (record.id || newId()),
    recipeIds: Array.from(new Set(record.recipeIds || [])),
    dismissed: Boolean(record.dismissed),
    // v18: keep a known swiper name if a later import of the same week has none.
    pickedBy: String(record.pickedBy || "").trim() || String(existing?.pickedBy || ""),
    created_at: existing ? existing.created_at : timestamp,
    updated_at: timestamp,
  };
  await put("weekly_picks", saved);
  return saved;
}

export async function setWeeklyPickDismissed(id, dismissed) {
  const rec = await getWeeklyPick(id);
  if (!rec) return null;
  const saved = { ...rec, dismissed: Boolean(dismissed), updated_at: nowIso() };
  await put("weekly_picks", saved);
  return saved;
}

export async function deleteWeeklyPick(id) {
  await remove("weekly_picks", id);
}

/**
 * Record per-recipe swipe results for one imported batch.
 * Returns false (and records nothing) if this batch id was already imported.
 */
export async function recordSwipeResults(batchId, results) {
  const all = await getAll("swipe_results");
  if (batchId && all.some((r) => r.batchId === batchId)) return false;
  const timestamp = nowIso();
  for (const r of results) {
    await put("swipe_results", {
      id: newId(),
      batchId: batchId || "",
      recipeId: r.recipeId,
      title: r.title || "",
      picked: Boolean(r.picked),
      weekStart: r.weekStart || "",
      label: r.label || "",
      from: r.from || "",
      created_at: timestamp,
      updated_at: timestamp,
    });
  }
  return true;
}

export async function listSwipeResults() {
  return getAll("swipe_results");
}

/** Per-recipe totals: yes, no, offered, yes %. Keyed by recipe id, falling back to title. */
export function summariseSwipeResults(results, recipes = []) {
  const byId = new Map(recipes.map((r) => [r.id, r]));
  const byTitle = new Map(recipes.map((r) => [String(r.title || "").trim().toLowerCase(), r]));
  const map = new Map();
  for (const r of results) {
    const live = byId.get(r.recipeId) || byTitle.get(String(r.title || "").trim().toLowerCase());
    if (isWashing(live)) continue;
    const key = live ? live.id : "title:" + String(r.title || "").trim().toLowerCase();
    if (!map.has(key)) map.set(key, { key, recipeId: live ? live.id : "", title: live ? live.title : r.title, yes: 0, no: 0, offered: 0 });
    const row = map.get(key);
    row.offered += 1;
    if (r.picked) row.yes += 1; else row.no += 1;
  }
  return Array.from(map.values()).map((row) => ({ ...row, pct: row.offered ? Math.round((row.yes / row.offered) * 100) : 0 }));
}

/* ---- v19: Choose shortlist ------------------------------------------------ */

export const CHOOSE_SHORTLIST_KEY = "choose_shortlist";
export const TEN_EASY_URL = "./data/ten-easy-recipes.json";
const titleKey = (t) => String(t || "").trim().toLowerCase().replace(/\s+/g, " ");

export async function loadTenEasyData(url = TEN_EASY_URL) {
  const res = await fetch(url);
  if (!res.ok) throw new Error("Could not load the ten recipes.");
  return res.json();
}

export async function getChooseShortlist() {
  const v = await getMeta(CHOOSE_SHORTLIST_KEY, null);
  if (!v || typeof v !== "object") return { seeded: false, ids: [] };
  return { seeded: Boolean(v.seeded), ids: Array.isArray(v.ids) ? v.ids.filter(Boolean) : [], seededAt: v.seededAt || "" };
}

export async function saveChooseShortlist(list) {
  const ids = Array.from(new Set((list.ids || []).filter(Boolean)));
  const value = { seeded: Boolean(list.seeded), ids, seededAt: list.seededAt || "" };
  await setMeta(CHOOSE_SHORTLIST_KEY, value);
  return value;
}

export async function addToChooseShortlist(ids) {
  const list = await getChooseShortlist();
  const washing = new Set((await getAll("recipes")).filter(isWashing).map((r) => r.id));
  return saveChooseShortlist({ ...list, ids: [...list.ids, ...ids.filter((id) => !washing.has(id))] });
}

export async function removeFromChooseShortlist(id) {
  const list = await getChooseShortlist();
  return saveChooseShortlist({ ...list, ids: list.ids.filter((x) => x !== id) });
}

/**
 * Seed the Choose shortlist once with Danny's ten easy recipes.
 * A recipe with the same title already in the bank is reused; otherwise it is added.
 * Runs once only (meta flag), so removed items are never put back.
 */
export async function seedChooseShortlist(data) {
  const list = await getChooseShortlist();
  if (list.seeded) return { seeded: false, added: 0, reused: 0, ids: list.ids };
  const seeds = Array.isArray(data?.recipes) ? data.recipes : Array.isArray(data) ? data : [];
  if (!seeds.length) return { seeded: false, added: 0, reused: 0, ids: list.ids };
  let bank = await listRecipes();
  const ids = [...list.ids];
  let added = 0, reused = 0;
  for (const seed of seeds) {
    if (!seed?.title) continue;
    let match = bank.find((r) => titleKey(r.title) === titleKey(seed.title));
    if (match) {
      reused += 1;
    } else {
      const saved = await saveRecipe({
        ...seed,
        kind: seed.kind || "meal",
        kitNeeded: seed.kitNeeded || seed.kit || "",
        cookTime: seed.cookTime || seed.totalTime || "",
        description: seed.description || seed.healthyNote || "",
        source: "typed",
      });
      match = saved && saved.id ? saved : null;
      if (match) { added += 1; bank = [...bank, match]; }
    }
    if (match && !ids.includes(match.id)) ids.push(match.id);
  }
  const savedList = await saveChooseShortlist({ seeded: true, ids, seededAt: nowIso() });
  return { seeded: true, added, reused, ids: savedList.ids };
}

/* ---- v20: suggestions and review decisions -------------------------------- */

export const SUGGESTIONS_URL = "./data/suggestions-1.json";
export const SUGGESTION_DECISIONS_KEY = "suggestion_decisions";
export const SUGGESTION_BATCHES_KEY = "suggestion_batches";

export async function loadSuggestionsData(url = SUGGESTIONS_URL) {
  const res = await fetch(url);
  if (!res.ok) throw new Error("Could not load suggestions.");
  return res.json();
}

/** Decisions: { [batchId]: { [suggestionKey]: { decision, recipeId, at } } } */
export async function getSuggestionDecisions() {
  const v = await getMeta(SUGGESTION_DECISIONS_KEY, {});
  return v && typeof v === "object" ? v : {};
}

export async function setSuggestionDecision(batchId, key, decision, recipeId = "") {
  const all = await getSuggestionDecisions();
  const batch = { ...(all[batchId] || {}) };
  if (decision) batch[key] = { decision, recipeId, at: nowIso() };
  else delete batch[key];
  await setMeta(SUGGESTION_DECISIONS_KEY, { ...all, [batchId]: batch });
  return batch;
}

/** Suggestion batches received by link: [{ batchId, label, recipes }] */
export async function getSuggestionBatches() {
  const v = await getMeta(SUGGESTION_BATCHES_KEY, []);
  return Array.isArray(v) ? v : [];
}

export async function addSuggestionBatch(incoming) {
  const batch = Array.isArray(incoming?.recipes) ? { ...incoming, recipes: incoming.recipes.filter((r) => !isWashing(r) && !(r && isWashing(r.recipe))) } : incoming;
  const all = await getSuggestionBatches();
  const next = [...all.filter((b) => b.batchId !== batch.batchId), batch];
  await setMeta(SUGGESTION_BATCHES_KEY, next);
  return next;
}

/** Replace a saved recipe's content but keep its id, so plans, picks and metrics stay linked. */
export async function replaceRecipeKeepingId(id, incoming) {
  const existing = await getRecipe(id);
  if (!existing) return saveRecipe(incoming);
  const method = Array.isArray(incoming.method) ? incoming.method.join("\n") : (incoming.method || "");
  return saveRecipe({
    ...existing,
    ...incoming,
    id,
    method,
    kind: existing.kind,
    subtype: existing.subtype,
    image: incoming.image || existing.image,
    comments: existing.comments,
    created_at: existing.created_at,
    source: existing.source,
    sourceUrl: existing.source_url,
    tags: incoming.tags && incoming.tags.length ? incoming.tags : existing.tags,
    kitNeeded: incoming.kitNeeded || incoming.kit || "",
    cookTime: incoming.cookTime || incoming.totalTime || "",
    description: incoming.description || incoming.healthyNote || "",
  });
}

/* ---- v23: sent Choose batches and "Recently picked" ticks ------------------ */
// Stored in the existing meta store, so no database upgrade is needed and nothing is removed.

export const SENT_BATCHES_KEY = "sent_choose_batches";
export const RECENT_PICKS_KEY = "recent_picks";
export const RECENT_PICK_DAYS = 14;

export async function listSentBatches() {
  const v = await getMeta(SENT_BATCHES_KEY, []);
  return Array.isArray(v) ? v : [];
}

/** Remember a batch sent from Choose: { batchId, sentAt, recipes: [{ id, title }] }. Keeps the last 30. */
export async function addSentBatch(batch) {
  const all = await listSentBatches();
  const next = [...all.filter((b) => b.batchId !== batch.batchId), batch].slice(-30);
  await setMeta(SENT_BATCHES_KEY, next);
  return next;
}

/** Recently picked recipes: { [recipeId]: { at, by, title, batchId } }. */
export async function getRecentPicks() {
  const v = await getMeta(RECENT_PICKS_KEY, {});
  return v && typeof v === "object" && !Array.isArray(v) ? v : {};
}

export async function setRecentPicks(map) {
  await setMeta(RECENT_PICKS_KEY, map || {});
  return map || {};
}

/** Ticks that are still current: not planned and less than 14 days old. */
export function activeRecentPicks(map, now = Date.now()) {
  const out = {};
  for (const [id, p] of Object.entries(map || {})) {
    if (!p || p.planned) continue;
    const t = Date.parse(p.at || "");
    if (!Number.isFinite(t) || now - t > RECENT_PICK_DAYS * 86400000) continue;
    out[id] = p;
  }
  return out;
}

/* ---- v24: recipe group tags (method and dish type) ------------------------- */
// Stored as extra fields on the recipe record, so no database upgrade is needed.

function cleanTagList(list) {
  return Array.isArray(list) ? list.map((t) => String(t || "").trim()).filter(Boolean) : [];
}

function groupFieldsForSave(recipe, previous) {
  if (isWashing(recipe)) return { groupMethods: [], groupTypes: [], groupTagsManual: true };
  if (isWashing(previous) && recipe.groupTagsManual === false) {
    const auto = autoGroupTags(recipe);
    return { groupMethods: auto.methods, groupTypes: auto.types, groupTagsManual: false };
  }
  const manual = recipe.groupTagsManual === true || Boolean(previous && previous.groupTagsManual);
  const given = Array.isArray(recipe.groupMethods) && Array.isArray(recipe.groupTypes);
  if (recipe.groupTagsManual === true && given) {
    return { groupMethods: cleanTagList(recipe.groupMethods), groupTypes: cleanTagList(recipe.groupTypes), groupTagsManual: true };
  }
  if (manual && previous) {
    return { groupMethods: cleanTagList(previous.groupMethods), groupTypes: cleanTagList(previous.groupTypes), groupTagsManual: true };
  }
  // Not edited by hand: tag again from the current title, method and equipment.
  const auto = autoGroupTags(recipe);
  return { groupMethods: auto.methods, groupTypes: auto.types, groupTagsManual: false };
}

/** Save tags chosen by hand in recipe edit. Auto-tagging never overwrites them afterwards. */
export async function saveRecipeGroupTags(id, methods, types) {
  const row = await getById("recipes", id);
  if (!row) return null;
  await withStore("recipes", "readwrite", (s) => s.put({ ...row, groupMethods: cleanTagList(methods), groupTypes: cleanTagList(types), groupTagsManual: true }));
  return getRecipe(id);
}

/** Put a recipe back on automatic tags. */
export async function resetRecipeGroupTags(id) {
  const row = await getById("recipes", id);
  if (!row) return null;
  const full = await getRecipe(id);
  const auto = autoGroupTags(full || row);
  await withStore("recipes", "readwrite", (s) => s.put({ ...row, groupMethods: auto.methods, groupTypes: auto.types, groupTagsManual: false }));
  return getRecipe(id);
}

/**
 * v24 migration: tag recipes that have no group tags yet. Additive: only adds fields,
 * never removes recipes, and skips recipes whose tags were edited by hand.
 */
export async function migrateGroupTags() {
  const rows = await getAll("recipes");
  const todo = rows.filter((r) => needsAutoTags(r));
  if (!todo.length) return 0;
  const full = await listRecipes();
  const byId = new Map(full.map((r) => [r.id, r]));
  let n = 0;
  for (const row of todo) {
    const auto = autoGroupTags(byId.get(row.id) || row);
    await withStore("recipes", "readwrite", (s) => s.put({
      ...row,
      groupMethods: Array.isArray(row.groupMethods) ? row.groupMethods : auto.methods,
      groupTypes: Array.isArray(row.groupTypes) ? row.groupTypes : auto.types,
      groupTagsManual: false,
    }));
    n += 1;
  }
  return n;
}

/* ---- v26: replies to a shared weekly plan (kept in meta, so no schema change) ---- */

export async function getPlanReplies() {
  const all = await getMeta("plan_replies", {});
  return all && typeof all === "object" && !Array.isArray(all) ? all : {};
}

/** Save one week's record. Only this week's entry is replaced; nothing else is touched. */
export async function savePlanRecord(week, record) {
  const all = await getPlanReplies();
  all[week] = record;
  await setMeta("plan_replies", all);
  return all;
}

/* ---- v28: day locations on the weekly plan (stored on the existing meal_plans rows) ---- */

/** Set (or clear) a day's location. Keeps the day's recipe; a day with only a location is kept too. */
export async function setDayLocation(weekStart, day, location) {
  const all = await getAll("meal_plans");
  const existing = all.find((m) => m.week_start === weekStart && m.day === day);
  const loc = String(location ?? "").replace(/\s+/g, " ").trim().slice(0, 60);
  if (!existing) {
    if (!loc) return null;
    return put("meal_plans", { id: newId(), week_start: weekStart, day, recipe_id: "", notes: "", location: loc });
  }
  if (!loc && !slotHasEntries(rowSlots(existing))) {
    await remove("meal_plans", existing.id);
    return null;
  }
  const row = { ...existing };
  if (loc) row.location = loc;
  else delete row.location;
  return put("meal_plans", row);
}


/* ---- v34: breakfast / lunch / dinner slots and typed meals ---- */

export function rowSlots(row) {
  return readDaySlots(row, dayRecipeIds);
}

function rowHasAnything(row) {
  return Boolean(row && (slotHasEntries(rowSlots(row)) || row.location));
}

async function saveDaySlots(weekStart, day, existing, slots) {
  // v45: cleaning recipes can't be added to a meal plan. Entries already there are kept.
  const before = rowSlots(existing || null);
  const cleaned = { ...slots };
  for (const s of MEAL_SLOTS) {
    const entries = slots[s] || [];
    const kept = [];
    for (const e of entries) {
      if (e && e.t === "r" && !(before[s] || []).some((b) => b.t === "r" && b.id === e.id)) {
        if (isWashing(await getById("recipes", e.id))) continue;
      }
      kept.push(e);
    }
    cleaned[s] = kept;
  }
  slots = cleaned;
  const base = { ...(existing || {}), id: existing?.id || newId(), week_start: weekStart, day, notes: existing?.notes || "" };
  const row = writeDaySlots(base, slots);
  if (!rowHasAnything(row)) {
    if (existing) await remove("meal_plans", existing.id);
    return null;
  }
  return put("meal_plans", row);
}

const slotName = (slot) => (MEAL_SLOTS.includes(slot) ? slot : "dinner");

function entryFrom(entry) {
  if (!entry) return null;
  let base = null;
  if (entry.t === "m" || entry.text != null) {
    const text = cleanMealText(entry.text);
    if (text) base = { t: "m", text };
  } else if (entry.id) {
    base = { t: "r", id: String(entry.id) };
  }
  if (!base) return null;
  const port = Number(entry.portions);
  if (Number.isFinite(port) && port >= 1 && port <= 20) base.portions = Math.round(port);
  if (entry.locked === true) base.locked = true;
  if (entry.manual === true) base.manual = true;
  if (Array.isArray(entry.usesUp) && entry.usesUp.length) base.usesUp = entry.usesUp;
  return base;
}

/** Add a recipe ({id}) or typed meal ({text}) to a slot. The same recipe isn't added twice to one slot. */
export async function addSlotEntry(weekStart, day, slot, entry) {
  const s = slotName(slot);
  const e = entryFrom(entry);
  if (!e) return null;
  const existing = await dayRow(weekStart, day);
  const slots = rowSlots(existing);
  if (e.t === "r" && slots[s].some((x) => x.t === "r" && x.id === e.id)) return existing;
  slots[s] = [...slots[s], e];
  return saveDaySlots(weekStart, day, existing, slots);
}

/** Replace the entry at `index` in a slot with a recipe or typed meal. */
export async function setSlotEntry(weekStart, day, slot, index, entry) {
  const s = slotName(slot);
  const existing = await dayRow(weekStart, day);
  const slots = rowSlots(existing);
  const e = entryFrom(entry);
  if (!existing || !e || index < 0 || index >= slots[s].length) return existing;
  slots[s] = slots[s].map((x, i) => (i === index ? e : x));
  return saveDaySlots(weekStart, day, existing, slots);
}

export async function removeSlotEntry(weekStart, day, slot, index) {
  const s = slotName(slot);
  const existing = await dayRow(weekStart, day);
  if (!existing) return null;
  const slots = rowSlots(existing);
  slots[s] = slots[s].filter((_, i) => i !== index);
  return saveDaySlots(weekStart, day, existing, slots);
}

/** Replace a day's slots entirely (shared plan save). Keeps the location. */
export async function setDaySlots(weekStart, day, slots) {
  const existing = await dayRow(weekStart, day);
  const clean = {};
  for (const s of MEAL_SLOTS) clean[s] = (slots?.[s] || []).map(entryFrom).filter(Boolean);
  return saveDaySlots(weekStart, day, existing, clean);
}


/* ---- v36: Freezer inventory (stored in meta so backups include it) ---- */

export async function getFreezer() {
  return freezer.normaliseFreezer(await getMeta(freezer.FREEZER_META, null));
}

async function writeFreezer(state) {
  await setMeta(freezer.FREEZER_META, state);
  return state;
}

export async function addFreezerItem(input) {
  const { state, item } = freezer.addItem(await getFreezer(), input);
  if (item) await writeFreezer(state);
  return { state, item };
}

export async function changeFreezerCount(id, delta) {
  const { state, moved } = freezer.changeCount(await getFreezer(), id, delta);
  return { state: await writeFreezer(state), moved };
}

export async function takeOutFreezerItem(id) {
  const { state, moved } = freezer.takeOut(await getFreezer(), id);
  return { state: await writeFreezer(state), moved };
}

export async function putBackFreezerItem(historyId) {
  const { state, item } = freezer.putBack(await getFreezer(), historyId);
  return { state: await writeFreezer(state), item };
}

export async function clearFreezerHistory() {
  return writeFreezer(freezer.clearHistory(await getFreezer()));
}

/* ---- v40: remembered aisles (meta, so backups include them) -------------- */

export async function getRememberedAisles() {
  return normaliseRememberedAisles(await getMeta(REMEMBERED_AISLES_META, null));
}

/** Remember `aisle` for these names in one supermarket (defaults to the usual shop). */
export async function rememberAisle(names, aisle, shop) {
  const useShop = shop || (await getSettings())?.preferred_shop || "tesco";
  const next = withRememberedAisle(await getRememberedAisles(), useShop, names, aisle);
  await setMeta(REMEMBERED_AISLES_META, next);
  return next;
}

/**
 * Move every id of a (possibly merged) list row into `aisle`, out of the Added section,
 * and remember that aisle for the item's names in the current shop.
 */
export async function moveListItemsToAisle(ids, aisle, names = []) {
  const want = new Set((ids || []).map(String));
  const list = await getActiveList();
  const moved = [];
  const rememberNames = [...names];
  for (const item of list.items) {
    if (!want.has(String(item.id))) continue;
    const next = { ...item, aisle };
    delete next.manual;
    await put("shopping_list_items", next);
    moved.push(next);
    rememberNames.push(item.name);
    if (item.shop_key) rememberNames.push(item.shop_key);
  }
  if (moved.length) await rememberAisle(rememberNames, aisle);
  return moved;
}

/* ---- v48: Meal planner settings & per-meal slot metadata (stored in meta so backups include them) ---- */

export const PLANNER_SETTINGS_META = "planner_settings";

export async function getPlannerSettings() {
  return (await getMeta(PLANNER_SETTINGS_META, null)) || null;
}

export async function savePlannerSettings(settings) {
  await setMeta(PLANNER_SETTINGS_META, settings || null);
  return settings;
}

/** Patch portions / locked / manual / usesUp on a single slot entry. */
export async function patchSlotEntry(weekStart, day, slot, index, patch) {
  const s = slotName(slot);
  const existing = await dayRow(weekStart, day);
  if (!existing) return null;
  const slots = rowSlots(existing);
  if (index < 0 || index >= slots[s].length) return existing;
  const cur = { ...slots[s][index], ...(patch || {}) };
  if (cur.locked === false) delete cur.locked;
  if (cur.manual === false) delete cur.manual;
  slots[s] = slots[s].map((x, i) => (i === index ? entryFrom(cur) : x)).filter(Boolean);
  return saveDaySlots(weekStart, day, existing, slots);
}
