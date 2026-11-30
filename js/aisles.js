/**
 * Custom shopping aisle sections. Display-name lists, with "other" always present.
 * Persistence lives in storage.js (settings.aisles_by_shop, plus aisle_orders).
 */
import { DEFAULT_AISLES } from "./parse-recipe.js";

export { DEFAULT_AISLES };

export const OTHER_AISLE = "other";

export function normaliseAisleName(name) {
  return String(name || "").trim().replace(/\s+/g, " ");
}

export function isOtherAisle(name) {
  return normaliseAisleName(name).toLowerCase() === OTHER_AISLE;
}

export function displayAisleName(name) {
  const n = normaliseAisleName(name);
  if (isOtherAisle(n)) return "Other";
  return n;
}

export function normaliseAisleList(list) {
  const seen = new Set();
  const out = [];
  for (const raw of list || []) {
    const name = normaliseAisleName(raw);
    if (!name) continue;
    const key = name.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(isOtherAisle(name) ? OTHER_AISLE : name);
  }
  if (!out.some(isOtherAisle)) out.push(OTHER_AISLE);
  return out;
}

export function defaultAisleList() {
  return DEFAULT_AISLES.slice();
}

export function addAisle(list, name) {
  const clean = normaliseAisleName(name);
  if (!clean) return { ok: false, reason: "empty", list: normaliseAisleList(list) };
  if (isOtherAisle(clean)) return { ok: false, reason: "other", list: normaliseAisleList(list) };
  const current = normaliseAisleList(list);
  if (current.some((a) => a.toLowerCase() === clean.toLowerCase())) {
    return { ok: false, reason: "duplicate", list: current };
  }
  const otherAt = current.findIndex(isOtherAisle);
  const next = current.slice();
  if (otherAt >= 0) next.splice(otherAt, 0, clean);
  else next.push(clean);
  return { ok: true, list: normaliseAisleList(next), name: clean };
}

export function renameAisle(list, from, to) {
  const current = normaliseAisleList(list);
  const src = normaliseAisleName(from);
  const dest = normaliseAisleName(to);
  if (!src || isOtherAisle(src)) return { ok: false, reason: "other", list: current };
  if (!dest) return { ok: false, reason: "empty", list: current };
  if (isOtherAisle(dest)) return { ok: false, reason: "other", list: current };
  const idx = current.findIndex((a) => a.toLowerCase() === src.toLowerCase());
  if (idx < 0) return { ok: false, reason: "missing", list: current };
  const clash = current.some((a, i) => i !== idx && a.toLowerCase() === dest.toLowerCase());
  if (clash) return { ok: false, reason: "duplicate", list: current };
  const next = current.slice();
  next[idx] = dest;
  return { ok: true, list: normaliseAisleList(next), from: current[idx], to: dest };
}

export function removeAisle(list, name) {
  const current = normaliseAisleList(list);
  if (isOtherAisle(name)) return { ok: false, reason: "other", list: current };
  const key = normaliseAisleName(name).toLowerCase();
  if (!current.some((a) => a.toLowerCase() === key)) {
    return { ok: false, reason: "missing", list: current };
  }
  const next = current.filter((a) => a.toLowerCase() !== key);
  return { ok: true, list: normaliseAisleList(next), movedTo: OTHER_AISLE };
}

export function moveAisle(list, index, direction) {
  const current = normaliseAisleList(list);
  const j = index + (direction < 0 ? -1 : 1);
  if (index < 0 || index >= current.length || j < 0 || j >= current.length) {
    return { ok: false, reason: "bounds", list: current };
  }
  const next = current.slice();
  const tmp = next[index];
  next[index] = next[j];
  next[j] = tmp;
  return { ok: true, list: next };
}

export function aisleSelectOptions(list, selected) {
  const aisles = normaliseAisleList(list);
  const sel = normaliseAisleName(selected);
  const selKey = sel.toLowerCase();
  const known = aisles.some((a) => a.toLowerCase() === selKey);
  const options = aisles.map((a) => ({
    value: a,
    label: displayAisleName(a),
    selected: a.toLowerCase() === selKey,
  }));
  if (sel && !known && !isOtherAisle(sel)) {
    options.push({ value: sel, label: sel, selected: true });
  }
  return options;
}
