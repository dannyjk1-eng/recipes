/**
 * Recipes import helper. Single self-contained Worker module.
 * Paste this file into the Cloudflare dashboard (Edit code) and Deploy.
 * Secrets for a later AI scan route belong in the dashboard, never in this file.
 */

const FETCH_TIMEOUT_MS = 10_000;
const MAX_HTML_BYTES = 2 * 1024 * 1024;
const MAX_REDIRECTS = 5;
const ALLOWED_METHODS = new Set(["GET", "POST", "OPTIONS"]);

const BROWSER_UA =
  "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Mobile Safari/537.36";
const ACCEPT = "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8";

const PRODUCTION_ORIGINS = new Set(["https://dannyjk1-eng.github.io"]);

/**
 * True when the request Origin may call this helper.
 * Allows the live GitHub Pages app, plus localhost / 127.0.0.1 on any port for testing.
 */
export function isAllowedOrigin(origin) {
  if (!origin) return false;
  if (PRODUCTION_ORIGINS.has(origin)) return true;
  try {
    const u = new URL(origin);
    if (u.protocol !== "http:" && u.protocol !== "https:") return false;
    return u.hostname === "localhost" || u.hostname === "127.0.0.1";
  } catch {
    return false;
  }
}

export function corsHeaders(origin) {
  const allowed = isAllowedOrigin(origin);
  const headers = {
    "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type, Accept",
    "Access-Control-Max-Age": "86400",
    Vary: "Origin",
  };
  if (allowed) headers["Access-Control-Allow-Origin"] = origin;
  return headers;
}

/**
 * Check that a user-supplied URL is a public http(s) page, not a private or local target.
 * Returns { ok, url, error }.
 */
export function isSafeTargetUrl(raw) {
  let parsed;
  try {
    parsed = new URL(String(raw || "").trim());
  } catch {
    return { ok: false, error: "That does not look like a valid web address." };
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    return { ok: false, error: "Only http and https addresses are allowed." };
  }
  if (parsed.username || parsed.password) {
    return { ok: false, error: "Addresses with a username or password are not allowed." };
  }
  const host = parsed.hostname.replace(/\.$/, "").toLowerCase();
  if (!host) return { ok: false, error: "That address is missing a host name." };
  if (isBlockedHostname(host)) {
    return { ok: false, error: "That address is not allowed." };
  }
  return { ok: true, url: parsed };
}

export function isBlockedHostname(host) {
  const h = String(host || "").replace(/^\[|\]$/g, "").replace(/\.$/, "").toLowerCase();
  if (!h) return true;
  if (h === "localhost" || h.endsWith(".localhost")) return true;
  if (
    h === "local" ||
    h.endsWith(".local") ||
    h.endsWith(".internal") ||
    h.endsWith(".lan") ||
    h.endsWith(".home") ||
    h.endsWith(".corp") ||
    h.endsWith(".localdomain")
  ) {
    return true;
  }
  if (
    h === "metadata" ||
    h === "metadata.google.internal" ||
    h === "metadata.goog" ||
    h === "host.docker.internal" ||
    h === "kubernetes.default" ||
    h === "kubernetes.default.svc"
  ) {
    return true;
  }
  if (h === "0" || h === "0.0.0.0" || h === "::" || h === "0:0:0:0:0:0:0:0") return true;
  if (looksLikeIPv6(h)) return isPrivateOrLocalIPv6(h);
  if (isDecimalIPv4(h)) return isPrivateOrLocalIPv4(decimalToIPv4(h));
  if (isDottedIPv4(h)) return isPrivateOrLocalIPv4(normaliseDottedIPv4(h));
  return false;
}

function looksLikeIPv6(host) {
  return host.includes(":");
}

function isDottedIPv4(host) {
  return /^(?:\d+|0x[0-9a-f]+)\.(?:\d+|0x[0-9a-f]+)\.(?:\d+|0x[0-9a-f]+)\.(?:\d+|0x[0-9a-f]+)$/i.test(host);
}

function isDecimalIPv4(host) {
  return /^\d{8,10}$/.test(host);
}

function decimalToIPv4(n) {
  const x = Number(n) >>> 0;
  return [24, 16, 8, 0].map((s) => (x >>> s) & 255);
}

function parseOctet(part) {
  if (/^0x[0-9a-f]+$/i.test(part)) return parseInt(part, 16);
  if (/^0[0-7]+$/.test(part)) return parseInt(part, 8);
  if (/^\d+$/.test(part)) return parseInt(part, 10);
  return NaN;
}

function normaliseDottedIPv4(host) {
  return host.split(".").map(parseOctet);
}

function isPrivateOrLocalIPv4(octets) {
  if (!Array.isArray(octets) || octets.length !== 4 || octets.some((n) => !Number.isFinite(n) || n < 0 || n > 255)) {
    return true;
  }
  const [a, b] = octets;
  if (a === 0) return true; // 0.0.0.0/8
  if (a === 10) return true; // 10.0.0.0/8
  if (a === 127) return true; // 127.0.0.0/8
  if (a === 169 && b === 254) return true; // link-local
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 168) return true;
  if (a === 100 && b >= 64 && b <= 127) return true; // CGNAT
  if (a === 198 && (b === 18 || b === 19)) return true; // benchmarking
  return false;
}

