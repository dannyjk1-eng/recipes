/** Metric / imperial conversion for weights, volumes and lengths.
 * Temperatures in method text always display in °C (Fahrenheit is converted).
 * Spoons, counts and 'to taste' stay as written. In Metric, cups display as grams or ml.
 * Imperial keeps cups as written. Stored values stay canonical.
 */

export const METRIC = "metric";
export const IMPERIAL = "imperial";

export const UK_PINT_ML = 568;
const OZ_G = 28.3495;
const LB_G = 453.592;
const FLOZ_ML = 28.4131;
const INCH_CM = 2.54;
export const US_CUP_ML = 240;

const TO_METRIC = {
  g: { unit: "g", factor: 1 },
  kg: { unit: "g", factor: 1000 },
  mg: { unit: "g", factor: 0.001 },
  oz: { unit: "g", factor: OZ_G },
  lb: { unit: "g", factor: LB_G },
  ml: { unit: "ml", factor: 1 },
  l: { unit: "ml", factor: 1000 },
  cl: { unit: "ml", factor: 10 },
  "fl oz": { unit: "ml", factor: FLOZ_ML },
  floz: { unit: "ml", factor: FLOZ_ML },
  pint: { unit: "ml", factor: UK_PINT_ML },
  pints: { unit: "ml", factor: UK_PINT_ML },
  pt: { unit: "ml", factor: UK_PINT_ML },
  // Cups and spoons are left as written, so they are not in this table.
  cm: { unit: "cm", factor: 1 },
  mm: { unit: "cm", factor: 0.1 },
  inch: { unit: "cm", factor: INCH_CM },
  inches: { unit: "cm", factor: INCH_CM },
  in: { unit: "cm", factor: INCH_CM },
};

const COUNT_UNITS = new Set([
  "", "pinch", "pinches", "dash", "dashes", "to taste",
  "tsp", "teaspoon", "teaspoons",
  "tbsp", "tablespoon", "tablespoons",
  "clove", "cloves", "leaf", "leaves", "sprig", "sprigs",
  "can", "cans", "tin", "tins", "pack", "packs", "slice", "slices",
  "bunch", "bunches", "handful", "handfuls", "item", "items", "each",
]);

export function normaliseUnit(unit) {
  if (!unit) return "";
  const u = String(unit).trim().toLowerCase().replace(/\./g, "").replace(/s$/, (s, i, str) => {
    if (["tsp", "tbsp", "oz", "lb", "ml", "kg", "g", "l"].includes(str)) return s;
    return "";
  });
  const aliases = {
    gram: "g", grams: "g", kilogram: "kg", kilograms: "kg",
    // v31: plural abbreviations
    gs: "g", gm: "g", gms: "g", grms: "g", kgs: "kg", kilo: "kg", kilos: "kg",
    mls: "ml", ls: "l", ozs: "oz", lb: "lb", lbs: "lb", pt: "pint", pts: "pint",
    "fl ozs": "fl oz",
    millilitre: "ml", millilitres: "ml", milliliter: "ml", milliliters: "ml",
    litre: "l", litres: "l", liter: "l", liters: "l",
    ounce: "oz", ounces: "oz", pound: "lb", pounds: "lb",
    "fluid ounce": "fl oz", "fluid ounces": "fl oz", "fl. oz": "fl oz", "floz": "fl oz",
    teaspoon: "tsp", teaspoons: "tsp", tablespoon: "tbsp", tablespoons: "tbsp",
    pint: "pint", pints: "pint",
    cup: "cup", cups: "cup",
    clove: "clove", cloves: "clove",
    centimetre: "cm", centimetres: "cm", centimeter: "cm", centimeters: "cm", cm: "cm",
    millimetre: "mm", millimetres: "mm", millimeter: "mm", millimeters: "mm", mm: "mm",
    inch: "inch", inches: "inch", in: "inch",
    pinch: "pinch", pinches: "pinch",
    tin: "tin", tins: "tin", can: "tin", cans: "tin",
    pack: "pack", packs: "pack",
    slice: "slice", slices: "slice",
    bunch: "bunch", bunches: "bunch",
  };
  const key = String(unit).trim().toLowerCase().replace(/\./g, "");
  if (aliases[key]) return aliases[key];
  if (aliases[u]) return aliases[u];
  // v31: a stripped plural that is itself a known unit ("kgs" -> "kg").
  if (u !== key && (TO_METRIC[u] || COUNT_UNITS.has(u))) return u;
  return key;
}

