/**
 * v40: Cook mode helpers — pure logic (no DOM).
 * - splitMethodSteps: turn a recipe's method text into step cards.
 * - findDurations: find cooking times in a step ("10 minutes", "1 hr 15 min", "1½ hours", "30-40 minutes").
 * - timer maths from end timestamps, so timers stay right after the screen sleeps.
 */

const FRACTIONS = { "½": 0.5, "¼": 0.25, "¾": 0.75, "⅓": 1 / 3, "⅔": 2 / 3, "⅛": 0.125 };
const WORD_NUMBERS = {
  one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10,
  eleven: 11, twelve: 12, fifteen: 15, twenty: 20, thirty: 30, forty: 40, fortyfive: 45, sixty: 60,
};

/** Replace "1½", "1 ½" and "½" with decimals so one number pattern works. */
function normaliseFractions(text) {
  return String(text || "")
    .replace(/(\d)\s*([½¼¾⅓⅔⅛])/g, (_, whole, f) => String(Number(whole) + FRACTIONS[f]))
    .replace(/[½¼¾⅓⅔⅛]/g, (f) => String(FRACTIONS[f]));
}

const NUM = String.raw`(?:\d+(?:\.\d+)?|\.\d+)`;
const HOUR_UNIT = String.raw`(?:hours?|hrs?|h)`;
const MIN_UNIT = String.raw`(?:minutes?|mins?|min\.|m)`;
const SEC_UNIT = String.raw`(?:seconds?|secs?|sec\.)`;
const RANGE_SEP = String.raw`\s*(?:-|–|—|to|or)\s*`;

// A duration: number [range] unit [number minutes] — e.g. "1 hr 15 min", "30-40 minutes", "6 min".
const DURATION_RE = new RegExp(
  String.raw`(?<![\w.£$])(${NUM})(?:${RANGE_SEP}(${NUM}))?\s*(${HOUR_UNIT}|${MIN_UNIT}|${SEC_UNIT})(?![a-z])` +
  String.raw`(?:\s*(?:and\s+)?(${NUM})(?:${RANGE_SEP}${NUM})?\s*(${MIN_UNIT}|${SEC_UNIT})(?![a-z]))?`,
  "gi",
);

const HALF_HOUR_RE = /\b(?:(a|one)\s+and\s+a\s+half|half\s+an?|an?|one)\s+hour\b/gi;
const WORD_RE = new RegExp(String.raw`\b(${Object.keys(WORD_NUMBERS).join("|")})\s+(${HOUR_UNIT}|minutes?|mins?|seconds?|secs?)\b`, "gi");

function unitKind(unit) {
  const u = String(unit || "").toLowerCase().replace(/\.$/, "");
  if (/^h/.test(u)) return "h";
  if (/^m/.test(u)) return "m";
  return "s";
}

function toSeconds(value, kind) {
  const n = Number(value);
  if (!Number.isFinite(n)) return 0;
  if (kind === "h") return n * 3600;
  if (kind === "m") return n * 60;
  return n;
}

/** Short label for a timer button: "45 sec", "10 min", "1 hr", "1 hr 15 min", "1½ hr". */
export function durationLabel(seconds) {
  const s = Math.max(0, Math.round(Number(seconds) || 0));
  if (s < 60) return `${s} sec`;
  const h = Math.floor(s / 3600);
  const m = Math.round((s % 3600) / 60);
  if (!h) return `${m} min`;
  if (!m) return `${h} hr`;
  if (m === 30) return `${h}½ hr`;
  return `${h} hr ${m} min`;
}

/** Countdown text "09:59" or "1:05:00". */
export function formatCountdown(ms) {
  const total = Math.max(0, Math.ceil((Number(ms) || 0) / 1000));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  const pad = (n) => String(n).padStart(2, "0");
  return h ? `${h}:${pad(m)}:${pad(s)}` : `${pad(m)}:${pad(s)}`;
}

/**
 * Find durations in a step. Ranges use the lower value.
 * @returns {Array<{seconds:number, label:string, text:string, index:number}>}
 */
