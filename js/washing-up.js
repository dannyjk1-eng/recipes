/** v45: Washing Up recipes (dishwasher and washing machine). No DOM or storage. */
export const WASHING_KIND = "washing";
export const WASHING_SUBTYPES = [
  { value: "dishwasher", label: "Dishwasher" },
  { value: "washing-machine", label: "Washing machine" },
];

export function isWashing(recipe) {
  return Boolean(recipe && typeof recipe === "object" && recipe.kind === WASHING_KIND);
}

export function withoutWashing(list) {
  return (Array.isArray(list) ? list : []).filter((r) => !isWashing(r));
}

export function washingSubtype(value) {
  const v = String(value || "").trim().toLowerCase().replace(/[\s_]+/g, "-");
  return v === "washing-machine" ? "washing-machine" : "dishwasher";
}

export function washingLabel(recipe) {
  const s = washingSubtype(recipe && recipe.subtype);
  return WASHING_SUBTYPES.find((x) => x.value === s).label;
}

export function washingYield(recipe) {
  const y = String((recipe && (recipe.yieldText || recipe.yield_text)) || "").trim();
  if (!y) return "1 batch";
  return /^makes\b/i.test(y) ? y : "Makes " + y;
}

export function washingMatches(recipe, subtype = "") {
  return isWashing(recipe) && (!subtype || washingSubtype(recipe.subtype) === subtype);
}

const PLAIN = [
  [/^marseille\b.*\bsoap\b/, "Marseille soap"],
  [/^washing[- ]?up liquid\b|^(?:(?:unperfumed|unscented|eco[- ]friendly|liquid)\s+)*washing[- ]?up liquid$/, "Washing-up liquid"],
  [/^washing soda crystals\b/, "Washing soda crystals"],
  [/^(green bleach|sodium percarbonate)\b/, "Green bleach"],
  [/^(washing soda|soda ash|sodium carbonate)\b/, "Washing soda"],
  [/^(bicarb|bicarbonate of soda|bicarbonate|baking soda|sodium bicarbonate)\b/, "Bicarbonate of soda"],
  [/^citric acid\b/, "Citric acid"],
  [/^(white |distilled white |distilled )?vinegar distilled$|^(distilled )?white vinegar\b|^distilled vinegar\b/, "White vinegar"],
  [/^surgical spirit/, "Surgical spirit"],
  [/^vegetable glycer(i)?ne|^vegetable glycerin/, "Vegetable glycerine"],
  [/^lemon essential oil/, "Lemon essential oil"],
];

/** Decimal litres for Washing Up (2.6 litres, not an approximation like 2⅝). */
export function washingQuantity(quantity, unit, fallback) {
  if (/^(l|litres?|liters?)$/i.test(String(unit || "")) && quantity != null && quantity !== "" && Number.isFinite(Number(quantity))) {
    return `${Number(quantity)} ${unit}`;
  }
  return fallback;
}

/** Plain shopping name for an item from a Washing Up recipe. */
export function washingShopName(name) {
  const plain = String(name || "").replace(/\([^)]*\)|\[[^\]]*\]/g, " ").split(",")[0].replace(/\s+/g, " ").trim();
  const lc = plain.toLowerCase();
  for (const [re, out] of PLAIN) if (re.test(lc)) return out;
  return plain ? plain.charAt(0).toUpperCase() + plain.slice(1) : "";
}

/** Insert Household before Other, keeping every existing aisle and its order. */
export function withHouseholdAisle(list) {
  const out = [...(list || [])];
  if (out.some((a) => String(a).trim().toLowerCase() === "household")) return out;
  const other = out.findIndex((a) => String(a).trim().toLowerCase() === "other");
  if (other >= 0) out.splice(other, 0, "household");
  else out.push("household");
  return out;
}

const ing = (quantity, unit, name, note = "") => ({ quantity, unit, name, note, aisle: "household", optional: false });
const base = (r) => ({
  kind: WASHING_KIND,
  subtype: "dishwasher",
  servings: 1,
  tags: [],
  comments: [],
  description: "",
  yieldText: "",
  storageNote: "",
  kitNeeded: "",
  groupMethods: [],
  groupTypes: [],
  groupTagsManual: true,
  source: "washing-seed",
  ...r,
});

