/**
 * HelloFresh recipe-card parser for on-device OCR text.
 *
 * Input is the raw OCR text of one to three photos (front, back, optional extra).
 * It is built to cope with typical OCR noise: misread headings, wrapped lines,
 * quantity columns split from names, stray symbols and footnote marks.
 * Nothing here needs a network or a browser, so it is unit-tested in Node.
 */
import { guessAisle } from "./parse-recipe.js";

export const HF_TAG = "hello fresh";
export const HF_PEOPLE = [2, 3, 4];

const BULLETS = /^[\s•·●○■□▪◦►▶>\-–—_=~`'"“”‘’]+/;
const FOOTNOTE_MARKS = /[*‡†§#¹²³⁴⁵⁶⁷⁸⁹⁰^]+/g;

const RE_INGREDIENTS_WORD = /^ingred[il1!|]*ents?\b/i;
/** A heading line, not a sentence that happens to begin with the word ("Ingredients are packaged in a facility…"). */
const RE_INGREDIENTS = {
  test: (l) => {
    if (!RE_INGREDIENTS_WORD.test(l) || l.length > 40) return false;
    const rest = l.replace(RE_INGREDIENTS_WORD, "").trim();
    // A heading ("Ingredients", "Ingredients 2P 3P 4P"), not a sentence that starts with the word.
    return /^[\s:|*\-–]*$/.test(rest) || isColumnHeaderLine(l) || /^(?:for|per)\b.{0,16}$/i.test(rest);
  },
};
const RE_BUST = /^b[uo0]st\s*[o0]ut\b/i;
const RE_PANTRY = /^pant[rn][yv]\b/i;
const RE_ALLERGEN = /^(allerg|contains\b|may contain|for allergens)/i;
const RE_NUTRITION = /^(nutrition|nutritional|typical values|average values|per serving|per 100|energy\b|of which\b|saturates\b|carbohydrates?\b|fibre\b|protein\b|fat\b)/i;
const RE_STEPS_HEAD = /^(instructions|cooking instructions|method|directions)\b/i;
const RE_NOISE = /^(\W*t?hell[o0]\W*$|\W*\w{0,3}\W*\s*fresh\W*$|hell[o0]\s*fresh|\W*fresh\W*$|www\.|https?:|#hellofresh|@hellofresh|scan\b|rate your|share your|tell us|recipe card|weekly|menu\b|enjoy!?$|tip:?\s*$|contact\b|call or email|call us|email us|hello@|hellofresh\.|\W*[a-z]?d[il1]nn?[a-z]r\b.{0,12}$)/i;
const RE_LEGEND_PANTRY = /^[*†‡”“"'\s]{0,3}pant[rn][yv]\s+[il1]te(?:m|rn)s?\W*(?:not included.*)?$/i;
const RE_LEGEND_COOK = /^[*†‡”“"'\s]{0,3}(?:cook(?:ed)?\s+to\s+a\s+min|as size may vary|of \d{2,3}\s?°|to a minimum internal)|internal temperature/i;
const RE_LEGEND_STAR = /^[*†‡]{1,2}\s*[A-Za-z]/;
const PANTRY_NAMES = /^(?:(?:extra[- ]virgin |extra virgin |olive |vegetable |sunflower |rapeseed |cooking )?oil|salt|pepper|sugar|butter|flour|plain flour|vinegar|water|salt and pepper|black pepper|sea salt)$/i;
const RE_COL_LINE = /^(?:[2Zz3Ss4A]\s?[Pp]\b[\s,/|]*){1,4}$/;
const RE_COL_TOKEN = /\b([2Zz3Ss4A])\s?[Pp]\b/g;

const UNIT_WORDS = "sachets?|pots?|tins?|cans?|packs?|packets?|pouch(?:es)?|units?|cloves?|bunch(?:es)?|sticks?|slices?|tubs?|cm|heads?|bags?|jars?|cups?|oz|lbs?";
const QTY_TOKEN = new RegExp("^(\\d+(?:[.,]\\d+)?|\\d+\\/\\d+|[½¼¾⅓⅔⅛])(g|kg|ml|cl|l|tbsp|tsp|cm|oz|lbs?)?$", "i");
const UNIT_TOKEN = new RegExp("^(g|kg|ml|cl|l|tbsp|tsp|" + UNIT_WORDS + ")$", "i");
const GARBLED_QTY = /^(?:\d?[%¥Yy][a-z0-9]{0,2}|[a-z])(?:cups?|tsp|tbsp)$/i;
const LONE_UNIT = /^(?:cups?|tsp|tbsp|g|ml)$/i;
const NUM_TOKEN = /^(\d+(?:[.,]\d+)?|\d+\/\d+|[½¼¾⅓⅔⅛])$/;

const COL_MAP = { "2": 2, z: 2, Z: 2, "3": 3, s: 3, S: 3, "4": 4, A: 4 };

/* ------------------------------------------------------------------ */
/* Text clean-up                                                       */
/* ------------------------------------------------------------------ */

/** Fix common OCR slips inside numbers and temperatures. */
export function fixOcrNumbers(line) {
  let s = String(line);
  s = s.replace(/(\d)[Oo](?=\d|\s?(?:g|kg|ml|l|cl)\b|°|º|˚)/g, "$10");
  s = s.replace(/\b[Oo](?=\d{2}\s?(?:g|kg|ml)\b)/g, "0");
  s = s.replace(/(\d)\s*[*º˚o](?=\s?C\b)/g, "$1°");
  s = s.replace(/(\d)\s?°\s?[cC]\b/g, "$1°C");
  // 1 read as l / I / L, and tbsp read as thsp.
  s = s.replace(/(^|\s)[lILi](?=\s?(?:tsp|tbsp|thsp|g|kg|ml|cl)\b)/g, "$11");
  s = s.replace(/\bthsp\b/gi, "tbsp");
  s = s.replace(/(\d)\s*(?:mins|minutes)\b/gi, "$1 mins");
  return s;
}

export function normaliseOcrLines(text) {
  return String(text || "")
    .replace(/\r\n?/g, "\n")
    .split("\n")
    .map((l) => l.replace(/[|¦]/g, " ").replace(/\s+/g, " ").trim())
    .map((l) => l.replace(BULLETS, "").trim())
    .filter((l) => l.length > 0)
    .filter((l) => /[A-Za-z0-9½¼¾⅓⅔⅛]/.test(l))
    .filter((l) => l.replace(/[^A-Za-z0-9]/g, "").length >= 2 || /^\d$/.test(l));
}

function letterRatio(s) {
  const letters = (s.match(/[A-Za-z]/g) || []).length;
  return s.length ? letters / s.replace(/\s/g, "").length : 0;
}

function toTitleCase(s) {
  const small = new Set(["and", "or", "the", "a", "an", "with", "of", "to", "in", "on", "for"]);
  return s.toLowerCase()
    .replace(/(^|[\s(&/-])([a-z]+)/g, (m, a, w, offset) => (offset > 0 && small.has(w) ? m : a + w[0].toUpperCase() + w.slice(1)));
}

/* ------------------------------------------------------------------ */
/* Quantities                                                          */
/* ------------------------------------------------------------------ */

function toNumber(raw) {
  const s = String(raw).replace(",", ".");
  const frac = { "½": 0.5, "¼": 0.25, "¾": 0.75, "⅓": 1 / 3, "⅔": 2 / 3, "⅛": 0.125 };
  if (frac[s] != null) return frac[s];
  const m = s.match(/^(\d+)\/(\d+)$/);
  if (m) return Number(m[1]) / Number(m[2]) || null;
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
}

function singularUnit(word) {
  const w = String(word || "").toLowerCase();
  if (/^units?$/.test(w)) return "";
  if (w === "cups") return "cup";
  if (w === "lbs") return "lb";
  return w;
}

/** "240g" -> {quantity:240, unit:"g"}; "2 sachets" -> {quantity:2, unit:"sachets"}; "1 1/2 cups" -> 1.5 cup. */
export function parseQuantityGroup(group) {
  const text = String(group).trim();
  // The fraction glyph was lost ("¼ cup" read as "Yacup", or just "cup"): keep the unit, flag the amount.
  if (GARBLED_QTY.test(text) || LONE_UNIT.test(text)) {
    return { quantity: null, unit: singularUnit(text.replace(/^(?:\d?[%¥Yy][a-z0-9]{0,2}|[a-z])(?=cups?|tsp|tbsp)/i, "")) };
  }
  const parts = text.split(/\s+/);
  let unit = "";
  let total = 0;
  let seen = false;
  for (const part of parts) {
    const m = part.match(QTY_TOKEN);
    if (m) {
      const n = toNumber(m[1]);
      if (n == null) return null;
      total += n;
      seen = true;
      if (m[2]) unit = m[2];
    } else if (UNIT_TOKEN.test(part)) {
      unit = part;
    } else {
      return null;
    }
  }
  if (!seen) return null;
  return { quantity: total, unit: singularUnit(unit) };
}

/**
 * Peel trailing quantity groups off a line.
 * "Sweet Potato 2 3 4" -> {name:"Sweet Potato", groups:["2","3","4"]}
 */
export function splitTrailingQuantities(line) {
  const tokens = fixOcrNumbers(line).split(" ").filter(Boolean);
  const groups = [];
  let i = tokens.length - 1;
  while (i >= 0) {
    const tok = tokens[i];
    if (UNIT_TOKEN.test(tok) && i > 0 && NUM_TOKEN.test(tokens[i - 1])) {
      if (/^\d+\/\d+$/.test(tokens[i - 1]) && i > 1 && /^\d+$/.test(tokens[i - 2])) {
        groups.unshift(`${tokens[i - 2]} ${tokens[i - 1]} ${tok}`);
        i -= 3;
      } else {
        groups.unshift(tokens[i - 1] + " " + tok);
        i -= 2;
      }
    } else if (QTY_TOKEN.test(tok) || GARBLED_QTY.test(tok) || (LONE_UNIT.test(tok) && i > 0)) {
      groups.unshift(tok);
      i -= 1;
    } else {
      break;
    }
  }
  const name = tokens.slice(0, i + 1).join(" ");
  return { name, groups };
}

function cleanIngredientName(name) {
  let n = String(name)
    .replace(/\(\s*[\d,\s]+\)/g, " ")
    .replace(FOOTNOTE_MARKS, " ")
    .replace(/\s+[\d,]{1,5}$/g, (m) => (/^\s+\d$/.test(m) ? "" : m))
    .replace(/[,:;.]+$/g, "")
    .replace(/\s+/g, " ")
    .trim();
  n = n.toLowerCase();
  return n;
}

/* ------------------------------------------------------------------ */
/* Columns                                                             */
/* ------------------------------------------------------------------ */

const RE_PERSON_TOKEN = /\b([2-4])\s*(?:people|persons?|ppl|pers)\b/gi;

export function detectColumns(line) {
  const text = String(line);
  const found = [];
  const persons = [...text.matchAll(RE_PERSON_TOKEN)].map((m) => Number(m[1]));
  if (persons.length >= 2 || (persons.length === 1 && isColumnHeaderLine(text))) found.push(...persons);
  else if (RE_COL_LINE.test(text)) {
    for (const m of text.matchAll(RE_COL_TOKEN)) found.push(COL_MAP[m[1]]);
  } else if (/ingred/i.test(text) || /\b[2Zz]\s?[Pp]\b/.test(text)) {
    for (const m of text.matchAll(RE_COL_TOKEN)) found.push(COL_MAP[m[1]]);
  }
  return [...new Set(found.filter(Boolean))].sort();
}

/** A line made only of column labels: "2 Person 4 Person", "Ingredients 2P 3P 4P". */
export function isColumnHeaderLine(line) {
  let tokens = 0;
  const rest = String(line)
    .replace(/ingred[a-z!|1]*/gi, " ")
    .replace(RE_PERSON_TOKEN, () => { tokens += 1; return " "; })
    .replace(/\b[2Zz3Ss4A]\s?[Pp]\b/g, () => { tokens += 1; return " "; })
    .replace(/[\s|,/:;.\-–]+/g, "");
  return tokens > 0 && rest.length === 0;
}

/* ------------------------------------------------------------------ */
/* Header details                                                      */
/* ------------------------------------------------------------------ */

function findCookTime(lines) {
  const head = lines.slice(0, 18).join(" ").replace(/©|@|®/g, " ");
  const range = "(\\d{1,3})(?:\\s*(?:-|–|to)\\s*(\\d{1,3}))?";
  const label = (m) => (m[2] ? `${m[1]}-${m[2]} min` : `${m[1]} min`);
  let m = head.match(new RegExp("(?:cook(?:ing)?|total)\\s*time\\s*[:\\-]?\\s*" + range + "\\s*(?:mins?|minutes?|m\\b)", "i"));
  if (m) return label(m);
  // A bare "35 Minutes" that is not the prep time.
  for (const rawLine of lines.slice(0, 18)) {
    const line = rawLine.replace(/prep(?:aration)?\s*time\s*[:\-]?\s*\d{1,3}(?:\s*(?:-|–|to)\s*\d{1,3})?\s*(?:mins?|minutes?)/gi, " ");
    m = line.match(new RegExp("\\b" + range + "\\s*(?:mins?|minutes?)\\b", "i"));
    if (m) return label(m);
  }
  m = head.match(new RegExp("prep(?:aration)?\\s*time\\s*[:\\-]?\\s*" + range + "\\s*(?:mins?|minutes?|m\\b)", "i"));
  return m ? label(m) : "";
}

function findServings(lines) {
  const text = lines.slice(0, 30).join(" ");
  const m = text.match(/\bserves?\s*[:\-]?\s*(\d{1,2})\b/i) || text.match(/\bfor\s+(\d)\s+(?:people|persons)\b/i);
  return m ? Number(m[1]) : null;
}

function isInfoLine(line) {
  return RE_INGREDIENTS.test(line) || RE_BUST.test(line) || RE_PANTRY.test(line)
    || RE_ALLERGEN.test(line) || /\btime\b/i.test(line) || /\bserves?\b/i.test(line)
    || /^\d{1,3}\s*(?:-\s*\d{1,3}\s*)?(?:mins?|minutes?)\b/i.test(line)
    || detectColumns(line).length >= 2;
}

/** The little diet pill beside the cooking time: "Calorie Smart", "Carb Smart", "Veggie"… */
const TAG_LABEL = /^(?:calorie|carb|veggie|family|quick|easy|premium|spicy|protein|fit|high protein)\s*(?:smart|friendly|plus|&\s*\w+)?\s*$/i;

export function findTitle(frontLines) {
  const cands = [];
  for (const line of frontLines.slice(0, 16)) {
    if (isInfoLine(line)) {
      if (cands.length) break;
      continue;
    }
    if (RE_NOISE.test(line)) continue;
    if (TAG_LABEL.test(line)) { if (cands.length) break; continue; }
    if (letterRatio(line) < 0.7 || line.length > 90) continue;
    if (line.replace(/[^A-Za-z]/g, "").length < 3) continue;
    cands.push(line.replace(FOOTNOTE_MARKS, "").replace(/\s+/g, " ").trim());
    if (cands.length >= 3) break;
  }
  if (!cands.length) return "";
  const tidy = (l) => (l === l.toUpperCase() ? toTitleCase(l) : l);
  let title = tidy(cands[0]);
  for (let i = 1; i < cands.length; i += 1) {
    const next = tidy(cands[i]);
    const startsWithLink = /^(with|and|&|on|in)\b/i.test(next);
    const titleEndsOpen = /(&|\band|\bwith)$/i.test(title);
    // A short second line under a long first line is usually a wrapped title.
    const wrapped = i === 1 && next.split(" ").length <= 2 && next.length <= 14 && title.length >= 18;
    const joins = startsWithLink || titleEndsOpen || wrapped;
    if (!joins) break;
    title = `${title} ${next}`;
  }
  return title.trim();
}

/* ------------------------------------------------------------------ */
/* Steps                                                               */
/* ------------------------------------------------------------------ */

const STEP_PUNCT = /^([1-9Il])\s*[.)\]:,\-–]\s*(\S.*)$/;
const STEP_SPACE = /^([1-9])\s+([A-Z][a-z].*)$/;
const STEP_LONE = /^([1-9])$/;

function stepNumber(line, { relaxed }) {
  let m = line.match(STEP_PUNCT);
  if (m) {
    const raw = m[1];
    const n = /[Il]/.test(raw) ? 1 : Number(raw);
    return { n, rest: m[2] };
  }
  if (relaxed) {
    m = line.match(STEP_SPACE);
    if (m) return { n: Number(m[1]), rest: m[2] };
    m = line.match(STEP_LONE);
    if (m) return { n: Number(m[1]), rest: "" };
  }
  return null;
}

/** Fractions are the weakest spot of card OCR: "¾ tsp" often comes back as "tsp". Mark those gaps. */
export function markMissingAmounts(text) {
  return String(text)
    .replace(/\bthsp\b/gi, "tbsp")
    .replace(/(^|[\s(])[YyV%¥]2-inch\b/g, "$1½-inch")
    .replace(/(^|[^\d½¼¾⅓⅔⅛/.,\w?\]]\s?|\s)(tsp|tbsp|cups?)\b/g, (m, pre, unit, offset, whole) => {
      const before = whole.slice(0, offset + pre.length).trimEnd();
      if (/[\d½¼¾⅓⅔⅛]$/.test(before) || /\[\?\]$/.test(before)) return m;
      return `${pre}[?] ${unit}`;
    });
}

function tidyStepText(parts) {
  const text = parts.join(" ")
    .replace(/(\w)- (?=[a-z])/g, "$1")
    .replace(/(?<=[.!?\w)])\s?\*{1,2}(?=\s|$)/g, "")
    .replace(/\s+/g, " ")
    .trim();
  return markMissingAmounts(fixOcrNumbers(text));
}

function formatStep(n, headLines, bodyLines) {
  let head = tidyStepText(headLines);
  if (head && head === head.toUpperCase() && /[A-Z]{3}/.test(head)) head = toTitleCase(head);
  const body = tidyStepText(bodyLines);
  if (head && body && head.length <= 60 && !/[.!?]$/.test(head)) return `${n}. ${head}\n${body}`;
  return `${n}. ${[head, body].filter(Boolean).join(" ")}`;
}

/* ------------------------------------------------------------------ */
/* Main parser                                                         */
/* ------------------------------------------------------------------ */

/**
 * @param {string[]|string} texts OCR text of each photo: front, back, optional extra.
 */
export function parseHelloFreshCard(texts, { titleHint = "" } = {}) {
  const pages = (Array.isArray(texts) ? texts : [texts]).map((t) => String(t || ""));
  const pageLines = pages.map(normaliseOcrLines);
  const allLines = pageLines.flat();
  const warnings = [];

  // A title picked by text size (from the layout step) beats guessing from line order.
  const hint = String(titleHint || "").replace(FOOTNOTE_MARKS, "").replace(/\s+/g, " ").trim();
  const hintOk = hint.length >= 4 && hint.length <= 90 && letterRatio(hint) >= 0.8 && !RE_NOISE.test(hint) && !isInfoLine(hint) && !TAG_LABEL.test(hint);
  const title = hintOk ? (hint === hint.toUpperCase() ? toTitleCase(hint) : hint) : findTitle(pageLines[0] && pageLines[0].length ? pageLines[0] : allLines);
  const cookTime = findCookTime(pageLines[0] && pageLines[0].length ? pageLines[0] : allLines);
  const explicitServings = findServings(allLines);

  let columns = [];
  const ingredientEntries = []; // {name, groups, pantry, note, uncertain}
  const equipment = [];
  const bustLines = [];
  const allergenLines = [];
  const steps = []; // {n, head:[], body:[]}

  let state = "top";
  let sawIngredientsHeader = false;
  let stepsStarted = false;
  let lastStepN = 0;
  let current = null;
  let allergenBudget = 0;

  pageLines.forEach((lines, pageIndex) => {
    const pageHasIngredients = lines.some((l) => RE_INGREDIENTS.test(l));
    if (pageIndex > 0 && !stepsStarted) state = state === "steps" ? "steps" : "top";

    for (let li = 0; li < lines.length; li += 1) {
      const rawLine = lines[li];
      const line = rawLine;

      // Steps: once started, numbers continue the sequence.
      const relaxed = stepsStarted
        || (pageIndex > 0 && (!pageHasIngredients || ["after", "allergens", "nutrition", "top", "stepshead"].includes(state)));
      const blockedState = !stepsStarted && pageIndex === 0 && (state === "allergens" || state === "nutrition");
      const sn = blockedState ? null : stepNumber(line, { relaxed });
      if (sn && sn.rest === "" && lines[li + 1]) {
        // "4" then "4. WHISK SAUCE": the second line is the real step start.
        const nxt = stepNumber(lines[li + 1], { relaxed: false });
        if (nxt && nxt.n === sn.n) continue;
      }
      if (sn) {
        const okStart = !stepsStarted && sn.n === 1;
        const okNext = stepsStarted && sn.n > lastStepN && sn.n <= lastStepN + 2;
        if (okStart || okNext) {
          stepsStarted = true;
          state = "steps";
          lastStepN = sn.n;
          current = { n: sn.n, head: sn.rest ? [sn.rest] : [], body: [] };
          steps.push(current);
          continue;
        }
        // A stray digit read off a photo, or a repeated number: not text.
        if (stepsStarted && STEP_LONE.test(line)) continue;
      }

      // Footnote legends under the ingredient table.
      if (RE_LEGEND_COOK.test(line)) continue;
      if (RE_LEGEND_PANTRY.test(line) && !stepsStarted
        && (/^[*†‡”“"'\s]/.test(line) || /[.]$/.test(line) || RE_LEGEND_COOK.test(lines[li + 1] || ""))) {
        state = "after";
        continue;
      }
      if (RE_LEGEND_STAR.test(line) && !stepsStarted && /pantry|cook|minimum|size|not included/i.test(line)) {
        state = "after";
        continue;
      }

      if (RE_INGREDIENTS.test(line) && !(state === "steps" && stepsStarted && current && current.body.length)) {
        state = "ingredients";
        sawIngredientsHeader = true;
        const cols = detectColumns(line);
        if (cols.length) columns = cols;
        continue;
      }
      if (RE_BUST.test(line) && state !== "steps") {
        state = "bust";
        const rest = line.replace(RE_BUST, "").replace(/^[\s:;\-–—]+/, "");
        if (rest) bustLines.push(rest);
        continue;
      }
      if (RE_PANTRY.test(line) && state !== "steps") {
        state = "pantry";
        const rest = line.replace(RE_PANTRY, "").replace(/^\s*([il1]te(?:m|rn)s?|you'?ll? need)?[\s:;\-–—]*/i, "");
        if (rest) pushPantry(rest);
        continue;
      }
      if (RE_ALLERGEN.test(line)) {
        state = "allergens";
        allergenBudget = 8;
        allergenLines.push(line);
        continue;
      }
      if (RE_STEPS_HEAD.test(line) && !stepsStarted) {
        state = "stepshead";
        continue;
      }
      if (RE_NUTRITION.test(line)) {
        // Nutrition tables are dropped. Plain "Salt" and "Sugar" are not matched here,
        // because they are usually pantry items.
        state = "nutrition";
        continue;
      }

      if (state === "ingredients" || (state === "top" && (detectColumns(line).length >= 2))) {
        const cols = detectColumns(line);
        if (isColumnHeaderLine(line) || RE_COL_LINE.test(line) || (cols.length >= 2 && !/[a-z]{4,}/i.test(line.replace(/ingred\w*|people|persons?|ppl/gi, "")))) {
          if (cols.length) columns = [...new Set([...columns, ...cols])].sort();
          if (state === "top") state = "ingredients";
          continue;
        }
      }

      switch (state) {
        case "ingredients":
          pushIngredientLine(line, false);
          break;
        case "pantry":
          pushPantry(line);
          break;
        case "bust":
          if (/\d/.test(line) && splitTrailingQuantities(line).groups.length) {
            state = "ingredients";
            pushIngredientLine(line, false);
          } else {
            bustLines.push(line);
          }
          break;
        case "allergens":
          if (/please refer|see (the )?card|hey home cooks|current allergen|calorie smart|per serving|kilocalorie|calculation/i.test(line)) break;
          if (allergenBudget-- > 0) {
            if (/handles|contains|packaged|nuts?\b|egg|fish|milk|soy|sesame|mustard|wheat|gluten|celery|sulph|shellfish|crustacean/i.test(line)) allergenLines.push(line);
          } else state = "after";
          break;
        case "steps":
          if (current) {
            if (isFooterNoise(line)) break;
            if (line.replace(/[^A-Za-z0-9]/g, "").length < 3 || letterRatio(line) < 0.5) break;
            if (/^(?=.*[\d)])[^a-z]{1,9}$/.test(line)) break; // "7) NAA": a speckle read as text
            if (!current.body.length && current.head.length < 1 && line.length <= 60 && !/[.!?]$/.test(line)) current.head.push(line);
            else current.body.push(line);
          }
          break;
        default:
          break;
      }
    }
  });

  function isFooterNoise(line) {
    return RE_NOISE.test(line);
  }

  function splitList(text) {
    return String(text)
      .split(/[,;•·]|\s+and\s+|\s{2,}/i)
      .map((s) => s.replace(FOOTNOTE_MARKS, "").replace(/^[\s:\-–]+|[\s.]+$/g, "").trim())
      .filter((s) => s.length >= 3 && letterRatio(s) > 0.7)
      .map((s) => s.toLowerCase());
  }

  function pushPantry(text) {
    for (const piece of String(text).split(/[,;•·]/)) {
      const p = piece.trim();
      if (!p || letterRatio(p) < 0.4) continue;
      pushIngredientLine(p, true);
    }
  }

  function pushIngredientLine(line, pantry) {
    const { name: rawName, groups } = splitTrailingQuantities(line);
    const trimmedRaw = rawName.trim();
    // "Oil*" or "Salt and Pepper*": one asterisk marks a pantry item; two mark a safe-cooking note.
    const starred = !pantry && /[A-Za-z)][*”“"’]$/.test(trimmedRaw) && !/\*\*$/.test(trimmedRaw);
    if (starred || (!pantry && !groups.length && PANTRY_NAMES.test(cleanIngredientName(rawName)))) {
      const bare = cleanIngredientName(rawName.replace(/[”“"’]+$/, ""));
      const pieces = groups.length ? [bare] : bare.split(/\s+and\s+|,/).map((x) => x.trim()).filter(Boolean);
      for (const piece of pieces) {
        if (piece.replace(/[^a-z]/g, "").length >= 2) ingredientEntries.push({ name: piece, groups, pantry: true, wrapOk: false });
      }
      return;
    }
    const name = cleanIngredientName(rawName);
    if (!name && groups.length) {
      // Quantities with no name: belong to the oldest unfilled name (column-split OCR).
      const target = ingredientEntries.find((e) => !e.groups.length && e.pantry === pantry);
      if (target) target.groups = groups;
      return;
    }
    if (name.replace(/[^a-z]/g, "").length < 2) return;
    if (!groups.length && !pantry) {
      const prev = ingredientEntries[ingredientEntries.length - 1];
      // A wrapped name: lower-case start continuing the previous quantity line.
      if (prev && prev.groups.length && /^[a-z(]/.test(rawName) && rawName.length < 30 && rawName.length > 3 && !PANTRY_NAMES.test(rawName) && !/^(a|the)\b/.test(rawName) && prev.wrapOk !== false) {
        prev.name = `${prev.name} ${name}`.trim();
        prev.wrapOk = false;
        return;
      }
    }
    ingredientEntries.push({ name, groups, pantry, wrapOk: true });
  }

  // The equipment list wraps over lines ("large non-\nstick pan"), so split it once at the end.
  if (bustLines.length) equipment.push(...splitList(bustLines.join(" ").replace(/-\s+(?=[a-z])/g, "-")));

  // ---- Build ingredients with per-column quantities ----------------------
  let people = columns.length ? columns.slice() : [];
  const groupCounts = ingredientEntries.filter((e) => !e.pantry).map((e) => e.groups.length).filter(Boolean);
  const commonCount = groupCounts.length ? mode(groupCounts) : 0;
  if (people.length === 1 && (commonCount === 2 || commonCount === 3)) {
    // Only one of the headings was read ("4 Person"), but rows clearly hold more amounts.
    people = commonCount === 3 ? [2, 3, 4] : [2, 4];
    warnings.push(`Only one quantity heading was read, so the amounts were assigned to ${people.join(", ")} people in order.`);
  }
  if (!people.length) {
    const counts = groupCounts;
    const common = counts.length ? mode(counts) : 0;
    if (common === 3) people = [2, 3, 4];
    else if (common === 2) people = [2, 4];
    if (people.length) warnings.push("Quantity columns were guessed from the numbers, not read from a heading.");
  }
  const colCount = people.length;

  const ingredients = ingredientEntries.map((e) => {
    const aisle = e.pantry ? "cupboard" : guessAisle(e.name);
    const base = { name: e.name, aisle, note: e.pantry ? "pantry" : "" };
    if (!e.groups.length) return { ...base, quantity: null, unit: "", cols: {}, uncertain: !e.pantry };
    if (!colCount || e.pantry && e.groups.length === 1) {
      const q = parseQuantityGroup(e.groups[e.groups.length - 1]) || { quantity: null, unit: "" };
      return { ...base, quantity: q.quantity, unit: q.unit, cols: {}, uncertain: false };
    }
    let groups = e.groups;
    let uncertain = false;
    if (groups.length > colCount) {
      // A stray bare digit after "2 tbsp 4 tbsp" is noise, not a third amount.
      const withUnits = groups.filter((g) => /[a-z]/i.test(g));
      groups = withUnits.length >= colCount ? withUnits.slice(-colCount) : groups.slice(groups.length - colCount);
    }
    const cols = {};
    people.forEach((p, idx) => {
      const g = groups[Math.min(idx, groups.length - 1)];
      cols[p] = parseQuantityGroup(g) || { quantity: null, unit: "" };
      if (cols[p].quantity == null) uncertain = true;
    });
    if (groups.length < colCount) uncertain = true;
    const first = cols[people[0]];
    return { ...base, quantity: first.quantity, unit: first.unit, cols, uncertain };
  });

  // ---- Method --------------------------------------------------------------
  const method = steps.map((s) => formatStep(s.n, s.head, s.body)).join("\n\n");

  // ---- Notes ---------------------------------------------------------------
  const notes = [];
  if (allergenLines.length) {
    const text = allergenLines.join(" ").replace(/^allergens?\b[:\s-]*/i, "").replace(/\s+/g, " ").slice(0, 400);
    notes.push(text);
  }

  const kitNeeded = [...new Set(equipment)].join(", ");

  // ---- Honest warnings -----------------------------------------------------
  if (!title) warnings.push("Could not read the title.");
  if (!ingredients.length) warnings.push("No ingredients were found.");
  if (ingredients.some((i) => i.uncertain)) warnings.push("Some quantities look incomplete. Check the ones marked.");
  if (steps.length && steps.length < 3) warnings.push("Only a few method steps were found.");
  if (!steps.length) warnings.push("No numbered method steps were found. Is the back of the card in the photos?");
  const stepsMissing = steps.length && steps.some((s, i) => s.n !== i + 1);
  if (stepsMissing) warnings.push("A method step number looks missing.");
  if (/\[\?\]/.test(method)) warnings.push("Some amounts in the method look cut off (marked [?]). Check them against the card.");

  const chosenPeople = people.includes(2) ? 2 : (people[0] || 2);
  const servings = colCount ? chosenPeople : (explicitServings || 2);

  return {
    title,
    cookTime,
    servings,
    people,
    chosenPeople,
    ingredients,
    kitNeeded,
    method,
    steps: steps.map((s) => s.n),
    notes,
    warnings,
    sawIngredientsHeader,
    raw: pages,
  };
}

function mode(list) {
  const counts = new Map();
  for (const n of list) counts.set(n, (counts.get(n) || 0) + 1);
  return [...counts.entries()].sort((a, b) => b[1] - a[1] || b[0] - a[0])[0][0];
}

/** Apply the 2/3/4 person column to the parsed ingredients. */
export function ingredientsForPeople(ingredients, people) {
  return (ingredients || []).map((ing) => {
    const col = ing.cols && ing.cols[people];
    if (!col) return ing;
    return { ...ing, quantity: col.quantity, unit: col.unit };
  });
}

/** Turn a parse result into an app recipe draft. */
export function draftFromHelloFresh(parsed, { image = "", people } = {}) {
  const chosen = people || parsed.chosenPeople || 2;
  const ingredients = ingredientsForPeople(parsed.ingredients, chosen).map((i) => ({
    name: i.name,
    quantity: i.quantity,
    unit: i.unit || "",
    note: i.uncertain ? ((i.note ? i.note + ", " : "") + "check quantity") : (i.note || ""),
    aisle: i.aisle,
    cols: i.cols,
  }));
  const now = new Date().toISOString();
  const comments = (parsed.notes || []).map((text, idx) => ({
    id: "hf-note-" + idx,
    text: "From the card: " + text,
    author: "",
    createdAt: now,
    updatedAt: null,
  }));
  return {
    title: parsed.title || "Hello Fresh recipe",
    servings: parsed.people && parsed.people.length ? chosen : (parsed.servings || 2),
    method: parsed.method || "",
    ingredients: ingredients.length ? ingredients : [{ name: "", quantity: null, unit: "", aisle: "other" }],
    tags: [HF_TAG],
    comments,
    kind: "hellofresh",
    kitNeeded: parsed.kitNeeded || "",
    cookTime: parsed.cookTime || "",
    image,
    source: "hellofresh-scan",
    hf: { people: parsed.people || [], chosenPeople: chosen, raw: parsed.raw || [], warnings: parsed.warnings || [] },
  };
}