function isPrivateOrLocalIPv6(host) {
  const h = host.replace(/^\[|\]$/g, "").toLowerCase();
  if (h === "::1" || h === "0:0:0:0:0:0:0:1") return true;
  if (h.startsWith("fe80:") || h.startsWith("fe8") || h.startsWith("fe9") || h.startsWith("fea") || h.startsWith("feb")) {
    return true; // link-local fe80::/10
  }
  if (h.startsWith("fc") || h.startsWith("fd")) return true; // unique local
  if (h.startsWith("::ffff:")) {
    const mapped = h.slice("::ffff:".length);
    if (isDottedIPv4(mapped)) return isPrivateOrLocalIPv4(normaliseDottedIPv4(mapped));
    if (isDecimalIPv4(mapped)) return isPrivateOrLocalIPv4(decimalToIPv4(mapped));
  }
  return false;
}

function jsonResponse(body, status, cors) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json; charset=utf-8", ...cors },
  });
}

async function readUrlFromRequest(request) {
  const loc = new URL(request.url);
  const fromQuery = loc.searchParams.get("url");
  if (fromQuery && fromQuery.trim()) return fromQuery.trim();
  if (request.method === "POST") {
    const type = (request.headers.get("Content-Type") || "").toLowerCase();
    if (type.includes("application/json")) {
      const body = await request.json().catch(() => null);
      if (body && typeof body.url === "string") return body.url.trim();
    }
    if (type.includes("application/x-www-form-urlencoded")) {
      const text = await request.text();
      return new URLSearchParams(text).get("url") || "";
    }
  }
  return "";
}

/**
 * Fetch a public page, following only safe redirects, with a 10 s timeout and 2 MB cap.
 */
export async function fetchPublicPage(rawUrl, fetchFn = fetch) {
  const first = isSafeTargetUrl(rawUrl);
  if (!first.ok) return first;

  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), FETCH_TIMEOUT_MS);
  let current = first.url;
  try {
    for (let hop = 0; hop <= MAX_REDIRECTS; hop += 1) {
      const safety = isSafeTargetUrl(current.href);
      if (!safety.ok) return safety;
      const res = await fetchFn(current.href, {
        method: "GET",
        redirect: "manual",
        signal: ctrl.signal,
        headers: {
          "User-Agent": BROWSER_UA,
          Accept: ACCEPT,
          "Accept-Language": "en-GB,en;q=0.9",
        },
      });
      if (res.status >= 300 && res.status < 400) {
        const loc = res.headers.get("Location");
        if (!loc) return { ok: false, error: "The page redirected, but no next address was given." };
        const next = new URL(loc, current);
        current = next;
        continue;
      }
      if (!res.ok) {
        return { ok: false, error: "The website responded with " + res.status + ".", status: res.status, finalUrl: (res.url || current.href) };
      }
      const html = await readCappedText(res, MAX_HTML_BYTES);
      return { ok: true, html, finalUrl: res.url || current.href };
    }
    return { ok: false, error: "Too many redirects." };
  } catch (err) {
    if (err && err.name === "AbortError") {
      return { ok: false, error: "The website took too long to respond." };
    }
    return { ok: false, error: String((err && err.message) || err) };
  } finally {
    clearTimeout(timer);
  }
}

async function readCappedText(res, cap) {
  if (!res.body || typeof res.body.getReader !== "function") {
    const text = await res.text();
    return text.length > cap ? text.slice(0, cap) : text;
  }
  const reader = res.body.getReader();
  const chunks = [];
  let received = 0;
  const decoder = new TextDecoder("utf-8");
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    received += value.byteLength;
    if (received > cap) {
      const remain = cap - (received - value.byteLength);
      chunks.push(decoder.decode(value.slice(0, Math.max(0, remain)), { stream: true }));
      try { await reader.cancel(); } catch { /* ignore */ }
      break;
    }
    chunks.push(decoder.decode(value, { stream: true }));
  }
  chunks.push(decoder.decode());
  return chunks.join("");
}

export function decodeEntities(str) {
  if (str == null) return "";
  const named = {
    amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ",
    ndash: "–", mdash: "—", rsquo: "’", lsquo: "‘", rdquo: "”", ldquo: "“",
    frac12: "½", frac14: "¼", frac34: "¾",
  };
  return String(str).replace(/&(#x[0-9a-f]+|#\d+|[a-z][a-z0-9]+);/gi, (whole, ent) => {
    const e = ent.toLowerCase();
    if (e.startsWith("#x")) {
      const n = parseInt(e.slice(2), 16);
      return Number.isFinite(n) ? String.fromCodePoint(n) : whole;
    }
    if (e.startsWith("#")) {
      const n = parseInt(e.slice(1), 10);
      return Number.isFinite(n) ? String.fromCodePoint(n) : whole;
    }
    return Object.prototype.hasOwnProperty.call(named, e) ? named[e] : whole;
  });
}

function textOf(value) {
  if (value == null) return "";
  if (typeof value === "string") return decodeEntities(value).trim();
  if (Array.isArray(value)) return value.map(textOf).filter(Boolean).join(", ");
  if (typeof value === "object") return textOf(value.name || value.text || value["@value"] || "");
  return decodeEntities(String(value));
}