/** v31: exact amount in base units (g, ml or cm) before any display rounding, or null if not convertible. */
export function toBaseAmount(quantity, unit) {
  const u = normaliseUnit(unit);
  const base = TO_METRIC[u];
  if (!base || quantity == null || !Number.isFinite(Number(quantity))) return null;
  return { quantity: Number(quantity) * base.factor, unit: base.unit };
}

export function isConvertible(unit) {
  const u = normaliseUnit(unit);
  return Boolean(TO_METRIC[u]);
}

export function convertQuantity(quantity, fromUnit, system, name) {
  const u = normaliseUnit(fromUnit);
  const ingredient = typeof name === "string" ? name : (name && name.name) || "";
  if (u === "cup") return convertCup(quantity, system, ingredient);
  if (!isConvertible(u) || quantity == null || Number.isNaN(Number(quantity))) {
    return { quantity, unit: fromUnit || "" };
  }
  const base = TO_METRIC[u];
  const baseQty = Number(quantity) * base.factor;
  const dest = pickDisplayUnit(baseQty, base.unit, system);
  // Same unit as stored: do not re-round, so canonical values stay as written.
  if (dest.unit === u) return { quantity: Number(quantity), unit: dest.unit };
  return { quantity: roundConverted(dest.quantity, dest.unit), unit: dest.unit };
}

/**
 * US cup = 240 ml. In Metric, known dry ingredients become grams, liquids
 * become ml, and unknown solids become ml marked with ≈. Imperial keeps cups.
 */
export function convertCup(quantity, system, name) {
  if (quantity == null || Number.isNaN(Number(quantity))) {
    return { quantity, unit: "cup" };
  }
  const cups = Number(quantity);
  if (system !== METRIC) return { quantity: cups, unit: "cup" };
  return cupToMetric(cups, name);
}

export function cupToMetric(cups, name) {
  if (isLiquidIngredient(name)) {
    return metricVolumeFromCups(cups, false);
  }
  const density = densityPerCup(name);
  if (density != null) {
    const grams = Number(cups) * density;
    if (grams >= 1000) return { quantity: roundConverted(grams / 1000, "kg"), unit: "kg", approx: false };
    return { quantity: roundCupGrams(grams), unit: "g", approx: false };
  }
  return metricVolumeFromCups(cups, true);
}

function metricVolumeFromCups(cups, approx) {
  const ml = Number(cups) * US_CUP_ML;
  if (ml >= 1000) return { quantity: roundConverted(ml / 1000, "l"), unit: "l", approx };
  return { quantity: roundConverted(ml, "ml"), unit: "ml", approx };
}

/** Grams from a cup conversion: nearest 5, or nearest 1 below 20 g. */
export function roundCupGrams(n) {
  if (!Number.isFinite(n)) return n;
  const sign = n < 0 ? -1 : 1;
  const abs = Math.abs(n);
  const out = abs < 20 ? Math.round(abs) : Math.round(abs / 5) * 5;
  return sign * out;
}

/**
 * Grams per US cup (240 ml), most specific names first.
 * Values are commonly cited kitchen weights (King Arthur, USDA, BBC-style).
 */
function wordRe(pattern) {
  return new RegExp("\\b(?:" + pattern + ")\\b", "i");
}

