/**
 * Layout-aware reading order for OCR word boxes.
 *
 * Tesseract reads a multi-column page line by line across the whole width, which
 * glues columns together ("Prep | Roast veggies | Cook chicken"). HelloFresh cards
 * have ingredient tables beside a grid of method steps, so we rebuild the reading
 * order from the word boxes:
 *   1. straighten small tilts,
 *   2. join words into fragments (runs of words with only word-sized gaps),
 *   3. rebuild the ingredient table row by row from the "2 Person / 4 Person" header,
 *   4. group fragments into blocks (paragraphs, stacked headings),
 *   5. attach step numbers to the heading beneath them,
 *   6. order the blocks with a recursive XY-cut (rows of columns, left to right).
 * Pure functions, no DOM, so they are tested in Node.
 */

const median = (a) => {
  if (!a.length) return 0;
  const s = a.slice().sort((x, y) => x - y);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};
const percentile = (a, p) => {
  if (!a.length) return 0;
  const s = a.slice().sort((x, y) => x - y);
  return s[Math.min(s.length - 1, Math.max(0, Math.floor(p * (s.length - 1))))];
};

const QTY_LIKE = /^[\d.,/½¼¾⅓⅔⅛\s]*\d\s?(?:g|kg|ml|cl|l|tsp|tbsp|cm|oz|lbs?|cups?)?$/i;
const HEADER_COL = /\b[2-4]\s*(?:pers\w*|peop\w*|ppl)\b/i;
const HEADER_COL_P = /^(?:[2-4]\s?P\s*){2,}$/i;
const TABLE_STOP = /^[*†‡”“"']{1,2}\s*\S|^pantry\b|^allergen|^contact\b|^ingredients are packaged/i;

function cleanWords(words) {
  return (words || [])
    .filter((w) => w && typeof w.x0 === "number" && String(w.text || "").trim() && w.x1 > w.x0 && w.y1 > w.y0)
    // Speckles read off photos ("~~", "—") would otherwise bridge two columns.
    .filter((w) => /[A-Za-z0-9½¼¾⅓⅔⅛]/.test(String(w.text)))
    .filter((w) => !(Number(w.conf) < 20 && String(w.text).trim().length <= 2 && !/^\d$/.test(String(w.text).trim())))
    .map((w) => ({ text: String(w.text).trim(), conf: Number(w.conf) || 0, x0: w.x0, y0: w.y0, x1: w.x1, y1: w.y1 }))
    .map((w) => ({ ...w, cy: (w.y0 + w.y1) / 2, h: w.y1 - w.y0 }));
}

/* ---- fragments ------------------------------------------------------ */

/**
 * Tesseract sometimes returns boxes far taller than the text (table shading, a
 * neighbouring line). A tall box is trusted only to the extent that it contains the
 * other word's centre line.
 */
function isTall(w, mh) {
  // Inflated boxes are tall for their width (a 6-letter word 40 px high and 66 px wide).
  // Genuinely large type (a title) is wide to match, so it is not flagged.
  const len = w.text.length;
  if (len < 3) return w.h > 1.6 * mh;
  return w.h > 1.4 * mh && w.h > 2.1 * ((w.x1 - w.x0) / len);
}

function sameLine(a, b, mh) {
  const ta = isTall(a, mh);
  const tb = isTall(b, mh);
  if (ta && !tb) return b.cy >= a.y0 && b.cy <= a.y1;
  if (tb && !ta) return a.cy >= b.y0 && a.cy <= b.y1;
  return Math.abs(a.cy - b.cy) <= 0.5 * mh;
}

function buildFragments(ws, mh) {
  const n = ws.length;
  const parent = Array.from({ length: n }, (_, i) => i);
  const find = (i) => { while (parent[i] !== i) { parent[i] = parent[parent[i]]; i = parent[i]; } return i; };
  const order = ws.map((_, i) => i).sort((a, b) => ws[a].x0 - ws[b].x0);
  for (const i of order) {
    let best = -1;
    let bestGap = Infinity;
    for (const j of order) {
      if (j === i) continue;
      const gap = ws[j].x0 - ws[i].x1;
      if (gap < -0.3 * mh || gap > 1.3 * mh) continue;
      if (ws[j].x0 < ws[i].x0) continue;
      if (!sameLine(ws[i], ws[j], mh)) continue;
      if (gap < bestGap) { bestGap = gap; best = j; }
    }
    if (best >= 0) parent[find(i)] = find(best);
  }
  const groups = new Map();
  ws.forEach((w, i) => {
    const r = find(i);
    if (!groups.has(r)) groups.set(r, []);
    groups.get(r).push(w);
  });
  return [...groups.values()].map((g) => makeFragment(g, mh));
}

function makeFragment(words, mh) {
  const ws = words.slice().sort((a, b) => a.x0 - b.x0);
  const solid = mh ? ws.filter((w) => !isTall(w, mh)) : [];
  const geo = solid.length ? solid : ws;
  const chars = ws.reduce((s, w) => s + w.text.length, 0) || 1;
  return {
    words: ws,
    text: ws.map((w) => w.text).join(" "),
    x0: Math.min(...ws.map((w) => w.x0)),
    x1: Math.max(...ws.map((w) => w.x1)),
    y0: Math.min(...geo.map((w) => w.y0)),
    y1: Math.max(...geo.map((w) => w.y1)),
    cy: geo.reduce((s, w) => s + w.cy, 0) / geo.length,
    conf: ws.reduce((s, w) => s + w.conf * w.text.length, 0) / chars,
  };
}

function alnumRatio(s) {
  const t = s.replace(/\s/g, "");
  return t.length ? (t.match(/[A-Za-z0-9]/g) || []).length / t.length : 0;
}

/** Is this fragment readable text (not a speckle read off a photo)? */
function isGoodFragment(f) {
  const t = f.text.trim();
  if (!t) return false;
  if (/^\d$/.test(t)) return f.conf >= 50;
  if (QTY_LIKE.test(t)) return true;
  if (alnumRatio(t) < 0.6) return false;
  const letters = (t.match(/[A-Za-z]/g) || []).length;
  if (f.words.length === 1 && letters <= 2) return f.conf >= 80;
  return f.conf >= 50;
}

/* ---- tilt ----------------------------------------------------------- */

/** Median slope (dy/dx) of long text lines. Positive means the right side is lower. */
export function estimateSlope(frags, mh) {
  const slopes = [];
  for (const f of frags) {
    if (f.words.length < 5 || f.x1 - f.x0 < 8 * mh || f.conf < 70) continue;
    const xs = f.words.map((w) => (w.x0 + w.x1) / 2);
    const ys = f.words.map((w) => w.cy);
    const mx = xs.reduce((a, b) => a + b, 0) / xs.length;
    const my = ys.reduce((a, b) => a + b, 0) / ys.length;
    let num = 0;
    let den = 0;
    xs.forEach((x, i) => { num += (x - mx) * (ys[i] - my); den += (x - mx) ** 2; });
    if (den > 0) slopes.push(num / den);
  }
  if (slopes.length < 4) return 0;
  const s = median(slopes);
  return Math.abs(s) >= 0.004 && Math.abs(s) <= 0.12 ? s : 0;
}

function shear(ws, slope) {
  if (!slope) return ws;
  return ws.map((w) => {
    const dy = slope * ((w.x0 + w.x1) / 2);
    return { ...w, y0: w.y0 - dy, y1: w.y1 - dy, cy: w.cy - dy };
  });
}

/* ---- ingredient table ----------------------------------------------- */

function extractTable(frags, mh, lh) {
  const shortLabel = (f) => f.text.length <= 22 && f.words.length <= 4;
  const headers = frags.filter((f) => shortLabel(f) && (HEADER_COL.test(f.text) || HEADER_COL_P.test(f.text.trim())));
  if (!headers.length) return null;
  // The header row: the row with the most column labels.
  const rows = [];
  for (const h of headers) {
    const row = rows.find((r) => Math.abs(r.cy - h.cy) <= 0.8 * mh);
    if (row) row.items.push(h);
    else rows.push({ cy: h.cy, items: [h] });
  }
  rows.sort((a, b) => b.items.length - a.items.length || a.cy - b.cy);
  const head = rows[0];
  const hx0 = Math.min(...head.items.map((h) => h.x0));
  const hx1 = Math.max(...head.items.map((h) => h.x1));

  // The "Ingredients" heading above the header gives the left edge of the name column.
  const ingHead = frags
    .filter((f) => /^ingred/i.test(f.text) && f.cy < head.cy && head.cy - f.cy < 6 * lh && f.x0 < hx0)
    .sort((a, b) => b.cy - a.cy)[0];
  const left = ingHead ? ingHead.x0 - 2 * mh : Math.max(0, hx0 - 14 * mh);
  const right = hx1 + 3 * mh;

  const inside = frags
    .filter((f) => f.cy > head.cy + 0.4 * mh && f.x0 >= left && f.x1 <= right && !head.items.includes(f))
    .sort((a, b) => a.cy - b.cy);

  const kept = [];
  let lastCy = head.cy;
  for (const f of inside) {
    if (TABLE_STOP.test(f.text.trim())) break;
    if (f.cy - lastCy > 3.2 * lh) break;
    kept.push(f);
    lastCy = Math.max(lastCy, f.cy);
  }
  if (!kept.length) return null;

  // Names all start at the left edge of the table; amounts sit further right.
  const nameEdge = Math.min(...kept.map((f) => f.x0));
  const anchors = kept
    .filter((f) => f.x0 <= nameEdge + 3 * mh && f.x1 < hx0 + 2 * mh && /[A-Za-z]{2}/.test(f.text))
    .sort((a, b) => a.cy - b.cy);
  const cells = kept.filter((f) => !anchors.includes(f));
  const tol = Math.max(0.6 * lh, 0.9 * mh);
  const rowsOut = anchors.map((a) => ({ cy: a.cy, parts: [a], y0: a.y0, y1: a.y1 }));
  const loose = [];
  for (const c of cells) {
    let best = null;
    for (const r of rowsOut) {
      const d = Math.abs(r.cy - c.cy);
      if (d <= tol && (!best || d < Math.abs(best.cy - c.cy))) best = r;
    }
    if (best) best.parts.push(c);
    else loose.push(c);
  }
  for (const c of loose) rowsOut.push({ cy: c.cy, parts: [c], y0: c.y0, y1: c.y1 });
  rowsOut.sort((a, b) => a.cy - b.cy);
  const headerText = head.items.slice().sort((a, b) => a.x0 - b.x0).map((h) => h.text.replace(/[|¦]/g, " ")).join(" ").replace(/\s+/g, " ").trim();
  const lines = [headerText].concat(
    rowsOut.map((r) => r.parts.slice().sort((a, b) => a.x0 - b.x0).map((p) => p.text).join(" ")),
  );
  const used = new Set([...head.items, ...kept]);
  const all = [...used];
  // Anything else on the header row between the labels (a stray "|") belongs to the table too.
  for (const f of frags) {
    if (!used.has(f) && Math.abs(f.cy - head.cy) <= 0.8 * mh && f.x0 >= left && f.x1 <= right && !isGoodFragment(f)) all.push(f);
  }
  return {
    lines,
    frags: all,
    bbox: {
      x0: Math.min(...all.map((f) => f.x0)), x1: Math.max(...all.map((f) => f.x1)),
      y0: Math.min(...all.map((f) => f.y0)), y1: Math.max(...all.map((f) => f.y1)),
    },
  };
}

/**
 * Fallback when the "2 Person / 4 Person" header was not read: still glue each
 * quantity cell to the ingredient name on its row, so names and amounts stay paired.
 */
function joinQuantityRows(frags, mh, lh) {
  const tol = Math.max(0.6 * lh, 0.9 * mh);
  const isCell = (f) => QTY_LIKE.test(f.text.trim()) && /\d/.test(f.text) && f.text.length <= 12;
  const isName = (f) => !isCell(f) && f.words.length <= 5 && f.text.length <= 30 && /[A-Za-z]{2}/.test(f.text) && alnumRatio(f.text) >= 0.7;
  const sorted = frags.slice().sort((a, b) => a.x0 - b.x0);
  const rowOf = new Map(); // fragment -> row
  const rows = [];
  for (const f of sorted) {
    if (!isCell(f)) continue;
    let left = null;
    for (const g of sorted) {
      if (g === f || g.x1 > f.x0 + 0.3 * mh) continue;
      if (Math.abs(g.cy - f.cy) > tol) continue;
      if (f.x0 - g.x1 > 12 * mh) continue;
      if (!isCell(g) && !isName(g)) continue;
      if (!left || g.x1 > left.x1) left = g;
    }
    if (!left) continue;
    let row = rowOf.get(left);
    if (!row) {
      if (isCell(left)) continue;
      row = { parts: [left] };
      rows.push(row);
      rowOf.set(left, row);
    }
    row.parts.push(f);
    rowOf.set(f, row);
  }
  if (rows.length < 3) return frags;
  const merged = new Set();
  const out = [];
  for (const row of rows) {
    row.parts.forEach((p) => merged.add(p));
    out.push(makeFragment(row.parts.flatMap((p) => p.words), mh));
    out[out.length - 1].text = row.parts.slice().sort((a, b) => a.x0 - b.x0).map((p) => p.text).join(" ");
  }
  return frags.filter((f) => !merged.has(f)).concat(out);
}

/* ---- blocks --------------------------------------------------------- */

function overlapX(a, b) {
  const o = Math.min(a.x1, b.x1) - Math.max(a.x0, b.x0);
  return o <= 0 ? 0 : o / Math.max(1, Math.min(a.x1 - a.x0, b.x1 - b.x0));
}

function buildBlocks(frags, mh, lh) {
  const n = frags.length;
  const parent = Array.from({ length: n }, (_, i) => i);
  const find = (i) => { while (parent[i] !== i) { parent[i] = parent[parent[i]]; i = parent[i]; } return i; };
  const union = (a, b) => { parent[find(a)] = find(b); };
  const order = frags.map((_, i) => i).sort((a, b) => frags[a].cy - frags[b].cy);

  const isDigit = (f) => /^\d$/.test(f.text.trim());
  for (const i of order) {
    let best = -1;
    let bestDy = Infinity;
    for (const j of order) {
      if (j === i) continue;
      const dy = frags[j].cy - frags[i].cy;
      if (dy <= 0.5 * mh || dy > 1.6 * lh) continue;
      if (overlapX(frags[i], frags[j]) < 0.25) continue;
      if (dy < bestDy) { bestDy = dy; best = j; }
    }
    if (best >= 0) union(i, best);
  }

  // Step numbers (the 1-6 boxes above each photo) own everything beneath them in their
  // column, down to the next number. This keeps a step's heading and text together even
  // when white-on-green headings are missing or the photo leaves a big gap.
  const digitIdx = order.filter((i) => isDigit(frags[i]));
  const rootBox = () => {
    const boxes = new Map();
    frags.forEach((f, i) => {
      const r = find(i);
      const b = boxes.get(r) || { root: r, x0: Infinity, y0: Infinity, members: [] };
      b.x0 = Math.min(b.x0, f.x0);
      b.y0 = Math.min(b.y0, f.y0);
      b.members.push(i);
      boxes.set(r, b);
    });
    return [...boxes.values()];
  };
  const lonely = (i) => !frags.some((g, k) => k !== i && Math.abs(g.cy - frags[i].cy) <= 0.5 * mh && g.x1 <= frags[i].x0 && frags[i].x0 - g.x1 < 14 * mh);
  for (const di of digitIdx) {
    const d = frags[di];
    if (!lonely(di)) continue;
    const nextDigit = digitIdx
      .map((k) => frags[k])
      .filter((o) => o !== d && o.cy > d.cy && Math.abs(o.x0 - d.x0) <= 4 * mh)
      .sort((a, b) => a.cy - b.cy)[0];
    const limit = nextDigit ? nextDigit.cy - 0.5 * mh : Infinity;
    const boxes = rootBox()
      .filter((b) => b.root !== find(di) && Math.abs(b.x0 - d.x0) <= 4 * mh && b.y0 > d.cy && b.y0 < limit && b.members.every((k) => !isDigit(frags[k])))
      .sort((a, b) => a.y0 - b.y0);
    if (!boxes.length || boxes[0].y0 - d.cy > 16 * lh) continue;
    for (const b of boxes) union(di, b.members[0]);
  }

  const groups = new Map();
  frags.forEach((f, i) => {
    const r = find(i);
    if (!groups.has(r)) groups.set(r, []);
    groups.get(r).push(f);
  });
  return [...groups.values()].map((list) => blockFromFragments(list, mh));
}

function blockFromFragments(list, mh) {
  const fs = list.slice().sort((a, b) => a.cy - b.cy || a.x0 - b.x0);
  const lines = [];
  for (const f of fs) {
    const last = lines[lines.length - 1];
    if (last && Math.abs(last.cy - f.cy) <= 0.5 * mh) {
      last.parts.push(f);
      last.cy = (last.cy + f.cy) / 2;
    } else {
      lines.push({ cy: f.cy, parts: [f] });
    }
  }
  return {
    lines: lines.map((l) => l.parts.slice().sort((a, b) => a.x0 - b.x0).map((p) => p.text).join(" ")),
    x0: Math.min(...fs.map((f) => f.x0)), x1: Math.max(...fs.map((f) => f.x1)),
    y0: Math.min(...fs.map((f) => f.y0)), y1: Math.max(...fs.map((f) => f.y1)),
  };
}

/* ---- XY-cut --------------------------------------------------------- */

function bestCut(blocks, axis) {
  const lo = axis === "x" ? "x0" : "y0";
  const hi = axis === "x" ? "x1" : "y1";
  const sorted = blocks.slice().sort((a, b) => a[lo] - b[lo]);
  let edge = sorted[0][hi];
  let best = { gap: 0, at: -1 };
  for (let i = 1; i < sorted.length; i += 1) {
    const gap = sorted[i][lo] - edge;
    if (gap > best.gap) best = { gap, at: i };
    edge = Math.max(edge, sorted[i][hi]);
  }
  return { gap: best.gap, first: best.at < 0 ? [] : sorted.slice(0, best.at), second: best.at < 0 ? [] : sorted.slice(best.at) };
}

const massOf = (blocks) => blocks.reduce((sum, b) => sum + b.lines.join("").length, 0) || 1;

export function orderBlocks(blocks, mh) {
  if (blocks.length <= 1) return blocks.slice();
  const total = massOf(blocks);
  const min = 0.4 * mh;
  const cuts = [bestCut(blocks, "y"), bestCut(blocks, "x")].filter((c) => c.gap >= min);
  if (!cuts.length) return blocks.slice().sort((a, b) => a.y0 - b.y0 || a.x0 - b.x0);
  // Prefer the widest gap that splits the text into two substantial halves, so a stray
  // number or heading does not decide the reading order.
  const balanced = cuts.filter((c) => Math.min(massOf(c.first), massOf(c.second)) >= 0.12 * total);
  const pool = balanced.length ? balanced : cuts;
  const pick = pool.slice().sort((a, b) => b.gap - a.gap)[0];
  return orderBlocks(pick.first, mh).concat(orderBlocks(pick.second, mh));
}

/**
 * The step numbers (and often the headings) are the faintest print on a card. When none
 * were read, but the page clearly has an ingredient side and a grid of prose blocks, the
 * prose blocks in reading order are the steps: number them 1, 2, 3...
 */
const NOT_A_STEP = /handles egg|allergen|packaged in a facility|contact|call or email|@|nutrition|share your photos|scan the qr|issue with your meal|hey home cooks|per serving/i;

function findStepGrid(ordered, hasTable) {
  const right = Math.max(...ordered.map((b) => b.x1));
  const left = Math.min(...ordered.map((b) => b.x0));
  const W = Math.max(1, right - left);
  const looksLikeBack = hasTable || ordered.some((b) => /^(?:ingredients|bust out|allergens|pantry)/i.test(b.lines[0] || ""));
  if (!looksLikeBack) return null;
  const prose = ordered.filter((b) => {
    if (b.lines.length < 2 || (b.x1 - b.x0) < 0.12 * W || b.x0 < left + 0.18 * W) return false;
    let body = /^\d$/.test(b.lines[0]) ? b.lines.slice(1) : b.lines;
    // A short first line without a full stop is the step's heading, not prose.
    if (body.length >= 3 && body[0].length <= 24 && !/[.,;:]$/.test(body[0])) body = body.slice(1);
    const mean = body.join("").length / Math.max(1, body.length);
    return mean >= 20 && !NOT_A_STEP.test(body.join(" "));
  });
  if (prose.length < 3 || prose.length > 9) return null;
  const xs = prose.map((b) => b.x0).sort((a, b) => a - b);
  if (xs[xs.length - 1] - xs[0] < 0.12 * W) return null;
  return prose;
}

/**
 * The title is the biggest readable text in the top part of the page. Word height is far
 * more reliable than line order when a logo and a photo sit around it.
 */
function guessTitle(frags, mh, lh) {
  if (!frags.length) return "";
  const top = Math.min(...frags.map((f) => f.y0));
  const bottom = Math.max(...frags.map((f) => f.y1));
  const limit = top + 0.4 * (bottom - top);
  const wordH = (f) => median(f.words.filter((w) => !isTall(w, mh)).map((w) => w.h));
  const SECTION = /^(?:start here|bust out|ingredients|allergens|contact|pantry|prep\b)/i;
  const LABEL = /^(?:calorie smart|carb smart|veggie|family friendly)$/i;
  const cands = frags.filter((f) => f.words.length >= 2 && f.conf >= 70 && f.cy < limit && f.text.length >= 8
    && alnumRatio(f.text) >= 0.85 && !/hell?o|fresh/i.test(f.text) && !SECTION.test(f.text.trim()) && !LABEL.test(f.text.trim()) && /[a-z]{3}/i.test(f.text)
    && !/\d|\bminutes?\b|\bmins?\b/i.test(f.text) && !/^(?:with|and|&|on|in)\b/i.test(f.text.trim()));
  if (!cands.length) return "";
  // The biggest type wins, and among similar sizes the topmost line (descenders make
  // word heights differ a little between two lines of the same size).
  const maxH = Math.max(...cands.map(wordH));
  const best = cands.filter((f) => wordH(f) >= 0.8 * maxH).sort((a, b) => a.cy - b.cy)[0];
  let title = best.text.trim();
  const sub = frags.filter((f) => f !== best && f.cy > best.cy && f.cy - best.cy <= 3 * lh && Math.abs(f.x0 - best.x0) <= 3 * mh && /^(?:with|and|&|on|in)\b/i.test(f.text.trim()) && f.conf >= 60)
    .sort((a, b) => a.cy - b.cy)[0];
  if (sub) title += " " + sub.text.trim();
  return title;
}

/* ---- main ----------------------------------------------------------- */

/**
 * @param {{text:string, conf:number, x0:number, y0:number, x1:number, y1:number}[]} words
 * @returns {{text:string, ok:boolean, blocks:number, tableFound:boolean, slope:number, implicitSteps:boolean, title:string}}
 */
export function layoutText(words) {
  let ws = cleanWords(words);
  const usable = ws.filter((w) => w.conf >= 60);
  if (usable.length < 12) return { text: "", ok: false, blocks: 0, tableFound: false, slope: 0 };
  const mh = median(usable.map((w) => w.h)) || 16;

  let frags = buildFragments(ws, mh);
  const slope = estimateSlope(frags, mh);
  if (slope) {
    ws = shear(ws, slope);
    frags = buildFragments(ws, mh);
  }
  frags = frags.filter(isGoodFragment);
  if (!frags.length) return { text: "", ok: false, blocks: 0, tableFound: false, slope };

  // Typical line pitch: the vertical step between neighbours in the same column.
  const dys = [];
  for (const a of frags) {
    let best = Infinity;
    for (const b of frags) {
      const dy = b.cy - a.cy;
      if (dy > 0.6 * mh && dy < 3.5 * mh && overlapX(a, b) >= 0.5 && dy < best) best = dy;
    }
    if (best < Infinity) dys.push(best);
  }
  const lh = dys.length >= 5 ? Math.max(1.2 * mh, percentile(dys, 0.3)) : 2 * mh;

  const table = extractTable(frags, mh, lh);
  // Lone digits outside the table are only trusted as step numbers when read confidently.
  const rest = (table ? frags.filter((f) => !table.frags.includes(f)) : joinQuantityRows(frags, mh, lh))
    .filter((f) => !(/^\d$/.test(f.text.trim()) && f.conf < 85));
  const blocks = buildBlocks(rest, mh, lh);
  if (table) blocks.push({ lines: table.lines, ...table.bbox });

  let ordered = orderBlocks(blocks, mh);
  // Step blocks start with their printed number. When every step number was read, the
  // numbers are better evidence of order than the geometry of a 3-by-2 grid. When some
  // were missed (they are the faintest print on the card), number the grid ourselves.
  const stepLed = ordered.filter((b) => /^\d$/.test(b.lines[0]) && b.lines.length >= 2);
  const grid = findStepGrid(ordered, Boolean(table));
  const digitsComplete = grid && stepLed.length === grid.length
    && stepLed.map((b) => Number(b.lines[0])).sort((x, y) => x - y).every((n, i) => n === i + 1);
  let implicit = false;
  if (!digitsComplete && stepLed.length) {
    // A lone digit makes its column one block, which hides the grid. Look again without
    // the digits, so the steps can be numbered from their position.
    const fl = Math.min(...frags.map((f) => f.x0)), fr = Math.max(...frags.map((f) => f.x1));
    const inStepArea = (f) => f.x0 >= fl + 0.25 * (fr - fl)
      && !rest.some((g) => g !== f && Math.abs(g.cy - f.cy) <= 0.5 * mh && g.x1 <= f.x0 && f.x0 - g.x1 < 14 * mh);
    const bare = buildBlocks(rest.filter((f) => !(/^\d$/.test(f.text.trim()) && inStepArea(f))), mh, lh);
    if (table) bare.push({ lines: table.lines, ...table.bbox });
    const bareOrdered = orderBlocks(bare, mh);
    const bareGrid = findStepGrid(bareOrdered, Boolean(table));
    if (bareGrid && bareGrid.length >= 3) {
      const numbered = bareGrid.map((b, i) => ({ ...b, lines: [String(i + 1)].concat(b.lines) }));
      ordered = bareOrdered.filter((b) => !bareGrid.includes(b)).concat(numbered);
      const text = ordered.map((b) => b.lines.join("\n")).join("\n");
      return { text, ok: true, blocks: ordered.length, tableFound: Boolean(table), slope, implicitSteps: true, title: guessTitle(frags, mh, lh) };
    }
  }
  if (grid && !digitsComplete) {
    const numbered = grid.map((b, i) => ({ ...b, lines: [String(i + 1)].concat(/^\d$/.test(b.lines[0]) ? b.lines.slice(1) : b.lines) }));
    ordered = ordered.filter((b) => !grid.includes(b)).concat(numbered);
    implicit = true;
  } else if (stepLed.length >= 2) {
    const sorted = stepLed.slice().sort((a, b) => Number(a.lines[0]) - Number(b.lines[0]));
    ordered = ordered.filter((b) => !stepLed.includes(b)).concat(sorted);
  }
  const text = ordered.map((b) => b.lines.join("\n")).join("\n");
  return { text, ok: true, blocks: ordered.length, tableFound: Boolean(table), slope, implicitSteps: implicit, title: guessTitle(frags, mh, lh) };
}

