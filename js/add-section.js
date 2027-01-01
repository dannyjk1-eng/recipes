/**
 * v27: "Add" on every Recipes tab (Meals, On the Go, Hello Fresh, Stocks) and on Weaning opens
 * the Add a recipe screen, carrying the section so the recipe lands back in that tab.
 * Pure helpers, so they can be unit tested.
 */

export const ADD_SECTIONS = ["meal", "onthego", "hellofresh", "base", "baby", "washing"];

export const ADD_SECTION_LABELS = {
  meal: "",
  onthego: "Adding to On the Go",
  hellofresh: "Adding to Hello Fresh",
  base: "Adding to Stocks & sauces",
  baby: "Adding to Weaning",
  washing: "Adding to Washing Up",
};

/** Which section the Add button was pressed in. Same rules the old add-in-section used. */
export function addSectionFor(route, rememberedSegment = "") {
  const view = route?.view || "";
  const params = route?.params instanceof URLSearchParams ? route.params : new URLSearchParams(route?.params || "");
  const explicit = params.get("kind");
  const remembered = view === "recipes" && !explicit ? rememberedSegment || "" : "";
  if (explicit === "base" || remembered === "base") return "base";
  if (explicit === "onthego" || remembered === "onthego") return "onthego";
  if (explicit === "hellofresh" || remembered === "hellofresh") return "hellofresh";
  if (explicit === "washing" || remembered === "washing") return "washing";
  if (view === "weaning" || explicit === "baby") return "baby";
  return "meal";
}

/** The Add a recipe address for a section. Meals keeps the plain #/add. */
export function addHrefForSection(section, stage = "") {
  if (section === "baby") return "/add?kind=baby" + (stage ? "&stage=" + encodeURIComponent(stage) : "");
  if (section === "base" || section === "onthego" || section === "hellofresh" || section === "washing") return "/add?kind=" + section;
  return "/add";
}

/** The section carried on the Add a recipe screen (only read on #/add). */
export function addSectionFromParams(view, params) {
  if (view !== "add") return { section: "meal", stage: "" };
  const kind = params?.get("kind") || "";
  if (!["base", "onthego", "hellofresh", "baby", "washing"].includes(kind)) return { section: "meal", stage: "" };
  if (kind === "washing") return { section: kind, stage: params.get("subtype") === "washing-machine" ? "washing-machine" : "" };
  return { section: kind, stage: kind === "baby" ? String(params.get("stage") || "") : "" };
}

export function addSectionLabel(section) {
  return ADD_SECTION_LABELS[section] || "";
}

/** "Type it in" defaults: exactly what Add used to open for each section. */
export function typedDraftForSection(section, stage = "", deps = {}) {
  const blank = deps.blankIng ? deps.blankIng() : { name: "", quantity: null, unit: "", aisle: "" };
  const otgTags = deps.onTheGoTags || ["Instant Pot / pressure cooker", "one pot"];
  const pot = deps.defaultPotSize || "2.8 L";
  const base = { title: "", method: "", ingredients: [blank], comments: [], componentIds: [] };
  if (section === "onthego") return { ...base, servings: 1, tags: [...otgTags], kind: "onthego", potSize: pot, pressureRelease: "", kitNeeded: "" };
  if (section === "base") return { ...base, servings: 1, tags: [], kind: "base", subtype: "sauce", yieldText: "", storageNote: "" };
  if (section === "baby") return { ...base, servings: 4, tags: ["baby friendly"], kind: "baby", stageId: stage || "", ageLabel: "" };
  if (section === "hellofresh") return { ...base, servings: 2, tags: [deps.hfTag || "hello fresh"], kind: "hellofresh" };
  if (section === "washing") return { ...base, servings: 1, tags: [], kind: "washing", subtype: stage === "washing-machine" ? "washing-machine" : "dishwasher", yieldText: "", storageNote: "", kitNeeded: "" };
  return null; // Meals: the plain empty draft, as before.
}

/**
 * Give an imported draft (URL, scan or pasted text) the section's type, unless the recipe
 * itself already says it is another type. Shared bundles are never changed.
 */
export function applySectionToImported(draft, section, stage = "", { source = "", onTheGoTags = ["Instant Pot / pressure cooker", "one pot"], defaultPotSize = "2.8 L", hfTag = "hello fresh" } = {}) {
  if (!draft || source === "share") return draft;
  if (section === "washing") {
    if (draft.kind && draft.kind !== "meal" && draft.kind !== "washing") return draft;
    return { ...draft, kind: "washing", subtype: draft.kind === "washing" ? (draft.subtype || "dishwasher") : (stage === "washing-machine" ? "washing-machine" : "dishwasher"), servings: 1 };
  }
  if (!["base", "onthego", "hellofresh", "baby"].includes(section)) return draft;
  const own = draft.kind && draft.kind !== "meal" ? draft.kind : "";
  if (own && own !== section) return draft;
  const next = { ...draft, kind: section };
  if (section === "base") next.subtype = draft.subtype || "sauce";
  if (section === "baby" && !draft.stageId && stage) next.stageId = stage;
  if (section === "baby" && !(draft.tags || []).includes("baby friendly")) next.tags = [...(draft.tags || []), "baby friendly"];
  if (section === "onthego") {
    next.tags = Array.from(new Set([...(draft.tags || []), ...onTheGoTags]));
    if (!draft.potSize) next.potSize = defaultPotSize;
  }
  if (section === "hellofresh" && !(draft.tags || []).includes(hfTag)) next.tags = [...(draft.tags || []), hfTag];
  return next;
}