const CUP_DENSITIES = [
  { re: wordRe("self[- ]?rais(?:ing|ing) flour|self[- ]?rising flour"), g: 125 },
  { re: wordRe("(?:plain|all[- ]?purpose|ap|white) flour"), g: 125 },
  { re: wordRe("(?:bread|strong) flour"), g: 130 },
  { re: wordRe("(?:wholemeal|whole[- ]?wheat|wholewheat) flour"), g: 120 },
  { re: wordRe("cornflour|corn starch|cornstarch"), g: 120 },
  { re: wordRe("polenta|cornmeal"), g: 160 },
  { re: wordRe("flour"), g: 125 },
  { re: wordRe("(?:icing|powdered|confectioners'?|confectioners) sugar"), g: 120 },
  { re: wordRe("(?:caster|castor|superfine) sugar"), g: 200 },
  { re: wordRe("(?:light brown|dark brown|soft brown|brown|muscovado|demerara) sugar"), g: 200 },
  { re: wordRe("(?:granulated|white) sugar"), g: 200 },
  { re: wordRe("sugar"), g: 200 },
  { re: wordRe("cream cheese"), g: 225 },
  { re: wordRe("butter|margarine"), g: 227 },
  { re: wordRe("(?:basmati|jasmine|risotto|arborio)?\\s*rice"), g: 185 },
  { re: wordRe("rolled oats|porridge oats|oatmeal|oats"), g: 90 },
  { re: wordRe("cocoa powder|cocoa"), g: 85 },
  { re: wordRe("honey"), g: 340 },
  { re: wordRe("maple syrup|golden syrup|treacle|molasses|agave"), g: 340 },
  { re: wordRe("peanut butter|almond butter|nut butter"), g: 270 },
  { re: wordRe("(?:grated|shredded)\\s+(?:cheese|cheddar|parmesan|mozzarella|pecorino)"), g: 100 },
  { re: wordRe("parmesan|cheddar|mozzarella"), g: 100 },
  { re: wordRe("(?:desiccated|shredded|dried) coconut"), g: 80 },
  { re: wordRe("breadcrumb|breadcrumbs|panko"), g: 60 },
  { re: wordRe("(?:chopped |ground )?(?:almonds|walnuts|pecans|hazelnuts|peanuts|nuts)"), g: 120 },
  { re: wordRe("red lentils|puy lentils|lentils"), g: 190 },
  { re: wordRe("frozen peas|peas"), g: 140 },
  { re: wordRe("frozen (?:sweet)?corn|sweetcorn"), g: 140 },
  { re: wordRe("quinoa"), g: 170 },
  { re: wordRe("couscous"), g: 180 },
  { re: wordRe("chocolate chips|choc chips|chocolate"), g: 170 },
  { re: wordRe("raisins|sultanas|dried fruit|currants"), g: 150 },
  { re: wordRe("jam|marmalade"), g: 320 },
  { re: wordRe("chickpeas|garbanzo"), g: 200 },
  { re: wordRe("dried beans|black beans|kidney beans"), g: 190 },
];

const LIQUID_RE = wordRe("water|sparkling water|coconut milk|evaporated milk|buttermilk|almond milk|oat milk|soy milk|skimmed milk|semi[- ]skimmed milk|whole milk|milk|double cream|single cream|whipping cream|sour cream|heavy cream|cream|yogurt|yoghurt|cr[eè]me fra[iî]che|stock|broth|bouillon|olive oil|vegetable oil|sunflower oil|rapeseed oil|sesame oil|oil|soy sauce|fish sauce|worcestershire|ketchup|passata|tomato juice|lemon juice|lime juice|orange juice|apple juice|juice|red wine|white wine|wine|cider vinegar|wine vinegar|balsamic|vinegar|beer|cider|coffee|tea|sauce");

export function isLiquidIngredient(name) {
  const n = String(name || "").toLowerCase();
  if (!n.trim()) return false;
  if (wordRe("cream cheese|ice cream|coconut cream").test(n)) return false;
  return LIQUID_RE.test(n);
}

export function densityPerCup(name) {
  const n = String(name || "").toLowerCase();
  if (!n.trim()) return null;
  for (const row of CUP_DENSITIES) {
    if (row.re.test(n)) return row.g;
  }
  return null;
}


