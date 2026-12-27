/**
 * v33: Saved items — a remembered list of shopping items the user can pick from.
 * Pure helpers; storage lives in storage.js (IndexedDB meta, so backups include it).
 */
import { prepareListIngredients, aliasKey, sentenceCase, isPlainWaterOrIce, shoppingAisle } from "./shop-name.js";

export const SAVED_ITEMS_META = "saved_items_v33";

export function emptySaved() {
  return { seeded: false, items: [], removed: [] };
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
    base.items.push({ key, name, aisle: String((it && it.aisle) || "other") });
  }
  base.removed = [...new Set((Array.isArray(raw.removed) ? raw.removed : []).map((k) => aliasKey(k)).filter(Boolean))];
  base.seeded = raw.seeded === true;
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
    const { items } = prepareListIngredients([{ name }], { aliases, skipWater });
    if (!items.length) continue;
    const tidy = items[0];
    if (skipWater && isPlainWaterOrIce(tidy.name)) continue;
    const key = aliasKey(tidy.name);
    if (!key) continue;
    out.push({ key, name: tidy.name, aisle: tidy.aisle || shoppingAisle(tidy.name, raw.aisle) || "other" });
  }
  return out;
}

/**
 * Add candidates to the saved list.
 * @param {{manual?:boolean}} opts manual saves bring back a removed item; automatic ones don't.
 */
export function addCandidates(saved, candidates, { manual = false } = {}) {
  const next = normaliseSaved(saved);
  const byKey = new Map(next.items.map((i) => [i.key, i]));
  let added = 0;
  for (const c of candidates || []) {
    if (!c || !c.key) continue;
    if (byKey.has(c.key)) continue;
    if (!manual && next.removed.includes(c.key)) continue;
    const row = { key: c.key, name: c.name, aisle: c.aisle || "other" };
    next.items.push(row);
    byKey.set(c.key, row);
    added += 1;
    if (manual) next.removed = next.removed.filter((k) => k !== c.key);
  }
  return { saved: next, added };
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
export function filterSaved(items, query) {
  const words = String(query || "").toLowerCase().split(/\s+/).filter(Boolean);
  const sorted = sortSaved(items);
  if (!words.length) return sorted;
  return sorted.filter((i) => {
    const n = String(i.name || "").toLowerCase();
    return words.every((w) => n.includes(w));
  });
}

export { sentenceCase };