export function findDurations(stepText) {
  let text = normaliseFractions(stepText);
  // Words → digits, keeping the string positions roughly similar (labels only use the value).
  text = text.replace(HALF_HOUR_RE, (m, one, andHalf) => {
    if (/half/i.test(m) && andHalf) return "1.5 hours";
    if (/half/i.test(m)) return "30 minutes";
    return "1 hour";
  });
  text = text.replace(WORD_RE, (m, word, unit) => `${WORD_NUMBERS[word.toLowerCase()]} ${unit}`);
  const out = [];
  DURATION_RE.lastIndex = 0;
  let match;
  while ((match = DURATION_RE.exec(text))) {
    const [full, first, second, unit, extra, extraUnit] = match;
    const kind = unitKind(unit);
    // "m" on its own only counts right after a number and not as metres: skip "5 m" unless clearly minutes.
    if (/^m$/i.test(unit)) continue;
    let a = Number(first);
    let b = second != null ? Number(second) : null;
    let value = b != null ? Math.min(a, b) : a;
    let seconds = toSeconds(value, kind);
    if (extra != null && extraUnit) {
      const ek = unitKind(extraUnit);
      if (kind === "h" && ek !== "h") seconds += toSeconds(Number(extra), ek);
      else if (kind === "m" && ek === "s") seconds += toSeconds(Number(extra), "s");
    }
    seconds = Math.round(seconds);
    if (seconds <= 0 || seconds > 24 * 3600) continue;
    out.push({ seconds, label: durationLabel(seconds), text: full.trim(), index: match.index });
  }
  return out;
}

/** Split a method into steps: blank-line paragraphs, else lines, else numbered sentences. */
export function splitMethodSteps(method) {
  const text = Array.isArray(method) ? method.join("\n") : String(method || "");
  const clean = text.replace(/\r/g, "").trim();
  if (!clean) return [];
  let parts = clean.split(/\n\s*\n+/).map((s) => s.trim()).filter(Boolean);
  if (parts.length === 1 && /\n/.test(clean)) parts = clean.split(/\n+/).map((s) => s.trim()).filter(Boolean);
  if (parts.length === 1) {
    // "1. Do this. 2. Do that." on one line.
    const numbered = clean.split(/\s+(?=\d{1,2}[.)]\s+[A-Z])/).map((s) => s.trim()).filter(Boolean);
    if (numbered.length > 1) parts = numbered;
  }
  return parts.map((s) => s.replace(/^(?:step\s*)?\d{1,2}\s*[.):-]\s+/i, "").trim()).filter(Boolean);
}

/* ---- timers (end timestamps) ---- */

export function startTimer({ id, label, seconds, stepIndex, recipeId }, now = Date.now()) {
  const ms = Math.max(1000, Math.round(Number(seconds) * 1000));
  return { id, label, stepIndex, recipeId, durationMs: ms, endAt: now + ms, remainingMs: ms, paused: false, done: false };
}

export function timerRemaining(timer, now = Date.now()) {
  if (!timer) return 0;
  if (timer.done) return 0;
  if (timer.paused) return Math.max(0, timer.remainingMs);
  return Math.max(0, timer.endAt - now);
}

export function pauseTimer(timer, now = Date.now()) {
  if (!timer || timer.paused || timer.done) return timer;
  return { ...timer, paused: true, remainingMs: timerRemaining(timer, now) };
}

export function resumeTimer(timer, now = Date.now()) {
  if (!timer || !timer.paused || timer.done) return timer;
  return { ...timer, paused: false, endAt: now + Math.max(0, timer.remainingMs) };
}

/** Mark running timers that have reached their end as done. Returns { timers, finished: [ids] }. */
export function settleTimers(timers, now = Date.now()) {
  const finished = [];
  const next = (timers || []).map((t) => {
    if (!t.done && !t.paused && t.endAt <= now) {
      finished.push(t.id);
      return { ...t, done: true, remainingMs: 0 };
    }
    return t;
  });
  return { timers: next, finished };
}
