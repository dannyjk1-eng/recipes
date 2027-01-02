/**
 * v28: Plan helpers — day locations, the current week, and the "update ready" check.
 * Pure functions so they can be unit tested.
 */

const pad = (n) => String(n).padStart(2, "0");

/** Local calendar date as YYYY-MM-DD (not UTC, so late evenings don't slip a day). */
export function localIsoDate(date = new Date()) {
  const d = new Date(date);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

/** Monday of the week containing `date`, in local time. Weeks run Monday–Sunday. */
export function mondayLocal(date = new Date()) {
  const d = new Date(date);
  d.setHours(12, 0, 0, 0);
  d.setDate(d.getDate() - ((d.getDay() + 6) % 7));
  return localIsoDate(d);
}

export function addDaysIso(iso, n) {
  const d = new Date(iso + "T12:00:00");
  d.setDate(d.getDate() + n);
  return localIsoDate(d);
}

/** "This week", "Last week", "Next week", "In 3 weeks", "2 weeks ago". */
export function weekRelation(week, current) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(week || "") || !/^\d{4}-\d{2}-\d{2}$/.test(current || "")) return "";
  const diff = Math.round((new Date(week + "T12:00:00") - new Date(current + "T12:00:00")) / (7 * 86400000));
  if (diff === 0) return "This week";
  if (diff === -1) return "Last week";
  if (diff === 1) return "Next week";
  return diff > 0 ? `In ${diff} weeks` : `${-diff} weeks ago`;
}

/**
 * Should Plan jump to the new current week when the app comes back to the foreground?
 * Only when the current week rolled over AND the user is looking at the week that was
 * current before (not a week they browsed to on purpose).
 */
export function shouldAdvanceWeek({ openedWeek, nowWeek, viewingWeek, onPlan }) {
  if (!onPlan) return false;
  if (!openedWeek || !nowWeek || openedWeek === nowWeek) return false;
  return viewingWeek === openedWeek;
}