function asArray(value) {
  if (value == null) return [];
  return Array.isArray(value) ? value : [value];
}

function isRecipe(obj) {
  if (!obj || typeof obj !== "object") return false;
  const t = obj["@type"];
  const types = Array.isArray(t) ? t : [t];
  return types.some((x) => String(x).toLowerCase().includes("recipe"));
}

function findRecipe(data) {
  if (!data) return null;
  if (isRecipe(data)) return data;
  if (Array.isArray(data)) {
    for (const item of data) {
      const found = findRecipe(item);
      if (found) return found;
    }
  }
  if (typeof data === "object") {
    if (data["@graph"]) return findRecipe(data["@graph"]);
    if (data.mainEntity) return findRecipe(data.mainEntity);
  }
  return null;
}

function extractMethod(instructions) {
  if (!instructions) return "";
  if (typeof instructions === "string") return decodeEntities(instructions).trim();
  const steps = [];
  for (const item of asArray(instructions)) {
    if (typeof item === "string") steps.push(decodeEntities(item).trim());
    else if (item && (item["@type"] === "HowToSection" || String(item["@type"] || "").toLowerCase().includes("howtosection"))) {
      const heading = textOf(item.name);
      const inner = extractMethod(item.itemListElement || item.steps);
      steps.push([heading, inner].filter(Boolean).join("\n"));
    } else if (item) {
      const text = textOf(item.text || item.name);
      if (text) steps.push(text);
    }
  }
  return steps.filter(Boolean).join("\n\n");
}

function extractServings(value) {
  if (value == null) return null;
  if (Array.isArray(value)) return extractServings(value[0]);
  if (typeof value === "object") return extractServings(value.value || value.text || value.name);
  const m = String(value).match(/(\d+(?:\.\d+)?)/);
  if (!m) return null;
  const n = Number(m[1]);
  return Number.isFinite(n) ? Math.round(n) || n : null;
}

function recipeFromSchema(schema, pageUrl) {
  const lines = asArray(schema.recipeIngredient).map((line) => textOf(line)).filter(Boolean);
  return {
    title: textOf(schema.name) || "Untitled recipe",
    servings: extractServings(schema.recipeYield ?? schema.yield) || 4,
    method: extractMethod(schema.recipeInstructions),
    // Leave quantities unset so the app's parser can apply units, notes and UK wording.
    ingredients: lines.map((line) => ({ name: line, originalText: line })),
    sourceUrl: textOf(schema.url) || pageUrl || "",
    description: textOf(schema.description) || "",
    tags: [],
  };
}

/**
 * Pull a schema.org Recipe out of a page, including @graph and array JSON-LD.
 */
export function extractRecipeFromHtml(html, pageUrl) {
  if (!html) return null;
  const source = String(html);
  const re = /<script[^>]*type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi;
  let m;
  while ((m = re.exec(source))) {
    const block = decodeEntities(m[1].trim()).replace(/^\/\*/, "").replace(/\*\/$/, "");
    try {
      const data = JSON.parse(block);
      const schema = findRecipe(data);
      if (schema) return recipeFromSchema(schema, pageUrl);
    } catch {
      continue;
    }
  }
  return parseHtmlRecipeHeuristic(source, pageUrl);
}

/**
 * Import a recipe URL: fetch, extract JSON-LD, or return capped HTML.
 */
export async function importRecipe(rawUrl, fetchFn = fetch) {
  const page = await fetchPublicPage(rawUrl, fetchFn);
  if (!page.ok) return { ok: false, error: page.error, finalUrl: page.finalUrl };
  const recipe = extractRecipeFromHtml(page.html, page.finalUrl);
  if (recipe) {
    if (!recipe.sourceUrl) recipe.sourceUrl = page.finalUrl;
    return { ok: true, recipe, finalUrl: page.finalUrl };
  }
  return { ok: true, html: page.html, finalUrl: page.finalUrl };
}

/**
 * Placeholder for a later AI scan route. The Gemini key must be a Worker secret
 * (env.GEMINI_API_KEY), never committed to this file.
 */
export function handleFutureScan(_request, env) {
  const hasKey = Boolean(env && env.GEMINI_API_KEY);
  return {
    ok: false,
    error: hasKey
      ? "AI scanning is not switched on yet, though a GEMINI_API_KEY secret is present."
      : "AI scanning is not switched on yet. When you are ready, add a GEMINI_API_KEY secret in the Cloudflare dashboard — never put the key in this file.",
  };
}


/* ---------- v21: short links for "Choose and share" (Workers KV, free plan) ----------
 * POST /s        body JSON { "z": "<bundlez code>" }  -> { ok: true, id, expiresInDays }
 * GET  /s/:id    -> { ok: true, z }
 * Needs a KV namespace bound as SHORT_LINKS. Entries expire after 60 days.
 */
export const SHORT_TTL_SECONDS = 60 * 24 * 60 * 60;
export const SHORT_MAX_BYTES = 100 * 1024;
export const SHORT_ID_LENGTH = 7;
const SHORT_ALPHABET = "23456789abcdefghijkmnopqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ";
const SHORT_POST_LIMIT = 30; // per IP per 10 minutes
const SHORT_GET_LIMIT = 240; // per IP per 10 minutes
const shortHits = new Map();

