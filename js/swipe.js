/* v16: swipe yes/no links (#/swipe?bundlez=... or #/swipe?bundle=...).
   Everything here stays in memory for this visit. Nothing is saved to the
   partner's app unless they tap "Save to my recipes" at the end. */

export function normaliseSwipePayload(parsed) {
  const obj = Array.isArray(parsed) ? { recipes: parsed } : (parsed && typeof parsed === "object" ? parsed : {});
  const list = Array.isArray(obj.recipes) ? obj.recipes : [];
  const recipes = list.filter((r) => r && typeof r === "object" && r.title).map((r) => ({
    ...r,
    title: String(r.title),
    totalTime: String(r.totalTime || r.total_time || r.time || ""),
    activeTime: String(r.activeTime || r.active_time || ""),
    kit: String(r.kit || r.kitNeeded || r.kit_needed || ""),
    healthyNote: String(r.healthyNote || r.healthy_note || ""),
    ingredients: Array.isArray(r.ingredients) ? r.ingredients : [],
    method: Array.isArray(r.method) ? r.method.join("\n") : String(r.method || ""),
  }));
  return {
    from: String(obj.from || "Danny").trim() || "Danny",
    intro: String(obj.intro || "").trim() || SWIPE_TITLE,
    recipes,
  };
}

export function newSwipeState(payload) {
  return {
    key: "",
    payload,
    index: 0,
    choices: payload.recipes.map(() => null), // "yes" | "no" | null
    history: [],
    sent: false,
    saved: false,
    error: "",
  };
}

export function recordChoice(sw, choice) {
  if (sw.index >= sw.choices.length) return false;
  sw.history.push({ index: sw.index, prev: sw.choices[sw.index] });
  sw.choices[sw.index] = choice;
  sw.index += 1;
  return true;
}

export function undoChoice(sw) {
  const last = sw.history.pop();
  if (!last) return false;
  sw.choices[last.index] = last.prev;
  sw.index = last.index;
  return true;
}

export function flipChoice(sw, i) {
  if (i < 0 || i >= sw.choices.length || !sw.choices[i]) return;
  sw.choices[i] = sw.choices[i] === "yes" ? "no" : "yes";
}

export function picksMessage(sw) {
  const { from } = sw.payload;
  const yes = sw.payload.recipes.filter((_, i) => sw.choices[i] === "yes").map((r) => r.title);
  const no = sw.payload.recipes.filter((_, i) => sw.choices[i] === "no").map((r) => r.title);
  const by = String(sw.pickedBy || "").trim();
  const lines = [`Choose your recipes: my picks for ${from}${by ? ` (from ${by})` : ""}`, "", `Yes, please cook (${yes.length}):`];
  if (yes.length) yes.forEach((t) => lines.push("✓ " + t)); else lines.push("(none)");
  lines.push("", `No, not for me (${no.length}):`);
  if (no.length) no.forEach((t) => lines.push("✗ " + t)); else lines.push("(none)");
  return lines.join("\n");
}

export const APP_BASE_URL = "https://dannyjk1-eng.github.io/recipes/";
export const ADD_LINK_LABEL = "Add these to your recipes and this week's picks:";
export const SWIPE_TITLE = "Choose your recipes";
/** Keep the add-back link comfortably short for messaging apps. */
export const ADD_LINK_MAX = 30000; // v20: any number of recipes; 30 recipes with methods is about 12,000 characters

export function newBatchId() {
  try {
    if (globalThis.crypto && crypto.randomUUID) return crypto.randomUUID();
  } catch { /* fall through */ }
  return Date.now().toString(36) + Math.random().toString(36).slice(2, 10);
}

