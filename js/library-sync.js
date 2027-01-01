/**
 * v32: source website links and the one-tap "Sync recipes" merge link.
 * Pure functions so they can be unit tested.
 */

export const LIBRARY_SYNC_TYPE = "library-sync";
export const LIBRARY_SYNC_VERSION = 1;
/** The short-link worker rejects a z longer than 100 KB (cloudflare/worker.js SHORT_MAX_BYTES). */
export const SHORT_MAX_Z = 100 * 1024;
/** Long links go in a message; keep them well under typical chat limits. */
export const LONG_LINK_MAX = 30000;

/** A safe http(s) URL object, or null. */
export function safeSourceUrl(raw) {
  const s = String(raw || "").trim();
  if (!s) return null;
  try {
    const u = new URL(s);
    if (u.protocol !== "http:" && u.protocol !== "https:") return null;
    if (!u.hostname) return null;
    return u;
  } catch {
    return null;
  }
}

/** "https://www.bbcgoodfood.com/recipes/x" -> "bbcgoodfood.com"; "" if not a safe web link. */
export function sourceHost(raw) {
  const u = safeSourceUrl(raw);
  if (!u) return "";
  return u.hostname.toLowerCase().replace(/^www\./, "");
}

export function sourceHref(raw) {
  const u = safeSourceUrl(raw);
  return u ? u.href : "";
}

/** Compare source links ignoring protocol, www, trailing slash and case of the host. */
export function sourceKey(raw) {
  const u = safeSourceUrl(raw);
  if (!u) return "";
  return (u.hostname.toLowerCase().replace(/^www\./, "") + u.pathname.replace(/\/+$/, "") + u.search).toLowerCase();
}

export function titleKeySync(title) {
  return String(title || "").toLowerCase().replace(/\s+/g, " ").trim();
}

function kindOf(r) {
  const k = r && r.kind;
  return k === "base" || k === "baby" || k === "onthego" || k === "hellofresh" || k === "washing" ? k : "meal";
}

function ingredientNames(r) {
  return new Set((Array.isArray(r?.ingredients) ? r.ingredients : [])
    .map((i) => String((i && typeof i === "object" ? i.name : i) || "").toLowerCase().replace(/[^a-z0-9 ]+/g, " ").replace(/\s+/g, " ").trim())
    .filter(Boolean));
}

/** Share of ingredient names in common (0–1). */
export function ingredientOverlap(a, b) {
  const A = ingredientNames(a);
  const B = ingredientNames(b);
  if (!A.size || !B.size) return 0;
  let common = 0;
  for (const n of A) if (B.has(n)) common += 1;
  return common / Math.min(A.size, B.size);
}

/** Built-in NHS weaning recipes are on every phone already, so they don't travel. */
export function isBuiltInNhs(r) {
  return Boolean(r && r.source === "nhs-seed");
}

function compactIngredient(ing) {
  if (typeof ing === "string") return ing;
  if (!ing || typeof ing !== "object") return null;
  const out = {};
  for (const k of ["name", "quantity", "unit", "aisle", "note", "optional", "originalText"]) {
    if (ing[k] != null && ing[k] !== "" && ing[k] !== false) out[k] = ing[k];
  }
  return out.name || out.originalText ? out : null;
}

