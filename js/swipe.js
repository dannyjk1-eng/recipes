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
    intro: String(obj.intro || "").trim(),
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
  const lines = [`My picks for ${from}`, "", `Yes, please cook (${yes.length}):`];
  if (yes.length) yes.forEach((t) => lines.push("✓ " + t)); else lines.push("(none)");
  lines.push("", `No, not for me (${no.length}):`);
  if (no.length) no.forEach((t) => lines.push("✗ " + t)); else lines.push("(none)");
  return lines.join("\n");
}

export const APP_BASE_URL = "https://dannyjk1-eng.github.io/recipes/";
export const ADD_LINK_LABEL = "Add these to your recipes:";
/** Keep the add-back link comfortably short for messaging apps. */
export const ADD_LINK_MAX = 6000;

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

/** Full recipe data for the add-back link. level 1 drops healthyNote/kit text; level 2 also drops times. */
export function yesRecipesForLink(sw, level = 0) {
  return sw.payload.recipes.filter((_, i) => sw.choices[i] === "yes").map((r) => {
    const out = { ...r };
    delete out.healthy_note; delete out.kit_needed;
    out.ingredients = (r.ingredients || []).map(cleanIngredient);
    if (level >= 1) { delete out.healthyNote; delete out.kit; }
    if (level >= 2) { delete out.totalTime; delete out.activeTime; }
    for (const k of Object.keys(out)) if (out[k] === "" || out[k] == null || (Array.isArray(out[k]) && !out[k].length)) delete out[k];
    return out;
  });
}

/** Link that opens the Yes recipes in the batch import, all marked Keep. */
export async function addYesLink(sw, base = APP_BASE_URL) {
  if (!sw.choices.some((c) => c === "yes")) return "";
  let url = "";
  for (const level of [0, 1, 2]) {
    url = base + "#/add?bundlez=" + await encodeBundleZ({ keep: true, recipes: yesRecipesForLink(sw, level) });
    if (url.length <= ADD_LINK_MAX) break;
  }
  return url;
}

export async function buildPicksMessage(sw, base = APP_BASE_URL) {
  let msg = picksMessage(sw);
  const link = await addYesLink(sw, base);
  if (link) msg += "\n\n" + ADD_LINK_LABEL + "\n" + link;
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
      <header class="topbar"><h1>Recipe picks</h1></header>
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
    <div class="swipe-send-bar">
      <button type="button" class="btn btn-primary swipe-send" data-action="swipe-send">${sw.sent ? "Send again" : `Send my picks to ${esc(from)}`}</button>
      ${fallback}
    </div>
  </div>`;
}