export function shortCorsHeaders(origin) {
  const headers = {
    "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type, Accept",
    "Access-Control-Max-Age": "86400",
    Vary: "Origin",
  };
  if (origin === "https://dannyjk1-eng.github.io") headers["Access-Control-Allow-Origin"] = origin;
  return headers;
}

function shortRateLimited(kind, ip, limit, now = Date.now()) {
  const windowMs = 10 * 60 * 1000;
  const key = kind + ":" + ip;
  const rec = shortHits.get(key);
  if (!rec || now - rec.start > windowMs) {
    shortHits.set(key, { start: now, count: 1 });
    if (shortHits.size > 5000) shortHits.clear();
    return false;
  }
  rec.count += 1;
  return rec.count > limit;
}

function newShortId(len = SHORT_ID_LENGTH) {
  const bytes = new Uint8Array(len);
  crypto.getRandomValues(bytes);
  let id = "";
  for (const b of bytes) id += SHORT_ALPHABET[b % SHORT_ALPHABET.length];
  return id;
}

export function isValidShortCode(z) {
  return typeof z === "string" && z.length >= 8 && /^[A-Za-z0-9_-]+$/.test(z);
}

export async function handleShortLink(request, env, path) {
  const origin = request.headers.get("Origin") || "";
  const cors = shortCorsHeaders(origin);
  const reply = (body, status) => jsonResponse(body, status, cors);

  if (request.method === "OPTIONS") {
    return new Response(null, { status: origin === "https://dannyjk1-eng.github.io" ? 204 : 403, headers: cors });
  }
  if (origin && origin !== "https://dannyjk1-eng.github.io") {
    return reply({ ok: false, error: "Short links can only be used from the Recipes app." }, 403);
  }
  const kv = env && env.SHORT_LINKS;
  if (!kv) return reply({ ok: false, error: "Short links are not set up." }, 503);
  const ip = request.headers.get("CF-Connecting-IP") || "unknown";

  if (path === "/s") {
    if (request.method !== "POST") return reply({ ok: false, error: "Use POST." }, 405);
    if (shortRateLimited("post", ip, SHORT_POST_LIMIT)) return reply({ ok: false, error: "Too many short links. Try again later." }, 429);
    const declared = Number(request.headers.get("Content-Length") || 0);
    if (declared > SHORT_MAX_BYTES + 1024) return reply({ ok: false, error: "That link is too big to shorten." }, 413);
    const text = await request.text();
    if (text.length > SHORT_MAX_BYTES + 1024) return reply({ ok: false, error: "That link is too big to shorten." }, 413);
    let body = null;
    try { body = JSON.parse(text); } catch { body = null; }
    const z = body && typeof body.z === "string" ? body.z.trim() : "";
    if (!isValidShortCode(z)) return reply({ ok: false, error: "Send JSON with a z field holding the link code." }, 400);
    if (z.length > SHORT_MAX_BYTES) return reply({ ok: false, error: "That link is too big to shorten." }, 413);
    for (let attempt = 0; attempt < 4; attempt += 1) {
      const id = newShortId();
      const existing = await kv.get("s:" + id);
      if (existing !== null) continue;
      await kv.put("s:" + id, z, { expirationTtl: SHORT_TTL_SECONDS });
      return reply({ ok: true, id, expiresInDays: 60 }, 201);
    }
    return reply({ ok: false, error: "Could not make a short link. Try again." }, 503);
  }

  const m = path.match(/^\/s\/([A-Za-z0-9_-]{6,8})$/);
  if (!m) return reply({ ok: false, error: "Not found." }, 404);
  if (request.method !== "GET") return reply({ ok: false, error: "Use GET." }, 405);
  if (shortRateLimited("get", ip, SHORT_GET_LIMIT)) return reply({ ok: false, error: "Too many requests. Try again later." }, 429);
  const z = await kv.get("s:" + m[1]);
  if (z === null) return reply({ ok: false, error: "This short link has expired or doesn't exist." }, 404);
  return reply({ ok: true, z }, 200);
}

export default {
  async fetch(request, env) {
    const origin = request.headers.get("Origin") || "";
    const cors = corsHeaders(origin);

    if (!ALLOWED_METHODS.has(request.method)) {
      return jsonResponse({ ok: false, error: "Use GET or POST." }, 405, cors);
    }

    {
      // v21: short-link preflight answers only the live app's origin.
      const p = new URL(request.url).pathname.replace(/\/+$/, "") || "/";
      if (request.method === "OPTIONS" && (p === "/s" || p.startsWith("/s/"))) return handleShortLink(request, env, p);
    }

    if (request.method === "OPTIONS") {
      if (!isAllowedOrigin(origin)) {
        return new Response(null, { status: 403, headers: cors });
      }
      return new Response(null, { status: 204, headers: cors });
    }

    // Cross-origin calls from a disallowed site get no useful response.
    if (origin && !isAllowedOrigin(origin)) {
      return jsonResponse({ ok: false, error: "This helper can only be used from the Recipes app." }, 403, cors);
    }

    const url = new URL(request.url);
    const path = url.pathname.replace(/\/+$/, "") || "/";

    if (path === "/s" || path.startsWith("/s/")) {
      return handleShortLink(request, env, path);
    }

    if (path === "/scan" || path.startsWith("/scan/")) {
      const body = handleFutureScan(request, env);
      return jsonResponse(body, 501, cors);
    }

    if (path !== "/" && path !== "/import") {
      return jsonResponse({ ok: false, error: "Not found." }, 404, cors);
    }

    const target = await readUrlFromRequest(request);
    if (!target) {
      return jsonResponse({ ok: false, error: "Please send a url query parameter, or a JSON body with a url field." }, 400, cors);
    }

    const result = await importRecipe(target);
    if (!result.ok) {
      return jsonResponse(result, 422, cors);
    }
    return jsonResponse(result, 200, cors);
  },
};

