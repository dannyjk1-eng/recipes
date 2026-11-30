// Supabase Edge Function: fetch a recipe URL and extract schema.org Recipe JSON-LD.
// Deploy with: supabase functions deploy import-recipe
// Secrets: none required for basic fetch. The anon key authorises the invoke.

const corsHeaders: Record<string, string> = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }
  if (req.method !== "POST") {
    return json({ message: "POST a JSON body with a url field." }, 405);
  }

  let url = "";
  try {
    const body = await req.json();
    url = String(body?.url || "").trim();
  } catch {
    return json({ message: "Could not read JSON body." }, 400);
  }
  if (!/^https?:\/\//i.test(url)) {
    return json({ message: "Please send a full http(s) web address." }, 400);
  }

  let html = "";
  try {
    const res = await fetch(url, {
      headers: {
        "User-Agent":
          "Mozilla/5.0 (compatible; RecipesBot/1.0; +https://dannyjk1-eng.github.io/recipes/)",
        Accept: "text/html,application/xhtml+xml",
      },
      redirect: "follow",
    });
    if (!res.ok) {
      return json({ message: "The website returned HTTP " + res.status + "." }, 502);
    }
    html = await res.text();
  } catch (err) {
    return json({ message: "Could not fetch that page. " + String(err) }, 502);
  }

  const recipe = parseJsonLdFromHtml(html);
  if (!recipe) {
    return json({
      message: "No schema.org Recipe was found on that page. Paste the page text in the app instead.",
      htmlLength: html.length,
    }, 200);
  }
  recipe.sourceUrl = recipe.sourceUrl || url;
  recipe.source = "link";
  return json({ recipe });
});

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}

function parseJsonLdFromHtml(html: string) {
  const re = /<script[^>]*type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi;
  let match: RegExpExecArray | null;
  while ((match = re.exec(html))) {
    try {
      const data = JSON.parse(match[1].trim());
      const recipe = findRecipe(data);
      if (recipe) return normalise(recipe);
    } catch {
      continue;
    }
  }
  return null;
}

function findRecipe(data: unknown): Record<string, unknown> | null {
  if (!data) return null;
  if (Array.isArray(data)) {
    for (const item of data) {
      const found = findRecipe(item);
      if (found) return found;
    }
    return null;
  }
  if (typeof data === "object") {
    const obj = data as Record<string, unknown>;
    const t = obj["@type"];
    const types = Array.isArray(t) ? t : [t];
    if (types.some((x) => String(x).toLowerCase().includes("recipe"))) return obj;
    if (obj["@graph"]) return findRecipe(obj["@graph"]);
    if (obj.mainEntity) return findRecipe(obj.mainEntity);
  }
  return null;
}

function normalise(recipe: Record<string, unknown>) {
  const ingredients = asArray(recipe.recipeIngredient).map((line) =>
    typeof line === "string" ? { originalText: line, name: line } : { originalText: textOf(line), name: textOf(line) }
  );
  return {
    title: textOf(recipe.name) || "Untitled recipe",
    servings: extractServings(recipe.recipeYield ?? recipe.yield) || 4,
    method: extractMethod(recipe.recipeInstructions),
    ingredients,
    sourceUrl: textOf(recipe.url) || "",
    description: textOf(recipe.description),
    rawIngredients: asArray(recipe.recipeIngredient).map((x) => textOf(x)),
  };
}

function extractMethod(instructions: unknown): string {
  if (!instructions) return "";
  if (typeof instructions === "string") return instructions.trim();
  const steps: string[] = [];
  for (const item of asArray(instructions)) {
    if (typeof item === "string") steps.push(item.trim());
    else if (item && typeof item === "object") {
      const obj = item as Record<string, unknown>;
      const text = textOf(obj.text || obj.name);
      if (text) steps.push(text);
    }
  }
  return steps.filter(Boolean).join("\n\n");
}

function extractServings(value: unknown): number | null {
  if (value == null) return null;
  if (Array.isArray(value)) return extractServings(value[0]);
  const s = textOf(value);
  const m = s.match(/[\d.]+/);
  return m ? Number(m[0]) : null;
}

function textOf(value: unknown): string {
  if (value == null) return "";
  if (typeof value === "string") return value.trim();
  if (Array.isArray(value)) return value.map(textOf).filter(Boolean).join(", ");
  if (typeof value === "object") {
    const obj = value as Record<string, unknown>;
    return textOf(obj.name || obj.text || obj["@value"] || "");
  }
  return String(value);
}

function asArray(value: unknown): unknown[] {
  if (value == null) return [];
  return Array.isArray(value) ? value : [value];
}
