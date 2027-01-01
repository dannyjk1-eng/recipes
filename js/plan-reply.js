/**
 * v26: replies to a shared weekly plan ("Happy with this plan" or "Suggest changes").
 * Pure, on-device logic so it can be unit tested. Everything travels by message with
 * the existing short links; there is no sync.
 */

export const PLAN_DAYS = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];
export const DAY_SHORT = { Monday: "Mon", Tuesday: "Tue", Wednesday: "Wed", Thursday: "Thu", Friday: "Fri", Saturday: "Sat", Sunday: "Sun" };
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

export const titleKey = (t) => String(t || "").trim().toLowerCase().replace(/\s+/g, " ");
const isWeek = (w) => /^\d{4}-\d{2}-\d{2}$/.test(String(w || ""));
const cleanName = (n) => String(n || "").trim().slice(0, 40);
const cleanNote = (n) => String(n || "").replace(/\s+/g, " ").trim().slice(0, 140);

/** "21 Dec 2026" from "2026-12-21". */
export function weekDateLabel(weekStart) {
  const [y, m, d] = String(weekStart || "").split("-").map(Number);
  if (!y || !m || !d) return "this week";
  return `${d} ${MONTHS[m - 1]} ${y}`;
}

export function newPlanId() {
  const rand = globalThis.crypto?.getRandomValues
    ? Array.from(globalThis.crypto.getRandomValues(new Uint8Array(6)), (b) => b.toString(36).padStart(2, "0")).join("")
    : Math.random().toString(36).slice(2, 14);
  return "p" + Date.now().toString(36) + rand.slice(0, 8);
}

/**
 * Build the reply payload. `edits` is { [day]: { action: "swap"|"clear"|"", recipe?, note? } }.
 * `days` are the shared plan days ({ day, title }). Swapped-in recipes travel in full in
 * `recipes`, so an older app opening the link shows them as a normal recipe review.
 */
export function buildReplyPayload({ planId = "", weekStart = "", from = "", by = "", days = [], edits = {}, status = "changes", replyId = "" }) {
  const recipes = [];
  const changes = [];
  if (status !== "approved") {
    for (const day of PLAN_DAYS) {
      const e = edits[day];
      if (!e) continue;
      const fromTitle = String((days.find((d) => d.day === day) || {}).title || "");
      const note = cleanNote(e.note);
      const action = e.action === "swap" && e.recipe && e.recipe.title ? "swap" : e.action === "clear" && fromTitle ? "clear" : "";
      if (!action && !note) continue;
      const row = { day, fromTitle, action };
      if (action === "swap") {
        let r = recipes.findIndex((x) => titleKey(x.title) === titleKey(e.recipe.title));
        if (r < 0) { recipes.push(e.recipe); r = recipes.length - 1; }
        row.toTitle = String(e.recipe.title);
        row.r = r;
      }
      if (note) row.note = note;
      changes.push(row);
    }
  }
  return {
    keepAll: true,
    planReply: true,
    v: 1,
    replyId: replyId || newPlanId(),
    planId: String(planId || ""),
    weekStart: isWeek(weekStart) ? weekStart : "",
    from: cleanName(from),
    by: cleanName(by),
    status: status === "approved" ? "approved" : "changes",
    changes,
    recipes,
  };
}

/** The message text Mariska sends back. */
export function buildReplyMessage(payload, url) {
  const week = weekDateLabel(payload.weekStart);
  const lines = [];
  if (payload.status === "approved") {
    lines.push(`Yes, happy with the meal plan for week of ${week} ✓${payload.by ? ` – ${payload.by}` : ""}`);
  } else {
    lines.push(`Meal plan changes${payload.by ? ` from ${payload.by}` : ""}`, `Week of ${week}`, "");
    for (const c of payload.changes || []) {
      const d = DAY_SHORT[c.day] || c.day;
      if (c.action === "swap") lines.push(`${d}: ${c.fromTitle || "–"} → ${c.toTitle}`);
      if (c.action === "clear") lines.push(`${d}: cleared`);
      if (c.note) lines.push(`${d} note: ${c.note}`);
    }
  }
  if (url) lines.push("", "Open it in the app:", url);
  return lines.join("\n");
}

/** Read a reply payload, checking every field. Returns null if it isn't one. */
export function parseReply(parsed) {
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed) || parsed.planReply !== true) return null;
  const recipes = (Array.isArray(parsed.recipes) ? parsed.recipes : []).filter((r) => r && typeof r === "object" && r.title);
  const changes = [];
  const notes = {};
  for (const c of Array.isArray(parsed.changes) ? parsed.changes : []) {
    if (!c || !PLAN_DAYS.includes(c.day)) continue;
    const note = cleanNote(c.note);
    if (note) notes[c.day] = note;
    const fromTitle = String(c.fromTitle || "");
    if (c.action === "swap") {
      const recipe = Number.isInteger(c.r) ? recipes[c.r] || null : recipes.find((r) => titleKey(r.title) === titleKey(c.toTitle)) || null;
      const toTitle = String(c.toTitle || (recipe && recipe.title) || "");
      if (!toTitle) continue;
      changes.push({ day: c.day, fromTitle, action: "swap", toTitle, recipe, decision: "" });
    } else if (c.action === "clear") {
      changes.push({ day: c.day, fromTitle, action: "clear", toTitle: "", recipe: null, decision: "" });
    }
  }
  const status = parsed.status === "approved" ? "approved" : "changes";
  return {
    replyId: String(parsed.replyId || ""),
    planId: String(parsed.planId || ""),
    weekStart: isWeek(parsed.weekStart) ? parsed.weekStart : "",
    by: cleanName(parsed.by),
    status,
    changes: status === "approved" ? [] : changes,
    notes: status === "approved" ? {} : notes,
  };
}

