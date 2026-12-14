/**
 * Baby & weaning screens. All advice text comes from data/weaning.json.
 * Do not add preparation, safety or medical wording that is not in that file.
 */

export const WEANING_JSON_URL = "./data/weaning.json";

let cached = null;

export function weaningAssetPath() {
  return WEANING_JSON_URL;
}

export async function loadWeaning(url = WEANING_JSON_URL) {
  const res = await fetch(url);
  if (!res.ok) throw new Error("Could not load the weaning guide.");
  const data = await res.json();
  cached = data;
  return data;
}

export function getWeaning() {
  return cached;
}

export function setWeaning(data) {
  cached = data;
  return cached;
}

export function escapeHtml(s) {
  return String(s ?? "").replace(/[&<>"']/g, (c) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
  })[c]);
}

export function disclaimerText(data) {
  return data?.disclaimer || "";
}

export function everyFoodHasSourceUrls(data) {
  return Array.isArray(data?.foods) && data.foods.length > 0 && data.foods.every((f) =>
    Array.isArray(f.sourceUrls) && f.sourceUrls.length > 0 && f.sourceUrls.some((u) => /^https:\/\/www\.nhs\.uk\//.test(u)) && f.sourceUrls.every((u) => /^https:\/\//.test(u))
  );
}

export function stageById(data, id) {
  const stages = data?.stages || [];
  return stages.find((s) => s.id === id) || stages[0] || null;
}

export function foodById(data, id) {
  return (data?.foods || []).find((f) => f.id === id) || null;
}

export function defaultStageId(data) {
  return data?.stages?.[0]?.id || "around-6-months";
}

function heading(text) {
  return `<h2 class="aisle-heading">${escapeHtml(text)}</h2>`;
}

export function weaningSubnavHtml(active) {
  const tab = (id, href, label) => {
    const on = active === id;
    return `<a class="unit-seg${on ? " is-on" : ""}" href="${href}" ${on ? 'aria-current="page"' : ""}>${label}</a>`;
  };
  return `<div class="kind-toggle weaning-subnav" role="tablist" aria-label="Baby and weaning">
    ${tab("guide", "#/weaning", "Guide")}
    ${tab("foods", "#/weaning/foods", "Foods")}
    ${tab("recipes", "#/weaning/recipes", "Recipes")}
  </div>`;
}

function withSubnav(active, html) {
  if (!html.includes("</header>")) return weaningSubnavHtml(active) + html;
  return html.replace("</header>", "</header>\n    " + weaningSubnavHtml(active), 1);
}


export function disclaimerHtml(data, position = "top") {
  const text = disclaimerText(data);
  if (!text) return "";
  return `<p class="weaning-disclaimer" data-disclaimer="${escapeHtml(position)}">${escapeHtml(text)}</p>`;
}

export function sourcesHtml(urls, checkedDate, headingText = "Sources") {
  const list = Array.isArray(urls) ? urls.filter(Boolean) : [];
  if (!list.length && !checkedDate) return "";
  const items = list.map((u) => `<li><a href="${escapeHtml(u)}" target="_blank" rel="noopener">${escapeHtml(prettyUrl(u))}</a></li>`).join("");
  const date = checkedDate ? `<p class="source weaning-checked">Checked ${escapeHtml(checkedDate)}</p>` : "";
  return `<div class="weaning-sources">
    ${heading(headingText)}
    ${date}
    ${items ? `<ul class="weaning-source-list">${items}</ul>` : ""}
  </div>`;
}

function prettyUrl(url) {
  try {
    const u = new URL(url);
    return u.pathname.replace(/\/$/, "") || u.hostname;
  } catch {
    return url;
  }
}

export function stageChipsHtml(data, selectedId, hrefFn) {
  const stages = data?.stages || [];
  return `<div class="chips weaning-stages" role="group" aria-label="Weaning stage">
    ${stages.map((s) => {
      const on = s.id === selectedId;
      const href = hrefFn(s.id);
      return `<a class="chip${on ? " active" : ""}" href="${escapeHtml(href)}" ${on ? 'aria-current="true"' : ""}>${escapeHtml(s.label)}</a>`;
    }).join("")}
  </div>`;
}

function para(text) {
  if (!text) return "";
  return `<p>${escapeHtml(text)}</p>`;
}

function bullets(items) {
  if (!items || !items.length) return "";
  return `<ul>${items.map((t) => `<li>${escapeHtml(t)}</li>`).join("")}</ul>`;
}

export function stageDetailHtml(stage) {
  if (!stage) return "";
  return `
    <div class="card weaning-stage-card">
      <h2>${escapeHtml(stage.label)}</h2>
      ${stage.ageRange && stage.ageRange !== stage.label ? `<p class="muted">${escapeHtml(stage.ageRange)}</p>` : ""}
      ${stage.textures ? `<h3>Textures</h3>${para(stage.textures)}` : ""}
      ${stage.fingerFoods ? `<h3>Finger foods</h3>${para(stage.fingerFoods)}` : ""}
      ${stage.mealsAndMilk ? `<h3>Meals and milk</h3>${para(stage.mealsAndMilk)}` : ""}
      ${stage.drinks ? `<h3>Drinks</h3>${para(stage.drinks)}` : ""}
      ${stage.notes?.length ? `<h3>Notes</h3>${bullets(stage.notes)}` : ""}
    </div>`;
}

function vitaminsHtml(data) {
  const v = data?.vitamins;
  if (!v) return "";
  return `
    <section class="weaning-section">
      ${heading("Vitamins")}
      <div class="card">
        ${v.summary ? para(v.summary) : ""}
        ${bullets(v.points)}
      </div>
      ${sourcesHtml(v.sourceUrls, data.checkedDate)}
    </section>`;
}

export function overviewHtml(data, stageId) {
  const ready = data.readySigns || {};
  const stage = stageById(data, stageId);
  const sid = stage?.id || defaultStageId(data);
  return `
    <header class="topbar"><div>
      <h1>Baby &amp; weaning</h1>
      <div class="sub">NHS guidance, checked ${escapeHtml(data.checkedDate || "")}</div>
    </div></header>
    <form class="weaning-search-wrap weaning-guide-search" data-guide-search role="search" action="#/weaning/foods">
      <label class="weaning-search-label" for="weaning-guide-search">Search foods</label>
      <input type="search" id="weaning-guide-search" class="weaning-search" value="" placeholder="Type a food, e.g. carrot" aria-label="Search foods" autocomplete="off" enterkeyhint="search">
      <p class="muted weaning-foods-count">Now ${(data.foods || []).length} foods with prepare, cook and serve tips. <a href="#/weaning/foods">Browse all foods</a></p>
    </form>
    ${disclaimerHtml(data, "top")}
    <section class="weaning-section">
      ${heading("Ready for first foods")}
      <div class="card">
        ${para(ready.summary)}
        ${ready.signsTogether?.length ? `<h3>Signs that, together, show a baby is ready</h3>${bullets(ready.signsTogether)}` : ""}
        ${ready.notReliableSigns?.length ? `<h3>These are not reliable signs on their own</h3>${bullets(ready.notReliableSigns)}` : ""}
        ${ready.premature ? para(ready.premature) : ""}
      </div>
      ${sourcesHtml(ready.sourceUrls, data.checkedDate)}
    </section>
    <section class="weaning-section">
      ${heading("Choose a stage")}
      ${stageChipsHtml(data, sid, (id) => "#/weaning?stage=" + encodeURIComponent(id))}
      ${stageDetailHtml(stage)}
      ${sourcesHtml(stage?.sourceUrls, data.checkedDate)}
      <p><a class="btn btn-primary" href="#/weaning/foods?stage=${encodeURIComponent(sid)}">Browse foods</a></p>
    </section>
    <section class="weaning-section">
      ${heading("Quick links")}
      <div class="weaning-links">
        <a class="card" href="#/weaning/avoid"><h2>Foods to avoid</h2><div class="muted">Foods and drinks the NHS says to avoid, and until when.</div></a>
        <a class="card" href="#/weaning/allergens"><h2>Allergens</h2><div class="muted">When and how to introduce foods that can trigger a reaction.</div></a>
        <a class="card" href="#/weaning/choking"><h2>Choking &amp; gagging</h2><div class="muted">How they differ, how to cut food, and official first aid.</div></a>
      </div>
    </section>
    ${vitaminsHtml(data)}
  `;
}

/* ---- v13: food groups, search and synonyms ----------------------------- */

export const FOOD_GROUPS = [
  { id: "vegetables", label: "Vegetables" },
  { id: "fruit", label: "Fruit" },
  { id: "meat-fish", label: "Meat & fish" },
  { id: "dairy-eggs", label: "Dairy & eggs" },
  { id: "carbs", label: "Carbs" },
  { id: "other", label: "Other" },
];

/** Simple everyday synonyms and spellings, so "zucchini" finds courgette. */
export const SEARCH_SYNONYMS = {
  zucchini: "courgette",
  zucchinis: "courgette",
  eggplant: "aubergine",
  "bell pepper": "peppers",
  capsicum: "peppers",
  "ground beef": "beef mince",
  "minced beef": "beef mince",
  mince: "beef mince",
  cilantro: "coriander",
  scallion: "spring onion",
  rutabaga: "swede",
  beet: "beetroot",
  beets: "beetroot",
  shrimp: "prawns",
  "sweet potato": "sweet potato",
  yam: "sweet potato",
  "french beans": "green beans",
  "string beans": "green beans",
  maize: "sweetcorn",
  corn: "sweetcorn",
  yoghurt: "yoghurt",
  yogurt: "yoghurt",
  porridge: "porridge",
  oats: "porridge",
  "white fish": "white fish",
  cod: "white fish",
  haddock: "white fish",
};

export function normaliseSearch(text) {
  return String(text || "")
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

function singular(word) {
  if (word.length > 4 && word.endsWith("ies")) return word.slice(0, -3) + "y";
  if (word.length > 3 && word.endsWith("es") && !word.endsWith("ses")) return word.slice(0, -2);
  if (word.length > 3 && word.endsWith("s") && !word.endsWith("ss")) return word.slice(0, -1);
  return word;
}

function foodHaystack(food) {
  const parts = [food.name, food.category, food.group, ...(food.synonyms || []), ...(food.allergenNames || [])];
  const text = normaliseSearch(parts.join(" "));
  const words = text.split(" ").map(singular);
  return { text, words, joined: text + " " + words.join(" ") };
}

function queryVariants(q) {
  const base = normaliseSearch(q);
  if (!base) return [];
  const out = new Set([base]);
  const syn = SEARCH_SYNONYMS[base];
  if (syn) out.add(normaliseSearch(syn));
  // Word-by-word synonyms, e.g. "ground beef".
  for (const [from, to] of Object.entries(SEARCH_SYNONYMS)) {
    if (base.includes(from)) out.add(normaliseSearch(base.replace(from, to)));
  }
  return [...out];
}

export function foodMatches(food, q) {
  const variants = queryVariants(q);
  if (!variants.length) return true;
  const hay = foodHaystack(food);
  return variants.some((v) => {
    if (hay.joined.includes(v)) return true;
    const words = v.split(" ").filter(Boolean);
    return words.every((w) => hay.joined.includes(w) || hay.joined.includes(singular(w)));
  });
}

export function foodGroupOf(food) {
  return food.group || "other";
}

export function filterFoods(data, { q = "", stage = "", group = "" } = {}) {
  let list = (data.foods || []).slice();
  if (String(q || "").trim()) list = list.filter((f) => foodMatches(f, q));
  if (group && group !== "all") list = list.filter((f) => foodGroupOf(f) === group);
  if (stage) list = list.filter((f) => f.prepByStage && f.prepByStage[stage]);
  return list.sort((a, b) => a.name.localeCompare(b.name, "en-GB"));
}

function allergenBadge(food) {
  if (!food?.allergen) return "";
  return `<span class="allergen-badge">Allergen</span>`;
}

function groupLabel(food) {
  const g = FOOD_GROUPS.find((x) => x.id === foodGroupOf(food));
  return g ? g.label : (food.category || "");
}

export function foodsHref({ q = "", group = "", stage = "" } = {}) {
  const usp = new URLSearchParams();
  if (q) usp.set("q", q);
  if (group && group !== "all") usp.set("group", group);
  if (stage) usp.set("stage", stage);
  const s = usp.toString();
  return "#/weaning/foods" + (s ? "?" + s : "");
}

export function foodCardHtml(food, stageId, listState = {}) {
  const back = foodsHref({ q: listState.q || "", group: listState.group || "", stage: stageId || "" });
  const usp = new URLSearchParams();
  if (stageId) usp.set("stage", stageId);
  usp.set("from", back);
  return `<a class="card weaning-food-card" href="#/weaning/food/${encodeURIComponent(food.id)}?${usp.toString()}">
    <h2>${escapeHtml(food.name)} ${allergenBadge(food)}</h2>
    <div class="muted">${escapeHtml(groupLabel(food))}${food.suitableFrom ? " · " + escapeHtml(food.suitableFrom) : ""}</div>
  </a>`;
}

/** Foods list results only (used for instant filtering without redrawing the search box). */
export function foodResultsHtml(data, { q = "", stage = "", group = "" } = {}) {
  const list = filterFoods(data, { q, stage, group });
  if (!list.length) {
    return `<p class="empty">No foods match${q ? ` "${escapeHtml(q)}"` : ""}. Try a shorter word, or choose All.</p>`;
  }
  let html = "";
  let letter = "";
  for (const food of list) {
    const l = food.name.charAt(0).toUpperCase();
    if (l !== letter) {
      letter = l;
      html += `<h2 class="weaning-letter" id="letter-${escapeHtml(l)}">${escapeHtml(l)}</h2>`;
    }
    html += foodCardHtml(food, stage, { q, group });
  }
  return `<p class="muted weaning-count" aria-live="polite">${list.length} of ${(data.foods || []).length} foods</p>
    <div class="weaning-az">${html}</div>`;
}

export function foodsHtml(data, { q = "", stage = "", group = "" } = {}) {
  const stageId = stage || "";
  const chips = [{ id: "all", label: "All" }, ...FOOD_GROUPS].map((g) => {
    const on = (group || "all") === g.id;
    return `<a class="chip${on ? " active" : ""}" href="${escapeHtml(foodsHref({ q, group: g.id, stage: stageId }))}" ${on ? 'aria-current="true"' : ""}>${escapeHtml(g.label)}</a>`;
  }).join("");
  return `
    <header class="topbar"><div>
      <p class="back-link"><a href="#/weaning${stageId ? "?stage=" + encodeURIComponent(stageId) : ""}">Baby &amp; weaning</a></p>
      <h1>Foods</h1>
      <div class="sub">Search or scroll the A–Z list</div>
    </div></header>
    ${disclaimerHtml(data, "top")}
    <div class="weaning-search-wrap">
      <label class="weaning-search-label" for="weaning-food-search">Search foods</label>
      <input type="search" id="weaning-food-search" class="weaning-search" value="${escapeHtml(q)}" placeholder="Type a food, e.g. carrot" aria-label="Search foods" autocomplete="off" enterkeyhint="search">
    </div>
    <div class="chips weaning-groups" role="group" aria-label="Food category">${chips}</div>
    <div id="weaning-food-results">${foodResultsHtml(data, { q, stage: stageId, group })}</div>
  `;
}

function listHtml(items) {
  if (!items || !items.length) return "";
  return `<ul>${items.map((t) => `<li>${escapeHtml(typeof t === "string" ? t : t.text || "")}</li>`).join("")}</ul>`;
}

function cookHtml(cook) {
  if (!cook) return "";
  const rows = [];
  if (cook.methods?.length) rows.push(`<p><strong>How:</strong> ${escapeHtml(cook.methods.join(", "))}</p>`);
  if (cook.time) rows.push(`<p><strong>Time:</strong> ${escapeHtml(cook.time)}</p>`);
  if (cook.doneness) rows.push(`<p><strong>Is it done?</strong> ${escapeHtml(cook.doneness)}</p>`);
  return rows.join("") + listHtml(cook.notes);
}

export function foodDetailHtml(data, foodId, stageId, from = "") {
  const food = foodById(data, foodId);
  const backHref = from && /^#\/weaning\/foods/.test(from) ? from : "#/weaning/foods";
  if (!food) {
    return `<header class="topbar"><div>
      <p class="back-link"><a href="#/weaning/foods">Foods</a></p>
      <h1>Food</h1>
    </div></header>${disclaimerHtml(data, "top")}<p class="empty">That food was not found.</p>`;
  }
  const stages = data.stages || [];
  const gaps = food.nhsDoesNotSpecify || [];
  const allergenNotes = (food.allergenNames || []).filter(Boolean);
  const serve = food.serve || food.prepByStage || {};
  const stageBlocks = stages.map((s) => {
    const text = serve[s.id] || (food.prepByStage && food.prepByStage[s.id]) || "";
    if (!text) return "";
    const on = stageId && s.id === stageId;
    return `<div class="weaning-stage-block${on ? " is-selected" : ""}">
      <h3>${escapeHtml(s.label)}</h3>
      ${para(text)}
    </div>`;
  }).join("");
  const original = food.prepByStage ? stages.map((s) => food.prepByStage[s.id] ? `<p><strong>${escapeHtml(s.label)}:</strong> ${escapeHtml(food.prepByStage[s.id])}</p>` : "").join("") : "";
  const nonNhs = (food.sourceUrls || []).filter((u) => !/^https:\/\/www\.nhs\.uk\//.test(u));
  return `
    <header class="topbar"><div>
      <p class="back-link"><a href="${escapeHtml(backHref)}">Foods</a></p>
      <h1>${escapeHtml(food.name)}</h1>
      <div class="sub">${escapeHtml(groupLabel(food))}${food.suitableFrom ? " · " + escapeHtml(food.suitableFrom) : ""} ${allergenBadge(food)}</div>
    </div></header>
    ${disclaimerHtml(data, "top")}
    <section class="weaning-section weaning-howto" data-section="prepare">
      ${heading("Prepare")}
      <div class="card">${listHtml(food.prepare)}</div>
    </section>
    <section class="weaning-section weaning-howto" data-section="cook">
      ${heading("Cook")}
      <div class="card">${cookHtml(food.cook)}</div>
    </section>
    <section class="weaning-section weaning-howto" data-section="serve">
      ${heading("Serve by stage")}
      <div class="card">${stageBlocks}</div>
    </section>
    ${food.chokingRisk ? `<div class="risk-box" role="note"><h2>Choking risk</h2>${listHtml(food.choking && food.choking.length ? food.choking : [food.chokingRisk])}</div>` : ""}
    ${food.allergen || allergenNotes.length ? `<section>${heading("Allergen")}
      <div class="card">
        ${allergenNotes.length ? bullets(allergenNotes) : para("This food can trigger an allergic reaction.")}
      </div>
    </section>` : ""}
    ${gaps.length ? `<section>${heading("Not officially specified")}
      <div class="card">${bullets(gaps)}</div>
    </section>` : ""}
    ${original && food.v13 && !food.addedInV13 ? `<details class="weaning-original"><summary>Original NHS notes by stage</summary><div class="card">${original}</div></details>` : ""}
    ${nonNhs.length ? `<p class="muted weaning-nonnhs">Some details come from other UK bodies (First Steps Nutrition Trust or the Food Standards Agency) where the NHS gives none. They are named in the text.</p>` : ""}
    ${sourcesHtml(food.sourceUrls, data.checkedDate)}
  `;
}

function allergenNamesAsLines(names) {
  return names;
}

function humaniseKey(key) {
  const spaced = String(key || "")
    .replace(/([a-z])([A-Z])/g, "$1 $2")
    .replace(/([A-Z]+)([A-Z][a-z])/g, "$1 $2")
    .replace(/_/g, " ")
    .trim();
  if (!spaced) return "";
  return spaced.charAt(0).toUpperCase() + spaced.slice(1);
}

export function avoidHtml(data) {
  const items = data.foodsToAvoid || [];
  const cards = items.map((item) => `
    <div class="card">
      <h2>${escapeHtml(item.name)}</h2>
      ${item.until ? `<p class="muted">${escapeHtml(item.until)}</p>` : ""}
      ${item.reason ? para(item.reason) : ""}
      ${sourcesHtml(item.sourceUrls, data.checkedDate, "Source")}
    </div>`).join("");
  return `
    <header class="topbar"><div>
      <p class="back-link"><a href="#/weaning">Baby &amp; weaning</a></p>
      <h1>Foods to avoid</h1>
      <div class="sub">${items.length} items from NHS guidance</div>
    </div></header>
    ${disclaimerHtml(data, "top")}
    ${cards}
  `;
}

export function allergensHtml(data) {
  const a = data.allergens || {};
  const list = (a.list || []).map((item) => `
    <div class="card">
      <h2>${escapeHtml(item.name)}</h2>
      ${item.howToServe ? `<h3>How to serve</h3>${para(item.howToServe)}` : ""}
      ${item.notes ? para(item.notes) : ""}
    </div>`).join("");
  return `
    <header class="topbar"><div>
      <p class="back-link"><a href="#/weaning">Baby &amp; weaning</a></p>
      <h1>Allergens</h1>
    </div></header>
    ${disclaimerHtml(data, "top")}
    <div class="card">
      ${a.when ? `<h3>When</h3>${para(a.when)}` : ""}
      ${a.how ? `<h3>How</h3>${para(a.how)}` : ""}
      ${a.keepOffering ? para(a.keepOffering) : ""}
      ${a.higherRisk ? `<h3>If your baby is at higher risk</h3>${para(a.higherRisk)}` : ""}
      ${a.pregnancyAndBreastfeeding ? `<h3>Pregnancy and breastfeeding</h3>${para(a.pregnancyAndBreastfeeding)}` : ""}
      ${a.timingOfSymptoms ? `<h3>Timing of symptoms</h3>${para(a.timingOfSymptoms)}` : ""}
      ${a.signs?.length ? `<h3>Signs of an allergic reaction</h3>${bullets(a.signs)}` : ""}
    </div>
    ${a.emergency ? `<div class="risk-box" role="note"><h2>Emergency</h2>${para(a.emergency)}</div>` : ""}
    ${a.doNotCutOutFoods ? `<div class="card">${para(a.doNotCutOutFoods)}</div>` : ""}
    ${heading("Foods that can trigger a reaction")}
    ${list}
    ${a.nhsDoesNotSpecify?.length ? `<section>${heading("The NHS does not specify")}<div class="card">${bullets(a.nhsDoesNotSpecify)}</div></section>` : ""}
    ${sourcesHtml(a.sourceUrls, data.checkedDate)}
  `;
}

function firstAidHtml(block, title) {
  if (!block) return "";
  const skip = new Set(["source"]);
  const parts = [];
  if (block.summary) parts.push(para(block.summary));
  for (const [key, value] of Object.entries(block)) {
    if (skip.has(key) || key === "summary" || !value) continue;
    if (typeof value === "string") {
      parts.push(`<h3>${escapeHtml(humaniseKey(key))}</h3>${para(value)}`);
    }
  }
  const source = block.source
    ? `<p class="source"><a href="${escapeHtml(block.source)}" target="_blank" rel="noopener">${escapeHtml(prettyUrl(block.source))}</a></p>`
    : "";
  return `<section>${heading(title)}<div class="card">${parts.join("")}${source}</div></section>`;
}

export function chokingHtml(data) {
  const c = data.chokingAndGagging || {};
  return `
    <header class="topbar"><div>
      <p class="back-link"><a href="#/weaning">Baby &amp; weaning</a></p>
      <h1>Choking &amp; gagging</h1>
    </div></header>
    ${disclaimerHtml(data, "top")}
    ${c.basics ? `<div class="card">${para(c.basics)}</div>` : ""}
    <section>
      ${heading("Gagging")}
      <div class="card">
        ${c.gagging?.whatItIs ? para(c.gagging.whatItIs) : ""}
        ${c.gagging?.howItLooksAndSounds ? `<h3>How it looks and sounds</h3>${para(c.gagging.howItLooksAndSounds)}` : ""}
      </div>
    </section>
    <section>
      ${heading("Choking")}
      <div class="risk-box" role="note">
        <h2>Choking is quiet</h2>
        ${c.choking?.howItLooks ? para(c.choking.howItLooks) : ""}
        ${c.choking?.briefWhatToDoFromStartForLife ? para(c.choking.briefWhatToDoFromStartForLife) : ""}
      </div>
    </section>
    ${c.prevention?.length ? `<section>${heading("Prevention")}<div class="card">${bullets(c.prevention)}</div></section>` : ""}
    ${firstAidHtml(c.firstAidBabiesUnder1, "First aid — babies under 1 year")}
    ${firstAidHtml(c.firstAidChildrenOver1, "First aid — children over 1 year")}
    ${sourcesHtml(c.sourceUrls, data.checkedDate)}
  `;
}

export function weaningViewHtml(data, route) {
  const page = route?.id || "";
  const extra = route?.extra || "";
  const params = route?.params || new URLSearchParams();
  const stage = params.get("stage") || "";
  const q = params.get("q") || "";
  const group = params.get("group") || "";
  const from = params.get("from") || "";
  if (!data) {
    return `<header class="topbar"><h1>Baby &amp; weaning</h1></header>
      <p class="empty">The weaning guide could not be loaded.</p>`;
  }
  let html;
  if (page === "foods") html = foodsHtml(data, { q, stage, group });
  else if (page === "food") html = foodDetailHtml(data, extra, stage, from);
  else if (page === "avoid") html = avoidHtml(data);
  else if (page === "allergens") html = allergensHtml(data);
  else if (page === "choking") html = chokingHtml(data);
  else html = overviewHtml(data, stage);
  return withSubnav(page === "foods" || page === "food" ? "foods" : "guide", html);
}

export const WEANING_VIEWS = ["overview", "foods", "food", "avoid", "allergens", "choking"];

export function htmlForWeaningView(data, view, opts = {}) {
  switch (view) {
    case "foods": return withSubnav("foods", foodsHtml(data, opts));
    case "food": return withSubnav("foods", foodDetailHtml(data, opts.foodId || "grapes", opts.stage, opts.from));
    case "avoid": return withSubnav("guide", avoidHtml(data));
    case "allergens": return withSubnav("guide", allergensHtml(data));
    case "choking": return withSubnav("guide", chokingHtml(data));
    default: return withSubnav("guide", overviewHtml(data, opts.stage));
  }
}
