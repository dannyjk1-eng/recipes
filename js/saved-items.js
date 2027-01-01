/**
 * v33/v39: Saved items — remembered shopping items, with starred Regulars.
 * Pure helpers; storage lives in storage.js (IndexedDB meta, so backups include it).
 */
import { prepareListIngredients, aliasKey, sentenceCase, isPlainWaterOrIce, shoppingAisle } from "./shop-name.js";

export const SAVED_ITEMS_META = "saved_items_v33";

export function emptySaved() {
  return { seeded: false, weeklyMigrated: false, items: [], removed: [] };
}

export function normaliseSaved(raw) {
  const base = emptySaved();
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return base;
  const items = Array.isArray(raw.items) ? raw.items : [];
  const seen = new Set();
  for (const it of items) {
    const name = String((it && it.name) || "").trim();
    const key = aliasKey((it && it.key) || name);
    if (!name || !key || seen.has(key)) continue;
    seen.add(key);
    base.items.push({
      key,
      name,
      aisle: String((it && it.aisle) || "other"),
      regular: Boolean(it && it.regular),
      ...(it && it.washing ? { washing: true } : {}),
    });
  }
  base.removed = [...new Set((Array.isArray(raw.removed) ? raw.removed : []).map((k) => aliasKey(k)).filter(Boolean))];
  base.seeded = raw.seeded === true;
  base.weeklyMigrated = raw.weeklyMigrated === true;
  return base;
}

/**
 * Tidy raw names the same way the shopping list does.
 * @param {Array<{name:string, aisle?:string}>} raws
 * @returns {Array<{key:string, name:string, aisle:string}>}
 */
export function tidySavedCandidates(raws, { aliases = {}, skipWater = true } = {}) {
  const out = [];
  for (const raw of raws || []) {
    const name = String((raw && raw.name) || "").trim();
    if (!name) continue;
    const { items } = prepareListIngredients([raw.washing ? { name, washing: true } : { name }], { aliases, skipWater });
    if (!items.length) continue;
    const tidy = items[0];
    if (skipWater && isPlainWaterOrIce(tidy.name)) continue;
    const key = aliasKey(tidy.name);
    if (!key) continue;
    out.push({ key, name: tidy.name, aisle: tidy.aisle || shoppingAisle(tidy.name, raw.aisle) || "other", ...(raw.washing ? { washing: true } : {}) });
  }
  return out;
}

/**
 * Add candidates to the saved list.
 * @param {{manual?:boolean, regular?:boolean}} opts manual saves bring back a removed item; automatic ones don't.
 */
export function addCandidates(saved, candidates, { manual = false, regular = false } = {}) {
  const next = normaliseSaved(saved);
  const byKey = new Map(next.items.map((i) => [i.key, i]));
  let added = 0;
  for (const c of candidates || []) {
    if (!c || !c.key) continue;
    const existing = byKey.get(c.key);
    if (existing) {
      if (regular && !existing.regular) existing.regular = true;
      continue;
    }
    if (!manual && !regular && next.removed.includes(c.key)) continue;
    const row = { key: c.key, name: c.name, aisle: c.aisle || "other", regular: Boolean(regular || c.regular), ...(c.washing ? { washing: true } : {}) };
    next.items.push(row);
    byKey.set(c.key, row);
    added += 1;
    if (manual || regular) next.removed = next.removed.filter((k) => k !== c.key);
  }
  return { saved: next, added };
}

export function setRegular(saved, key, value) {
  const next = normaliseSaved(saved);
  const k = aliasKey(key);
  const item = next.items.find((i) => i.key === k);
  if (item) item.regular = Boolean(value);
  return next;
}

export function toggleRegular(saved, key) {
  const next = normaliseSaved(saved);
  const k = aliasKey(key);
  const item = next.items.find((i) => i.key === k);
  if (item) item.regular = !item.regular;
  return next;
}

export function regularItems(items) {
  return sortSaved((items || []).filter((i) => i && i.regular));
}

export function removeSaved(saved, key) {
  const next = normaliseSaved(saved);
  const k = aliasKey(key);
  next.items = next.items.filter((i) => i.key !== k);
  if (k && !next.removed.includes(k)) next.removed.push(k);
  return next;
}

export function sortSaved(items) {
  return [...(items || [])].sort((a, b) => a.name.localeCompare(b.name, "en-GB", { sensitivity: "base" }));
}

/** Live search: every word typed must appear in the name (case-insensitive). */
export function filterSaved(items, query, { regularsOnly = false } = {}) {
  const words = String(query || "").toLowerCase().split(/\s+/).filter(Boolean);
  let list = sortSaved(items);
  if (regularsOnly) list = list.filter((i) => i.regular);
  if (!words.length) return list;
  return list.filter((i) => {
    const n = String(i.name || "").toLowerCase();
    return words.every((w) => n.includes(w));
  });
}

export { sentenceCase };

/* ---- v40: Select all / Select none --------------------------------------- */

/**
 * Tick every selectable key, or untick them all when every one is already ticked.
 * Keys outside `selectable` (e.g. "already on list", or hidden by a filter) are left alone.
 */
export function toggleSelectAll(selected, selectable) {
  const next = new Set(selected || []);
  const keys = [...new Set((selectable || []).map(String))];
  const allOn = keys.length > 0 && keys.every((k) => next.has(k));
  for (const k of keys) {
    if (allOn) next.delete(k);
    else next.add(k);
  }
  return { selected: next, allOn: !allOn && keys.length > 0 };
}

export function selectAllLabel(selected, selectable) {
  const keys = [...new Set((selectable || []).map(String))];
  const sel = selected instanceof Set ? selected : new Set(selected || []);
  return keys.length > 0 && keys.every((k) => sel.has(k)) ? "Select none" : "Select all";
}
