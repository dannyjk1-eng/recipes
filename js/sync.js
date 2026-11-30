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
 * Fetch a recipe URL via the edge function (needed because browsers block most sites with CORS).
 */
export async function fetchRecipeFromUrl(url) {
  const endpoint = importFunctionUrl();
  if (!endpoint) {
    return { ok: false, reason: "no-function", message: "The import function is not set up yet. Paste the page text instead." };
  }
  const c = globalThis.APP_CONFIG || {};
  const headers = { "Content-Type": "application/json" };
  if (c.supabaseAnonKey) headers.Authorization = "Bearer " + c.supabaseAnonKey;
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
  return { ok: true, recipe: data.recipe };
}