/** v17: build a Choose your recipes link from saved recipes. Drops methods first if the link is too long. */
export async function buildChooseLink(recipes, { from = "Danny", intro = "", base = APP_BASE_URL } = {}) {
  const clean = recipes.map((r) => {
    const out = cleanRecipe({
      title: r.title,
      servings: r.servings,
      totalTime: r.totalTime || r.cookTime || "",
      kit: r.kitNeeded || "",
      healthyNote: r.description || "",
      ingredients: (r.ingredients || []).map((i) => ({ name: i.name, quantity: i.quantity, unit: i.unit, aisle: i.aisle, note: i.note })),
      method: Array.isArray(r.method) ? r.method : String(r.method || ""),
      kind: r.kind || "meal",
    });
    return out;
  });
  const make = async (list) => base + "#/swipe?bundlez=" + await encodeBundleZ({ from: from || "Danny", intro: intro || SWIPE_TITLE, recipes: list });
  let url = await make(clean);
  let trimmed = false;
  if (url.length > ADD_LINK_MAX) {
    trimmed = true;
    url = await make(clean.map(({ method, ...rest }) => rest));
  }
  return { url, trimmed };
}

export function bytesToBase64Url(bytes) {
  let bin = "";
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

export async function deflateRawBytes(text) {
  const stream = new Blob([new TextEncoder().encode(text)]).stream().pipeThrough(new CompressionStream("deflate-raw"));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

export async function encodeBundleZ(obj) {
  return bytesToBase64Url(await deflateRawBytes(JSON.stringify(obj)));
}

function cleanIngredient(ing) {
  if (typeof ing === "string") return ing;
  const out = {};
  for (const k of ["name", "quantity", "unit", "aisle", "note"]) if (ing[k] != null && ing[k] !== "") out[k] = ing[k];
  return out;
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** Monday of the week containing `date`, as YYYY-MM-DD in local time. */
export function mondayIsoLocal(date = new Date()) {
  const d = new Date(date.getFullYear(), date.getMonth(), date.getDate());
  d.setDate(d.getDate() - ((d.getDay() + 6) % 7));
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

/** "Week of 14 Dec 2026" */
export function weekLabel(weekStartIso) {
  const [y, m, d] = String(weekStartIso).split("-").map(Number);
  if (!y || !m || !d) return "This week";
  return `Week of ${d} ${MONTHS[m - 1]} ${y}`;
}

function cleanRecipe(r) {
  const out = { ...r };
  delete out.healthy_note; delete out.kit_needed; delete out.picked;
  out.ingredients = (r.ingredients || []).map(cleanIngredient);
  for (const k of Object.keys(out)) if (out[k] === "" || out[k] == null || (Array.isArray(out[k]) && !out[k].length)) delete out[k];
  return out;
}

/**
 * v17: every recipe in the batch, flagged picked true/false.
 * level 1 drops the method from recipes that were not picked.
 */
export function allRecipesForLink(sw, level = 0) {
  return sw.payload.recipes.map((r, i) => {
    const picked = sw.choices[i] === "yes";
    const out = cleanRecipe(r);
    if (level >= 1 && !picked) delete out.method;
    out.picked = picked;
    return out;
  });
}

/** Link that opens all recipes in the batch import, all marked Keep, with the picks flagged. */
export async function addPicksLink(sw, base = APP_BASE_URL, now = new Date()) {
  if (!sw.payload.recipes.length) return { url: "", trimmed: false };
  const weekStart = mondayIsoLocal(now);
  if (!sw.batchId) sw.batchId = newBatchId();
  let url = "";
  let trimmed = false;
  for (const level of [0, 1]) {
    const payload = {
      keep: true,
      picks: true,
      picksLabel: weekLabel(weekStart),
      weekStart,
      from: sw.payload.from,
      ...(String(sw.pickedBy || "").trim() ? { pickedBy: String(sw.pickedBy).trim().slice(0, 40) } : {}),
      batchId: sw.batchId,
      recipes: allRecipesForLink(sw, level),
    };
    url = base + "#/add?bundlez=" + await encodeBundleZ(payload);
    trimmed = level >= 1;
    if (url.length <= ADD_LINK_MAX) break;
  }
  return { url, trimmed };
}

export async function buildPicksMessage(sw, base = APP_BASE_URL, now = new Date()) {
  let msg = picksMessage(sw);
  const { url, trimmed } = await addPicksLink(sw, base, now);
  if (url) {
    msg += "\n\n" + ADD_LINK_LABEL + "\n" + url;
    if (trimmed) msg += "\n(To keep the link short, the method is left out of the recipes marked No. The ingredients are still there.)";
  }
  return msg;
}

export function whatsappHref(message) {
  return "https://wa.me/?text=" + encodeURIComponent(message);
}

function esc(s) {
  return String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}

function qtyText(ing) {
  if (typeof ing === "string") return ing;
  const q = ing.quantity;
  let qs = "";
  if (q != null && q !== "") {
    const n = Number(q);
    qs = Number.isFinite(n) && String(q).trim() !== "" ? String(Math.round(n * 100) / 100).replace(/^0\./, ".") : String(q).trim();
    const frac = { 0.5: "½", 0.25: "¼", 0.75: "¾", 0.33: "⅓" };
    if (frac[qs]) qs = frac[qs];
  }
  return [qs, ing.unit, ing.name].filter(Boolean).join(" ");
}

function detailsHtml(r) {
  const ings = r.ingredients.map((ing) => `<li>${esc(qtyText(ing))}${ing && ing.note ? ` <span class="muted">(${esc(ing.note)})</span>` : ""}</li>`).join("");
  const steps = String(r.method || "").split(/\n+/).map((s) => s.trim()).filter(Boolean);
  if (!ings && !steps.length) return "";
  return `<details class="swipe-details">
      <summary>See ingredients &amp; method</summary>
      ${ings ? `<h3>Ingredients</h3><ul class="swipe-ings">${ings}</ul>` : ""}
      ${steps.length ? `<h3>Method</h3><ol class="swipe-method">${steps.map((s) => `<li>${esc(s)}</li>`).join("")}</ol>` : ""}
    </details>`;
}

function metaChips(r) {
  const chips = [];
  if (r.totalTime) chips.push(`<span class="swipe-chip">⏱ ${esc(r.totalTime)}</span>`);
  if (r.activeTime) chips.push(`<span class="swipe-chip">Active ${esc(r.activeTime)}</span>`);
  if (r.kit) chips.push(`<span class="swipe-chip">🍳 ${esc(r.kit)}</span>`);
  if (r.servings) chips.push(`<span class="swipe-chip">Serves ${esc(r.servings)}</span>`);
  return chips.length ? `<div class="swipe-chips">${chips.join("")}</div>` : "";
}

export function cardHtml(r, i, total) {
  return `<article class="swipe-card" data-swipe-card data-i="${i}">
      <div class="swipe-stamp swipe-stamp-yes" aria-hidden="true">YES</div>
      <div class="swipe-stamp swipe-stamp-no" aria-hidden="true">NO</div>
      <div class="swipe-card-top muted">Recipe ${i + 1} of ${total}</div>
      <h2 class="swipe-title">${esc(r.title)}</h2>
      ${metaChips(r)}
      ${r.healthyNote ? `<p class="swipe-healthy"><strong>Healthy:</strong> ${esc(r.healthyNote)}</p>` : ""}
      ${detailsHtml(r)}
    </article>`;
}

export function swipeViewHtml(sw, opts = {}) {
  if (!sw || sw.error || !sw.payload || !sw.payload.recipes.length) {
    return `<div class="swipe-page">
      <header class="topbar"><h1>Choose your recipes</h1></header>
      <p class="empty">${esc((sw && sw.error) || "This link could not be read. Ask for a new link.")}</p>
    </div>`;
  }
  const total = sw.payload.recipes.length;
  if (sw.index >= total) return summaryHtml(sw, opts);
  const r = sw.payload.recipes[sw.index];
  const intro = sw.index === 0 && sw.payload.intro ? `<p class="swipe-intro">${esc(sw.payload.intro)}</p>` : "";
  return `<div class="swipe-page">
    <header class="swipe-head">
      <div class="swipe-progress" aria-live="polite">${sw.index + 1} of ${total}</div>
      <div class="swipe-progress-bar" aria-hidden="true"><span style="width:${Math.round((sw.index / total) * 100)}%"></span></div>
    </header>
    ${intro}
    <div class="swipe-stack">${cardHtml(r, sw.index, total)}</div>
    <p class="swipe-hint muted">Swipe right for <strong>Yes</strong>, left for <strong>No</strong>, or use the buttons.</p>
    <div class="swipe-buttons">
      <button type="button" class="btn swipe-btn swipe-btn-no" data-action="swipe-no" aria-label="No">✗ <span>No</span></button>
      <button type="button" class="btn swipe-undo" data-action="swipe-undo" ${sw.history.length ? "" : "disabled"}>↶ Undo</button>
      <button type="button" class="btn swipe-btn swipe-btn-yes" data-action="swipe-yes" aria-label="Yes">✓ <span>Yes</span></button>
    </div>
  </div>`;
}

function summaryHtml(sw, opts) {
  const { from } = sw.payload;
  const total = sw.payload.recipes.length;
  const item = (r, i) => {
    const yes = sw.choices[i] === "yes";
    return `<li><button type="button" class="swipe-pick ${yes ? "is-yes" : "is-no"}" data-action="swipe-flip" data-i="${i}" aria-label="${esc(r.title)}: ${yes ? "Yes" : "No"}. Tap to change.">
        <span class="swipe-pick-mark" aria-hidden="true">${yes ? "✓" : "✗"}</span>
        <span class="swipe-pick-title">${esc(r.title)}</span>
        <span class="swipe-pick-flip muted">Tap to change</span>
      </button></li>`;
  };
  const yesItems = sw.payload.recipes.map((r, i) => (sw.choices[i] === "yes" ? item(r, i) : "")).join("");
  const noItems = sw.payload.recipes.map((r, i) => (sw.choices[i] === "no" ? item(r, i) : "")).join("");
  const yesN = sw.choices.filter((c) => c === "yes").length;
  const noN = sw.choices.filter((c) => c === "no").length;
  const canShare = Boolean(opts.canShare);
  const sendBlock = sw.sent ? `
      <div class="swipe-sent" role="status">
        <p class="swipe-sent-title">Sent? Thanks!</p>
        <button type="button" class="btn" data-action="swipe-send">Send again</button>
      </div>` : `
      <div class="swipe-unsent" role="status">You haven't sent your picks yet</div>`;
  const fallback = !canShare ? `
      <div class="swipe-fallback">
        <button type="button" class="btn swipe-whatsapp" data-action="swipe-whatsapp">Send on WhatsApp</button>
        <button type="button" class="btn" data-action="swipe-copy">Copy message</button>
      </div>` : "";
  return `<div class="swipe-page swipe-summary">
    <header class="topbar"><div>
      <h1>Your picks</h1>
      <div class="sub">${total} recipe${total === 1 ? "" : "s"} · ${yesN} yes · ${noN} no</div>
    </div></header>
    ${sendBlock}
    ${sw.leaveNote && !sw.sent ? `<div class="swipe-leave-note" role="alert">You haven't sent your picks yet. Tap <strong>Send my picks to ${esc(from)}</strong> below first. If you meant to leave, go back again.</div>` : ""}
    <h2 class="swipe-list-head is-yes">✓ Yes (${yesN})</h2>
    <ul class="swipe-picks">${yesItems || `<li class="muted">None</li>`}</ul>
    <h2 class="swipe-list-head is-no">✗ No (${noN})</h2>
    <ul class="swipe-picks">${noItems || `<li class="muted">None</li>`}</ul>
    <div class="swipe-after">
      <button type="button" class="btn" data-action="swipe-undo" ${sw.history.length ? "" : "disabled"}>↶ Undo last choice</button>
      <p class="swipe-save muted">${sw.saved ? "Saved to your recipes on this phone." : `<button type="button" class="linklike" data-action="swipe-save">Save to my recipes</button> (optional)`}</p>
    </div>
    <div class="swipe-name">
      <label for="swipe-picked-by">Your name <span class="muted">(optional)</span></label>
      <input type="text" id="swipe-picked-by" maxlength="40" autocomplete="given-name" placeholder="e.g. Sam" value="${esc(sw.pickedBy || "")}">
      <p class="hint">So ${esc(from)} can see who the picks came from.</p>
    </div>
    <div class="swipe-send-bar">
      <button type="button" class="btn btn-primary swipe-send" data-action="swipe-send">${sw.sent ? "Send again" : `Send my picks to ${esc(from)}`}</button>
      ${fallback}
    </div>
  </div>`;
}
