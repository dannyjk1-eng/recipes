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
  return null;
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

export default {
  async fetch(request, env) {
    const origin = request.headers.get("Origin") || "";
    const cors = corsHeaders(origin);

    if (!ALLOWED_METHODS.has(request.method)) {
      return jsonResponse({ ok: false, error: "Use GET or POST." }, 405, cors);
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
