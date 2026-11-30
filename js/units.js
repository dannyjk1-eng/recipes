/** Metric / imperial conversion for weights and volumes. Counts and pinches stay as written. */

export const METRIC = "metric";
export const IMPERIAL = "imperial";

const TO_METRIC = {
  g: { unit: "g", factor: 1 },
  kg: { unit: "g", factor: 1000 },
  mg: { unit: "g", factor: 0.001 },
  oz: { unit: "g", factor: 28.3495 },
  lb: { unit: "g", factor: 453.592 },
  ml: { unit: "ml", factor: 1 },
  l: { unit: "ml", factor: 1000 },
  cl: { unit: "ml", factor: 10 },
  "fl oz": { unit: "ml", factor: 28.4131 },
  floz: { unit: "ml", factor: 28.4131 },
  pint: { unit: "ml", factor: 568.261 },
  pints: { unit: "ml", factor: 568.261 },
  pt: { unit: "ml", factor: 568.261 },
  cup: { unit: "ml", factor: 250 },
  cups: { unit: "ml", factor: 250 },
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
    millilitre: "ml", millilitres: "ml", milliliter: "ml", milliliters: "ml",
    litre: "l", litres: "l", liter: "l", liters: "l",
    ounce: "oz", ounces: "oz", pound: "lb", pounds: "lb",
    "fluid ounce": "fl oz", "fluid ounces": "fl oz", "fl. oz": "fl oz", "floz": "fl oz",
    teaspoon: "tsp", teaspoons: "tsp", tablespoon: "tbsp", tablespoons: "tbsp",
    pint: "pint", pints: "pint",
    cup: "cup", cups: "cup",
    clove: "clove", cloves: "clove",
    pinch: "pinch", pinches: "pinch",
    tin: "tin", tins: "tin", can: "tin", cans: "tin",
    pack: "pack", packs: "pack",
    slice: "slice", slices: "slice",
    bunch: "bunch", bunches: "bunch",
  };
  const key = String(unit).trim().toLowerCase().replace(/\./g, "");
  return aliases[key] || aliases[u] || key;
}

export function isConvertible(unit) {
  const u = normaliseUnit(unit);
  return Boolean(TO_METRIC[u]);
}

export function convertQuantity(quantity, fromUnit, system) {
  const u = normaliseUnit(fromUnit);
  if (!isConvertible(u) || quantity == null || Number.isNaN(Number(quantity))) {
    return { quantity, unit: fromUnit || "" };
  }
  const base = TO_METRIC[u];
  const baseQty = Number(quantity) * base.factor;
  if (system === IMPERIAL) {
    if (base.unit === "g") {
      if (baseQty >= 453.592) return { quantity: roundQty(baseQty / 453.592), unit: "lb" };
      return { quantity: roundQty(baseQty / 28.3495), unit: "oz" };
    }
    if (baseQty >= 568.261) return { quantity: roundQty(baseQty / 568.261), unit: "pint" };
    return { quantity: roundQty(baseQty / 28.4131), unit: "fl oz" };
  }
  if (base.unit === "g") {
    if (baseQty >= 1000) return { quantity: roundQty(baseQty / 1000), unit: "kg" };
    return { quantity: roundQty(baseQty), unit: "g" };
  }
  if (baseQty >= 1000) return { quantity: roundQty(baseQty / 1000), unit: "l" };
  return { quantity: roundQty(baseQty), unit: "ml" };
}

export function roundQty(n) {
  if (!Number.isFinite(n)) return n;
  const abs = Math.abs(n);
  if (abs >= 100) return Math.round(n);
  if (abs >= 10) return Math.round(n * 10) / 10;
  return Math.round(n * 100) / 100;
}

export function formatQuantity(quantity, unit) {
  if (quantity == null || quantity === "") {
    return unit ? String(unit) : "";
  }
  const n = Number(quantity);
  if (!Number.isFinite(n)) return [quantity, unit].filter(Boolean).join(" ");
  const shown = formatNumber(n);
  return [shown, unit].filter(Boolean).join(" ");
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
  if (frac < 0.04) return sign + String(whole);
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