const QTY = "(?:\\d+\\s+)?(?:\\d+\\s*\\/\\s*\\d+|[\\d.]+|[½¼¾⅓⅔⅛⅜⅝⅞])";
const UNIT_WORDS = [
  "fluid ounces", "fluid ounce", "fl oz", "floz",
  "tablespoons", "tablespoon", "tbsp", "teaspoons", "teaspoon", "tsp",
  "kilograms", "kilogram", "kg", "grams", "gram", "g",
  "millilitres", "millilitres", "milliliters", "milliliter", "ml",
  "litres", "litre", "liters", "liter", "l",
  "pounds", "pound", "lbs", "lb", "ounces", "ounce", "oz",
  "pints", "pint", "pt", "cups", "cup",
  "cloves", "clove", "cans", "can", "tins", "tin", "packs", "pack",
  "slices", "slice", "bunches", "bunch", "handfuls", "handful",
  "pinches", "pinch", "dashes", "dash",
];

const ING_HEAD = /^(ingredients?|you['’]?ll need|you will need|shopping list|what you need)\b/i;
const METH_HEAD = /^(method|instructions?|directions?|steps?|preparation|to (?:make|cook|prepare)|how to(?: make| cook)?)\b/i;
const STOP_HEAD = /^(share|print|related|you may also(?: like| love)?|more recipes|browse all|similar(?: recipes)?|leave a (?:comment|reply)|comments?|nutrition(?:al)?(?: information)?|subscribe|follow us|pin it|shop this|recent posts|popular|tags?|categories|leave a comment)\b/i;

const METHOD_VERBS =
  "add|heat|mix|stir|cook|pour|slice|combine|whisk|turn|continue|check|serve|place|put|remove|bring|reduce|cover|season|sprinkle|brown|drain|bake|roast|simmer|fry|saute|sauté|grill|boil|preheat|transfer|toss|rub|marinate|set|leave|repeat|divide|spread|brush|flip|return|blitz|blend|taste|adjust|garnish|scatter|top|fold|knead|roll|cut|chop|dice|mince|crush|grate|squeeze|drizzle|wipe|pat|dry|oil|line|grease|arrange|layer|press|tip|take|make|keep|let|allow|rest|cool|chill|refrigerate|freeze|thaw|reheat|warm|melt|dissolve|beat|cream|whisk|return|stir-fry";

function esc(s) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function stripNoise(html) {
  let s = String(html || "");
  s = s.replace(/<!--[\s\S]*?-->/g, "");
  s = s.replace(/<(script|style|noscript|svg|iframe|form|button)\b[\s\S]*?<\/\1>/gi, "");
  s = s.replace(/<(nav|footer)\b[\s\S]*?<\/\1>/gi, " ");
  // Related blocks by class/id/heading-ish wrappers
  s = s.replace(/<[^>]+(?:class|id)=["'][^"']*(?:related[-_ ]?posts?|related[-_ ]?recipes?|you-may-also)[^"']*["'][^>]*>[\s\S]*$/i, " ");
  return s;
}

function extractOpenClose(html, startTagIndex, tagName) {
  const name = tagName.toLowerCase();
  const re = new RegExp(`<(\\/)?${esc(name)}\\b[^>]*>`, "gi");
  re.lastIndex = startTagIndex;
  const first = re.exec(html);
  if (!first) return null;
  const innerStart = first.index + first[0].length;
  if (/\/\s*>$/.test(first[0])) return { start: first.index, innerStart, end: first.index + first[0].length, innerEnd: first.index + first[0].length };
  let depth = 1;
  let m;
  while ((m = re.exec(html))) {
    if (m[1]) {
      depth -= 1;
      if (depth === 0) {
        return { start: first.index, innerStart, end: m.index + m[0].length, innerEnd: m.index };
      }
    } else if (!/\/\s*>$/.test(m[0])) {
      depth += 1;
    }
  }
  return { start: first.index, innerStart, end: html.length, innerEnd: html.length };
}

function extractBySelector(html, regex) {
  const m = regex.exec(html);
  if (!m) return null;
  const tag = (m[1] || m[0].match(/<([a-z][a-z0-9]*)/i)?.[1] || "").toLowerCase();
  if (!tag) return null;
  const found = extractOpenClose(html, m.index, tag);
  if (!found) return null;
  return html.slice(found.innerStart, found.innerEnd);
}

function preferContentBlock(html) {
  const source = String(html || "");
  const articleBody =
    extractBySelector(source, /<([a-z][a-z0-9]*)\b[^>]*\bitemprop\s*=\s*["']articleBody["'][^>]*>/i);
  if (articleBody && articleBody.length > 40) return articleBody;
  // Prefer the <article> that looks most like a recipe (contains Serves or lists or many paragraphs)
  const articles = [];
  const artRe = /<article\b[^>]*>/gi;
  let m;
  while ((m = artRe.exec(source))) {
    const found = extractOpenClose(source, m.index, "article");
    if (found) articles.push(source.slice(found.innerStart, found.innerEnd));
  }
  if (articles.length === 1) return articles[0];
  if (articles.length > 1) {
    const scored = articles.slice().sort((a, b) => scoreContent(b) - scoreContent(a));
    return scored[0];
  }
  const main = extractBySelector(source, /<main\b[^>]*>/i);
  if (main && main.length > 40) return main;
  return source;
}

function scoreContent(s) {
  let n = 0;
  if (/\bserves\s+\d+|\bmakes\s+\d+/i.test(s)) n += 8;
  if (ING_HEAD.test(s) || /<ul\b/i.test(s) || /<ol\b/i.test(s)) n += 4;
  n += Math.min(10, (s.match(/<p\b/gi) || []).length);
  return n;
}

function innerText(html) {
  let s = String(html || "");
  s = s.replace(/<br\s*\/?>/gi, "\n");
  s = s.replace(/<\/(p|div|li|h[1-6]|tr|blockquote)\s*>/gi, "\n");
  s = s.replace(/<[^>]+>/g, " ");
  s = decodeEntities(s);
  s = s.replace(/\u00a0/g, " ");
  s = s.replace(/[ \t]+\n/g, "\n").replace(/\n[ \t]+/g, "\n");
  s = s.replace(/[ \t]{2,}/g, " ");
  s = s.replace(/\n{3,}/g, "\n\n");
  return s.trim();
}

function looksLikeIngredientLine(line) {
  const t = String(line || "").replace(/\s+/g, " ").trim();
  if (!t || t.length > 180) return false;
  if (ING_HEAD.test(t) || METH_HEAD.test(t) || STOP_HEAD.test(t)) return false;
  if (/^(serves?|makes)\s+\d+\b/i.test(t)) return false;
  // Long punctuated sentences and imperative verbs ("Slice the chicken…") are method, not ingredients.
  // "slice" is also a unit word, so this check must come first.
  if (/[.!?]$/.test(t) && t.length >= 40) return false;
  if (new RegExp("^(" + METHOD_VERBS + ")\\b", "i").test(t) && !new RegExp("^" + QTY).test(t)) return false;
  if (new RegExp("^" + QTY).test(t)) return true;
  if (/^(a\s+)?(pinch|dash|handful|splash|knob|drizzle)\b/i.test(t)) return true;
  if (new RegExp("^(" + UNIT_WORDS.map(esc).join("|") + ")\\b", "i").test(t)) return true;
  if (/^salt and pepper\b/i.test(t)) return true;
  if (/^(optional[:—–-]?|to (serve|taste|finish)|neutral (cooking )?oil|olive oil|vegetable oil|sea salt|black pepper)\b/i.test(t) && t.length < 80) return true;
  return false;
}

function looksLikeMethodStep(line) {
  const t = String(line || "").replace(/\s+/g, " ").trim();
  if (!t || t.length < 12) return false;
  if (ING_HEAD.test(t) || METH_HEAD.test(t) || STOP_HEAD.test(t)) return false;
  if (/^(serves?|makes)\s+\d+\b/i.test(t)) return false;
  if (looksLikeIngredientLine(t) && t.length < 90 && !/[.!?]$/.test(t)) return false;
  if (/^(if|when|once|after|meanwhile|then|while|until|before|to serve|for the|at this point)\b/i.test(t)) return true;
  if (/^(in a |into a |on a |onto a |using |with the |from the |over (?:a|the) )/i.test(t)) return true;
  if (new RegExp("^(" + METHOD_VERBS + ")\\b", "i").test(t)) return true;
  if (t.length >= 40 && /[.!?]$/.test(t) && /\b(the|and|until|minutes?|heat|pan|bowl|over|into|chicken|sauce)\b/i.test(t) && !/^(a|an|the|this|these|it)\b/i.test(t)) {
    // "The classic fiery Thai..." starts with The — exclude
    // Wait, I just excluded "the". Good for related blurbs.
  }
  if (t.length >= 40 && /[.!?]$/.test(t) && /\b(minutes?|until|heat|whisk|stir|cook|bowl|oven|saucepan)\b/i.test(t) && !/^(a |an |the |this |these |it )/i.test(t)) return true;
  return false;
}

function isStopText(line) {
  const t = String(line || "").replace(/\s+/g, " ").trim();
  return STOP_HEAD.test(t);
}

function extractTitleFromHtml(fullHtml, contentHtml) {
  const headline = attrText(fullHtml, "headline") || attrText(contentHtml, "headline");
  const h1 = firstHeading(contentHtml, "h1") || firstHeading(fullHtml, "h1");
  const og = metaContent(fullHtml, "og:title");
  const docTitle = tagText(fullHtml, "title");
  const h2 = firstHeading(contentHtml, "h2");
  const raw = pickTitle([h1, headline, og, docTitle, h2]);
  return tidyTitle(raw) || "Untitled recipe";
}

function pickTitle(cands) {
  for (const c of cands) {
    const t = tidyTitle(c);
    if (!t) continue;
    if (ING_HEAD.test(t) || METH_HEAD.test(t) || STOP_HEAD.test(t)) continue;
    if (/^serves?\s+\d+/i.test(t)) continue;
    return t;
  }
  return "";
}

function tidyTitle(s) {
  let t = String(s || "").replace(/\s+/g, " ").trim();
  if (!t) return "";
  t = t.replace(/\s+[|].*$/, "").trim();
  return t;
}

function metaContent(html, prop) {
  const re = new RegExp(`<meta\\b[^>]*property=["']${esc(prop)}["'][^>]*>`, "i");
  const m = String(html || "").match(re) || String(html || "").match(new RegExp(`<meta\\b[^>]*name=["']${esc(prop)}["'][^>]*>`, "i"));
  if (!m) return "";
  const c = m[0].match(/content=["']([^"']*)["']/i);
  return c ? decodeEntities(c[1]).trim() : "";
}

function attrText(html, itemprop) {
  const re = new RegExp(`<([a-z][a-z0-9]*)\\b[^>]*\\bitemprop\\s*=\\s*["']${esc(itemprop)}["'][^>]*>`, "i");
  const inner = extractBySelector(html || "", re);
  if (!inner && html) {
    // maybe the text is in the tag itself like <h1 itemprop="headline">Title</h1> — extractBySelector should work
  }
  return inner ? innerText(inner).split("\n")[0].trim() : "";
}

function tagText(html, tag) {
  const m = String(html || "").match(new RegExp(`<${tag}\\b[^>]*>([\\s\\S]*?)</${tag}>`, "i"));
  return m ? innerText(m[1]) : "";
}

function firstHeading(html, tag) {
  const m = String(html || "").match(new RegExp(`<${tag}\\b[^>]*>([\\s\\S]*?)</${tag}>`, "i"));
  return m ? innerText(m[1]) : "";
}

function extractServingsFromHtml(text) {
  const s = String(text || "");
  const m =
    s.match(/\bserves\s+(\d+)\b/i) ||
    s.match(/\bmakes\s+(\d+)\b/i) ||
    s.match(/\b(\d+)\s+servings?\b/i);
  if (!m) return null;
  const n = Number(m[1]);
  return Number.isFinite(n) && n > 0 ? Math.round(n) : null;
}

function blocksFromHtml(html) {
  const blocks = [];
  const re = /<(h[1-6]|ul|ol|p)\b([^>]*)>([\s\S]*?)<\/\1>/gi;
  let m;
  while ((m = re.exec(html))) {
    const tag = m[1].toLowerCase();
    const inner = m[3];
    if (tag.startsWith("h")) {
      const text = innerText(inner);
      if (!text) continue;
      let kind = "heading";
      if (ING_HEAD.test(text)) kind = "ing-head";
      else if (METH_HEAD.test(text)) kind = "method-head";
      else if (STOP_HEAD.test(text) || isStopText(text)) kind = "stop";
      blocks.push({ kind, tag, text, items: [text] });
      continue;
    }
    if (tag === "ul" || tag === "ol") {
      const items = [];
      const liRe = /<li\b[^>]*>([\s\S]*?)<\/li>/gi;
      let li;
      while ((li = liRe.exec(inner))) {
        const t = innerText(li[1]);
        if (t) items.push(t);
      }
      if (!items.length) continue;
      const ingCount = items.filter(looksLikeIngredientLine).length;
      const mostlyIng = items.length >= 2 && ingCount / items.length >= 0.5;
      blocks.push({
        kind: mostlyIng ? "ing-list" : (tag === "ol" ? "method-list" : "list"),
        tag,
        text: items.join("\n"),
        items,
      });
      continue;
    }
    // p — may contain br-separated ingredient lines
    const text = innerText(inner);
    if (!text) continue;
    if (isStopText(text)) {
      blocks.push({ kind: "stop", tag, text, items: [text] });
      continue;
    }
    const lines = text.split(/\n+/).map((l) => l.replace(/\s+/g, " ").trim()).filter(Boolean);
    if (lines.length >= 2) {
      const ingCount = lines.filter(looksLikeIngredientLine).length;
      if (ingCount >= 2 && ingCount / lines.length >= 0.5) {
        blocks.push({ kind: "ing-list", tag, text, items: lines });
        continue;
      }
    }
    if (lines.length === 1 && /^(serves?|makes)\s+\d+\b/i.test(lines[0])) {
      blocks.push({ kind: "servings", tag, text: lines[0], items: lines });
      continue;
    }
    if (lines.length === 1 && looksLikeIngredientLine(lines[0])) {
      blocks.push({ kind: "ing-line", tag, text: lines[0], items: lines });
      continue;
    }
    if (looksLikeMethodStep(text) || (lines.length >= 2 && lines.every(looksLikeMethodStep))) {
      blocks.push({ kind: "method", tag, text, items: lines.length > 1 && lines.every(looksLikeMethodStep) ? lines : [text.replace(/\n+/g, " ").trim()] });
      continue;
    }
    blocks.push({ kind: "para", tag, text: text.replace(/\n+/g, " ").trim(), items: [text.replace(/\n+/g, " ").trim()] });
  }
  return mergeIngRuns(blocks);
}

function mergeIngRuns(blocks) {
  const out = [];
  for (const b of blocks) {
    if (b.kind === "ing-line" && out.length && (out[out.length - 1].kind === "ing-line" || out[out.length - 1].kind === "ing-list")) {
      const prev = out[out.length - 1];
      prev.items = prev.items.concat(b.items);
      prev.text = prev.items.join("\n");
      prev.kind = "ing-list";
      continue;
    }
    out.push({ ...b, items: b.items.slice() });
  }
  return out;
}

function extractByHeadings(blocks) {
  let mode = "scan";
  const ingredients = [];
  const method = [];
  let sawIngHead = false;
  let sawMethHead = false;
  for (const b of blocks) {
    if (b.kind === "stop") {
      if (mode === "method") break;
      continue;
    }
    if (b.kind === "ing-head") {
      mode = "ing";
      sawIngHead = true;
      continue;
    }
    if (b.kind === "method-head") {
      mode = "method";
      sawMethHead = true;
      continue;
    }
    if (mode === "ing") {
      if (b.kind === "heading") {
        // unexpected heading — if it looks like end, stop ing
        continue;
      }
      ingredients.push(...b.items.filter((l) => !/^(serves?|makes)\s+\d+/i.test(l)));
      continue;
    }
    if (mode === "method") {
      if (b.kind === "heading") break;
      method.push(...b.items);
    }
  }
  if (sawIngHead && ingredients.length >= 2) {
    return { ingredients, method, via: "headings" };
  }
  return null;
}

function extractByClusters(blocks) {
  // Find first substantial ingredient cluster
  let ingIndex = -1;
  for (let i = 0; i < blocks.length; i++) {
    const b = blocks[i];
    if (b.kind === "ing-list" && b.items.length >= 2) {
      ingIndex = i;
      break;
    }
  }
  if (ingIndex < 0) {
    // maybe a run already merged
    for (let i = 0; i < blocks.length; i++) {
      if (blocks[i].kind === "ing-line") {
        ingIndex = i;
        break;
      }
    }
  }
  if (ingIndex < 0) return null;
  const ingredients = blocks[ingIndex].items.slice();
  const method = [];
  for (let i = ingIndex + 1; i < blocks.length; i++) {
    const b = blocks[i];
    if (b.kind === "stop") break;
    if (b.kind === "heading" || b.kind === "ing-head") break;
    if (b.kind === "method-head") continue;
    if (b.kind === "method" || b.kind === "method-list") {
      method.push(...b.items);
      continue;
    }
    if (b.kind === "list" || b.kind === "ing-list") {
      // a following list of longer items — treat as method if not ingredient-like
      if (b.items.filter(looksLikeMethodStep).length >= Math.ceil(b.items.length / 2)) {
        method.push(...b.items);
        continue;
      }
      break;
    }
    if (b.kind === "ing-line") {
      if (looksLikeMethodStep(b.text)) { method.push(...b.items); continue; }
      if (!method.length) { ingredients.push(...b.items); continue; }
      break;
    }
    if (b.kind === "servings") continue;
    if (b.kind === "para") {
      if (looksLikeMethodStep(b.text)) {
        method.push(...b.items);
        continue;
      }
      if (method.length) break;
      continue;
    }
    if (method.length) break;
  }
  return { ingredients, method, via: "clusters" };
}

export function parseHtmlRecipeHeuristic(html, pageUrl) {
  if (!html) return null;
  const full = String(html);
  const cleanedFull = stripNoise(full);
  const content = stripNoise(preferContentBlock(cleanedFull) || cleanedFull);
  const title = extractTitleFromHtml(cleanedFull, content);
  const servings = extractServingsFromHtml(content) || extractServingsFromHtml(cleanedFull);
  const blocks = blocksFromHtml(content);
  const headed = extractByHeadings(blocks);
  const clustered = extractByClusters(blocks);
  let picked = null;
  if (headed && headed.ingredients.length >= 2) picked = headed;
  else if (clustered && clustered.ingredients.length >= 2) picked = clustered;
  if (!picked) return null;
  const ingredients = picked.ingredients.map((line) => line.replace(/\s+/g, " ").trim()).filter(Boolean);
  const methodSteps = picked.method.map((line) => line.replace(/\s+/g, " ").trim()).filter(Boolean);
  if (ingredients.length < 2) return null;
  return {
    title: title || "Untitled recipe",
    servings: servings || 4,
    method: methodSteps.join("\n\n"),
    ingredients: ingredients.map((line) => ({ name: line, originalText: line })),
    sourceUrl: pageUrl || "",
    description: "",
    tags: [],
    confidence: "low",
  };
}
