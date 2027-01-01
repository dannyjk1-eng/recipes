/**
 * v37: type-to-search recipe picker on Plan — pure logic.
 */
export const MAX_SUGGESTIONS = 6;

const DAYS = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];

export function normaliseSearch(value) {
  return String(value ?? "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/['’]/g, "")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
}

/** Singular forms worth comparing: potatoes → potato, curries → curry, tatties → tattie. */
export function wordForms(word) {
  const w = String(word || "");
  const out = new Set([w]);
  if (w.length < 4) return [...out];
  if (w.endsWith("ies")) {
    out.add(w.slice(0, -3) + "y");
    out.add(w.slice(0, -1));
  } else if (w.endsWith("ves")) {
    out.add(w.slice(0, -3) + "f");
  }
  if (w.endsWith("oes")) out.add(w.slice(0, -2));
  else if (/(ches|shes|sses|xes|zes)$/.test(w)) out.add(w.slice(0, -2));
  if (w.endsWith("s") && !w.endsWith("ss") && !w.endsWith("us")) out.add(w.slice(0, -1));
  if (w === "tatties" || w === "tatty" || w === "tattie") out.add("tattie");
  return [...out].filter((x) => x.length >= 3 || x === w);
}

/** 2 = matches the start of a word, 1 = substring, 0 = no match. */
export function fieldMatch(text, word) {
  const t = typeof text === "string" ? text : "";
  if (!t || !word) return 0;
  const forms = wordForms(word);
  const words = t.split(" ");
  for (const w of words) {
    if (w.startsWith(word)) return 2;
    for (const f of forms) if (f.length >= 3 && w.startsWith(f)) return 2;
    if (word.length >= 4) {
      for (const wf of wordForms(w)) {
        if (forms.includes(wf)) return 2;
      }
    }
  }
  if (t.includes(word)) return 1;
  for (const f of forms) if (f.length >= 3 && t.includes(f)) return 1;
  return 0;
}

const alpha = (a, b) => String(a || "").localeCompare(String(b || ""), "en-GB", { sensitivity: "base" });

function asText(v) {
  if (Array.isArray(v)) return v.map(asText).filter(Boolean).join(" ");
  if (v == null) return "";
  if (typeof v === "object") return asText(v.name || "");
  return String(v);
}

function recipeTags(r) {
  const kinds = { onthego: "Van lunch On the go", baby: "Baby weaning", base: "Base", hellofresh: "HelloFresh" };
  const cats = [r.category, r.categories].flat().filter(Boolean).map(asText);
  return [...new Set([
    ...(Array.isArray(r.groupMethods) ? r.groupMethods : []),
    ...(Array.isArray(r.groupTypes) ? r.groupTypes : []),
    ...cats,
    ...(Array.isArray(r.tags) ? r.tags : []).map(asText),
    kinds[r.kind] || "",
  ].map((x) => String(x || "").trim()).filter(Boolean))];
}

export function defaultDetail(r) {
  if (!r) return "";
  const methods = Array.isArray(r.groupMethods) ? r.groupMethods : [];
  const types = Array.isArray(r.groupTypes) ? r.groupTypes : [];
  return [...methods, ...types].slice(0, 3).join(" · ") || asText(r.kitNeeded || "") || "Recipe";
}

/** Search recipes. Every query word must match somewhere. Best first, then alphabetical. */
export function searchPlanRecipes(recipes, query, limit = MAX_SUGGESTIONS) {
  const q = normaliseSearch(query);
  if (!q) return [];
  const words = q.split(" ").filter(Boolean);
  const out = [];
  for (const r of recipes || []) {
    if (!r || r.kind === "washing") continue;
    const title = normaliseSearch(r.title);
    const tags = recipeTags(r).map((t) => ({ raw: t, text: normaliseSearch(t) }));
    const ings = (Array.isArray(r.ingredients) ? r.ingredients : []).map((i) => {
      const raw = asText(i);
      const original = i && typeof i === "object" ? asText(i.originalText || i.original_text || "") : "";
      return { raw: raw || original, text: normaliseSearch(raw + " " + original) };
    });
    let score = 0;
    let titleWords = 0;
    let ok = true;
    const matchedIngs = [];
    const matchedTags = [];
    for (const w of words) {
      const tm = fieldMatch(title, w);
      if (tm) {
        titleWords += 1;
        score += tm === 2 ? 100 : 80;
        continue;
      }
      const tag = tags.find((t) => fieldMatch(t.text, w) === 2) || tags.find((t) => fieldMatch(t.text, w));
      if (tag) {
        score += fieldMatch(tag.text, w) === 2 ? 60 : 55;
        matchedTags.push(tag.raw);
        continue;
      }
      const ing = ings.find((i) => fieldMatch(i.text, w) === 2) || ings.find((i) => fieldMatch(i.text, w));
      if (ing) {
        score += fieldMatch(ing.text, w) === 2 ? 40 : 35;
        matchedIngs.push(ing.raw);
        continue;
      }
      ok = false;
      break;
    }
    if (!ok) continue;
    const exact = title === q;
    let detail = defaultDetail(r);
    if (matchedIngs.length) {
      const base = Array.isArray(r.groupMethods) && r.groupMethods.length ? r.groupMethods[0] + " · " : "";
      detail = `${base}Contains ${[...new Set(matchedIngs)].slice(0, 2).join(", ")}`;
    } else if (matchedTags.length) {
      detail = [...new Set([...matchedTags, ...(Array.isArray(r.groupMethods) ? r.groupMethods : [])])].slice(0, 3).join(" · ");
    }
    out.push({ recipe: r, score, titleWords, exact, detail });
  }
  out.sort((a, b) =>
    Number(b.exact) - Number(a.exact)
    || b.titleWords - a.titleWords
    || b.score - a.score
    || alpha(a.recipe.title, b.recipe.title));
  return limit > 0 ? out.slice(0, limit) : out;
}

/** The recipe whose title is the same as the typed text, ignoring case and punctuation. */
export function exactTitleMatch(allRecipes, query) {
  const recipes = (allRecipes || []).filter((r) => !(r && r.kind === "washing"));
  const raw = String(query ?? "").replace(/\s+/g, " ").trim();
  if (!raw) return null;
  const list = recipes || [];
  const direct = list.find((r) => r && String(r.title || "").replace(/\s+/g, " ").trim().toLowerCase() === raw.toLowerCase());
  if (direct) return direct;
  const q = normaliseSearch(raw);
  if (!q) return null;
  return list.find((r) => r && normaliseSearch(r.title) === q) || null;
}

export function cleanPlanText(value) {
  return String(value ?? "").replace(/\s+/g, " ").trim().slice(0, 80);
}

/** What pressing Enter / Done does. forceTyped is the "Add … as a meal" row. */
export function resolvePlanEntry(recipes, query, { forceTyped = false } = {}) {
  const text = cleanPlanText(query);
  if (!text) return null;
  if (!forceTyped) {
    const r = exactTitleMatch(recipes, text);
    if (r) return { type: "recipe", id: r.id, recipe: r };
  }
  return { type: "meal", text };
}

export function typedMealLabel(query) {
  const text = cleanPlanText(query);
  return text ? `Add "${text}" as a meal` : "";
}

/**
 * Recently planned recipe ids, most recent first.
 * slotsOf reads a plan row into { breakfast, lunch, dinner }.
 * Weeks after the current one are used only if there is room, after current and past weeks.
 */
export function recentPlannedIds(rows, slotsOf, currentWeek = "") {
  const list = (rows || []).filter(Boolean);
  const dayIndex = (d) => Math.max(0, DAYS.indexOf(d));
  const later = (r) => Boolean(currentWeek && String(r.week_start || "") > currentWeek);
  const sorted = [...list].sort((a, b) => {
    const la = later(a), lb = later(b);
    if (la !== lb) return la ? 1 : -1;
    if (la && lb) {
      // Future weeks: nearest first.
      return String(a.week_start || "").localeCompare(String(b.week_start || "")) || dayIndex(a.day) - dayIndex(b.day);
    }
    return String(b.week_start || "").localeCompare(String(a.week_start || "")) || dayIndex(b.day) - dayIndex(a.day);
  });
  const ids = [];
  const seen = new Set();
  for (const row of sorted) {
    const slots = slotsOf ? slotsOf(row) : row.slots || {};
    const entries = [];
    for (const s of ["dinner", "lunch", "breakfast"]) entries.push(...[...((slots && slots[s]) || [])].reverse());
    for (const e of entries) {
      if (e && e.t === "r" && e.id && !seen.has(String(e.id))) {
        seen.add(String(e.id));
        ids.push(String(e.id));
      }
    }
  }
  return ids;
}

/** Shortcuts shown when the box is empty: recent, then favourites, otherwise A–Z. */
export function planShortcuts(recipes, recentIds = [], favouriteIds = [], limit = MAX_SUGGESTIONS) {
  const byId = new Map((recipes || []).filter((r) => r && r.kind !== "washing").map((r) => [String(r.id), r]));
  const seen = new Set();
  const items = [];
  const take = (ids, source) => {
    for (const id of ids || []) {
      if (items.length >= limit) break;
      const key = String(id || "");
      const r = byId.get(key);
      if (!r || seen.has(key)) continue;
      seen.add(key);
      items.push({ recipe: r, source, detail: defaultDetail(r) });
    }
  };
  take(recentIds, "recent");
  take(favouriteIds, "favourite");
  if (!items.length) {
    const sorted = [...byId.values()].sort((a, b) => alpha(a.title, b.title));
    return { heading: "Recipes A–Z", items: sorted.slice(0, limit).map((r) => ({ recipe: r, source: "all", detail: defaultDetail(r) })) };
  }
  return { heading: items[0].source === "recent" ? "Recent" : "Favourites", items };
}

/** v38: track the on-screen keyboard. Only a return to full height after shrinking counts as dismissal. */
export function keyboardState(height, width = 0) {
  return { base: height, open: false, width };
}

export function trackKeyboard(prev, { height, innerHeight = height, width = 0, scale = 1 }) {
  if (!prev) return { state: keyboardState(Math.max(height, innerHeight), width), dismissed: false };
  if (scale > 1.01) return { state: prev, dismissed: false };
  if (prev.width && width && Math.abs(width - prev.width) > 80) {
    return { state: keyboardState(Math.max(height, innerHeight), width), dismissed: false };
  }
  if (!prev.open) {
    const base = Math.max(prev.base || 0, height, innerHeight);
    if (base - height > 120) return { state: { base, open: true, width: width || prev.width }, dismissed: false };
    return { state: { base, open: false, width: width || prev.width }, dismissed: false };
  }
  if (height >= prev.base - 80) {
    return { state: { base: Math.max(prev.base, height), open: false, width: width || prev.width }, dismissed: true };
  }
  return { state: prev, dismissed: false };
}
