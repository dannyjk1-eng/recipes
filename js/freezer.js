/**
 * v36: Freezer inventory — pure logic.
 * Stored in the IndexedDB meta store (see storage.js) so backups include it.
 */
import { shoppingName, aliasKey } from "./shop-name.js";

export const FREEZER_META = "freezer_v36";
export const MAX_HISTORY = 50;
export const OLD_DAYS = 90;

export const CATEGORIES = [
  { value: "meat", label: "Meat & fish" },
  { value: "batch", label: "Batch meals" },
  { value: "veg", label: "Veg & fruit" },
  { value: "bread", label: "Bread & baking" },
  { value: "other", label: "Other" },
];

export function categoryLabel(value) {
  return (CATEGORIES.find((c) => c.value === value) || CATEGORIES[4]).label;
}

export function cleanCategory(value) {
  return CATEGORIES.some((c) => c.value === value) ? value : "other";
}

export function cleanName(value) {
  return String(value ?? "").replace(/\s+/g, " ").trim().slice(0, 80);
}

export function cleanNote(value) {
  return String(value ?? "").replace(/\s+/g, " ").trim().slice(0, 40);
}

export function cleanCount(value) {
  const n = Math.round(Number(value));
  if (!Number.isFinite(n)) return 1;
  return Math.min(99, Math.max(1, n));
}

const isIsoDate = (s) => /^\d{4}-\d{2}-\d{2}$/.test(String(s || ""));

export function localToday(date = new Date()) {
  const p = (n) => String(n).padStart(2, "0");
  return `${date.getFullYear()}-${p(date.getMonth() + 1)}-${p(date.getDate())}`;
}

export function cleanDate(value, fallback = localToday()) {
  return isIsoDate(value) ? value : fallback;
}

let counter = 0;
export function newFreezerId() {
  counter += 1;
  return "fz" + Date.now().toString(36) + counter.toString(36) + Math.random().toString(36).slice(2, 6);
}

function cleanItem(raw, history = false) {
  if (!raw || typeof raw !== "object") return null;
  const name = cleanName(raw.name);
  if (!name) return null;
  const item = {
    id: String(raw.id || newFreezerId()),
    name,
    count: cleanCount(raw.count),
    note: cleanNote(raw.note),
    category: cleanCategory(raw.category),
    frozen_date: cleanDate(raw.frozen_date),
    created_at: String(raw.created_at || ""),
  };
  if (history) item.taken_out_at = String(raw.taken_out_at || "");
  // v40: portions frozen from a recipe link back to it.
  if (raw.recipe_id) item.recipe_id = String(raw.recipe_id);
  return item;
}

export function emptyFreezer() {
  return { items: [], history: [] };
}

export function normaliseFreezer(raw) {
  const out = emptyFreezer();
  if (!raw || typeof raw !== "object") return out;
  const seen = new Set();
  for (const r of Array.isArray(raw.items) ? raw.items : []) {
    const it = cleanItem(r);
    if (it && !seen.has(it.id)) { seen.add(it.id); out.items.push(it); }
  }
  for (const r of Array.isArray(raw.history) ? raw.history : []) {
    const it = cleanItem(r, true);
    if (it) out.history.push(it);
  }
  out.history = sortHistory(out.history).slice(0, MAX_HISTORY);
  return out;
}

export function sortItems(items) {
  return [...(items || [])].sort((a, b) => String(a.frozen_date).localeCompare(String(b.frozen_date)) || String(a.created_at).localeCompare(String(b.created_at)));
}

export function sortHistory(history) {
  return [...(history || [])].sort((a, b) => String(b.taken_out_at).localeCompare(String(a.taken_out_at)));
}

export function addItem(state, input, now = new Date()) {
  const next = normaliseFreezer(state);
  const name = cleanName(input?.name);
  if (!name) return { state: next, item: null };
  const item = {
    id: newFreezerId(),
    name,
    count: cleanCount(input.count),
    note: cleanNote(input.note),
    category: cleanCategory(input.category),
    frozen_date: cleanDate(input.frozen_date, localToday(now)),
    created_at: now.toISOString(),
  };
  if (input.recipe_id) item.recipe_id = String(input.recipe_id);
  next.items.push(item);
  return { state: next, item };
}

function moveToHistory(next, item, count, now) {
  next.history = sortHistory([{ ...item, count, taken_out_at: now.toISOString() }, ...next.history]).slice(0, MAX_HISTORY);
}

/** Take the whole entry out. */
export function takeOut(state, id, now = new Date()) {
  const next = normaliseFreezer(state);
  const item = next.items.find((i) => i.id === id);
  if (!item) return { state: next, moved: null };
  next.items = next.items.filter((i) => i.id !== id);
  moveToHistory(next, item, item.count, now);
  return { state: next, moved: item };
}

