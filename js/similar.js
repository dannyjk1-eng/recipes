/**
 * v20: duplicate / similarity check for suggestions and imported bundles.
 * Compares a candidate recipe with the recipe bank using a normalised title
 * plus ingredient-name overlap (Jaccard), with a little help from title words.
 */

const STOP = new Set(["and", "with", "the", "of", "in", "a", "style", "easy", "best"]);
const TITLE_GENERIC = new Set([...STOP, "instant", "pot", "slow", "cooker", "one", "pan", "traybake"]);

export function normaliseTitle(title) {
  return String(title || "")
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/&/g, " and ")
    .replace(/[^a-z0-9 ]+/g, " ")
    .split(/\s+/)
    .filter((w) => w && !STOP.has(w))
    .map(singular)
    .join(" ");
}

function singular(w) {
  if (w.length > 3 && w.endsWith("ies")) return w.slice(0, -3) + "y";
  if (w.length > 3 && w.endsWith("oes")) return w.slice(0, -2);
  if (w.length > 3 && w.endsWith("s") && !w.endsWith("ss")) return w.slice(0, -1);
  return w;
}

const ING_SKIP = new Set(["salt", "pepper", "black pepper", "water", "ice", "olive oil", "oil", "vegetable oil", "sunflower oil", "rapeseed oil", "butter"]);
const ING_DROP_WORDS = new Set(["fresh", "dried", "ground", "chopped", "large", "small", "lean", "boneless", "skinless", "raw", "cooked", "tinned", "frozen", "light", "low", "fat", "half", "extra", "virgin", "baby", "red", "green", "yellow"]);

export function normaliseIngredient(name) {
  let s = String(name || "")
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/\(.*?\)/g, " ")
    .replace(/[^a-z ]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (!s) return "";
  const words = s.split(" ").map(singular);
  const kept = words.filter((w) => !ING_DROP_WORDS.has(w));
  s = (kept.length ? kept : words).join(" ");
  // group close variants
  s = s.replace(/\b(fillet|steak)s?\b/g, "").replace(/\bstock cube\b/g, "stock").replace(/\s+/g, " ").trim();
  if (/stock$/.test(s)) s = "stock";
  if (/\bpotato\b/.test(s) && !/sweet potato/.test(s)) s = "potato";
  if (/\bprawn/.test(s)) s = "prawn";
  if (/\bbeans?$/.test(s) && /green bean/.test(s)) s = "green bean";
  if (/onion$/.test(s)) s = "onion";
  if (/pepper$/.test(s) && s !== "pepper") s = "pepper";
  return s;
}

export function ingredientSet(recipe) {
  const out = new Set();
  for (const ing of recipe?.ingredients || []) {
    const name = typeof ing === "string" ? ing : ing?.name || ing?.originalText || "";
    const n = normaliseIngredient(name);
    if (n && !ING_SKIP.has(n)) out.add(n);
  }
  return out;
}

export function jaccard(a, b, weighted = false) {
  if (!a.size && !b.size) return 0;
  const w = weighted ? weight : () => 1;
  let inter = 0;
  let union = 0;
  for (const x of a) {
    union += w(x);
    if (b.has(x)) inter += w(x);
  }
  for (const x of b) if (!a.has(x)) union += w(x);
  return union ? inter / union : 0;
}

function titleTokens(title) {
  return new Set(normaliseTitle(title).split(" ").filter((w) => w && !TITLE_GENERIC.has(w)));
}

export const SIMILAR_THRESHOLD = 0.45;
// Everyday base ingredients count less, so shared onion, garlic or stock alone don't make two recipes "similar".
const BASE = new Set(["onion", "garlic", "stock", "carrot", "celery"]);
const weight = (x) => (BASE.has(x) ? 0.35 : 1);

/**
 * Find the closest recipe in `bank` for `candidate`.
 * Returns { kind: "exact" | "similar" | "none", match, score, ingredientScore, titleScore }.
 */
export function findSimilar(candidate, bank, { threshold = SIMILAR_THRESHOLD } = {}) {
  const ct = normaliseTitle(candidate?.title);
  const ci = ingredientSet(candidate);
  const ctoks = titleTokens(candidate?.title);
  let best = null;
  for (const r of bank || []) {
    if (!r || (candidate?.id && r.id === candidate.id)) continue;
    // Cleaning recipes and food recipes are never duplicates of each other.
    if ((r.kind === "washing") !== (candidate?.kind === "washing")) continue;
    const rt = normaliseTitle(r.title);
    if (ct && rt === ct) return { kind: "exact", match: r, score: 1, ingredientScore: jaccard(ci, ingredientSet(r)), titleScore: 1 };
    const ingScore = jaccard(ci, ingredientSet(r), true);
    const titleScore = jaccard(ctoks, titleTokens(r.title));
    const score = ingScore * 0.75 + titleScore * 0.25;
    const rtoks = titleTokens(r.title);
    if (ctoks.size >= 2 && rtoks.size >= 2 && [...ctoks].every((x) => rtoks.has(x)) && [...rtoks].every((x) => ctoks.has(x))) {
      return { kind: "similar", match: r, score: 0.9, ingredientScore: ingScore, titleScore: 1 };
    }
    if (!best || score > best.score) best = { match: r, score, ingredientScore: ingScore, titleScore };
  }
  if (best && (best.ingredientScore >= threshold || (best.titleScore >= 0.5 && best.ingredientScore >= 0.25))) {
    return { kind: "similar", ...best };
  }
  return { kind: "none", match: null, score: best?.score || 0, ingredientScore: best?.ingredientScore || 0, titleScore: best?.titleScore || 0 };
}

function methodLines(m) {
  if (Array.isArray(m)) return m.map((x) => String(x).trim()).filter(Boolean);
  return String(m || "").split(/\n+/).map((x) => x.replace(/^\s*\d+[.)]\s*/, "").trim()).filter(Boolean);
}

function normLine(s) {
  return String(s || "").toLowerCase().replace(/[^a-z0-9°]+/g, " ").trim();
}

/**
 * Differences between `mine` and `other` for the Compare view.
 * Ingredients are keyed by normalised name; methods by normalised step text.
 */
export function compareRecipes(mine, other) {
  const a = ingredientSet(mine);
  const b = ingredientSet(other);
  const ingRows = (recipe, otherSet) => (recipe?.ingredients || []).map((ing) => {
    const name = typeof ing === "string" ? ing : ing?.name || "";
    const n = normaliseIngredient(name);
    return { ing, shared: Boolean(n) && otherSet.has(n) };
  });
  const ma = methodLines(mine?.method);
  const mb = methodLines(other?.method);
  const setA = new Set(ma.map(normLine));
  const setB = new Set(mb.map(normLine));
  const time = (r) => String(r?.cookTime || r?.totalTime || "").trim();
  return {
    ingredientsMine: ingRows(mine, b),
    ingredientsOther: ingRows(other, a),
    methodMine: ma.map((t) => ({ text: t, shared: setB.has(normLine(t)) })),
    methodOther: mb.map((t) => ({ text: t, shared: setA.has(normLine(t)) })),
    timeMine: time(mine),
    timeOther: time(other),
    timeDiffers: time(mine) !== time(other),
    sharedIngredients: [...a].filter((x) => b.has(x)).length,
  };
}