function pickDisplayUnit(baseQty, baseUnit, system) {
  if (baseUnit === "g") {
    if (system === IMPERIAL) {
      if (baseQty >= LB_G) return { quantity: baseQty / LB_G, unit: "lb" };
      return { quantity: baseQty / OZ_G, unit: "oz" };
    }
    if (baseQty >= 1000) return { quantity: baseQty / 1000, unit: "kg" };
    return { quantity: baseQty, unit: "g" };
  }
  if (baseUnit === "ml") {
    if (system === IMPERIAL) {
      if (baseQty >= UK_PINT_ML) return { quantity: baseQty / UK_PINT_ML, unit: "pint" };
      return { quantity: baseQty / FLOZ_ML, unit: "fl oz" };
    }
    if (baseQty >= 1000) return { quantity: baseQty / 1000, unit: "l" };
    return { quantity: baseQty, unit: "ml" };
  }
  if (baseUnit === "cm") {
    if (system === IMPERIAL) return { quantity: baseQty / INCH_CM, unit: "inch" };
    if (baseQty < 1) return { quantity: baseQty * 10, unit: "mm" };
    return { quantity: baseQty, unit: "cm" };
  }
  return { quantity: baseQty, unit: baseUnit };
}

/** Display rounding after a unit change. oz to 0.5, lb to 1 decimal, g to nearest 5 above 100. */
export function roundConverted(n, unit) {
  if (!Number.isFinite(n)) return n;
  const u = normaliseUnit(unit);
  const sign = n < 0 ? -1 : 1;
  const abs = Math.abs(n);
  let out;
  // v31: small oz / fl oz keep precision so 5 g never becomes 0 oz.
  if (u === "oz" || u === "fl oz") {
    if (abs < 0.75) out = Math.round(abs * 10) / 10;
    else if (abs < 4) out = Math.round(abs * 4) / 4;
    else out = Math.round(abs * 2) / 2;
    if (abs > 0 && out === 0) out = abs < 0.1 ? Math.round(abs * 100) / 100 || 0.01 : 0.1;
  }
  else if (u === "lb" || u === "pint") out = Math.round(abs * 10) / 10;
  else if (u === "g") {
    out = abs > 100 ? Math.round(abs / 5) * 5 : Math.round(abs);
    if (abs > 0 && out === 0) out = abs < 1 ? Math.round(abs * 10) / 10 || 0.1 : 1; // v31: never 0 g
  }
  else if (u === "ml") out = abs >= 10 ? Math.round(abs) : Math.round(abs * 10) / 10;
  else if (u === "kg" || u === "l") out = abs >= 10 ? Math.round(abs * 10) / 10 : Math.round(abs * 100) / 100;
  else if (u === "inch") out = abs >= 1 ? Math.round(abs * 2) / 2 : Math.round(abs * 10) / 10;
  else if (u === "cm") out = abs >= 10 ? Math.round(abs) : Math.round(abs * 10) / 10;
  else out = Math.abs(roundQty(abs));
  return sign * out;
}

export function roundQty(n) {
  if (!Number.isFinite(n)) return n;
  const abs = Math.abs(n);
  if (abs >= 100) return Math.round(n);
  if (abs >= 10) return Math.round(n * 10) / 10;
  return Math.round(n * 100) / 100;
}

export function formatQuantity(quantity, unit, options) {
  if (quantity == null || quantity === "") {
    return unit ? String(unit) : "";
  }
  const n = Number(quantity);
  if (!Number.isFinite(n)) return [quantity, unit].filter(Boolean).join(" ");
  const u = normaliseUnit(unit);
  // Pounds are shown to 1 decimal place, not as a fraction (1.3 lb, not 1⅓ lb).
  const shown = (u === "lb" || u === "kg") ? formatDecimal(n, u === "lb" ? 1 : 2) : formatNumber(n);
  const text = [shown, unit].filter(Boolean).join(" ");
  return options && options.approx ? "≈ " + text : text;
}

function formatDecimal(n, places) {
  const v = Number(n.toFixed(places));
  return String(v);
}

export function formatNumber(n) {
  const fractions = [
    [0.125, "⅛"], [0.25, "¼"], [0.33, "⅓"], [0.333, "⅓"],
    [0.375, "⅜"], [0.5, "½"], [0.625, "⅝"], [0.66, "⅔"],
    [0.667, "⅔"], [0.75, "¾"], [0.875, "⅞"],
  ];
  const sign = n < 0 ? "-" : "";
  const abs = Math.abs(n);
  const whole = Math.floor(abs + 1e-9);
  const frac = abs - whole;
  if (frac < 0.04 && !(whole === 0 && abs > 0)) return sign + String(whole);
  if (whole === 0 && abs > 0 && abs < 0.04) return sign + String(roundQty(abs)); // v31: tiny amounts never show as 0
  for (const [v, glyph] of fractions) {
    if (Math.abs(frac - v) < 0.04) {
      return sign + (whole ? String(whole) + glyph : glyph);
    }
  }
  const rounded = roundQty(abs);
  return sign + String(rounded);
}