/**
 * Find the sent plan a reply belongs to. Records are keyed by week start.
 * Plan id first; older shares had no id, so fall back to the week date.
 */
export function matchReplyRecord(records, reply) {
  const all = records && typeof records === "object" ? records : {};
  if (reply.planId) {
    for (const [week, rec] of Object.entries(all)) {
      if (rec && rec.planId === reply.planId) return { week, record: rec, matchedBy: "id", earlier: false };
      if (rec && Array.isArray(rec.pastPlanIds) && rec.pastPlanIds.includes(reply.planId)) return { week, record: rec, matchedBy: "id", earlier: true };
    }
  }
  if (reply.weekStart && all[reply.weekStart]) {
    const rec = all[reply.weekStart];
    return { week: reply.weekStart, record: rec, matchedBy: "week", earlier: Boolean(reply.planId && rec.planId && rec.planId !== reply.planId) };
  }
  if (reply.weekStart) return { week: reply.weekStart, record: null, matchedBy: "none", earlier: false };
  return { week: "", record: null, matchedBy: "none", earlier: false };
}

/** A record for a plan that has just been shared. Keeps old plan ids so late replies still match. */
export function sentRecord(previous, { planId, weekStart, days = [], sentAt = new Date().toISOString() }) {
  const past = previous ? [...(previous.pastPlanIds || []), previous.planId].filter(Boolean).slice(-10) : [];
  return { planId, weekStart, sentAt, status: "sent", days: days.map((d) => ({ day: d.day, title: d.title || "" })), pastPlanIds: past, by: previous?.by || "", changes: [], notes: {}, seen: true };
}

/** Put a reply onto its record. Opening the same reply twice keeps the decisions already made. */
export function applyReplyToRecord(record, reply, now = new Date().toISOString(), weekStart = "") {
  const base = record || { planId: reply.planId, weekStart: weekStart || reply.weekStart, sentAt: "", days: [], pastPlanIds: [] };
  if (record && record.replyId && reply.replyId && record.replyId === reply.replyId) return { ...record, repeat: true };
  const next = {
    ...base,
    replyId: reply.replyId,
    replyAt: now,
    by: reply.by || base.by || "",
    status: reply.status,
    changes: reply.changes.map((c) => ({ ...c, decision: "" })),
    notes: { ...reply.notes },
    seen: false,
    repeat: false,
  };
  if (reply.status === "changes" && !next.changes.length) next.status = "reviewed";
  return next;
}

export function pendingChanges(record) {
  return record && record.status === "changes" ? (record.changes || []).filter((c) => !c.decision) : [];
}

/** True while a reply still needs Danny's attention (drives the dot on the Plan button). */
export function isUnreviewed(record) {
  if (!record) return false;
  if (record.status === "approved") return !record.seen;
  if (record.status === "changes") return pendingChanges(record).length > 0;
  if (record.status === "reviewed") return !record.seen;
  return false;
}

/** Accept or keep one change. When none are left, the record becomes "reviewed". */
export function decideChange(record, day, decision) {
  const changes = (record.changes || []).map((c) => (c.day === day && !c.decision ? { ...c, decision: decision === "accept" ? "accepted" : "kept" } : c));
  const left = changes.filter((c) => !c.decision).length;
  return { ...record, changes, status: left ? "changes" : "reviewed", seen: left ? false : true };
}

/** Danny changed the plan himself: an approval (or a sent plan) no longer stands. */
export function markEdited(record) {
  if (!record) return record;
  if (record.status === "approved" || record.status === "sent" || record.status === "reviewed") return { ...record, status: "edited", seen: true };
  return record;
}

/** Text for the status strip on Plan. */
export function statusText(record, name = "your partner") {
  if (!record) return "";
  const who = record.by || name || "your partner";
  if (record.status === "sent") return `Sent, waiting for ${who}`;
  if (record.status === "approved") return `Approved by ${who} ✓`;
  if (record.status === "changes") {
    const n = pendingChanges(record).length;
    return `${n} change${n === 1 ? "" : "s"} to review`;
  }
  if (record.status === "reviewed") return `Changes from ${who} reviewed ✓`;
  if (record.status === "edited") return "Plan changed since it was shared. Share it again to check with " + who + ".";
  return "";
}

/**
 * Duplicate check for a recipe arriving in a reply: same title first, then the existing
 * title plus ingredient similarity. Returns the existing recipe to reuse, or null.
 */
export function findExistingRecipe(incoming, recipes, findSimilar) {
  if (!incoming || !incoming.title) return null;
  const k = titleKey(incoming.title);
  const same = (recipes || []).find((r) => titleKey(r.title) === k && ((r.kind === "washing") === (incoming.kind === "washing")));
  if (same) return same;
  if ((incoming.ingredients || []).length && typeof findSimilar === "function") {
    const dup = findSimilar(incoming, recipes || []);
    if (dup && dup.kind !== "none" && dup.match) return dup.match;
  }
  return null;
}
