import { parseJsonLdFromHtml, parsePastedText, parseRecipeFromHtml } from "./parse-recipe.js";
import { tempsToCelsius } from "./units.js";

function celsiusRecipe(recipe) {
  if (recipe && recipe.method) recipe.method = tempsToCelsius(recipe.method);
  return recipe;
}


/**
 * Supabase sync. Off until APP_CONFIG.syncEnabled is true and credentials exist.
 * Last-write-wins using updated_at. Every row is written with the signed-in user_id.
 */

const TABLE_STORES = [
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
];

export function isSyncConfigured() {
  const c = globalThis.APP_CONFIG || {};
  return Boolean(c.syncEnabled && c.supabaseUrl && c.supabaseAnonKey);
}

export function importFunctionUrl() {
  const c = globalThis.APP_CONFIG || {};
  return c.importFunctionUrl || "";
}

export function importHelperUrl() {
  const c = globalThis.APP_CONFIG || {};
  return String(c.importHelperUrl || "").trim();
}

export async function syncNow(storage) {
  if (!isSyncConfigured()) {
    return { ok: false, skipped: true, reason: "sync-disabled" };
  }
  if (!globalThis.supabase) {
    return { ok: false, skipped: true, reason: "supabase-js-missing" };
  }
  const c = globalThis.APP_CONFIG;
  const client = globalThis.supabase.createClient(c.supabaseUrl, c.supabaseAnonKey);
  const { data: sessionData, error: sessionError } = await client.auth.getSession();
  if (sessionError) return { ok: false, error: sessionError.message };
  const user = sessionData?.session?.user;
  if (!user) return { ok: false, skipped: true, reason: "signed-out" };

  const pulled = {};
  const pushed = {};
  for (const table of TABLE_STORES) {
    const { data, error } = await client.from(table).select("*");
    if (error) return { ok: false, error: `${table}: ${error.message}` };
    const remote = data || [];
    const local = await storage.getAll(table);
    const localById = Object.fromEntries(local.map((r) => [r.id, r]));
    const remoteById = Object.fromEntries(remote.map((r) => [r.id, r]));

    for (const row of remote) {
      const ours = localById[row.id];
      if (!ours || (row.updated_at || "") > (ours.updated_at || "")) {
        await storage.put(table, row);
        pulled[table] = (pulled[table] || 0) + 1;
      }
    }
    for (const row of local) {
      const theirs = remoteById[row.id];
      if (!theirs || (row.updated_at || "") > (theirs.updated_at || "")) {
        const payload = { ...row, user_id: table === "recipe_ingredients" || table === "recipe_tags" || table === "shopping_list_items" ? row.user_id : user.id };
        if (ownsUserId(table)) payload.user_id = user.id;
        const { error: upError } = await client.from(table).upsert(payload);
        if (upError) return { ok: false, error: `${table} upsert: ${upError.message}` };
        pushed[table] = (pushed[table] || 0) + 1;
      }
    }
  }
  return { ok: true, pulled, pushed };
}

function ownsUserId(table) {
  return ![
    "recipe_ingredients",
    "recipe_tags",
    "shopping_list_items",
  ].includes(table);
}

/**
 * Public CORS proxies tried when the Supabase import function is not configured.
 * Only proxies that returned a real recipe page from this environment are listed.
 * Each attempt is aborted after about 8 seconds.
 */
export const CORS_PROXIES = [
  { name: "corsfix", build: (url) => "https://proxy.corsfix.com/?" + url },
];

/**
 * Fetch a recipe URL via the edge function when configured, otherwise through
 * public CORS proxies. Browsers block most recipe sites with CORS.
 */
export async function fetchRecipeFromUrl(url) {
  const target = String(url || "").trim();
  if (!/^https?:\/\//i.test(target)) {
    return { ok: false, reason: "bad-url", message: "Please paste a full website address, starting with https://" };
  }

  const helper = importHelperUrl();
  if (helper) {
    const viaHelper = await fetchViaHelper(helper, target);
    if (viaHelper.ok) return viaHelper;
    // Fall through if the helper is unreachable or found no recipe.
  }

  const endpoint = importFunctionUrl();
  if (endpoint) {
    const viaFn = await fetchViaSupabase(endpoint, target);
    if (viaFn.ok) return viaFn;
    // Fall through to proxies if the function is unreachable.
  }

  const html = await fetchPageViaProxies(target);
  if (!html.ok) {
    return {
      ok: false,
      reason: html.reason || "proxy-failed",
      message: html.message || "I could not open that page automatically. Paste the page text below instead, or scan a screenshot.",
    };
  }
  const parsed = parseRecipeFromHtml(html.html) || parsePastedText(html.html);
  if (!parsed) {
    return {
      ok: false,
      reason: "no-recipe",
      message: "That page opened, but I could not find a recipe on it. Paste the ingredients and method, or scan a screenshot.",
    };
  }
  if (!parsed.sourceUrl) parsed.sourceUrl = target;
  return { ok: true, recipe: parsed, via: html.via };
}