export function parseNumber(text) {
  if (text == null) return null;
  const raw = String(text).trim().replace(/,/g, "");
  if (!raw) return null;
  const unicodes = { "½": 0.5, "¼": 0.25, "¾": 0.75, "⅓": 1 / 3, "⅔": 2 / 3, "⅛": 0.125, "⅜": 0.375, "⅝": 0.625, "⅞": 0.875 };
  let s = raw;
  for (const [g, v] of Object.entries(unicodes)) {
    if (s.includes(g)) {
      const m = s.match(new RegExp("(?:(\\d+)\\s*)?" + g));
      if (m) return (m[1] ? Number(m[1]) : 0) + v;
    }
  }
  const mixed = s.match(/^(\d+)\s+(\d+)\s*\/\s*(\d+)$/);
  if (mixed) return Number(mixed[1]) + Number(mixed[2]) / Number(mixed[3]);
  const frac = s.match(/^(\d+)\s*\/\s*(\d+)$/);
  if (frac) return Number(frac[1]) / Number(frac[2]);
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
}

export function staysAsWritten(unit) {
  const u = normaliseUnit(unit);
  return !isConvertible(u);
}


/** Conventional oven chart so 350°F becomes 180°C, not 175. */
const OVEN_F_TO_C = {
  225: 110, 250: 130, 275: 140, 300: 150, 325: 160,
  350: 180, 375: 190, 400: 200, 425: 220, 450: 230,
  475: 240, 500: 260, 550: 290,
};

export function fahrenheitToCelsius(f) {
  const n = Number(f);
  if (!Number.isFinite(n)) return n;
  if (Object.prototype.hasOwnProperty.call(OVEN_F_TO_C, n)) return OVEN_F_TO_C[n];
  for (const [from, to] of Object.entries(OVEN_F_TO_C)) {
    if (Math.abs(n - Number(from)) <= 1) return to;
  }
  return Math.round(((n - 32) * 5 / 9) / 5) * 5;
}

function formatC(n) {
  const v = Number(n);
  if (!Number.isFinite(v)) return String(n) + "°C";
  return String(Math.round(v)) + "°C";
}

/**
 * Convert Fahrenheit temperatures in method text to °C.
 * Keeps gas marks and any "fan" wording. Leaves existing °C as written.
 * Dual listings such as 180°C (350°F) collapse to the Celsius value.
 */
export function tempsToCelsius(text) {
  if (!text) return text;
  let s = String(text);
  s = s.replace(
    /(\d+(?:\.\d+)?)\s*(?:°|degrees?|deg\.?)?\s*(?:celsius|centigrade|c)\s*[\(\/]\s*(\d+(?:\.\d+)?)\s*(?:°|degrees?|deg\.?)?\s*(?:fahrenheit|f)\)?/gi,
    (_, c) => formatC(c)
  );
  s = s.replace(
    /(\d+(?:\.\d+)?)\s*(?:°|degrees?|deg\.?)?\s*(?:fahrenheit|f)\s*[\(\/]\s*(\d+(?:\.\d+)?)\s*(?:°|degrees?|deg\.?)?\s*(?:celsius|centigrade|c)\)?/gi,
    (_, _f, c) => formatC(c)
  );
  s = s.replace(
    /(\d+(?:\.\d+)?)\s*(?:°|degrees?|deg\.?)?\s*(?:fahrenheit|f)\b/gi,
    (_, n) => formatC(fahrenheitToCelsius(n))
  );
  return s;
}

/**
 * Display conversion for method text. Temperatures always become °C in both
 * unit modes. Lengths and measures still follow the Metric/Imperial toggle.
 * Gas marks and fan-oven wording are left as they are. Stored text is not changed.
 */