/** On a fresh load, a Plan address that names a week is reset to this week. */
export function planLoadHash(hash) {
  const h = String(hash || "");
  if (!/^#\/plan\?/.test(h)) return h;
  const params = new URLSearchParams(h.slice(h.indexOf("?") + 1));
  if (!params.has("week")) return h;
  params.delete("week");
  const rest = params.toString();
  return "#/plan" + (rest ? "?" + rest : "");
}

/* ---- locations ---- */

export const MAX_RECENT_LOCATIONS = 12;
export const MAX_LOCATION_LENGTH = 60;

export function cleanLocation(value) {
  return String(value ?? "").replace(/\s+/g, " ").trim().slice(0, MAX_LOCATION_LENGTH);
}

const locKey = (s) => cleanLocation(s).toLowerCase();

/**
 * Remember a location. Each entry is { name, count, at }. Most used first, then most recent.
 * Matching ignores case; the newest spelling is kept.
 */
export function rememberLocation(list, value, now = Date.now()) {
  const name = cleanLocation(value);
  const all = Array.isArray(list) ? list.filter((x) => x && cleanLocation(x.name)) : [];
  if (!name) return sortLocations(all);
  const k = locKey(name);
  const prev = all.find((x) => locKey(x.name) === k);
  const rest = all.filter((x) => locKey(x.name) !== k);
  return sortLocations([{ name, count: (prev?.count || 0) + 1, at: now }, ...rest]).slice(0, MAX_RECENT_LOCATIONS);
}

export function sortLocations(list) {
  return [...(list || [])].sort((a, b) => (b.count || 0) - (a.count || 0) || (b.at || 0) - (a.at || 0));
}

/** Suggestion names, leaving out the one already typed in this box. */
export function locationSuggestions(list, current = "", limit = 6) {
  const k = locKey(current);
  return sortLocations((list || []).filter((x) => x && cleanLocation(x.name) && locKey(x.name) !== k))
    .map((x) => cleanLocation(x.name))
    .slice(0, limit);
}

/** "Sun: Roast chicken (Danny's Parents)" */
export function planDayLine(shortDay, title, location) {
  const loc = cleanLocation(location);
  return `${shortDay}: ${title || "–"}${loc ? ` (${loc})` : ""}`;
}

/* ---- update check ---- */

export const UPDATE_CHECK_INTERVAL_MS = 30 * 60 * 1000;

export function shouldCheckForUpdate(lastCheck, now = Date.now(), online = true) {
  if (!online) return false;
  if (!lastCheck) return true;
  return now - lastCheck >= UPDATE_CHECK_INTERVAL_MS;
}

/** Read APP_VERSION out of the js/version.js text. */
export function parseAppVersion(text) {
  const m = String(text || "").match(/APP_VERSION\s*=\s*(\d+)/);
  return m ? Number(m[1]) : null;
}

/**
 * Is a newer version ready? A waiting worker (installed while this page is controlled),
 * or a live version.js with a higher APP_VERSION. Never when offline.
 */
export function updateAvailable({ online = true, hasWaiting = false, liveVersion = null, currentVersion = 0 } = {}) {
  if (!online) return false;
  if (hasWaiting) return true;
  return Number.isFinite(liveVersion) && liveVersion > Number(currentVersion || 0);
}

/* ---- v29: saved locations dropdown ---- */

export const HOME_LOCATION = "Home";
export const ADD_LOCATION_VALUE = "__add_location__";
export const MAX_SAVED_LOCATIONS = 50;

/** Saved custom locations as plain names: trimmed, no blanks, no "Home", unique ignoring case, kept in added order. */
export function normaliseSavedLocations(list) {
  const out = [];
  const seen = new Set(["home"]);
  for (const item of Array.isArray(list) ? list : []) {
    const name = cleanLocation(typeof item === "string" ? item : item?.name);
    if (!name) continue;
    const k = name.toLowerCase();
    if (seen.has(k)) continue;
    seen.add(k);
    out.push(name);
    if (out.length >= MAX_SAVED_LOCATIONS) break;
  }
  return out;
}

/** Find the saved spelling of a name (Home, or a custom one), or "" if unknown. */
export function matchSavedLocation(list, value) {
  const name = cleanLocation(value);
  if (!name) return "";
  const k = name.toLowerCase();
  if (k === "home") return HOME_LOCATION;
  return normaliseSavedLocations(list).find((x) => x.toLowerCase() === k) || "";
}

/**
 * Add a typed location. Returns { list, name, added }:
 * name is the spelling to select ("Home" or the existing spelling if it matches ignoring case),
 * added is true only when a new custom location was stored. Empty input gives name "".
 */
export function addSavedLocation(list, value) {
  const saved = normaliseSavedLocations(list);
  const name = cleanLocation(value);
  if (!name) return { list: saved, name: "", added: false };
  const existing = matchSavedLocation(saved, name);
  if (existing) return { list: saved, name: existing, added: false };
  return { list: normaliseSavedLocations([...saved, name]), name, added: true };
}

/** Remove a custom location from the saved list. "Home" can never be removed. */
export function removeSavedLocation(list, value) {
  const saved = normaliseSavedLocations(list);
  const k = cleanLocation(value).toLowerCase();
  if (!k || k === "home") return saved;
  return saved.filter((x) => x.toLowerCase() !== k);
}

/**
 * One-off migration from v28: merge v28 recent locations ({ name, count, at }, most used first)
 * and any locations already saved on plan days into the saved list.
 */
export function seedSavedLocations(saved, recent, dayLocations) {
  let list = normaliseSavedLocations(saved);
  const recentNames = sortLocations((Array.isArray(recent) ? recent : []).filter((x) => x && (typeof x === "string" || cleanLocation(x.name))))
    .map((x) => (typeof x === "string" ? x : x.name));
  for (const n of [...recentNames, ...(Array.isArray(dayLocations) ? dayLocations : [])]) {
    list = addSavedLocation(list, n).list;
  }
  return list;
}

/**
 * Dropdown options for one day: Home, saved custom locations, then the day's own location if it is
 * no longer in the saved list (so it is never hidden). Returns { options, selected }.
 */
export function locationDropdownOptions(saved, dayLocation) {
  const options = [HOME_LOCATION, ...normaliseSavedLocations(saved)];
  const day = cleanLocation(dayLocation);
  let selected = "";
  if (day) {
    const hit = options.find((x) => x.toLowerCase() === day.toLowerCase());
    if (hit) selected = hit;
    else { options.push(day); selected = day; }
  }
  return { options, selected };
}

/* ---- v34: breakfast, lunch and dinner slots, and typed meals ---- */

export const MEAL_SLOTS = ["breakfast", "lunch", "dinner"];
export const SLOT_LABEL = { breakfast: "Breakfast", lunch: "Lunch", dinner: "Dinner" };

export function cleanMealText(value) {
  return String(value ?? "").replace(/\s+/g, " ").trim().slice(0, 80);
}

function cleanUsesUp(list) {
  if (!Array.isArray(list) || !list.length) return null;
  const out = [];
  for (const item of list) {
    if (!item || typeof item !== "object") continue;
    const label = String(item.label || "").trim().slice(0, 80);
    if (!label) continue;
    out.push({
      food: String(item.food || "").trim().slice(0, 60),
      label,
      fromDay: String(item.fromDay || "").trim().slice(0, 16),
    });
    if (out.length >= 4) break;
  }
  return out.length ? out : null;
}

function attachMeta(base, e) {
  const port = Number(e.portions);
  if (Number.isFinite(port) && port >= 1 && port <= 20) base.portions = Math.round(port);
  if (e.locked === true) base.locked = true;
  if (e.manual === true) base.manual = true;
  const uses = cleanUsesUp(e.usesUp);
  if (uses) base.usesUp = uses;
  return base;
}

function hasEntryMeta(e) {
  return Boolean(e && (e.portions != null || e.locked || e.manual || (Array.isArray(e.usesUp) && e.usesUp.length)));
}

function cleanEntry(e) {
  if (!e || typeof e !== "object") return null;
  if (e.t === "m") {
    const text = cleanMealText(e.text);
    return text ? attachMeta({ t: "m", text }, e) : null;
  }
  if (e.t === "r" && typeof e.id === "string" && e.id) return attachMeta({ t: "r", id: e.id }, e);
  return null;
}

/**
 * Read a day's slots. Older rows (recipe_id / recipe_ids, no slots) are all dinner.
 * If an older app changed the dinner recipes afterwards, the legacy ids win for dinner recipes,
 * and typed dinner meals are kept.
 * @param {object|null} row
 * @param {(row:object)=>string[]} legacyIds storage.dayRecipeIds
 */
export function readDaySlots(row, legacyIds) {
  const out = { breakfast: [], lunch: [], dinner: [] };
  if (!row) return out;
  const legacy = legacyIds(row);
  const raw = row.slots && typeof row.slots === "object" && !Array.isArray(row.slots) ? row.slots : null;
  if (!raw) {
    out.dinner = legacy.map((id) => ({ t: "r", id }));
    return out;
  }
  for (const s of MEAL_SLOTS) out[s] = (Array.isArray(raw[s]) ? raw[s] : []).map(cleanEntry).filter(Boolean);
  const dinnerIds = out.dinner.filter((e) => e.t === "r").map((e) => e.id);
  if (legacy.join("|") !== dinnerIds.join("|")) {
    const typed = out.dinner.filter((e) => e.t === "m");
    out.dinner = [...legacy.map((id) => ({ t: "r", id })), ...typed];
  }
  return out;
}

/** Put slots on a row, mirroring dinner recipe ids into recipe_id / recipe_ids for older apps. */
export function writeDaySlots(row, slots) {
  const next = { ...row };
  const clean = {};
  for (const s of MEAL_SLOTS) clean[s] = (slots[s] || []).map(cleanEntry).filter(Boolean);
  const dinnerIds = [...new Set(clean.dinner.filter((e) => e.t === "r").map((e) => e.id))];
  next.recipe_id = dinnerIds[0] || "";
  if (dinnerIds.length > 1) next.recipe_ids = dinnerIds;
  else delete next.recipe_ids;
  if (!dinnerIds.length) next.notes = "";
  if (clean.breakfast.length || clean.lunch.length || clean.dinner.some((e) => e.t === "m" || hasEntryMeta(e))) next.slots = clean;
  else delete next.slots;
  return next;
}

export function slotHasEntries(slots) {
  return MEAL_SLOTS.some((s) => (slots[s] || []).length);
}

/** All recipe ids on a day, across slots, in breakfast → lunch → dinner order. */
export function slotRecipeIds(slots) {
  return MEAL_SLOTS.flatMap((s) => (slots[s] || []).filter((e) => e.t === "r").map((e) => e.id));
}

export function entryLabel(e, titleOf) {
  if (!e) return "";
  return e.t === "m" ? e.text : (titleOf(e.id) || "");
}