/** Change count by delta. Going below 1 moves the entry to Recently taken out. */
export function changeCount(state, id, delta, now = new Date()) {
  const next = normaliseFreezer(state);
  const item = next.items.find((i) => i.id === id);
  if (!item) return { state: next, moved: null };
  const n = item.count + Number(delta || 0);
  if (n < 1) return takeOut(next, id, now);
  item.count = Math.min(99, n);
  return { state: next, moved: null };
}

/** Put a taken-out entry back with its original frozen date and count. */
export function putBack(state, historyId) {
  const next = normaliseFreezer(state);
  const h = next.history.find((i) => i.id === historyId);
  if (!h) return { state: next, item: null };
  next.history = next.history.filter((i) => i.id !== historyId);
  const { taken_out_at, ...item } = h;
  if (next.items.some((i) => i.id === item.id)) item.id = newFreezerId();
  next.items.push(item);
  return { state: next, item };
}

export function clearHistory(state) {
  const next = normaliseFreezer(state);
  next.history = [];
  return next;
}

export function filterItems(items, query, category) {
  const words = String(query || "").toLowerCase().split(/\s+/).filter(Boolean);
  return sortItems(items).filter((i) => {
    if (category && category !== "all" && i.category !== category) return false;
    const hay = `${i.name} ${i.note}`.toLowerCase();
    return words.every((w) => hay.includes(w));
  });
}

function dayNumber(iso) {
  const [y, m, d] = String(iso).split("-").map(Number);
  return Math.round(Date.UTC(y, m - 1, d) / 86400000);
}

export function daysFrozen(frozenDate, today = localToday()) {
  if (!isIsoDate(frozenDate) || !isIsoDate(today)) return 0;
  return Math.max(0, dayNumber(today) - dayNumber(frozenDate));
}

export function isOld(frozenDate, today = localToday()) {
  return daysFrozen(frozenDate, today) >= OLD_DAYS;
}

export function ageText(frozenDate, today = localToday()) {
  const d = daysFrozen(frozenDate, today);
  if (d <= 0) return "Today";
  if (d === 1) return "Yesterday";
  if (d < 14) return `${d} days ago`;
  if (d < 60) { const w = Math.floor(d / 7); return `${w} weeks ago`; }
  const months = Math.floor(d / 30.44);
  if (months < 24) return `${months} month${months === 1 ? "" : "s"} ago`;
  const years = Math.floor(d / 365.25);
  return `${years} years ago`;
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** "12 Dec", or "12 Dec 2025" when not this year. */
export function shortUkDate(iso, today = localToday()) {
  if (!isIsoDate(iso)) return "";
  const [y, m, d] = iso.split("-").map(Number);
  return `${d} ${MONTHS[m - 1]}${String(y) === String(today).slice(0, 4) ? "" : ` ${y}`}`;
}

/* ---- matching against the shopping list ---- */

function singular(word) {
  if (word.length <= 3) return word;
  if (/ies$/.test(word)) return word.slice(0, -3) + "y";
  if (/(ches|shes|sses|xes|oes)$/.test(word)) return word.slice(0, -2);
  if (/ss$/.test(word)) return word;
  if (/s$/.test(word)) return word.slice(0, -1);
  return word;
}

/** Plain-name key: tidied shopping name, lower case, words singularised. */
export function matchKey(name) {
  const raw = cleanName(name);
  if (!raw) return "";
  let tidy = raw;
  try { tidy = shoppingName(raw).name || raw; } catch { tidy = raw; }
  const key = aliasKey(tidy) || aliasKey(raw);
  return key.split(" ").filter(Boolean).map(singular).join(" ");
}

export function namesMatch(a, b) {
  const ka = matchKey(a);
  const kb = matchKey(b);
  if (!ka || !kb) return false;
  if (ka.replace(/\s/g, "").length < 3 || kb.replace(/\s/g, "").length < 3) return false;
  return ka === kb;
}

/**
 * Freezer stock matching a shopping-list name.
 * @returns {{count:number, oldest:string, entries:Array}|null}
 */
export function freezerMatch(listName, items) {
  const entries = (items || []).filter((i) => i && namesMatch(listName, i.name));
  if (!entries.length) return null;
  const count = entries.reduce((s, i) => s + cleanCount(i.count), 0);
  const oldest = sortItems(entries)[0].frozen_date;
  return { count, oldest, entries };
}

export function freezerBadgeText(match, today = localToday()) {
  if (!match) return "";
  return `❄ In freezer · ${match.count} (${shortUkDate(match.oldest, today)})`;
}