export function convertMethodText(text, system) {
  if (!text) return text;
  let s = tempsToCelsius(String(text));
  if (system === IMPERIAL) {
    s = replaceMethodLengths(s, IMPERIAL);
    s = replaceMethodMeasures(s, IMPERIAL);
  } else {
    s = replaceMethodLengths(s, METRIC);
    s = replaceMethodMeasures(s, METRIC);
  }
  return s;
}

function replaceMethodLengths(text, system) {
  if (system === IMPERIAL) {
    return text
      .replace(/(\d+(?:\.\d+)?)\s*(millimetres?|millimeters?|mm)\b/gi, (_, n) => formatConvertedLength(Number(n) / 10, "cm", IMPERIAL))
      .replace(/(\d+(?:\.\d+)?)\s*(centimetres?|centimeters?|cm)\b/gi, (_, n) => formatConvertedLength(Number(n), "cm", IMPERIAL));
  }
  return text
    .replace(/(\d+(?:\.\d+)?)\s*(inches|inch|ins?)\b/gi, (_, n) => formatConvertedLength(Number(n), "inch", METRIC))
    .replace(/(\d+(?:\.\d+)?)\s*(?=["″])/g, (_, n) => formatConvertedLength(Number(n), "inch", METRIC) + " ");
}

function formatConvertedLength(qty, unit, system) {
  const conv = convertQuantity(qty, unit, system);
  return formatQuantity(conv.quantity, conv.unit);
}

// v31: numbers in method text, including fractions: 3, 1.5, 1/2, 3 1/2, ½, 3½.
const METHOD_NUM = "(?:\\d+\\s+\\d+\\s*\\/\\s*\\d+|\\d+\\s*[FRAC]|\\d+\\s*\\/\\s*\\d+|[FRAC]|\\d+(?:[.,]\\d+)?)".replace(/FRAC/g, "½¼¾⅓⅔⅛⅜⅝⅞");
const METHOD_LOOKBEHIND = "(?<![\\w.,\\/½¼¾⅓⅔⅛⅜⅝⅞])";

function methodQty(raw) {
  const n = parseNumber(String(raw).replace(",", "."));
  return n == null ? Number(raw) : n;
}

function methodUnitRegex(units) {
  return new RegExp(METHOD_LOOKBEHIND + "(" + METHOD_NUM + ")\\s*(?:" + units + ")(?![a-z])", "gi");
}

function methodUnitOf(word) {
  const w = String(word).toLowerCase().replace(/\./g, "").replace(/\s+/g, " ").trim();
  if (/^(kilograms?|kgs?)$/.test(w)) return "kg";
  if (/^(grammes?|grams?|gms?|g)$/.test(w)) return "g";
  if (/^(litres?|liters?)$/.test(w)) return "l";
  if (/^(millilitres?|milliliters?|ml)$/.test(w)) return "ml";
  if (/^(pounds?|lbs?)$/.test(w)) return "lb";
  if (/^(fluid ounces?|fl ?ozs?|flozs?)$/.test(w)) return "fl oz";
  if (/^(ounces?|ozs?)$/.test(w)) return "oz";
  if (/^(pints?|pts?)$/.test(w)) return "pint";
  return normaliseUnit(w);
}

function methodFamily(u) {
  if (["g", "kg", "oz", "lb"].includes(u)) return "weight";
  if (["ml", "l", "fl oz", "pint"].includes(u)) return "volume";
  return u;
}

function replaceMethodMeasures(text, system) {
  // Weights and volumes written in the method, not spoons or cups.
  const METRIC_UNITS = "kilograms?|kgs?|grammes?|grams?|gms?|g|litres?|liters?|millilitres?|milliliters?|ml";
  const IMP_UNITS = "pounds|pound|lbs|lb|fluid ounces|fluid ounce|fl\\.?\\s*ozs?|flozs?|ounces|ounce|ozs|oz|pints|pint|pts|pt";
  let s = text;
  // v31: dual listings such as 225g / 8oz, 225g (8oz) or 8oz (225g) collapse to one value.
  const dual = new RegExp(
    METHOD_LOOKBEHIND + "(" + METHOD_NUM + ")\\s*(" + METRIC_UNITS + "|" + IMP_UNITS + ")(?![a-z])\\s*(?:\\/|\\(|\\[)\\s*(" + METHOD_NUM + ")\\s*(" + METRIC_UNITS + "|" + IMP_UNITS + ")(?![a-z])(?:\\s*(\\)|\\]))?",
    "gi"
  );
  s = s.replace(dual, (match, n1, u1, n2, u2) => {
    const a = methodUnitOf(u1);
    const b = methodUnitOf(u2);
    if (methodFamily(a) !== methodFamily(b)) return match;
    const aMetric = ["g", "kg", "ml", "l"].includes(a);
    const bMetric = ["g", "kg", "ml", "l"].includes(b);
    if (aMetric === bMetric) return match;
    const pick = system === IMPERIAL ? (aMetric ? [n2, u2] : [n1, u1]) : (aMetric ? [n1, u1] : [n2, u2]);
    const unit = methodUnitOf(pick[1]);
    const conv = convertQuantity(methodQty(pick[0]), unit, system);
    return formatQuantity(conv.quantity, conv.unit);
  });
  const sourceUnits = system === IMPERIAL ? METRIC_UNITS : IMP_UNITS;
  s = s.replace(methodUnitRegex(sourceUnits), (match, n) => {
    const unitWord = match.slice(String(n).length).trim();
    const unit = methodUnitOf(unitWord);
    const qty = methodQty(n);
    const conv = convertQuantity(qty, unit, system);
    if (normaliseUnit(conv.unit) === unit && Number(conv.quantity) === qty) return match;
    return formatQuantity(conv.quantity, conv.unit);
  });
  return s;
}

/** Compact unit list for the edit form. Imported units map here where possible. */
export const UNIT_CHOICES = [
  { value: "", label: "(none)" },
  { value: "g", label: "g" },
  { value: "kg", label: "kg" },
  { value: "ml", label: "ml" },
  { value: "l", label: "l" },
  { value: "tsp", label: "tsp" },
  { value: "tbsp", label: "tbsp" },
  { value: "cup", label: "cup" },
  { value: "oz", label: "oz" },
  { value: "lb", label: "lb" },
  { value: "pinch", label: "pinch" },
  { value: "clove", label: "clove" },
  { value: "tin", label: "tin" },
  { value: "pack", label: "pack" },
  { value: "slice", label: "slice" },
  { value: "bunch", label: "bunch" },
  { value: "__other__", label: "Other…" },
];

const TO_CHOICE = {
  "": "",
  g: "g", gram: "g", grams: "g",
  kg: "kg", kilogram: "kg", kilograms: "kg",
  ml: "ml", millilitre: "ml", millilitres: "ml", milliliter: "ml", milliliters: "ml",
  l: "l", litre: "l", litres: "l", liter: "l", liters: "l",
  tsp: "tsp", teaspoon: "tsp", teaspoons: "tsp",
  tbsp: "tbsp", tablespoon: "tbsp", tablespoons: "tbsp",
  cup: "cup", cups: "cup",
  oz: "oz", ounce: "oz", ounces: "oz",
  lb: "lb", pound: "lb", pounds: "lb", lbs: "lb",
  pinch: "pinch", pinches: "pinch",
  clove: "clove", cloves: "clove",
  tin: "tin", tins: "tin", can: "tin", cans: "tin",
  pack: "pack", packs: "pack",
  slice: "slice", slices: "slice",
  bunch: "bunch", bunches: "bunch",
};

/**
 * Map any imported or typed unit onto the dropdown.
 * Returns { choice, custom } where choice is a UNIT_CHOICES value.
 */
export function unitToChoice(unit) {
  const raw = String(unit || "").trim();
  if (!raw) return { choice: "", custom: "" };
  const key = raw.toLowerCase().replace(/\./g, "");
  const normalised = normaliseUnit(raw);
  if (Object.prototype.hasOwnProperty.call(TO_CHOICE, key)) {
    return { choice: TO_CHOICE[key], custom: "" };
  }
  if (Object.prototype.hasOwnProperty.call(TO_CHOICE, normalised)) {
    return { choice: TO_CHOICE[normalised], custom: "" };
  }
  return { choice: "__other__", custom: normalised || raw };
}

export function choiceToUnit(choice, custom) {
  if (choice === "__other__") return String(custom || "").trim();
  return choice || "";
}

export { COUNT_UNITS };