export const WASHING_RECIPES = [
  base({
    id: "washing-v45-dishwasher-detergent",
    title: "Dishwasher detergent",
    yieldText: "500 g (25 washes)",
    kitNeeded: "500 g jar, 20 g measuring spoon",
    ingredients: [
      ing(100, "g", "Green bleach", "(sodium percarbonate); 4 g for 1 wash"),
      ing(300, "g", "Washing soda", "(sodium carbonate); 12 g for 1 wash"),
      ing(100, "g", "Bicarbonate of soda", "(bicarb); 4 g for 1 wash"),
    ],
    method: [
      "Combine the green bleach, washing soda and bicarbonate of soda in a jar. Give it a good stir and find a spoon that measures exactly 20 g to keep in the jar.",
      "Stir the contents of the jar before each use. The green bleach tends to find its way to the top of the jar, so stirring every time keeps the mix well combined.",
      "Measure 20 g of the detergent for each cycle: 4 g green bleach, 12 g washing soda and 4 g bicarbonate of soda.",
      "Use an eco, full wash cycle rather than a quick wash. When the plates are heavily soiled and the dishwasher is really full, run a rinse cycle first.",
      "If there are plates in the dishwasher but it is not yet full, run a rinse cycle most days. A 15-minute rinse helps stop food drying on really hard and prevents any odour.",
    ].join("\n"),
  }),
  base({
    id: "washing-v45-emma-bridgewater-soft-wash",
    title: "Emma Bridgewater soft-wash dishwasher detergent",
    yieldText: "500 g",
    description: "Emma Bridgewater is earthenware, with a softer glaze than standard porcelain. Strong alkaline cleaners can leave the surface rough during long Eco cycles, so metal from cutlery or dishwasher prongs can leave grey, pencil-like marks. This gentle recipe keeps the glaze smooth and slippery so metal can't stick.",
    ingredients: [
      ing(220, "g", "Bicarbonate of soda", "(glaze protector); 8 g per load"),
      ing(170, "g", "Washing soda", "(sodium carbonate, degreaser); 6 g per load"),
      ing(110, "g", "Green bleach", "(sodium percarbonate, sanitiser); 4 g per load"),
      ing(1, "tsp", "Citric acid", "(from a separate jar; not part of the 500 g mix)"),
    ],
    method: [
      "Mix 220 g bicarbonate of soda, 170 g washing soda and 110 g green bleach to make a 500 g batch.",
      "One load is 8 g bicarbonate of soda, 6 g washing soda and 4 g green bleach.",
      "Main wash: put 1 heaped tablespoon of this mix in the detergent drawer.",
      "The shield: sprinkle 1 teaspoon of citric acid from a separate jar directly onto the flat dishwasher door.",
      "Rinse aid: keep the rinse aid topped up so the glaze stays smooth and slippery.",
    ].join("\n"),
  }),
  base({
    id: "washing-v45-nancys-rinse-aid",
    title: "Nancy's rinse aid",
    yieldText: "1 bottle (about 225 ml)",
    description: "Makes your plates slippery so metal can't grab the surface.",
    kitNeeded: "Bottle, small funnel",
    ingredients: [
      ing(200, "ml", "White vinegar", "(distilled)"),
      ing(10, "ml", "Surgical spirit"),
      ing(15, "ml", "Vegetable glycerine", "(the most important part for preventing marks)"),
      ing(20, "drops", "Lemon essential oil"),
    ],
    method: [
      "Use a funnel to add each of the liquids to a bottle to make up the rinse aid.",
      "Measure 1 tbsp into the rinse aid compartment for each cycle, at the same time as you load the detergent.",
    ].join("\n"),
  }),
  base({
    id: "washing-v45-eco-eraser",
    title: "Eco-eraser for silvery metal marks",
    yieldText: "1 small batch of paste",
    kitNeeded: "Wine bottle cork (natural cork is best)",
    ingredients: [
      ing(1, "tbsp", "Bicarbonate of soda"),
      ing(1, "tsp", "Citric acid"),
      ing(null, "", "Water", "(a few drops)"),
    ],
    method: [
      "The paste: mix 1 tbsp bicarbonate of soda and 1 tsp citric acid with a few drops of water.",
      "The tool: use a wine bottle cork (natural cork is best).",
      "The action: rub the paste onto the grey streaks with the cork. The cork is firm enough to lift the metal but too soft to scratch your Emma Bridgewater glaze.",
      "Maintenance — apply caps: slide silicone caps over any dishwasher prongs where you can see metal or rust.",
      "Maintenance — load carefully: make sure your Emma Bridgewater pieces aren't touching metal pots, pans or the dishwasher's own metal walls.",
    ].join("\n"),
  }),
  base({
    id: "washing-v46-laundry-liquid",
    subtype: "washing-machine",
    title: "Laundry liquid",
    yieldText: "about 3.75 litres (5 × 1 litre bottles, each three-quarters full), about 37 washes at 100 ml",
    description: "Socks worn for a normal day are fine on a 20°C eco wash.\nSports kit or very smelly or muddy socks need a washing soda pre-soak (washing soda is naturally anti-bacterial).",
    kitNeeded: "Knife and board or grater, large pan or bowl, spatula or wooden spoon, hand blender, 5 × 1 litre plastic bottles and a funnel",
    ingredients: [
      ing(150, "g", "Marseille unperfumed soap bar or flakes"),
      ing(1, "litre", "Just-boiled water"),
      ing(150, "g", "Washing soda crystals"),
      ing(20, "ml", "Unperfumed eco-friendly washing-up liquid"),
      ing(2.6, "litres", "Cold water"),
    ],
    method: [
      "Cut or grate the soap into the smallest pieces possible and add them to the large pan or bowl. Skip this if using soap flakes.",
      "Pour over the just-boiled water and stir well to dissolve. A few lumps are fine.",
      "Add the washing soda crystals and the washing-up liquid and stir through.",
      "Blitz with the hand blender to a smooth cream, then add the cold water 1 litre at a time, blitzing between each addition. It will be thick but still pourable.",
      "Funnel it into the bottles until each is three-quarters full, leaving head space because it thickens once cold after a day or two. If it seems almost solid, shake it, top up with water to fill and shake again.",
      "Use 100 ml per load, put straight into the drum in a cup, on a long eco 20°C cycle.",
    ].join("\n"),
  }),
];