/** One recipe packed for the sync link. Photos (inline base64) are left out to keep the link small. */
export function packRecipe(r) {
  const out = {
    id: String(r.id || ""),
    title: String(r.title || ""),
    servings: r.servings || 4,
    ingredients: (Array.isArray(r.ingredients) ? r.ingredients : []).map(compactIngredient).filter(Boolean),
    method: Array.isArray(r.method) ? r.method.join("\n") : String(r.method || ""),
    tags: Array.isArray(r.tags) ? r.tags.filter(Boolean) : [],
    kind: kindOf(r),
  };
  const src = sourceHref(r.source_url || r.sourceUrl);
  if (src) out.sourceUrl = src;
  for (const k of ["subtype", "yieldText", "storageNote", "stageId", "ageLabel", "checkedDate", "potSize", "pressureRelease", "kitNeeded", "description"]) {
    const snake = k.replace(/[A-Z]/g, (c) => "_" + c.toLowerCase());
    const v = r[k] ?? r[snake];
    if (v != null && v !== "") out[k] = v;
  }
  if (Array.isArray(r.componentIds) && r.componentIds.length) out.componentIds = r.componentIds.filter(Boolean);
  else if (Array.isArray(r.component_ids) && r.component_ids.length) out.componentIds = r.component_ids.filter(Boolean);
  if (Array.isArray(r.groupMethods)) out.groupMethods = r.groupMethods;
  if (Array.isArray(r.groupTypes)) out.groupTypes = r.groupTypes;
  if (r.groupTagsManual) out.groupTagsManual = true;
  const comments = (Array.isArray(r.comments) ? r.comments : []).filter((c) => c && (c.text || typeof c === "string"));
  if (comments.length) out.comments = comments;
  return out;
}

export function buildLibrarySyncPayload(recipes, from = "") {
  const list = (Array.isArray(recipes) ? recipes : []).filter((r) => r && r.title && !isBuiltInNhs(r));
  const payload = {
    // keepAll marks it as a shared bundle (not a Choose swipe link) for the short-link opener.
    keepAll: true,
    type: LIBRARY_SYNC_TYPE,
    librarySync: true,
    version: LIBRARY_SYNC_VERSION,
    recipes: list.map(packRecipe),
  };
  if (from) payload.from = String(from).slice(0, 40);
  return payload;
}

export function isLibrarySync(parsed) {
  return Boolean(parsed && typeof parsed === "object" && !Array.isArray(parsed) && (parsed.librarySync === true || parsed.type === LIBRARY_SYNC_TYPE) && Array.isArray(parsed.recipes));
}

/**
 * Work out which incoming recipes are new and which are already on this phone.
 * Duplicate if: same id; or same title and same kind; or same title and same source link;
 * or same title and mostly the same ingredients. Repeats inside the link count once.
 * Never plans any deletion.
 */
export function planLibraryMerge(incoming, existing) {
  const have = Array.isArray(existing) ? existing.filter((r) => r && r.title) : [];
  const ids = new Set(have.map((r) => r.id).filter(Boolean));
  const news = [];
  const duplicates = [];
  const seenInLink = [];
  for (const r of Array.isArray(incoming) ? incoming : []) {
    if (!r || typeof r !== "object" || !String(r.title || "").trim()) continue;
    const dupExisting = isDuplicate(r, have, ids);
    const dupInLink = !dupExisting && isDuplicate(r, seenInLink, new Set(seenInLink.map((x) => x.id).filter(Boolean)));
    if (dupExisting || dupInLink) duplicates.push(r);
    else { news.push(r); seenInLink.push(r); }
  }
  return { total: news.length + duplicates.length, news, duplicates };
}

function isDuplicate(r, pool, ids) {
  if (r.id && ids.has(r.id)) return true;
  const k = titleKeySync(r.title);
  const src = sourceKey(r.sourceUrl || r.source_url);
  for (const e of pool) {
    const ek = titleKeySync(e.title);
    const esrc = sourceKey(e.sourceUrl || e.source_url);
    if (src && esrc && src === esrc && ek === k) return true;
    if (ek !== k) continue;
    if (kindOf(e) === kindOf(r)) return true;
    if (ingredientOverlap(r, e) >= 0.6) return true;
  }
  return false;
}

export function mergeFlash(added, skipped) {
  if (!added) return `No new recipes to add (${skipped} already on your phone).`;
  return `Added ${added} new recipe${added === 1 ? "" : "s"}${skipped ? ` (${skipped} already on your phone skipped)` : ""}.`;
}
