// v22: read recipe links that were cut off in transit, and read the picks list
// written in plain text in a "my picks" message.
// Nothing here writes to storage.

function b64ToBytesLoose(b64) {
  const std = String(b64 || "").replace(/-/g, "+").replace(/_/g, "/").replace(/\s+/g, "+").replace(/=+$/, "");
  const padded = std + "=".repeat((4 - (std.length % 4)) % 4);
  return Uint8Array.from(atob(padded), (c) => c.charCodeAt(0));
}

/**
 * Inflate raw-deflate bytes, keeping whatever came out before an error.
 * A link cut off in transit still gives the start of its JSON.
 * Returns { text, complete }.
 */
export async function inflatePartial(b64) {
  let bytes;
  try { bytes = b64ToBytesLoose(b64); } catch { return { text: "", complete: false, readable: false }; }
  if (!bytes.length) return { text: "", complete: false, readable: false };
  if (typeof DecompressionStream !== "function") return { text: "", complete: false, readable: false };
  const ds = new DecompressionStream("deflate-raw");
  const writer = ds.writable.getWriter();
  writer.write(bytes).catch(() => {});
  writer.close().catch(() => {});
  const reader = ds.readable.getReader();
  const chunks = [];
  let complete = false;
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) { complete = true; break; }
      if (value) chunks.push(value);
    }
  } catch { /* cut off or damaged: keep what was decoded */ }
  let len = 0;
  for (const c of chunks) len += c.length;
  const all = new Uint8Array(len);
  let o = 0;
  for (const c of chunks) { all.set(c, o); o += c.length; }
  // stream: true keeps a character split across the cut from becoming a stray symbol.
  const text = new TextDecoder("utf-8").decode(all, { stream: !complete });
  return { text, complete, readable: len > 0 };
}

/** Scan a JSON value starting at i. Returns the index after it, or -1 if it is cut off. */
function scanValue(s, i) {
  const n = s.length;
  while (i < n && /\s/.test(s[i])) i += 1;
  if (i >= n) return -1;
  const c = s[i];
  if (c === '"') {
    i += 1;
    while (i < n) {
      if (s[i] === "\\") { i += 2; continue; }
      if (s[i] === '"') return i + 1;
      i += 1;
    }
    return -1;
  }
  if (c === "{" || c === "[") {
    const close = c === "{" ? "}" : "]";
    i += 1;
    for (;;) {
      while (i < n && /[\s,]/.test(s[i])) i += 1;
      if (i >= n) return -1;
      if (s[i] === close) return i + 1;
      if (c === "{") {
        const k = scanValue(s, i);
        if (k < 0) return -1;
        i = k;
        while (i < n && /\s/.test(s[i])) i += 1;
        if (s[i] !== ":") return -1;
        i += 1;
      }
      const v = scanValue(s, i);
      if (v < 0) return -1;
      i = v;
    }
  }
  // number, true, false, null
  let j = i;
  while (j < n && /[^\s,\]\}]/.test(s[j])) j += 1;
  if (j >= n) return -1; // could be cut mid-token
  try { JSON.parse(s.slice(i, j)); } catch { return -1; }
  return j;
}

/**
 * Read as much as possible of a (possibly cut-off) bundle JSON.
 * Returns { parsed, truncated, recipesCut } where parsed has the same shape as the full JSON
 * but only the recipes that arrived complete. parsed is null if nothing usable was found.
 */
export function parsePartialBundle(text) {
  const s = String(text || "");
  try { return { parsed: JSON.parse(s), truncated: false, recipesCut: 0 }; } catch { /* partial */ }
  const start = s.search(/\S/);
  if (start < 0) return { parsed: null, truncated: true, recipesCut: 0 };
  if (s[start] === "[") {
    const recipes = readArrayItems(s, start + 1);
    return { parsed: recipes.items.length ? recipes.items : null, truncated: true, recipesCut: recipes.cut };
  }
  if (s[start] !== "{") return { parsed: null, truncated: true, recipesCut: 0 };
  const out = {};
  let i = start + 1;
  let recipesCut = 0;
  const n = s.length;
  for (;;) {
    while (i < n && /[\s,]/.test(s[i])) i += 1;
    if (i >= n || s[i] === "}") break;
    const keyEnd = scanValue(s, i);
    if (keyEnd < 0 || s[i] !== '"') break;
    let key;
    try { key = JSON.parse(s.slice(i, keyEnd)); } catch { break; }
    i = keyEnd;
    while (i < n && /\s/.test(s[i])) i += 1;
    if (s[i] !== ":") break;
    i += 1;
    while (i < n && /\s/.test(s[i])) i += 1;
    if (key === "recipes" && s[i] === "[") {
      const r = readArrayItems(s, i + 1);
      out.recipes = r.items;
      recipesCut = r.cut;
      break;
    }
    const end = scanValue(s, i);
    if (end < 0) break;
    try { out[key] = JSON.parse(s.slice(i, end)); } catch { break; }
    i = end;
  }
  const usable = Array.isArray(out.recipes) ? out.recipes.length > 0 : Object.keys(out).length > 0 && typeof out.title === "string";
  return { parsed: usable ? out : null, truncated: true, recipesCut };
}

function readArrayItems(s, i) {
  const items = [];
  const n = s.length;
  for (;;) {
    while (i < n && /[\s,]/.test(s[i])) i += 1;
    if (i >= n) return { items, cut: 1 };
    if (s[i] === "]") return { items, cut: 0 };
    const end = scanValue(s, i);
    if (end < 0) return { items, cut: 1 };
    try { items.push(JSON.parse(s.slice(i, end))); } catch { return { items, cut: 1 }; }
    i = end;
  }
}

/**
 * v22: read the plain-text picks list in a "my picks" message (v16–v22 formats):
 *   Yes, please cook (3):
 *   ✓ Title
 *   No, not for me (2):
 *   ✗ Title
 * Returns null if there is no such list.
 */
export function parsePicksText(text) {
  const lines = String(text || "").replace(/\r/g, "").split("\n");
  const yes = [];
  const no = [];
  let mode = "";
  let seen = false;
  let pickedBy = "";
  let from = "";
  for (const raw of lines) {
    const line = raw.trim();
    const head = line.match(/^(?:Choose your recipes:\s*)?my picks for\s+(.+?)(?:\s+\(from (.+)\))?$/i);
    if (head) { from = head[1].trim(); pickedBy = (head[2] || "").trim(); mode = ""; continue; }
    if (/^Yes, please cook\b/i.test(line)) { mode = "yes"; seen = true; continue; }
    if (/^No, not for me\b/i.test(line)) { mode = "no"; seen = true; continue; }
    if (/^Add these to your recipes/i.test(line) || /https?:\/\//i.test(line) || /^#\//.test(line)) { mode = ""; continue; }
    if (!mode || !line || /^\(none\)$/i.test(line)) continue;
    const title = line.replace(/^[✓✔✗✘×xX*\-•]\s*/, "").trim();
    if (!title) continue;
    (mode === "yes" ? yes : no).push(title);
  }
  if (!seen || (!yes.length && !no.length)) return null;
  return { yes, no, pickedBy: pickedBy.slice(0, 40), from };
}

export const titleKey = (t) => String(t || "").trim().toLowerCase().replace(/\s+/g, " ");