async function fetchViaHelper(helperBase, url) {
  const base = String(helperBase).replace(/\/+$/, "");
  const helperUrl = base + "/?url=" + encodeURIComponent(url);
  try {
    const res = await fetch(helperUrl, {
      method: "GET",
      cache: "no-store",
      headers: { Accept: "application/json" },
    });
    const text = await res.text();
    let data = null;
    try { data = JSON.parse(text); } catch { /* not JSON */ }
    if (!res.ok) {
      return {
        ok: false,
        reason: "helper-http",
        message: (data && data.error) || ("The import helper responded with " + res.status + "."),
      };
    }
    if (data && data.ok && data.recipe) {
      const recipe = data.recipe;
      if (!recipe.sourceUrl) recipe.sourceUrl = data.finalUrl || url;
      return { ok: true, recipe: celsiusRecipe(recipe), via: "helper", finalUrl: data.finalUrl };
    }
    if (data && data.html) {
      const parsed = parseRecipeFromHtml(data.html) || parsePastedText(data.html);
      if (parsed) {
        if (!parsed.sourceUrl) parsed.sourceUrl = data.finalUrl || url;
        return { ok: true, recipe: parsed, via: "helper-html", finalUrl: data.finalUrl };
      }
    }
    return {
      ok: false,
      reason: "no-recipe",
      message: (data && data.error) || "That page opened, but I could not find a recipe on it. Paste the ingredients and method, or scan a screenshot.",
    };
  } catch (err) {
    return { ok: false, reason: "helper-network", message: String(err.message || err) };
  }
}

async function fetchViaSupabase(endpoint, url) {
  const c = globalThis.APP_CONFIG || {};
  const headers = { "Content-Type": "application/json" };
  if (c.supabaseAnonKey) headers.Authorization = "Bearer " + c.supabaseAnonKey;
  try {
    const res = await fetch(endpoint, {
      method: "POST",
      headers,
      body: JSON.stringify({ url }),
    });
    if (!res.ok) {
      const text = await res.text();
      return { ok: false, reason: "http", message: "Import failed (" + res.status + "). " + text.slice(0, 200) };
    }
    const data = await res.json();
    if (!data || !data.recipe) {
      return { ok: false, reason: "no-recipe", message: data?.message || "No recipe was found on that page." };
    }
    return { ok: true, recipe: celsiusRecipe(data.recipe), via: "supabase" };
  } catch (err) {
    return { ok: false, reason: "network", message: String(err.message || err) };
  }
}

export async function fetchPageViaProxies(url, proxies = CORS_PROXIES, timeoutMs = 8000) {
  const errors = [];
  for (const proxy of proxies) {
    const proxyUrl = typeof proxy.build === "function" ? proxy.build(url) : proxy;
    try {
      const html = await fetchWithTimeout(proxyUrl, timeoutMs);
      if (html && html.length > 200) {
        return { ok: true, html, via: proxy.name || "proxy" };
      }
      errors.push((proxy.name || "proxy") + ": empty");
    } catch (err) {
      errors.push((proxy.name || "proxy") + ": " + (err.name === "AbortError" ? "timed out" : String(err.message || err)));
    }
  }
  return {
    ok: false,
    reason: "proxy-failed",
    message: "I could not open that page automatically. Paste the page text below instead, or scan a screenshot.",
    errors,
  };
}

async function fetchWithTimeout(url, timeoutMs) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      signal: ctrl.signal,
      cache: "no-store",
      headers: { Accept: "text/html,application/xhtml+xml,application/json;q=0.9,*/*;q=0.8" },
    });
    if (!res.ok) throw new Error("HTTP " + res.status);
    const text = await res.text();
    // allorigins /get wrapper, if ever used
    if (text.startsWith("{")) {
      try {
        const data = JSON.parse(text);
        if (data && typeof data.contents === "string") return data.contents;
      } catch { /* not a wrapper */ }
    }
    return text;
  } finally {
    clearTimeout(timer);
  }
}
