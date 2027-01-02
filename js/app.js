import * as storage from "./storage.js";
import { parseJsonLdFromHtml, parsePastedText, parsePastedRecipes, parseIngredientLine, parseOcrText, extractRecipeUrl, extractPressureRelease, DEFAULT_AISLES, guessAisle } from "./parse-recipe.js";
import { addAisle, aisleSelectOptions, displayAisleName, isOtherAisle, moveAisle, normaliseAisleList, removeAisle, renameAisle, OTHER_AISLE } from "./aisles.js";
import { loadWeaning, weaningViewHtml, weaningSubnavHtml, disclaimerHtml, disclaimerText, foodResultsHtml } from "./weaning.js";
import { scaleIngredients, mergeListItems, groupByAisle, listIngredientsFromRecipe } from "./list-logic.js";
import { aliasKey, prepareListIngredients, sentenceCase } from "./shop-name.js";
import { normaliseUnit, formatQuantity, convertQuantity, convertMethodText, tempsToCelsius, METRIC, IMPERIAL, UNIT_CHOICES, unitToChoice, choiceToUnit } from "./units.js";
import { buildDocx, offerDocxFile, renderPrintHtml, recipeFilename } from "./export-docx.js";
import { fetchRecipeFromUrl, isSyncConfigured, syncNow, importHelperUrl } from "./sync.js";
import { ocrImage, ocrImageWords, scannerStatus, scannerIsCached, SCANNER_OFFLINE_MESSAGE } from "./ocr.js";
import { layoutText } from "./layout.js";
import * as swipe from "./swipe.js";
import * as similar from "./similar.js";
import { inflatePartial, parsePartialBundle, parsePicksText, titleKey } from "./link-recover.js";
import { parseHelloFreshCard, draftFromHelloFresh, ingredientsForPeople, HF_TAG } from "./hellofresh.js";
import { preprocessForOcr, makeThumbnail } from "./image-prep.js";
import * as groups from "./recipe-groups.js";
import * as planReply from "./plan-reply.js";
import * as addSection from "./add-section.js";
import * as planWeek from "./plan-week.js";
import * as librarySync from "./library-sync.js";
import * as freezer from "./freezer.js";
import * as planSearch from "./plan-search.js";
import * as savedItems from "./saved-items.js";
import * as cookTimers from "./cook-timers.js";
import * as calories from "./calories.js";
import * as mealPhotos from "./meal-photos.js";
import * as planner from "./planner.js";
import { isWashing, withoutWashing, WASHING_SUBTYPES, washingSubtype, washingLabel, washingYield, washingQuantity, washingMatches, washingShopName } from "./washing-up.js";

const DEFAULT_TAG_NAMES = storage.DEFAULT_TAGS;
const DAYS = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];
const SHOPS = [
  { id: "tesco", label: "Tesco" },
  { id: "morrisons", label: "Morrisons" },
  { id: "lidl", label: "Lidl" },
];

const state = {
  // v42: meal photos. Object URLs are revoked on every re-render.
  mealPhotos: {},
  mealThumbs: null,
  mealViewer: null,
  mealMenuOpen: null,
  mealBusy: "",
  cookPhotoPrompt: null,
  // v41: calorie estimates and calorie targets. Session trims live in memory only.
  kcalTable: null,
  kcalLoading: false,
  kcalOpen: {},
  kcalTarget: {},
  kcalResult: {},
  kcalTrim: {},
  // v43: tap-to-fix calorie mappings, remembered globally by ingredient name (meta key kcal_fixes).
  kcalFixes: {},
  kcalFix: null,
  // v29: location dropdown — day whose inline "+ Add location…" box is open, its draft, and the Edit list panel.
  // v30: open recipe picker on Plan — { day, mode: "add" | "swap", index }.
  planPick: null,
  planLocAdd: null,
  planLocEdit: false,
  ready: false,
  scanStatus: "",
  view: "list",
  params: new URLSearchParams(),
  id: null,
  settings: null,
  recipes: [],
  list: null,
  pantry: [],
  flash: "",
  draft: null,
  servings: null,
  toast: null,
  selectMode: false,
  selectedIds: new Set(),
  includeNotesInExport: true,
  editingCommentId: null,
  batchDrafts: null,
  batchAsOnTheGo: false,
  hf: { photos: [], busy: false, status: "", fraction: 0, error: "", scanner: null },
};

// The OCR call can be swapped in tests, so the flow can be checked without downloading the scanner.
let ocrFn = ocrImageWords;

function routeFromHash() {
  const raw = (location.hash || "#/list").replace(/^#/, "");
  const [pathPart, query] = raw.split("?");
  const parts = pathPart.split("/").filter(Boolean);
  const view = parts[0] || "list";
  return { view, id: parts[1] || null, extra: parts[2] || null, parts, params: new URLSearchParams(query || location.search) };
}

function go(hash) {
  location.hash = hash.startsWith("#") ? hash : "#" + hash;
}

function isBabyContext() {
  const route = currentRoute();
  if (route.view === "weaning") return true;
  if (route.params.get("kind") === "baby") return true;
  const rec = (route.id && state.recipes.find((r) => r.id === route.id)) || state.draft;
  return storage.normaliseRecipeKind(rec || {}).kind === "baby";
}

function navKey(view) {
  if (["list", "shop-names"].includes(view)) return "list";
  if (["stock", "freezer", "pantry"].includes(view)) return "stock";
  // v36: Weaning moved off the bottom bar; it is reached from More.
  if (view === "weaning" || ((view === "recipe" || view === "edit") && isBabyContext())) return "more";
  if (["picks", "choose", "favourites"].includes(view)) return "choose";
  if (["recipes", "recipe", "add", "import", "edit", "hellofresh"].includes(view)) return "recipes";
  if (view === "plan") return "plan";
  return "more";
}

async function loadSuggestionBatches() {
  const batches = [];
  try {
    const data = await storage.loadSuggestionsData();
    const recipes = Array.isArray(data?.recipes) ? data.recipes : [];
    if (recipes.length) batches.push({ batchId: String(data.batchId || SUGGESTION_BUILT_IN), label: String(data.label || "Suggestions"), recipes });
  } catch (err) {
    console.warn("Suggestions were not loaded.", err);
  }
  try {
    for (const b of await storage.getSuggestionBatches()) if (b && Array.isArray(b.recipes)) batches.push(b);
  } catch { /* ignore */ }
  state.suggestionBatches = batches.map((b) => ({ ...b, recipes: b.recipes.filter((r) => !isWashing(r) && !(r && isWashing(r.recipe))) }));
  try { state.suggestionDecisions = await storage.getSuggestionDecisions(); } catch { state.suggestionDecisions = {}; }
}

/** Save a suggestion (or imported draft) into the bank, reusing a same-title recipe. Returns its id. */
async function addSuggestionToBank(r) {
  const key = (t) => String(t || "").trim().toLowerCase();
  const existing = (await storage.listRecipes()).find((x) => key(x.title) === key(r.title));
  if (existing) return existing.id;
  const saved = await storage.saveRecipe(suggestionAsBankRecipe(r));
  return saved.id;
}

async function decideSuggestion(batchId, key, decision, recipeId = "") {
  await storage.setSuggestionDecision(batchId, key, decision, recipeId);
  state.suggestionDecisions = await storage.getSuggestionDecisions();
}

async function handleSuggestionAction(action, btn) {
  const batchId = btn.dataset.batch;
  const key = btn.dataset.key;
  const s = findSuggestion(batchId, key);
  if (!s) return;
  const onDetail = currentRoute().id === "suggestion";
  if (action === "suggestion-skip") {
    await decideSuggestion(batchId, key, "skipped");
    state.flash = `Skipped ${s.recipe.title}.`;
  } else {
    const id = await addSuggestionToBank(s.recipe);
    await refresh();
    if (action === "suggestion-to-choose") {
      await storage.addToChooseShortlist([id]);
      state.chooseList = await storage.getChooseShortlist();
    }
    await decideSuggestion(batchId, key, action === "suggestion-to-choose" ? "added-choose" : "added", id);
    state.flash = action === "suggestion-to-choose" ? `${s.recipe.title} added to your recipes and the Choose list.` : `${s.recipe.title} added to your recipes.`;
  }
  if (onDetail) go("/choose");
  else render();
}

async function handleCompareAction(action, btn) {
  const kind = btn.dataset.kind;
  let recipe;
  let back = "/choose";
  let sug = null;
  if (kind === "import") {
    const i = Number(btn.dataset.i);
    recipe = (state.batchDrafts || [])[i];
    back = "/import/batch";
    if (!recipe) return;
    if (action === "compare-skip") {
      state.batchDrafts[i] = { ...recipe, decision: "skip", include: false };
    } else if (action === "compare-keep-both") {
      state.batchDrafts[i] = { ...recipe, decision: "keep", include: true, keepBoth: true };
    } else if (action === "compare-replace") {
      const dup = similar.findSimilar(recipe, state.recipes);
      state.batchDrafts[i] = { ...recipe, decision: "keep", include: true, replaceId: dup.match ? dup.match.id : "" };
    }
    go(back);
    return;
  }
  sug = findSuggestion(btn.dataset.batch, btn.dataset.key);
  if (!sug) return;
  recipe = sug.recipe;
  if (action === "compare-skip") {
    await decideSuggestion(sug.batch.batchId, sug.key, "skipped");
    state.flash = `Skipped ${recipe.title}.`;
  } else if (action === "compare-keep-both") {
    const saved = await storage.saveRecipe(suggestionAsBankRecipe(recipe));
    await decideSuggestion(sug.batch.batchId, sug.key, "kept-both", saved.id);
    await refresh();
    state.flash = `${recipe.title} added. Both recipes are kept.`;
  } else if (action === "compare-replace") {
    const dup = similar.findSimilar(recipe, state.recipes);
    if (dup.match) {
      await storage.replaceRecipeKeepingId(dup.match.id, suggestionAsBankRecipe(recipe));
      await decideSuggestion(sug.batch.batchId, sug.key, "replaced", dup.match.id);
      await refresh();
      state.flash = `${dup.match.title} replaced with ${recipe.title}.`;
    }
  }
  go(back);
}

async function boot() {
  await storage.openDb();
  await storage.migrateRecipeKinds();
  try {
    await storage.migrateGroupTags(); // v24: additive, only adds group tags to recipes without them
  } catch (err) {
    console.warn("Recipe group tags were not updated.", err);
  }
  await storage.ensureDefaultTags();
  try {
    const seedData = await storage.loadWeaningRecipesData();
    await storage.seedWeaningRecipes(seedData);
  } catch (err) {
    console.warn("Weaning recipes were not seeded.", err);
  }
  try {
    const vanData = await storage.loadVanLunchesData();
    await storage.seedVanLunches(vanData);
  } catch (err) {
    console.warn("Van lunches were not seeded.", err);
  }
  try {
    await storage.seedWashingRecipes();
  } catch (err) {
    console.warn("Washing Up recipes were not added.", err);
  }
  try {
    const tenData = await storage.loadTenEasyData();
    await storage.seedChooseShortlist(tenData);
  } catch (err) {
    console.warn("The Choose list was not seeded.", err);
  }
  await loadSuggestionBatches();
  try { await storage.migrateWeeklyTemplateToRegulars(); } catch (err) { console.warn("Weekly list migration skipped.", err); }
  state.settings = await storage.getSettings();
  if (currentRoute().view === "list" && currentRoute().id === "saved") await loadSavedItems();
  if (["stock", "freezer", "list"].includes(currentRoute().view)) await loadFreezer();
  try { state.chooseList = await storage.getChooseShortlist(); } catch { state.chooseList = { seeded: false, ids: [] }; }
  await rememberRecipesSegment();
  await refresh();
  const pending = await storage.getPendingShare();
  const r = routeFromHash();
  if (pending && (r.params.get("shared") === "1" || !r.view || r.view === "list")) {
    go("/import?shared=1");
  }
  // v22: a picks message (or any app link) shared into the app opens that link.
  if (pending && !pending.hasImage && (r.params.get("shared") === "1" || !r.view || r.view === "list")) {
    const sharedText = `${pending.text || ""}\n${pending.url || ""}`;
    const sharedLink = appLinkInText(sharedText);
    if (sharedLink) {
      state.sharedLinkText = sharedText;
      await storage.clearPendingShare();
      history.replaceState(null, "", location.pathname + sharedLink);
    }
  }
  state.ready = true;
  // v28: a fresh load of Plan always starts on this week.
  resetPlanToCurrentWeekOnLoad();
  setupForegroundChecks();
  const openedBundle = await openBundleFromUrl();
  if (!openedBundle) render();
  void ensureWeaning();
  if (isSyncConfigured()) {
    const result = await syncNow(storage);
    if (result.ok) { await refresh(); render(); }
  }
}

async function refresh() {
  state.settings = await storage.getSettings();
  state.recipes = await storage.listRecipes();
  state.list = await storage.getActiveList();
  state._shopAliases = await storage.getShopAliases();
  state.pantry = await storage.listPantry();
  try { state.weeklyPicks = await storage.listWeeklyPicks(); } catch { state.weeklyPicks = state.weeklyPicks || []; }
  try { state.swipeResults = await storage.listSwipeResults(); } catch { state.swipeResults = state.swipeResults || []; }
  try { state.chooseList = await storage.getChooseShortlist(); } catch { state.chooseList = state.chooseList || { seeded: false, ids: [] }; }
  // v23: ticks for recipes Mariska picked recently.
  try {
    state.recentPicksAll = await storage.getRecentPicks();
    state.recentPicks = storage.activeRecentPicks(state.recentPicksAll);
    state.sentBatches = await storage.listSentBatches();
  } catch { state.recentPicks = state.recentPicks || {}; }
  // v26: replies to shared weekly plans.
  try { state.planReplies = await storage.getPlanReplies(); } catch { state.planReplies = state.planReplies || {}; }
  // v43: saved calorie fixes.
  try { state.kcalFixes = calories.cleanFixes(await storage.getMeta("kcal_fixes", {})); } catch { state.kcalFixes = state.kcalFixes || {}; }
  try { state.plannerSettings = planner.normalisePlannerSettings(await storage.getPlannerSettings()); } catch { state.plannerSettings = state.plannerSettings || planner.normalisePlannerSettings(null); }
}

let swipeLeaveAllowed = false;
let lastHash = location.hash;
window.addEventListener("hashchange", async () => {
  // v16: leaving the swipe summary before sending asks once, gently.
  if (!swipeLeaveAllowed && swipeUnsent() && routeFromHash().view !== "swipe" && !state.swipe.leaveWarned) {
    state.swipe.leaveWarned = true;
    state.swipe.leaveNote = true;
    history.replaceState(null, "", lastHash || "#/swipe");
    render();
    return;
  }
  swipeLeaveAllowed = false;
  const prevRoute = (() => { try { const raw = (lastHash || "").replace(/^#/, "").split("?")[0].split("/").filter(Boolean); return { view: raw[0], id: raw[1] }; } catch { return {}; } })();
  const prevHash = lastHash;
  lastHash = location.hash;
  const nextRoute = routeFromHash();
  // v42: each visit to cook mode is a new session for the meal-photo offer.
  {
    const wasCook = /#\/recipe\/[^/?]+\/cook/.test(prevHash || "");
    const isCook = nextRoute.view === "recipe" && nextRoute.extra === "cook";
    if (isCook && !wasCook) cook.photoOffered = false;
    if (!isCook && wasCook) state.cookPhotoPrompt = null;
  }
  if (!(prevRoute.view === "recipe" && nextRoute.view === "recipe" && prevRoute.id === nextRoute.id)) state.servings = null;
  state.freezePanel = null;
  state.mealViewer = null;
  state.mealMenuOpen = null;
  state.flash = "";
  state.recipeShareFallback = "";
  state.syncShareFallback = "";
  if (routeFromHash().view !== "recipes" && !/bundlez?=/.test(location.hash) && routeFromHash().view !== "import") state.recentNotice = null;
  state.editingCommentId = null;
  if (await openBundleFromUrl()) return;
  await rememberRecipesSegment();
  state.listMenuOpen = false;
  state.planSettingsOpen = false;
  state.editingListItem = null;
  if (toastTimer) { clearTimeout(toastTimer); toastTimer = null; }
  state.toast = null;
  // v33: hash changes don't reload state, so load Saved items when its screen opens.
  if (currentRoute().view === "list" && currentRoute().id === "saved") await loadSavedItems();
  if (["stock", "freezer", "list"].includes(currentRoute().view)) await loadFreezer();
  render();
});

async function rememberRecipesSegment() {
  const route = currentRoute();
  if (route.view !== "recipes") return;
  const kind = route.params.get("kind");
  if (kind !== "meal" && kind !== "onthego" && kind !== "hellofresh" && kind !== "base" && kind !== "washing") return;
  if (state.settings?.recipes_segment === kind) return;
  state.settings = await storage.saveSettings({ recipes_segment: kind });
}
window.addEventListener("online", () => render());
window.addEventListener("offline", () => render());

function currentRoute() {
  return routeFromHash();
}

function escapeHtml(s) {
  return String(s ?? "").replace(/[&<>"']/g, (c) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
  })[c]);
}

function formatDateUK(iso) {
  if (!iso) return "";
  const d = new Date(iso + (iso.length === 10 ? "T00:00:00" : ""));
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short", year: "numeric" });
}

function mondayIso(date = new Date()) {
  // v28: local calendar date, so BST evenings and early mornings stay in the right week.
  return planWeek.mondayLocal(date);
}

function addDays(iso, n) {
  return planWeek.addDaysIso(iso, n);
}

async function aisleOrder() {
  const shop = state.settings?.preferred_shop || "tesco";
  return storage.getAislesForShop(shop);
}

function currentAisles() {
  return normaliseAisleList(state._aisles || DEFAULT_AISLES);
}

function aisleSelectHtml(selected) {
  return aisleSelectOptions(currentAisles(), selected).map((opt) =>
    `<option value="${escapeHtml(opt.value)}" ${opt.selected ? "selected" : ""}>${escapeHtml(opt.label)}</option>`
  ).join("");
}

async function persistAisles(list) {
  const shop = state.settings?.preferred_shop || "tesco";
  const saved = await storage.saveAislesForShop(shop, list);
  state._aisles = saved;
  state.settings = await storage.getSettings();
  return saved;
}

async function ensureWeaning() {
  if (state.weaning || state.weaningError) {
    if (state.weaning && currentRoute().view === "weaning" && !document.querySelector(".weaning-disclaimer") && !document.querySelector(".empty")) {
      render();
    }
    return;
  }
  if (state.weaningLoading) return;
  state.weaningLoading = true;
  try {
    state.weaning = await loadWeaning();
    state.weaningError = "";
  } catch (err) {
    state.weaningError = "I could not load the weaning guide.";
  } finally {
    state.weaningLoading = false;
  }
  if (currentRoute().view === "weaning") render();
}

function weaningView(route) {
  if ((route.id || "") === "recipes") return weaningRecipesView();
  if (state.weaningError && !state.weaning) {
    return `<header class="topbar"><h1>Baby &amp; weaning</h1></header>
      ${weaningSubnavHtml("guide")}
      <p class="empty">${escapeHtml(state.weaningError)}</p>`;
  }
  if (!state.weaning) {
    void ensureWeaning();
    return `<header class="topbar"><h1>Baby &amp; weaning</h1></header>
      ${weaningSubnavHtml("guide")}
      <p class="empty">Loading the weaning guide…</p>`;
  }
  return weaningViewHtml(state.weaning, route);
}

function weaningRecipesHref(patch = {}) {
  const usp = new URLSearchParams(currentRoute().params);
  for (const [k, v] of Object.entries(patch)) {
    if (v == null || v === "") usp.delete(k);
    else usp.set(k, String(v));
  }
  const q = usp.toString();
  return "/weaning/recipes" + (q ? "?" + q : "");
}

function weaningRecipesView() {
  void ensureWeaning();
  const q = (state.params.get("q") || "").toLowerCase();
  const stage = state.params.get("stage") || "";
  let list = state.recipes.filter((r) => storage.normaliseRecipeKind(r).kind === "baby");
  if (stage) list = list.filter((r) => (r.stageId || "") === stage);
  if (q) list = list.filter((r) => (r.title + " " + (r.ageLabel || "") + " " + (r.tags || []).join(" ")).toLowerCase().includes(q));
  const stageChips = `<div class="chips weaning-stages" role="group" aria-label="Weaning stage">
    <a class="chip${stage ? "" : " active"}" href="#${weaningRecipesHref({ stage: "" })}">All stages</a>
    ${storage.BABY_STAGES.map((s) => {
      const on = stage === s.id;
      return `<a class="chip${on ? " active" : ""}" href="#${weaningRecipesHref({ stage: on ? "" : s.id })}">${escapeHtml(s.label)}</a>`;
    }).join("")}
  </div>`;
  const cards = list.length
    ? list.map((r) => `
        <a class="card recipe-card" href="#/recipe/${r.id}" style="display:block;text-decoration:none;color:inherit">
          <h2>${escapeHtml(r.title)}</h2>
          <div class="muted">${escapeHtml(recipeCardMeta(r))}</div>
          ${r.source_url ? `<div class="muted">NHS Best Start in Life</div>` : ""}
        </a>`).join("")
    : `<p class="empty">No weaning recipes in this stage yet. Add your own, or reset to the NHS starters if you removed them.</p>`;
  const disclaimer = state.weaning
    ? disclaimerHtml(state.weaning, "top")
    : `<p class="weaning-disclaimer">General guidance from the NHS, not medical advice. Ask your health visitor or GP about your baby, especially with allergies or medical conditions.</p>`;
  return `
    <header class="topbar">
      <div>
        <h1>Weaning recipes</h1>
        <div class="sub">${list.length} recipe${list.length === 1 ? "" : "s"} from NHS Start for Life, plus any you add</div>
      </div>
      <div class="toolbar" style="margin:0">
        <button type="button" class="btn btn-primary" data-action="add-in-section" class="btn btn-primary btn-small">Add</button>
      </div>
    </header>
    ${weaningSubnavHtml("recipes")}
    ${flashHtml()}
    ${disclaimer}
    ${stageChips}
    <input type="search" id="weaning-recipe-search" value="${escapeHtml(state.params.get("q") || "")}" placeholder="Search weaning recipes" aria-label="Search weaning recipes">
    ${cards}
  `;
}

function unitsSystem() {
  return state.settings?.units === IMPERIAL ? IMPERIAL : METRIC;
}

function unitsLabel() {
  return unitsSystem() === IMPERIAL ? "Imperial" : "Metric";
}

function unitsToggleHtml() {
  const system = unitsSystem();
  const btn = (value, label) => {
    const on = system === value;
    return `<button type="button" class="unit-seg${on ? " is-on" : ""}" data-action="set-units" data-units="${value}" aria-pressed="${on}">${label}</button>`;
  };
  return `<div class="unit-toggle" role="group" aria-label="Convert units">
      ${btn(METRIC, "Metric")}
      ${btn(IMPERIAL, "Imperial")}
    </div>`;
}

function convertIng(ing) {
  const system = state.settings?.units || METRIC;
  const converted = convertQuantity(ing.quantity, ing.unit, system, ing.name);
  return { ...ing, ...converted, display: formatQuantity(converted.quantity, converted.unit, { approx: converted.approx }) };
}

function render() {
  const route = currentRoute();
  state.view = route.view;
  state.id = route.id;
  state.params = route.params;
  const root = document.getElementById("app");
  if (!root) return;
  document.querySelectorAll(".tabbar [data-nav]").forEach((el) => {
    const on = el.getAttribute("data-nav") === navKey(route.view);
    if (on) el.setAttribute("aria-current", "page");
    else el.removeAttribute("aria-current");
    if (el.getAttribute("data-nav") === "plan") {
      const dot = planRepliesUnreviewed().length > 0;
      el.classList.toggle("has-dot", dot);
      if (dot) el.setAttribute("aria-label", "Plan, reply to review");
      else el.removeAttribute("aria-label");
    }
  });
  // v42: revoke the previous render's photo URLs before this render creates new ones.
  revokeMealUrls();
  const html = viewHtml(route);
  root.innerHTML = updateBannerHtml() + html + toastHtml() + mealViewerHtml() + cookPhotoPromptHtml();
  bind(root, route);
  if (route.view === "recipes") addMealThumbsToCards(root);
  document.body.classList.toggle("meal-viewer-open", Boolean(state.mealViewer || state.cookPhotoPrompt));
  document.body.classList.toggle("swipe-mode", route.view === "swipe" || route.view === "s");
  // v40: cook mode hides the bottom tab bar and keeps the screen awake.
  const cooking = route.view === "recipe" && route.extra === "cook";
  document.body.classList.toggle("cook-mode-on", cooking);
  document.body.classList.toggle("cook-has-timers", cooking && cook.timers.some((t) => t.recipeId === route.id));
  if (cooking) { void cookAcquireWakeLock(); cookStartTicker(); }
  else { cookReleaseWakeLock(); cookStopTickerIfIdle(); }
  document.title = route.view === "swipe" || route.view === "s" ? swipe.SWIPE_TITLE : "Recipes";
  focusFoodSearch();
}

function viewHtml(route) {
  switch (route.view) {
    case "recipes": return route.id === "sync" ? librarySyncView() : recipesView();
    case "recipe": return route.extra === "cook" ? cookModeView(route.id) : recipeView(route.id);
    case "edit": return editView(route.id);
    case "add": return addView();
    case "import": return importView();
    case "swipe":
    case "s": return swipe.swipeViewHtml(state.swipe, { canShare: canShareText() });
    case "hellofresh": return hellofreshScanView();
    case "plan": return route.id === "shared" ? sharedPlanView() : route.id === "setup" ? planSetupView() : planView(route.params);
    case "picks": return picksHistoryView();
    case "favourites": return favouritesView();
    case "choose": return route.id === "add" ? chooseAddView() : route.id === "compare" ? compareView() : route.id === "suggestion" ? suggestionView(route.extra) : chooseView();
    case "stock": return stockView(route.id === "cupboard" ? "cupboard" : "freezer");
    case "pantry": return stockView("cupboard");
    case "freezer": return stockView("freezer");
    case "shop-names": return shopNamesView();
    case "help": return helpView();
    case "more":
    case "settings": return moreView();
    case "weaning": return weaningView(route);
    case "list":
      return route.id === "saved" ? savedItemsView() : route.id === "aisles" ? editAislesView() : listView();
    default: return listView();
  }
}

function flashHtml() {
  return state.flash ? `<div class="banner"><p>${escapeHtml(state.flash)}</p></div>` : "";
}

let toastTimer = null;

function showUndoToast(message, items, extra = {}) {
  if (toastTimer) {
    clearTimeout(toastTimer);
    toastTimer = null;
  }
  state.toast = { message, items: (items || []).map((item) => ({ ...item })), ...extra };
  toastTimer = setTimeout(() => {
    state.toast = null;
    toastTimer = null;
    if (document.querySelector(".toast")) render();
  }, 5000);
}

function toastHtml() {
  if (!state.toast) return "";
  return `<div class="toast" role="status">
    <p>${escapeHtml(state.toast.message)}</p>
    <button type="button" class="btn btn-quiet toast-undo" data-action="undo-list">Undo</button>
  </div>`;
}

/** v12: streamline recipe ingredients for the shopping list (names, aisles, water/ice). */
async function forShoppingList(items) {
  const aliases = await storage.getShopAliases();
  const skipWater = state.settings?.skip_water_ice !== false;
  return prepareListIngredients(items, { aliases, skipWater });
}

function skippedNote(skipped) {
  if (!skipped.length) return "";
  const names = [...new Set(skipped.map((i) => String(i.name || "").toLowerCase()))].join(", ");
  return ` Left off ${names} (change in ⋯ on List).`;
}


/* ---- v33/v39: Saved items & Regulars picker ----------------------------- */

function savedPickState() {
  if (!state.savedPick) state.savedPick = { query: "", tab: "all", selected: new Set(), note: "" };
  return state.savedPick;
}

function savedRowsHtml(items, query, selected, tab = "all") {
  const regularsOnly = tab === "regulars";
  const shown = savedItems.filterSaved(items, query, { regularsOnly });
  if (!items.length) return `<p class="empty">No saved items yet. Save one above, or add something to your shopping list.</p>`;
  if (regularsOnly && !items.some((i) => i.regular)) return `<p class="empty">No regulars starred yet. Tap ☆ on items you buy most weeks, and New shop will offer them in one tap.</p>`;
  if (!shown.length) return `<p class="empty">No saved items match “${escapeHtml(query)}”.</p>`;
  return shown.map((it) => `
      <div class="saved-row${selected.has(it.key) ? " is-selected" : ""}">
        <label class="saved-pick">
          <input type="checkbox" data-saved-key="${escapeHtml(it.key)}" ${selected.has(it.key) ? "checked" : ""}>
          <span class="saved-name">${escapeHtml(it.name)}</span>
        </label>
        <button type="button" class="saved-star${it.regular ? " is-regular" : ""}" data-action="saved-toggle-regular" data-key="${escapeHtml(it.key)}" aria-pressed="${it.regular ? "true" : "false"}" aria-label="${it.regular ? "Remove" : "Star"} ${escapeHtml(it.name)} as a regular">${it.regular ? "★" : "☆"}</button>
        <button type="button" class="item-remove saved-remove" data-action="saved-remove" data-key="${escapeHtml(it.key)}" aria-label="Remove ${escapeHtml(it.name)} from Saved items"><span aria-hidden="true">×</span></button>
      </div>`).join("");
}

function savedAddLabel(n) {
  return n ? `Add selected (${n})` : "Add selected";
}

function savedItemsView() {
  const pick = savedPickState();
  const items = state.savedItems?.items || [];
  const regCount = items.filter((i) => i.regular).length;
  const n = pick.selected.size;
  return `
    <header class="topbar saved-topbar">
      <div>
        <h1>Saved items</h1>
        <div class="sub">${items.length} saved · ${regCount} regular${regCount === 1 ? "" : "s"}</div>
      </div>
      <a class="btn btn-small" href="#/list">Back</a>
    </header>
    ${flashHtml()}
    <div class="chip-scroll saved-tabs" role="group" aria-label="Filter saved items">
      <button type="button" class="chip${pick.tab === "regulars" ? " active" : ""}" data-action="saved-tab" data-tab="regulars" aria-pressed="${pick.tab === "regulars"}">Regulars (${regCount})</button>
      <button type="button" class="chip${pick.tab !== "regulars" ? " active" : ""}" data-action="saved-tab" data-tab="all" aria-pressed="${pick.tab !== "regulars"}">All (${items.length})</button>
    </div>
    <input type="search" id="saved-search" class="saved-search" value="${escapeHtml(pick.query)}" placeholder="Search saved items" aria-label="Search saved items" autocomplete="off">
    <form class="quick-add saved-new" data-form="saved-save">
      <input type="text" name="item" placeholder="Save a new item, e.g. bin bags" aria-label="Save a new item" autocomplete="off">
      <button class="btn" type="submit">Save</button>
    </form>
    ${pick.note ? `<p class="muted saved-note" role="status">${escapeHtml(pick.note)}</p>` : ""}
    <div class="toolbar saved-actions">
      <button type="button" class="btn btn-primary" data-action="saved-add-selected" ${n ? "" : "disabled"}>${savedAddLabel(n)}</button>
      <button type="button" class="link-btn select-all-btn" data-action="saved-select-all" id="saved-select-all">${savedSelectAllLabel()}</button>
    </div>
    <p class="muted saved-count">Tap ☆ to star weekly regulars</p>
    <div class="saved-list" id="saved-list">
      ${savedRowsHtml(items, pick.query, pick.selected, pick.tab)}
    </div>
  `;
}

async function loadSavedItems() {
  try { state.savedItems = await storage.getSavedItems(); } catch { state.savedItems = state.savedItems || savedItems.emptySaved(); }
}

/** v40: keys of the saved items currently shown (after the Regulars/All chip and search). */
function savedVisibleKeys() {
  const pick = savedPickState();
  return savedItems.filterSaved(state.savedItems?.items || [], pick.query, { regularsOnly: pick.tab === "regulars" }).map((i) => i.key);
}

function savedSelectAllLabel() {
  return savedItems.selectAllLabel(savedPickState().selected, savedVisibleKeys());
}

function refreshSavedListDom() {
  const pick = savedPickState();
  const list = document.getElementById("saved-list");
  if (list) list.innerHTML = savedRowsHtml(state.savedItems?.items || [], pick.query, pick.selected, pick.tab);
  const btn = document.querySelector('[data-action="saved-add-selected"]');
  if (btn) {
    btn.textContent = savedAddLabel(pick.selected.size);
    btn.disabled = pick.selected.size === 0;
  }
  const all = document.getElementById("saved-select-all");
  if (all) all.textContent = savedSelectAllLabel();
}

/* ---- v36/v39: Stock (Freezer + Cupboard) ------------------------------- */

async function loadFreezer() {
  try { state.freezer = await storage.getFreezer(); } catch { state.freezer = state.freezer || freezer.emptyFreezer(); }
}

function freezerState() {
  return state.freezer || freezer.emptyFreezer();
}

function freezerBadgeHtml(item) {
  const match = freezer.freezerMatch(item.name, freezerState().items);
  if (!match) return "";
  return `<a class="freezer-badge" href="#/stock">${escapeHtml(freezer.freezerBadgeText(match))}</a>`;
}

function cupboardBadgeHtml(item) {
  const pantry = state.pantry || [];
  if (!pantry.length) return "";
  const hit = pantry.some((p) => p && freezer.namesMatch(item.name, p.name));
  if (!hit) return "";
  return `<a class="cupboard-badge" href="#/stock/cupboard">In cupboard</a>`;
}

function freezerFilter() {
  if (!state.freezerFilter) state.freezerFilter = { query: "", category: "all" };
  return state.freezerFilter;
}

function freezerItemHtml(it, today) {
  const old = freezer.isOld(it.frozen_date, today);
  const id = escapeHtml(it.id);
  return `
      <div class="freezer-item${old ? " is-old" : ""}" data-id="${id}">
        <div class="freezer-item-main">
          <div class="freezer-item-name">${escapeHtml(it.name)}${it.note ? ` <span class="freezer-item-note">· ${escapeHtml(it.note)}</span>` : ""}</div>
          <div class="freezer-item-meta"><span class="freezer-cat">${escapeHtml(freezer.categoryLabel(it.category))}</span> <span>${escapeHtml(freezer.shortUkDate(it.frozen_date, today))} · ${escapeHtml(freezer.ageText(it.frozen_date, today))}</span>${old ? ` <span class="freezer-old-tag">3+ months</span>` : ""}</div>
          ${it.recipe_id && state.recipes.some((r) => r.id === it.recipe_id) ? `<a class="freezer-recipe-link" href="#/recipe/${escapeHtml(it.recipe_id)}">View recipe</a>` : ""}
        </div>
        <div class="freezer-item-side">
          <div class="freezer-count" role="group" aria-label="Count for ${escapeHtml(it.name)}">
            <button type="button" class="freezer-step" data-action="freezer-minus" data-id="${id}" aria-label="Take one ${escapeHtml(it.name)} out">−</button>
            <span class="freezer-count-num">${it.count}</span>
            <button type="button" class="freezer-step" data-action="freezer-plus" data-id="${id}" aria-label="Add one ${escapeHtml(it.name)}">+</button>
          </div>
          <button type="button" class="btn btn-small freezer-takeout" data-action="freezer-takeout" data-id="${id}">Take out</button>
        </div>
      </div>`;
}

function freezerListHtml() {
  const fz = freezerState();
  const f = freezerFilter();
  const today = freezer.localToday();
  const shown = freezer.filterItems(fz.items, f.query, f.category);
  if (!fz.items.length) return `<p class="empty">Nothing in the freezer yet. Add something above.</p>`;
  if (!shown.length) return `<p class="empty">No freezer items match.</p>`;
  return `<div class="freezer-list">${shown.map((it) => freezerItemHtml(it, today)).join("")}</div>`;
}

function freezerTakenDate(iso, today) {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  return freezer.shortUkDate(freezer.localToday(d), today);
}

function freezerHistoryHtml() {
  const fz = freezerState();
  const today = freezer.localToday();
  const open = state.freezerHistoryOpen ? " open" : "";
  const rows = fz.history.length ? fz.history.map((h) => `
        <div class="freezer-history-row">
          <div class="freezer-item-main">
            <div class="freezer-item-name">${escapeHtml(h.name)}${h.note ? ` <span class="freezer-item-note">· ${escapeHtml(h.note)}</span>` : ""}</div>
            <div class="freezer-item-meta">${h.count} taken out · ${escapeHtml(freezerTakenDate(h.taken_out_at, today))}</div>
          </div>
          <div class="freezer-history-btns">
            <button type="button" class="btn btn-small" data-action="freezer-putback" data-id="${escapeHtml(h.id)}">Put back</button>
            <button type="button" class="btn btn-small" data-action="freezer-add-to-list" data-id="${escapeHtml(h.id)}">Add to list</button>
          </div>
        </div>`).join("") : `<p class="empty">Nothing taken out yet.</p>`;
  return `<details class="card freezer-history"${open}>
      <summary>Recently taken out (${fz.history.length})</summary>
      ${rows}
      ${fz.history.length ? `<div class="toolbar"><button type="button" class="btn btn-small" data-action="freezer-clear-history">Clear history</button></div>` : ""}
    </details>`;
}

function freezerBodyHtml() {
  const fz = freezerState();
  const f = freezerFilter();
  const today = freezer.localToday();
  const used = new Set(fz.items.map((i) => i.category));
  const cats = freezer.CATEGORIES.filter((c) => used.has(c.value) || c.value === f.category);
  return `
    <form class="card freezer-form" data-form="freezer-add">
      <h2 class="freezer-form-title">Food in</h2>
      <label for="freezer-name">Item</label>
      <input type="text" id="freezer-name" name="name" maxlength="80" required placeholder="Beef mince, chicken thighs, chilli…" autocomplete="off">
      <div class="freezer-form-row">
        <div class="freezer-form-count">
          <label for="freezer-count">Count</label>
          <input type="number" id="freezer-count" name="count" min="1" max="99" step="1" value="1" inputmode="numeric">
        </div>
        <div class="freezer-form-note">
          <label for="freezer-note">Amount or note</label>
          <input type="text" id="freezer-note" name="note" maxlength="40" placeholder="500 g, 2 portions…" autocomplete="off">
        </div>
      </div>
      <div class="freezer-form-row">
        <div>
          <label for="freezer-category">Category</label>
          <select id="freezer-category" name="category">
            ${freezer.CATEGORIES.map((c) => `<option value="${c.value}" ${c.value === "other" ? "selected" : ""}>${escapeHtml(c.label)}</option>`).join("")}
          </select>
        </div>
        <div>
          <label for="freezer-date">Date frozen</label>
          <input type="date" id="freezer-date" name="frozen" value="${today}">
        </div>
      </div>
      <button type="submit" class="btn btn-primary btn-big freezer-add-btn">Add to freezer</button>
    </form>
    <h2 class="freezer-section-title">What's in there</h2>
    <input type="search" id="freezer-search" class="freezer-search" value="${escapeHtml(f.query)}" placeholder="Search the freezer" aria-label="Search the freezer" autocomplete="off">
    <div class="chip-scroll freezer-cats" role="group" aria-label="Filter by category">
      <button type="button" class="chip${f.category === "all" ? " active" : ""}" data-action="freezer-cat" data-cat="all">All</button>
      ${cats.map((c) => `<button type="button" class="chip${f.category === c.value ? " active" : ""}" data-action="freezer-cat" data-cat="${c.value}">${escapeHtml(c.label)}</button>`).join("")}
    </div>
    <div id="freezer-list">${freezerListHtml()}</div>
    ${freezerHistoryHtml()}
  `;
}

function cupboardBodyHtml() {
  const rows = (state.pantry || []).map((p) => `
    <div class="item cupboard-item">
      <div class="item-main">
        <div class="item-line"><span class="item-name-static">${escapeHtml(p.name)}</span>${p.quantity != null || p.unit ? ` <span class="item-qty">${escapeHtml(formatQuantity(p.quantity, p.unit))}</span>` : ""}</div>
      </div>
      <button type="button" class="btn btn-small btn-quiet" data-action="delete-pantry" data-id="${p.id}">Remove</button>
    </div>`).join("") || `<p class="empty">Nothing in the cupboard yet. Add staples you usually have, and they will start unticked when you add a recipe to your list.</p>`;
  return `
    <p class="hint">Staples you keep in the cupboard. They start unticked when you add a recipe to your list, and show an “In cupboard” badge on the list.</p>
    <form class="quick-add" data-form="add-pantry">
      <input type="text" name="name" placeholder="Flour, onions, stock cubes…" aria-label="Cupboard item" required autocomplete="off">
      <button class="btn btn-primary" type="submit">Add</button>
    </form>
    ${rows}
  `;
}

function stockView(tab = "freezer") {
  const fzCount = freezerState().items.length;
  const cupCount = (state.pantry || []).length;
  return `
    <header class="topbar">
      <div>
        <h1>Stock</h1>
        <div class="sub">${fzCount} in freezer · ${cupCount} in cupboard</div>
      </div>
    </header>
    ${flashHtml()}
    <div class="seg-bar stock-seg" role="tablist" aria-label="Stock section">
      <a class="seg-btn${tab === "freezer" ? " active" : ""}" href="#/stock" role="tab" aria-selected="${tab === "freezer"}">Freezer (${fzCount})</a>
      <a class="seg-btn${tab === "cupboard" ? " active" : ""}" href="#/stock/cupboard" role="tab" aria-selected="${tab === "cupboard"}">Cupboard (${cupCount})</a>
    </div>
    ${tab === "cupboard" ? cupboardBodyHtml() : freezerBodyHtml()}
  `;
}

/* ---- v39: First-visit tips, List menu, Regulars prompt, Edit aisles ---- */

function firstVisitTipHtml(key, text) {
  if (state.settings?.[`tip_${key}_seen`]) return "";
  return `<div class="tip-bar" role="status">
      <span class="tip-text">${escapeHtml(text)}</span>
      <button type="button" class="link-btn tip-dismiss" data-action="dismiss-tip" data-tip="${escapeHtml(key)}">Got it</button>
    </div>`;
}

function currentShopLabel() {
  const shop = state.settings?.preferred_shop || "tesco";
  return (SHOPS.find((s) => s.id === shop) || {}).label || shop;
}

function listMenuHtml(hasItems) {
  if (!state.listMenuOpen) return "";
  const shop = state.settings?.preferred_shop || "tesco";
  return `
    <section class="card list-menu-panel" aria-label="List options">
      <div class="list-menu-head">
        <h2>List options</h2>
        <button type="button" class="btn btn-small" data-action="list-menu-toggle">Done</button>
      </div>
      <label for="shop">Usual shop</label>
      <select id="shop">
        ${SHOPS.map((s) => `<option value="${s.id}" ${shop === s.id ? "selected" : ""}>${s.label}</option>`).join("")}
      </select>
      <div class="list-menu-row">
        <a class="btn" href="#/list/aisles">Edit aisles for ${escapeHtml(currentShopLabel())}</a>
        <a class="btn" href="#/shop-names">Shopping names</a>
      </div>
      <div class="list-menu-units">
        <span class="list-menu-label">Units</span>
        ${unitsToggleHtml()}
      </div>
      <label class="ingredient-line list-menu-check">
        <input type="checkbox" id="receipt-reminder" ${state.settings?.receipt_reminder ? "checked" : ""}>
        <span>Remind me to photograph the receipt after a shop</span>
      </label>
      <label class="ingredient-line list-menu-check">
        <input type="checkbox" id="skip-water-ice" ${state.settings?.skip_water_ice === false ? "" : "checked"}>
        <span>Leave plain water and ice off the shopping list</span>
      </label>
      <div class="toolbar list-menu-danger">
        <button type="button" class="btn btn-danger" data-action="clear-all"${hasItems ? "" : " disabled"}>Clear all items</button>
      </div>
    </section>`;
}

function regularsOnListKeys() {
  const system = state.settings?.units || METRIC;
  const items = (state.list?.items || []).map((item) => ({ ...item, sourceTitle: item.source_recipe }));
  return new Set(mergeListItems(items, { system, aliases: state._shopAliases || {} }).filter((i) => !i.ticked).map((i) => aliasKey(i.name)));
}

function regularsSelectableKeys() {
  const onList = regularsOnListKeys();
  return savedItems.regularItems(state.savedItems?.items || []).filter((r) => !onList.has(r.key)).map((r) => r.key);
}

function regularsPromptHtml(activeMerged) {
  if (!state.regularsPrompt) return "";
  const regs = savedItems.regularItems(state.savedItems?.items || []);
  const onListKeys = new Set((activeMerged || []).filter((i) => !i.ticked).map((i) => aliasKey(i.name)));
  const selected = state.regularsPrompt.selected || new Set();
  if (!regs.length) {
    return `<section class="card regulars-panel" aria-label="Add your regulars">
      <h2>Add your regulars?</h2>
      <p class="muted">You haven’t starred any regulars yet. Tap ☆ next to weekly staples in Saved items so you can add them here in one tap.</p>
      <div class="toolbar">
        <a class="btn btn-primary" href="#/list/saved">Star regulars</a>
        <button type="button" class="btn" data-action="regulars-dismiss">Not now</button>
      </div>
    </section>`;
  }
  const rows = regs.map((r) => {
    const already = onListKeys.has(r.key);
    const checked = selected.has(r.key);
    return `<label class="regular-pick${already ? " is-already" : ""}">
        <input type="checkbox" data-regular-key="${escapeHtml(r.key)}" ${checked ? "checked" : ""}>
        <span class="regular-name">${escapeHtml(r.name)}</span>
        ${already ? `<span class="muted regular-already">already on list</span>` : ""}
      </label>`;
  }).join("");
  const n = selected.size;
  const selectable = regs.filter((r) => !onListKeys.has(r.key)).map((r) => r.key);
  return `<section class="card regulars-panel" aria-label="Add your regulars">
    <div class="regulars-head">
      <h2>Add your regulars?</h2>
      ${selectable.length ? `<button type="button" class="link-btn select-all-btn" data-action="regulars-select-all" id="regulars-select-all">${savedItems.selectAllLabel(selected, selectable)}</button>` : ""}
    </div>
    <p class="muted">Tick the weekly items you need for this shop.</p>
    <div class="regulars-list">${rows}</div>
    <div class="toolbar">
      <button type="button" class="btn btn-primary" data-action="regulars-add"${n ? "" : " disabled"}>${n ? `Add selected (${n})` : "Add selected"}</button>
      <button type="button" class="btn" data-action="regulars-dismiss">Not now</button>
    </div>
  </section>`;
}

function editAislesView() {
  const shop = state.settings?.preferred_shop || "tesco";
  const shopLabel = currentShopLabel();
  const aisles = state._aisles || DEFAULT_AISLES;
  const aisleRows = aisles.map((a, i) => {
    const locked = isOtherAisle(a);
    return `
    <div class="item aisle-row" draggable="true" data-aisle-index="${i}">
      <span class="aisle-drag" aria-hidden="true" title="Drag to reorder">⋮⋮</span>
      <div class="item-main"><div class="item-name-static">${escapeHtml(displayAisleName(a))}</div></div>
      <div class="aisle-btns">
        <button type="button" class="btn btn-small" data-action="aisle-up" data-i="${i}" ${i === 0 ? "disabled" : ""} aria-label="Move ${escapeHtml(displayAisleName(a))} up">↑</button>
        <button type="button" class="btn btn-small" data-action="aisle-down" data-i="${i}" ${i === aisles.length - 1 ? "disabled" : ""} aria-label="Move ${escapeHtml(displayAisleName(a))} down">↓</button>
        ${locked ? "" : `<button type="button" class="btn btn-small" data-action="rename-aisle" data-aisle="${escapeHtml(a)}">Rename</button>
        <button type="button" class="btn btn-small btn-danger" data-action="remove-aisle" data-aisle="${escapeHtml(a)}">×</button>`}
      </div>
    </div>`;
  }).join("");
  return `
    <header class="topbar">
      <div>
        <h1>Edit aisles</h1>
        <div class="sub">Order for ${escapeHtml(shopLabel)}</div>
      </div>
      <a class="btn btn-small" href="#/list">Done</a>
    </header>
    ${flashHtml()}
    <div class="card aisle-shop-card">
      <label for="shop">Supermarket</label>
      <select id="shop">
        ${SHOPS.map((s) => `<option value="${s.id}" ${shop === s.id ? "selected" : ""}>${s.label}</option>`).join("")}
      </select>
    </div>
    <p class="hint">Drag or use ↑ and ↓ to match how you walk round ${escapeHtml(shopLabel)}. Each supermarket keeps its own order.</p>
    <div class="aisle-editor-list" id="aisle-editor-list">${aisleRows}</div>
    <div class="quick-add aisle-add">
      <input type="text" id="new-aisle" placeholder="New aisle name" aria-label="New aisle section" maxlength="40" autocomplete="off">
      <button type="button" class="btn btn-primary" data-action="add-aisle">Add</button>
    </div>
    <div class="toolbar">
      <button type="button" class="btn" data-action="reset-aisles">Reset to default aisles</button>
    </div>
  `;
}

function listView() {
  const system = state.settings?.units || METRIC;
  const items = (state.list?.items || []).map((item) => ({
    ...item,
    sourceTitle: item.source_recipe,
  }));
  const merged = mergeListItems(items, { system, aliases: state._shopAliases || {} });
  const sectionsPromiseNote = !navigator.onLine ? `<p class="offline-note">Saved on this device. It will sync when you are back online.</p>` : "";
  const order = state._aisles || DEFAULT_AISLES;
  const sections = groupByAisle(merged, order);
  const trolley = sections.find((sec) => sec.ticked) || null;
  const activeSections = sections.filter((sec) => !sec.ticked);
  const untickedCount = merged.filter((i) => !i.ticked).length;
  const reminder = state.settings?.receipt_reminder && state._showReceiptReminder
    ? `<div class="banner" data-banner="receipt">
        <p>Photograph your receipt when you get home so the next estimate is more accurate. Share it into this app, or send it to Recipe Bot.</p>
        <div class="toolbar">
          <button class="btn" data-action="dismiss-receipt">Dismiss</button>
        </div>
      </div>` : "";
  // v40: every aisle of this shop is rendered; empty ones only show while an item is being dragged.
  const addedSec = activeSections.find((sec) => sec.manual) || null;
  const aisleSecs = activeSections.filter((sec) => !sec.manual);
  const aisleNames = [...order, ...aisleSecs.map((sec) => sec.aisle).filter((a) => !order.includes(a))];
  const blockHtml = (aisle, items) => `
      <section class="aisle-block${items.length ? "" : " is-empty-aisle"}" data-drop-aisle="${escapeHtml(aisle)}">
        <h2 class="aisle-heading">${escapeHtml(aisle)}${items.length ? "" : ` <span class="aisle-drop-hint">Drop here</span>`}</h2>
        ${items.map((it) => itemRow(it, { inTrolley: false })).join("")}
      </section>`;
  const activeBody = activeSections.length
    ? (addedSec ? `<section class="aisle-block is-added"><h2 class="aisle-heading">Added</h2>${addedSec.items.map((it) => itemRow(it, { inTrolley: false })).join("")}</section>` : "")
      + aisleNames.map((a) => blockHtml(a, (aisleSecs.find((sec) => sec.aisle === a) || { items: [] }).items)).join("")
    : (trolley ? `<p class="empty">Everything on your list is in the trolley.</p>` : `<p class="empty">Your list is empty. Add a recipe, or type an extra above.</p>`);
  const trolleyHtml = trolley
    ? `<details class="card trolley-section"${state.trolleyOpen ? " open" : ""}>
        <summary>In the trolley (${trolley.items.length})</summary>
        <div class="trolley-items">
          ${trolley.items.map((it) => itemRow(it, { inTrolley: true })).join("")}
        </div>
      </details>` : "";
  return `
    <header class="topbar">
      <div>
        <h1>Shopping list</h1>
        <div class="sub">${untickedCount} to get · ${escapeHtml(currentShopLabel())}</div>
      </div>
      <button type="button" class="btn btn-icon list-menu-btn${state.listMenuOpen ? " is-open" : ""}" data-action="list-menu-toggle" aria-label="List options" aria-expanded="${state.listMenuOpen ? "true" : "false"}">⋯</button>
    </header>
    ${firstVisitTipHtml("list", "Tap ⋯ to change aisle order or your shop.")}
    ${flashHtml()}
    ${listMenuHtml(merged.length > 0)}
    ${regularsPromptHtml(merged)}
    ${reminder}
    ${sectionsPromiseNote}
    <form class="quick-add" data-form="quick-add">
      <input type="text" name="extra" placeholder="Add bin bags, milk…" aria-label="Add an extra item" autocomplete="off">
      <button class="btn btn-primary" type="submit">Add</button>
    </form>
    <div class="toolbar list-actions">
      <button type="button" class="btn btn-primary" data-action="new-shop">New shop</button>
      <a class="btn saved-items-btn" href="#/list/saved">Add items</a>
    </div>
    ${activeBody}
    ${trolleyHtml}
  `;
}

function itemEditPanelHtml(edit) {
  return `
    <form class="item-edit-panel" data-form="edit-list-item" data-ids="${escapeHtml(edit.idsKey)}">
      <label>Item name
        <input type="text" name="name" maxlength="80" value="${escapeHtml(edit.name)}" required autocomplete="off">
      </label>
      <div class="item-edit-row">
        <label class="item-edit-qty">Amount
          <input type="text" name="qty" inputmode="decimal" value="${escapeHtml(edit.qty)}" placeholder="e.g. 500" autocomplete="off">
        </label>
        <label class="item-edit-unit">Unit
          <input type="text" name="unit" maxlength="20" value="${escapeHtml(edit.unit)}" placeholder="g, ml…" autocomplete="off">
        </label>
      </div>
      <label>Aisle
        <select name="aisle" aria-label="Aisle for ${escapeHtml(edit.name)}">
          ${aisleSelectHtml(edit.aisle)}
        </select>
      </label>
      ${edit.shopV ? `<p class="hint item-edit-hint">Renaming a recipe item saves it as your usual shopping name.</p>` : ""}
      <div class="toolbar item-edit-actions">
        <button type="submit" class="btn btn-small btn-primary">Save</button>
        <button type="button" class="btn btn-small" data-action="edit-item-cancel">Cancel</button>
        <button type="button" class="btn btn-small btn-danger" data-action="remove-item" data-ids="${escapeHtml(edit.idsKey)}">Remove</button>
      </div>
    </form>`;
}

function itemRow(item, { inTrolley = false } = {}) {
  const done = item.ticked ? " done" : "";
  const ids = (item.ids || []).join(",");
  const editing = state.editingListItem && state.editingListItem.idsKey === ids;
  const badges = item.ticked ? "" : `${freezerBadgeHtml(item)}${cupboardBadgeHtml(item)}`;
  const meta = inTrolley
    ? `<div class="item-source item-trolley-aisle">${escapeHtml(displayAisleName(item.aisle))}</div>`
    : (item.shopV && item.originText
      ? `<div class="item-source item-origin">${escapeHtml(item.originText)}</div>`
      : item.sourceText ? `<div class="item-source">${escapeHtml(item.sourceText)}</div>` : "");
  const grip = inTrolley || item.ticked ? "" : `<button type="button" class="item-grip" data-grip="1" data-ids="${escapeHtml(ids)}" data-aisle="${escapeHtml(item.manual ? "" : item.aisle)}" data-manual="${item.manual ? "1" : "0"}" data-name="${escapeHtml(item.name)}" aria-label="Drag ${escapeHtml(item.name)} to another aisle" title="Drag to another aisle"><span aria-hidden="true">⠿</span></button>`;
  return `
    <div class="item-wrap${editing ? " is-editing" : ""}" data-row-ids="${escapeHtml(ids)}">
      <div class="item item-compact${done}${grip ? " has-grip" : ""}">
        ${grip}
        <button type="button" class="tick" data-action="tick" data-ids="${escapeHtml(ids)}" aria-label="${item.ticked ? "Untick" : "Tick"} ${escapeHtml(item.name)}"></button>
        <div class="item-main">
          <div class="item-line">
            <button type="button" class="item-name" data-action="edit-item" data-ids="${escapeHtml(ids)}">${escapeHtml(item.name)}</button>
            ${item.display ? `<span class="item-qty">${escapeHtml(item.display)}</span>` : ""}
          </div>
          ${badges ? `<div class="item-badges">${badges}</div>` : ""}
          ${meta}
        </div>
        <button type="button" class="item-remove" data-action="remove-item" data-ids="${escapeHtml(ids)}" aria-label="Remove ${escapeHtml(item.name)}">
          <span aria-hidden="true">×</span>
        </button>
      </div>
      ${editing ? itemEditPanelHtml(state.editingListItem) : ""}
    </div>`;
}

function recipeCardMeta(r) {
  const info = storage.normaliseRecipeKind(r);
  if (info.kind === "washing") return washingLabel(info) + " · " + washingYield(info);
  if (info.kind === "base") {
    const bits = [storage.kindLabel(r)];
    if (info.yieldText) bits.push("Makes " + info.yieldText);
    return bits.join(" · ");
  }
  if (info.kind === "baby") {
    const bits = [info.ageLabel || storage.babyStageLabel(info.stageId) || "Weaning recipe"];
    bits.push("Serves " + (r.servings || 1));
    return bits.join(" · ");
  }
  if (info.kind === "onthego") {
    return "Serves " + (r.servings || 1) + " · " + ((r.tags || []).join(", ") || "On the Go");
  }
  if (info.kind === "hellofresh") {
    return ["Serves " + (r.servings || 2), info.cookTime].filter(Boolean).join(" · ");
  }
  return "Serves " + (r.servings || 4) + " · " + ((r.tags || []).join(", ") || "No tags");
}

function recipesHref(patch = {}) {
  const usp = new URLSearchParams(currentRoute().params);
  for (const [k, v] of Object.entries(patch)) {
    if (v == null || v === "") usp.delete(k);
    else usp.set(k, String(v));
  }
  const q = usp.toString();
  return "/recipes" + (q ? "?" + q : "");
}


function recipesSection() {
  const kind = state.params.get("kind");
  if (kind === "base" || kind === "onthego" || kind === "hellofresh" || kind === "washing" || kind === "meal") return kind;
  const remembered = state.settings?.recipes_segment;
  if (remembered === "base" || remembered === "onthego" || remembered === "hellofresh" || remembered === "washing" || remembered === "meal") return remembered;
  return "meal";
}

function recipeThumbHtml(recipe) {
  const img = storage.cleanRecipeImage(recipe.image);
  return img ? `<img class="recipe-thumb" src="${escapeHtml(img)}" alt="Photo of the recipe card" loading="lazy">` : editorialCardBlockHtml(recipe);
}

function onTheGoCardExtras(recipe) {
  const info = storage.normaliseRecipeKind(recipe);
  if (info.kind === "hellofresh") {
    return info.kitNeeded ? `<div class="otg-extras"><div class="otg-line"><span class="otg-label">Bust out</span> ${escapeHtml(info.kitNeeded)}</div></div>` : "";
  }
  if (info.kind !== "onthego") return "";
  const pot = storage.potSizeLabel(recipe);
  const bits = [];
  if (storage.fitsDefaultPot(recipe)) bits.push(`<span class="pot-badge">Fits ${escapeHtml(storage.DEFAULT_POT_SIZE)}</span>`);
  else if (pot) bits.push(`<span class="pot-badge pot-badge-other">${escapeHtml(pot)}</span>`);
  const lines = [];
  if (info.pressureRelease) lines.push(`<div class="otg-line"><span class="otg-label">Pressure</span> ${escapeHtml(info.pressureRelease)}</div>`);
  if (info.kitNeeded) lines.push(`<div class="otg-line"><span class="otg-label">Kit</span> ${escapeHtml(info.kitNeeded)}</div>`);
  if (!bits.length && !lines.length) return "";
  return `<div class="otg-extras">${bits.join("")}${lines.join("")}</div>`;
}

function shortTagLabel(name) {
  return /^instant pot\s*\/\s*pressure cooker$/i.test(String(name || "")) ? "Instant Pot" : name;
}

/* ---- v19: Choose tab ---------------------------------------------------- */

function chooseShortlistRecipes() {
  const ids = (state.chooseList && state.chooseList.ids) || [];
  const byId = new Map(state.recipes.map((r) => [r.id, r]));
  return ids.map((id) => byId.get(id)).filter((r) => r && !isWashing(r));
}

function chooseKindLabel(r) {
  const kind = storage.normaliseRecipeKind(r).kind;
  return kind === "onthego" ? "On the Go" : kind === "hellofresh" ? "Hello Fresh" : kind === "base" ? "Stocks & sauces" : kind === "baby" ? "Weaning" : "";
}

function choosePicksHtml() {
  const pick = currentWeeklyPick();
  if (!pick) return "";
  const recipes = pickRecipes(pick);
  return `<section class="card picks-card choose-picks" aria-label="This week's picks">
      <div class="picks-head">
        <h2>★ This week's picks from ${escapeHtml(pickerName(pick))}</h2>
        <span class="muted">${escapeHtml(pick.label || "")} · ${recipes.length} picked</span>
      </div>
      ${recipes.length ? `<ul class="picks-list">${recipes.map((r) => `<li class="picks-item"><a class="picks-title" href="#/recipe/${escapeHtml(r.id)}">${escapeHtml(r.title)}</a></li>`).join("")}</ul>` : `<p class="muted">No recipes were picked this week.</p>`}
      <div class="toolbar picks-actions">
        <a class="btn btn-small" href="#/plan">See on Plan</a>
        <a class="btn btn-small" href="#/picks">Past picks</a>
        <a class="btn btn-small" href="#/favourites">Favourites</a>
      </div>
    </section>`;
}

function chooseMostPickedHtml() {
  const rows = swipeStats().filter((r) => r.yes > 0);
  if (!rows.length) {
    return `<section class="card choose-fav-card">
      <div class="picks-head">
        <h2>★ Most picked</h2>
        <a class="link-btn" href="#/favourites">All results</a>
      </div>
      <p class="muted">Once picks come back from a Choose link, your most-picked recipes show here.</p>
    </section>`;
  }
  const top = rows.slice(0, 4);
  return `<section class="card choose-fav-card">
    <div class="picks-head">
      <h2>★ Most picked</h2>
      <a class="link-btn" href="#/favourites">See all (${rows.length})</a>
    </div>
    <ol class="fav-list">${top.map((r) => `<li class="fav-row">${statTitleHtml(r)}<span class="fav-nums"><strong>${r.pct}%</strong> · ✓ ${r.yes}</span></li>`).join("")}</ol>
  </section>`;
}

function chooseView() {
  const list = chooseShortlistRecipes();
  const n = list.length;
  const rows = list.map((r) => {
    const kind = chooseKindLabel(r);
    return `<li class="choose-item">
        <a class="choose-item-title" href="#/recipe/${escapeHtml(r.id)}">${escapeHtml(r.title)}${kind ? `<span class="choose-kind">${escapeHtml(kind)}</span>` : ""}</a>
        <button type="button" class="btn btn-small choose-remove" data-action="choose-remove" data-id="${escapeHtml(r.id)}" aria-label="Remove ${escapeHtml(r.title)} from Choose">Remove</button>
      </li>`;
  }).join("");
  const from = state.chooseFromDraft ?? state.settings?.choose_from ?? "Danny";
  const intro = state.chooseIntro ?? "Danny's asking: which of these should he cook?";
  return `
    <div class="choose-page">
    <header class="topbar recipes-topbar">
      <div class="recipes-title">
        <h1>Choose and share</h1>
        <span class="sub recipes-count">${n} recipe${n === 1 ? "" : "s"}</span>
      </div>
      <div class="recipes-actions">
        <a class="btn btn-small" href="#/choose/add">Add from Recipes</a>
      </div>
    </header>
    ${flashHtml()}
    <p class="muted choose-intro-note">Pick the recipes to offer, then send them to your partner. They swipe yes or no and send their picks back.</p>
    <div class="choose-send-bar">
      <button type="button" class="btn btn-primary choose-send" data-action="choose-send" ${n ? "" : "disabled"}>Send</button>
      ${n ? "" : `<p class="hint">Add some recipes to send.</p>`}
      ${state.chooseFallback ? `<div class="choose-fallback">
        <a class="btn" href="${escapeHtml(swipe.whatsappHref(state.chooseFallback))}" target="_blank" rel="noopener">Send on WhatsApp</a>
        <button type="button" class="btn" data-action="choose-copy">Copy link</button>
      </div>` : ""}
      ${state.chooseNote ? `<p class="hint">${escapeHtml(state.chooseNote)}</p>` : ""}
    </div>
    <section class="card choose-list-card" aria-label="Recipes to choose from">
      <div class="picks-head">
        <h2>To send</h2>
        <span class="muted choose-count">${n} recipe${n === 1 ? "" : "s"}</span>
      </div>
      ${n ? `<ul class="choose-list">${rows}</ul>` : `<p class="empty">Nothing here yet. Tap <strong>Add from Recipes</strong> to pick some.</p>`}
      ${n ? `<div class="toolbar choose-list-actions"><a class="btn btn-small" href="#/choose/add">Add from Recipes</a><button type="button" class="btn btn-small" data-action="choose-clear">Clear list</button></div>` : ""}
    </section>
    ${suggestionsHtml()}
    ${chooseMostPickedHtml()}
    ${choosePicksHtml()}
    <section class="card choose-send-card">
      <details class="choose-message"${state.chooseMessageOpen ? " open" : ""}>
        <summary>Message settings</summary>
        <div class="choose-fields">
          <label>From <input type="text" id="choose-from" maxlength="30" value="${escapeHtml(from)}"></label>
          <label>Intro <input type="text" id="choose-intro" maxlength="120" value="${escapeHtml(intro)}"></label>
        </div>
      </details>
    </section>
    </div>
  `;
}

function chooseAddView() {
  const q = String(state.choosePickQuery || "").trim().toLowerCase();
  const sort = state.chooseAddSort === "popular" ? "popular" : "az";
  const inList = new Set((state.chooseList && state.chooseList.ids) || []);
  const picked = state.choosePickIds || new Set();
  const stats = new Map(swipeStats().filter((r) => r.recipeId).map((r) => [r.recipeId, r]));
  let bank = withoutWashing(state.recipes).sort((a, b) => {
    if (sort === "popular") {
      const sa = stats.get(a.id), sb = stats.get(b.id);
      const ya = sa ? sa.yes : 0, yb = sb ? sb.yes : 0;
      const pa = sa ? sa.pct : 0, pb = sb ? sb.pct : 0;
      if (yb !== ya) return yb - ya;
      if (pb !== pa) return pb - pa;
    }
    return String(a.title).localeCompare(String(b.title), "en-GB");
  });
  if (q) bank = bank.filter((r) => (r.title + " " + (r.tags || []).join(" ") + " " + chooseKindLabel(r)).toLowerCase().includes(q));
  const rows = bank.map((r) => {
    const already = inList.has(r.id);
    const kind = chooseKindLabel(r);
    return `<li class="choose-pick-row${already ? " is-in" : ""}">
        <label class="select-row">
          <input type="checkbox" data-action="choose-pick-toggle" data-id="${escapeHtml(r.id)}" ${already ? "checked disabled" : picked.has(r.id) ? "checked" : ""}>
          <span>
            <span class="choose-pick-title">${escapeHtml(r.title)}</span>
            <span class="muted choose-pick-meta">${[kind, already ? "Already in Choose" : ""].filter(Boolean).join(" · ") || escapeHtml(recipeCardMeta(r))}</span>
          </span>
        </label>
      </li>`;
  }).join("");
  const k = picked.size;
  return `
    <header class="topbar recipes-topbar">
      <div class="recipes-title">
        <h1>Add from Recipes</h1>
        <span class="sub recipes-count">${k} ticked</span>
      </div>
      <div class="recipes-actions">
        <a class="btn btn-small" href="#/choose">Cancel</a>
      </div>
    </header>
    ${flashHtml()}
    <div class="chip-scroll choose-sort-chips" role="group" aria-label="Sort recipes">
      <button type="button" class="chip${sort === "az" ? " active" : ""}" data-action="choose-add-sort" data-sort="az" aria-pressed="${sort === "az"}">A–Z</button>
      <button type="button" class="chip${sort === "popular" ? " active" : ""}" data-action="choose-add-sort" data-sort="popular" aria-pressed="${sort === "popular"}">Most picked</button>
    </div>
    <input type="search" id="choose-pick-search" class="recipes-search" value="${escapeHtml(state.choosePickQuery || "")}" placeholder="Search recipes" aria-label="Search recipes">
    ${bank.length ? `<ul class="choose-pick-list">${rows}</ul>` : `<p class="empty">No recipes match.</p>`}
    <div class="choose-add-bar">
      <button type="button" class="btn btn-primary btn-big" data-action="choose-pick-add" ${k ? "" : "disabled"}>Add ${k || ""} to Choose</button>
    </div>
  `;
}


/* ---- v20: Suggested for you, duplicate check and Compare ------------------- */

const SUGGESTION_BUILT_IN = "suggestions-1";

function suggestionKey(r, i) {
  return String(r.id || r.suggestionId || `${i}-${similar.normaliseTitle(r.title)}`);
}

function suggestionBatches() {
  return state.suggestionBatches || [];
}

function findSuggestion(batchId, key) {
  const batch = suggestionBatches().find((b) => b.batchId === batchId);
  if (!batch) return null;
  const i = batch.recipes.findIndex((r, idx) => suggestionKey(r, idx) === key);
  return i < 0 ? null : { batch, recipe: batch.recipes[i], key };
}

function suggestionDecision(batchId, key) {
  return ((state.suggestionDecisions || {})[batchId] || {})[key]?.decision || "";
}

function suggestionAsBankRecipe(r) {
  return {
    ...r,
    method: Array.isArray(r.method) ? r.method.join("\n") : (r.method || ""),
    kitNeeded: r.kitNeeded || r.kit || "",
    cookTime: r.cookTime || r.totalTime || "",
    description: r.description || r.healthyNote || "",
    kind: r.kind || "meal",
    source: "suggestion",
  };
}

function dupStatusHtml(dup) {
  if (dup.kind === "exact") return `<p class="dup-status is-exact">Already in your recipes</p>`;
  if (dup.kind === "similar") return `<p class="dup-status is-similar">Similar to ${escapeHtml(dup.match.title)}</p>`;
  return "";
}

function suggestionsHtml() {
  const batches = suggestionBatches();
  if (!batches.length) return "";
  const sections = batches.map((batch) => {
    const total = batch.recipes.length;
    const reviewed = batch.recipes.filter((r, i) => suggestionDecision(batch.batchId, suggestionKey(r, i))).length;
    const cards = batch.recipes.map((r, i) => {
      const key = suggestionKey(r, i);
      const decision = suggestionDecision(batch.batchId, key);
      if (decision) return "";
      const dup = similar.findSimilar(r, state.recipes);
      const meta = [r.kit || r.kitNeeded || "", r.totalTime ? `${r.totalTime}` : r.cookTime || "", `Serves ${r.servings || 4}`].filter(Boolean).join(" · ");
      const href = `#/choose/compare/${encodeURIComponent(batch.batchId)}/${encodeURIComponent(key)}`;
      return `<li class="card suggestion-card" data-key="${escapeHtml(key)}">
          <h3 class="suggestion-title">${escapeHtml(r.title)}</h3>
          <p class="muted suggestion-meta">${escapeHtml(meta)}</p>
          ${dupStatusHtml(dup)}
          <div class="toolbar suggestion-actions">
            <a class="btn btn-small" href="#/choose/suggestion/${encodeURIComponent(batch.batchId)}/${encodeURIComponent(key)}">View</a>
            ${dup.kind === "none"
              ? `<button type="button" class="btn btn-small btn-primary" data-action="suggestion-add" data-batch="${escapeHtml(batch.batchId)}" data-key="${escapeHtml(key)}">Add to my recipes</button>`
              : `<a class="btn btn-small btn-primary" href="${href}">Compare</a>`}
            <button type="button" class="btn btn-small" data-action="suggestion-skip" data-batch="${escapeHtml(batch.batchId)}" data-key="${escapeHtml(key)}">Skip</button>
            <button type="button" class="btn btn-small" data-action="suggestion-to-choose" data-batch="${escapeHtml(batch.batchId)}" data-key="${escapeHtml(key)}">Add to Choose list</button>
          </div>
        </li>`;
    }).join("");
    return `<div class="suggestion-batch">
        <p class="muted suggestion-progress">${escapeHtml(batch.label || "Suggestions")} · ${reviewed} of ${total} reviewed</p>
        ${reviewed < total ? `<ul class="suggestion-list">${cards}</ul>` : `<p class="muted">All suggestions in this batch reviewed.</p>`}
      </div>`;
  }).join("");
  const open = state.suggestionsOpen !== false;
  const left = batches.reduce((sum, b) => sum + b.recipes.filter((r, i) => !suggestionDecision(b.batchId, suggestionKey(r, i))).length, 0);
  return `<details class="card suggestions-section"${open ? " open" : ""}>
      <summary><span class="suggestions-title">Suggested for you</span> <span class="muted">${left} to review</span></summary>
      <p class="muted suggestion-note">New recipe ideas for your recipe list. Add the ones you like, or skip them. Similar recipes can be compared side by side.</p>
      ${sections}
    </details>`;
}

function methodListHtml(lines) {
  return `<ol class="compare-method">${lines.map((l) => `<li class="${l.shared ? "is-shared" : "is-diff"}">${escapeHtml(l.text)}</li>`).join("")}</ol>`;
}

function ingredientListHtml(rows) {
  return `<ul class="compare-ings">${rows.map(({ ing, shared }) => {
    const name = typeof ing === "string" ? ing : ing.name || "";
    const qty = typeof ing === "string" ? "" : [formatQuantity(ing.quantity, ing.unit)].filter(Boolean).join(" ");
    return `<li class="${shared ? "is-shared" : "is-diff"}">${escapeHtml([qty, name].filter(Boolean).join(" "))}</li>`;
  }).join("")}</ul>`;
}

function compareColumnsHtml(mine, other, otherLabel) {
  const c = similar.compareRecipes(mine, other);
  const col = (r, label, ings, method, time, otherTime, differs) => `<div class="compare-col">
      <p class="compare-label">${escapeHtml(label)}</p>
      <h3>${escapeHtml(r.title || "")}</h3>
      <p class="compare-time${differs ? " is-diff" : ""}">${escapeHtml([r.kitNeeded || r.kit || "", time ? `Time: ${time}` : ""].filter(Boolean).join(" · ") || "Time not given")}</p>
      <h4>Ingredients</h4>
      ${ingredientListHtml(ings)}
      <h4>Method</h4>
      ${method.length ? methodListHtml(method) : `<p class="muted">No method.</p>`}
    </div>`;
  return `<div class="compare-grid">
      ${col(mine, "Mine", c.ingredientsMine, c.methodMine, c.timeMine, c.timeOther, c.timeDiffers)}
      ${col(other, otherLabel, c.ingredientsOther, c.methodOther, c.timeOther, c.timeMine, c.timeDiffers)}
    </div>
    <p class="muted compare-legend"><span class="is-diff legend-swatch"></span> Different &nbsp; <span class="is-shared legend-swatch"></span> Same in both</p>`;
}

/** Compare target: a suggestion (batch/key) or an imported draft (import/<index>). */
function compareTarget(route) {
  const a = decodeURIComponent(route.extra || "");
  const b = decodeURIComponent((route.parts && route.parts[3]) || "");
  if (a === "import") {
    const d = (state.batchDrafts || [])[Number(b)];
    return d ? { kind: "import", index: Number(b), recipe: d } : null;
  }
  const s = findSuggestion(a, b);
  return s ? { kind: "suggestion", ...s } : null;
}

function compareView() {
  const route = currentRoute();
  const t = compareTarget(route);
  const back = t?.kind === "import" ? "#/import/batch" : "#/choose";
  if (!t) return `<header class="topbar"><h1>Compare</h1></header><p class="empty">That recipe is no longer available.</p><p><a class="btn" href="${back}">Back</a></p>`;
  const dup = similar.findSimilar(t.recipe, state.recipes);
  const mine = dup.match;
  const attrs = t.kind === "import" ? `data-kind="import" data-i="${t.index}"` : `data-kind="suggestion" data-batch="${escapeHtml(t.batch.batchId)}" data-key="${escapeHtml(t.key)}"`;
  if (!mine) {
    return `<header class="topbar"><h1>Compare</h1></header><p class="empty">No similar recipe found now.</p><p><a class="btn" href="${back}">Back</a></p>`;
  }
  return `
    <header class="topbar recipes-topbar">
      <div class="recipes-title"><h1>Compare</h1></div>
      <div class="recipes-actions"><a class="btn btn-small" href="${back}">Back</a></div>
    </header>
    ${flashHtml()}
    <p class="dup-status ${dup.kind === "exact" ? "is-exact" : "is-similar"}">${dup.kind === "exact" ? "Already in your recipes" : `Similar to ${escapeHtml(mine.title)}`}</p>
    ${compareColumnsHtml(mine, t.recipe, t.kind === "import" ? "Imported" : "Suggested")}
    <div class="compare-actions">
      <button type="button" class="btn btn-primary" data-action="compare-keep-both" ${attrs}>Keep both</button>
      <button type="button" class="btn" data-action="compare-replace" ${attrs}>Replace mine with this</button>
      <button type="button" class="btn" data-action="compare-skip" ${attrs}>Skip</button>
    </div>
    <p class="hint">Replace mine keeps your recipe in the plan, picks and favourites, with the new ingredients and method.</p>
  `;
}

function suggestionView(batchEnc) {
  const route = currentRoute();
  const batchId = decodeURIComponent(batchEnc || "");
  const key = decodeURIComponent((route.parts && route.parts[3]) || "");
  const s = findSuggestion(batchId, key);
  if (!s) return `<header class="topbar"><h1>Suggestion</h1></header><p class="empty">That suggestion is no longer available.</p><p><a class="btn" href="#/choose">Back to Choose and share</a></p>`;
  const r = s.recipe;
  const dup = similar.findSimilar(r, state.recipes);
  const ings = (r.ingredients || []).map((ing) => `<li>${escapeHtml([formatQuantity(ing.quantity, ing.unit), ing.name].filter(Boolean).join(" "))}${ing.note ? ` <span class="muted">(${escapeHtml(ing.note)})</span>` : ""}</li>`).join("");
  const steps = (Array.isArray(r.method) ? r.method : String(r.method || "").split(/\n+/)).filter(Boolean).map((m) => `<li>${escapeHtml(m)}</li>`).join("");
  const decision = suggestionDecision(batchId, key);
  return `
    <header class="topbar recipes-topbar">
      <div class="recipes-title"><h1>Suggestion</h1></div>
      <div class="recipes-actions"><a class="btn btn-small" href="#/choose">Back</a></div>
    </header>
    ${flashHtml()}
    <section class="card suggestion-detail">
      <h2>${escapeHtml(r.title)}</h2>
      <p class="muted">${escapeHtml([r.kit || "", r.totalTime ? `Time: ${r.totalTime}` : "", r.activeTime ? `Active: ${r.activeTime}` : "", `Serves ${r.servings || 4}`].filter(Boolean).join(" · "))}</p>
      ${r.healthyNote ? `<p class="suggestion-healthy">${escapeHtml(r.healthyNote)}</p>` : ""}
      ${dupStatusHtml(dup)}
      <h3>Ingredients</h3>
      <ul>${ings}</ul>
      <h3>Method</h3>
      <ol>${steps}</ol>
    </section>
    ${decision ? `<p class="muted">Already reviewed: ${escapeHtml(decision)}.</p>` : `<div class="compare-actions">
      ${dup.kind === "none"
        ? `<button type="button" class="btn btn-primary" data-action="suggestion-add" data-batch="${escapeHtml(batchId)}" data-key="${escapeHtml(key)}">Add to my recipes</button>`
        : `<a class="btn btn-primary" href="#/choose/compare/${encodeURIComponent(batchId)}/${encodeURIComponent(key)}">Compare</a>`}
      <button type="button" class="btn" data-action="suggestion-skip" data-batch="${escapeHtml(batchId)}" data-key="${escapeHtml(key)}">Skip</button>
      <button type="button" class="btn" data-action="suggestion-to-choose" data-batch="${escapeHtml(batchId)}" data-key="${escapeHtml(key)}">Add to Choose list</button>
    </div>`}
  `;
}

/** v24: two scrolling chip rows, method then dish type. hrefFor(method, type) builds the link. */
function groupFilterRowsHtml(pool, method, type, hrefFor, searching = false) {
  const countFor = (m, t) => pool.filter((r) => groups.matchesGroups(r, m, t)).length;
  const chip = (label, on, href, n, kind) => `<a class="chip group-chip group-${kind}${on ? " active" : ""}${!on && n === 0 ? " is-empty" : ""}" href="${escapeHtml(href)}" aria-pressed="${on}">${escapeHtml(label)}${n ? ` <span class="group-count">${n}</span>` : ""}</a>`;
  const methods = groups.METHOD_TAGS.map((m) => chip(m, method === m, hrefFor(method === m ? "" : m, type), countFor(m, type), "method")).join("");
  const types = groups.TYPE_TAGS.map((t) => chip(t, type === t, hrefFor(method, type === t ? "" : t), countFor(method, t), "type")).join("");
  const active = method || type;
  return `
    <div class="group-filters">
      <div class="chip-scroll group-row" role="group" aria-label="Cooking method"><span class="group-row-label">Method</span>${methods}</div>
      <div class="chip-scroll group-row" role="group" aria-label="Dish type"><span class="group-row-label">Type</span>${types}</div>
      ${active ? `<p class="group-active muted">Showing ${escapeHtml([method, type].filter(Boolean).join(" + "))}${searching ? " matching your search" : ""} · <a href="${escapeHtml(hrefFor("", ""))}">Clear groups</a></p>` : ""}
    </div>`;
}

function recipesView() {
  const q = (state.params.get("q") || "").toLowerCase();
  const tag = state.params.get("tag") || "";
  const section = recipesSection();
  const showBaby = state.params.get("show") === "weaning";
  const subtype = state.params.get("subtype") || "";
  let list = state.recipes.filter((r) => {
    const kind = storage.normaliseRecipeKind(r).kind;
    if (section === "base") return kind === "base";
    if (section === "onthego") return kind === "onthego";
    if (section === "hellofresh") return kind === "hellofresh";
    if (section === "washing") return washingMatches(r, WASHING_SUBTYPES.some((s) => s.value === subtype) ? subtype : "");
    if (kind === "meal") return true;
    if (kind === "baby") return showBaby;
    return false;
  });
  if (section === "base" && subtype) list = list.filter((r) => r.subtype === subtype);
  if (q) list = list.filter((r) => groups.matchesSearch(r, q));
  if (tag) list = list.filter((r) => (r.tags || []).includes(tag));
  const weekPick = currentWeeklyPick();
  const weekPickIds = new Set(weekPick ? weekPick.recipeIds || [] : []);
  const picksOnly = state.params.get("picks") === "week" && weekPickIds.size > 0;
  if (picksOnly) list = withoutWashing(state.recipes).filter((r) => weekPickIds.has(r.id));
  const picksChip = weekPickIds.size
    ? `<a class="chip picks-chip${picksOnly ? " active" : ""}" href="#/recipes?kind=${encodeURIComponent(section)}${picksOnly ? "" : "&picks=week"}" aria-pressed="${picksOnly}">★ This week's picks</a>`
    : "";
  const weaningChip = section === "meal" ? `<a class="chip${showBaby ? " active" : ""}" href="#${recipesHref({ show: showBaby ? "" : "weaning" })}" aria-pressed="${showBaby}">Weaning recipes</a>` : "";
  // v23: "Recently picked" filter across all sections.
  const recentMap = state.recentPicks || {};
  const recentIds = new Set(Object.keys(recentMap).filter((id) => state.recipes.some((r) => r.id === id && !isWashing(r))));
  const recentOnly = state.params.get("recent") === "1";
  if (recentOnly) list = state.recipes.filter((r) => recentIds.has(r.id));
  const recentChip = recentIds.size || recentOnly
    ? `<a class="chip recent-chip${recentOnly ? " active" : ""}" href="#/recipes?kind=${encodeURIComponent(section)}${recentOnly ? "" : "&recent=1"}" aria-pressed="${recentOnly}">✓ Recently picked (${recentIds.size})</a>`
    : "";
  const chips = recentChip + picksChip + weaningChip + DEFAULT_TAG_NAMES.map((name) => {
    const active = tag === name ? " active" : "";
    return `<button class="chip${active}" data-action="filter-tag" data-tag="${escapeHtml(name)}" aria-pressed="${tag === name}">${escapeHtml(shortTagLabel(name))}</button>`;
  }).join("") + (tag ? `<button class="chip" data-action="filter-tag" data-tag="">All</button>` : "");
  // v24: method and dish-type group chips (one of each can be combined).
  const groupMethod = groups.METHOD_TAGS.includes(state.params.get("gm")) ? state.params.get("gm") : "";
  const groupType = groups.TYPE_TAGS.includes(state.params.get("gt")) ? state.params.get("gt") : "";
  const beforeGroups = list;
  if (groupMethod || groupType) list = list.filter((r) => groups.matchesGroups(r, groupMethod, groupType));
  const groupRows = groupFilterRowsHtml(beforeGroups, groupMethod, groupType, (m, t) => "#" + recipesHref({ gm: m, gt: t }), Boolean(q));
  const selectMode = Boolean(state.selectMode); // v19: choosing moved to the Choose tab
  const selected = state.selectedIds || new Set();
  const cards = list.length
    ? list.map((r) => {
        if (selectMode) {
          const on = selected.has(r.id);
          return `
        <div class="card recipe-card select-card">
          <label class="select-row">
            <input type="checkbox" data-action="toggle-recipe-select" data-id="${escapeHtml(r.id)}" ${on ? "checked" : ""}>
            <span>
              <h2>${escapeHtml(r.title)}</h2>
              <div class="muted">${escapeHtml(recipeCardMeta(r))}</div>
              ${onTheGoCardExtras(r)}
            </span>
          </label>
        </div>`;
        }
        const tick = recentMap[r.id];
        if (tick && !isWashing(r)) {
          return recipeCardWithSource(`
        <div class="card recipe-card recent-picked-card">
          <a class="recent-picked-link" href="#/recipe/${r.id}">
            ${recipeThumbHtml(r)}
            <h2>${escapeHtml(r.title)}</h2>
            <div class="muted">${escapeHtml(recipeCardMeta(r))}</div>
            ${onTheGoCardExtras(r)}
          </a>
          <p class="recent-picked-badge"><span class="recent-tick" aria-hidden="true">✓</span> Picked by ${escapeHtml(String(tick.by || "").trim() || "your partner")}</p>
          <button type="button" class="btn btn-small btn-primary recent-add-plan" data-action="recent-add-to-plan" data-id="${escapeHtml(r.id)}">Add to plan</button>
        </div>`, r);
        }
        return recipeCardWithSource(`
        <a class="card recipe-card" href="#/recipe/${r.id}" style="display:block;text-decoration:none;color:inherit">
          ${recipeThumbHtml(r)}
          <h2>${escapeHtml(r.title)}</h2>
          <div class="muted">${escapeHtml(recipeCardMeta(r))}</div>
          ${onTheGoCardExtras(r)}
        </a>`, r);
      }).join("")
    : (section === "washing"
      ? (q || tag)
        ? `<p class="empty">No Washing Up recipes match. <a href="#${recipesHref({ q: "", tag: "" })}">Clear filters</a></p>`
        : subtype === "washing-machine"
          ? `<div class="card empty washing-empty"><h2>No washing machine recipes yet</h2><p>Save your favourite laundry detergent or washing machine cleaner here, and it'll be ready on laundry day.</p><a class="btn btn-primary" href="#/add?kind=washing&amp;subtype=washing-machine">Add a washing machine recipe</a></div>`
          : `<div class="card empty washing-empty"><h2>No dishwasher recipes here yet</h2><p>Add a detergent, rinse aid or cleaner to keep all your washing up in one place.</p><a class="btn btn-primary" href="#/add?kind=washing&amp;subtype=dishwasher">Add a dishwasher recipe</a></div>`
      : section === "base"
      ? `<p class="empty">No stocks, sauces or spice mixes yet. Add your own combination and method, then link it from a meal.</p>`
      : section === "onthego"
        ? `<p class="empty">No On the Go lunches yet. Paste a weekly batch from Instant Pot Chef Bot, or add one.</p>`
        : section === "hellofresh"
        ? `<p class="empty">No Hello Fresh cards saved yet. Tap Scan a card, then photograph the front and back.</p>`
        : `<p class="empty">No recipes yet. Add one from a website, or type it in.</p>`);
  const cardsOrNone = !list.length && (groupMethod || groupType || q) && beforeGroups.length
    ? `<p class="empty group-empty">No recipes match${groupMethod || groupType ? " " + [groupMethod, groupType].filter(Boolean).map(escapeHtml).join(" + ") : ""}${q ? ` “${escapeHtml(state.params.get("q") || "")}”` : ""}. <a href="#${recipesHref({ gm: "", gt: "", q: "" })}">Clear filters</a></p>`
    : cards;
  const headerActions = selectMode
    ? `<button type="button" class="btn btn-small" data-action="cancel-select">Cancel</button>
        <button type="button" class="btn btn-primary btn-small" data-action="export-selected-docx" ${selected.size ? "" : "disabled"}>Export ${selected.size || ""} to Word</button>`
    : `<button type="button" class="btn btn-small" data-action="toggle-select">Select</button>
        <button type="button" class="btn btn-primary btn-small" data-action="add-in-section">Add</button>`;
  const vanLunchHelper = section === "onthego"
    ? `<details class="card van-week-card van-week-compact"${selectMode || state.vanWeekOpen ? " open" : ""}>
        <summary>Week's van lunches</summary>
        <p class="muted">${selectMode
          ? "Tick the lunches you want, then add them. Matching ingredients are merged on the list."
          : "Add every On the Go lunch to the shopping list in one tap. Or tap Select to choose some of them."}</p>
        <button type="button" class="btn btn-primary" data-action="add-van-lunches" data-scope="${selectMode ? "selected" : "all"}" ${(selectMode ? selected.size : list.length) ? "" : "disabled"}>${selectMode ? `Add ${selected.size || ""} selected to the list` : "Add all to the shopping list"}</button>
      </details>`
    : "";
  const hfScanCard = section === "hellofresh"
    ? `<div class="card hf-scan-card">
        <h2>Hello Fresh cards</h2>
        <p class="muted">Photograph the front and back of a recipe card. The phone reads the text for free, and you check it before saving.</p>
        <a class="btn btn-primary btn-big" href="#/hellofresh/scan" data-action="hf-start">Scan a card</a>
        ${hfOfflineNoteHtml()}
      </div>`
    : "";
  const segChip = (key, label) => {
    const clean = key === "washing" ? { picks: "", recent: "", tag: "", gm: "", gt: "", show: "" } : {};
    return `<a class="chip seg-chip${section === key ? " active" : ""}" href="#${recipesHref({ kind: key, subtype: "", ...clean })}" aria-pressed="${section === key}">${label}</a>`;
  };
  const kindToggle = `<div class="chip-scroll recipes-segments" role="group" aria-label="Recipe type">
      ${segChip("meal", "Meals")}${segChip("onthego", "On the Go")}${segChip("hellofresh", "Hello Fresh")}${segChip("base", `<span title="Stocks &amp; sauces">Stocks</span>`)}${segChip("washing", "Washing Up")}
    </div>`;
  const subtypeChips = section === "washing"
    ? `<div class="chips washing-filters" role="group" aria-label="Washing Up type">${[{ value: "", label: "All" }, ...WASHING_SUBTYPES].map((s) => {
        const on = (WASHING_SUBTYPES.some((x) => x.value === subtype) ? subtype : "") === s.value;
        return `<a class="chip${on ? " active" : ""}" href="#/recipes?kind=washing${s.value ? "&subtype=" + s.value : ""}${q ? "&q=" + encodeURIComponent(state.params.get("q") || "") : ""}" aria-pressed="${on}"${on ? ' aria-current="true"' : ""}>${escapeHtml(s.label)}</a>`;
      }).join("")}</div>`
    : section === "base"
    ? `<div class="chip-scroll">${storage.BASE_SUBTYPES.map((s) => {
        const on = subtype === s.value;
        return `<a class="chip${on ? " active" : ""}" href="#${recipesHref({ kind: "base", subtype: on ? "" : s.value })}">${escapeHtml(s.plural)}</a>`;
      }).join("")}</div>`
    : "";
  const exportNotes = selectMode
    ? `<label class="export-notes-opt">
        <input type="checkbox" id="export-notes" ${state.includeNotesInExport !== false ? "checked" : ""}>
        Include notes in the Word file
      </label>`
    : "";
  return `
    <header class="topbar recipes-topbar">
      <div class="recipes-title">
        <h1>${section === "washing" ? "Washing Up" : section === "base" ? "Stocks &amp; sauces" : section === "onthego" ? "On the Go" : section === "hellofresh" ? "Hello Fresh" : "Recipes"}</h1>
        <span class="sub recipes-count">${list.length} saved${selectMode ? " · select to export" : ""}</span>
      </div>
      <div class="recipes-actions">
        ${headerActions}
      </div>
    </header>
    ${selectMode ? "" : `<div class="sync-row"><button type="button" class="btn btn-small sync-recipes-btn" data-action="sync-recipes" title="Send your recipes to someone so they can merge them">Sync recipes</button></div>`}
    ${flashHtml()}
    ${syncFallbackHtml()}
    ${state.recentNotice && state.recentNotice.text ? `<div class="banner recent-notice" role="status"><p>${escapeHtml(state.recentNotice.text)}</p></div>` : ""}
    ${state.recentNotice && state.recentNotice.incomplete ? `<section class="card link-cutoff" role="alert"><p>To get every pick, copy Mariska's whole message and paste it here.</p><form data-cutoff-paste><textarea id="cutoff-paste-input" rows="3" placeholder="Paste the whole picks message here" autocomplete="off" autocapitalize="off" spellcheck="false" aria-label="Paste the whole picks message"></textarea><button type="submit" class="btn btn-primary">Read picks</button></form></section>` : ""}
    <input type="search" id="recipe-search" class="recipes-search" value="${escapeHtml(state.params.get("q") || "")}" placeholder="Search recipes" aria-label="Search recipes">
    ${kindToggle}
    ${subtypeChips}
    ${section === "washing" ? "" : `<div class="chip-scroll recipes-filters" aria-label="Filters">${chips}</div>
    ${groupRows}`}
    ${exportNotes}
    ${hfScanCard}
    ${vanLunchHelper}
    ${cardsOrNone}
  `;
}

/** v27: clearer screen when a #/recipe/… address isn't on this phone. */
function recipeNotFoundHtml() {
  return `<header class="topbar"><h1>Recipe not on this phone</h1></header>
    <div class="card recipe-not-found">
      <p>This link points to a recipe saved on someone else's phone.</p>
      <p>Recipes are stored privately on each person's phone, so copying the address from the browser (it ends in <code>#/recipe/…</code>) won't open their recipe on yours.</p>
      <p>Ask them to open the recipe in the Recipe App and tap <strong>Share recipe</strong> instead. That sends a link with the recipe inside it, which you can open and save.</p>
      <p><a class="btn btn-primary" href="#/recipes">Back to Recipes</a></p>
    </div>`;
}

/** v27: the single-recipe share payload (same fields as before, plus a marker for older apps). */
function recipeSharePayload(recipe) {
  const payload = {
    // Marks it as a shared bundle, not a Choose swipe link, so short links open it as a recipe.
    keepAll: true,
    title: recipe.title,
    servings: recipe.servings,
    method: recipe.method,
    ingredients: recipe.ingredients,
    tags: recipe.tags,
    sourceUrl: recipe.sourceUrl || recipe.source_url || "",
    ...storage.normaliseRecipeKind(recipe),
    ...(isWashing(recipe) && recipe.description ? { description: recipe.description } : {}),
  };
  const comments = storage.normaliseComments(recipe.comments);
  if (comments.length) payload.comments = comments;
  const uses = storage.linkedBases(recipe, state.recipes).map((b) => ({ title: b.title, subtype: b.subtype }));
  if (uses.length) payload.uses = uses;
  return payload;
}

async function buildRecipeShare(recipe) {
  const z = await swipe.encodeBundleZ(recipeSharePayload(recipe));
  const longUrl = `${swipe.APP_BASE_URL}#/add?bundlez=${z}`;
  const shortId = await createShortLink(z);
  const url = shortId ? swipe.shortLinkFor(swipe.APP_BASE_URL, shortId) : longUrl;
  return { url, short: Boolean(shortId), text: `${recipe.title} — open in Recipe App: ${url}` };
}

/** v27: share one recipe with a short link (compressed long link if the short link can't be made). */
async function shareRecipeShort(btn) {
  const recipe = state.recipes.find((r) => r.id === currentRoute().id);
  if (!recipe) return;
  state.recipeShareFallback = "";
  if (btn) btn.disabled = true;
  let built;
  try {
    built = await buildRecipeShare(recipe);
  } finally {
    if (btn) btn.disabled = false;
  }
  const linkNote = built.short ? "" : " The short link couldn't be made, so the longer compressed link is included.";
  if (canShareText()) {
    try {
      await navigator.share({ title: recipe.title, text: built.text });
      state.flash = "Recipe shared." + linkNote;
    } catch (err) {
      // Cancelling the share sheet changes nothing: no clipboard copy, no "copied" message.
      if (err && err.name === "AbortError") { state.flash = ""; render(); return; }
      state.recipeShareFallback = built.text;
      state.flash = "Send the recipe with one of these buttons." + linkNote;
    }
  } else {
    let copied = false;
    try { await navigator.clipboard.writeText(built.text); copied = true; } catch { copied = false; }
    state.recipeShareFallback = built.text;
    state.flash = (copied ? "Share message copied. You can also send it on WhatsApp." : "Send the recipe with one of these buttons.") + linkNote;
  }
  render();
}

/** v27: linked stocks/sauces travel by title; match them to this phone's own by title. */
function componentIdsFromUses(uses) {
  if (!Array.isArray(uses) || !uses.length) return [];
  const ids = [];
  for (const u of uses) {
    const k = titleKey(u && typeof u === "object" ? u.title : u);
    const b = k && state.recipes.find((r) => storage.normaliseRecipeKind(r).kind === "base" && titleKey(r.title) === k);
    if (b && !ids.includes(b.id)) ids.push(b.id);
  }
  return ids;
}


/* ---- v32: source website links ---- */
function sourceBoxHtml(recipe, info) {
  if (info && info.kind === "baby") return "";
  const href = librarySync.sourceHref(recipe.source_url || recipe.sourceUrl);
  const host = librarySync.sourceHost(href);
  if (!href || !host) return "";
  return `<div class="source-box"><span class="source-box-label">Source:</span> <a class="source-link" href="${escapeHtml(href)}" target="_blank" rel="noopener noreferrer">${escapeHtml(host)} <span aria-hidden="true">↗</span></a></div>`;
}

function cardSourceLinkHtml(recipe) {
  const href = librarySync.sourceHref(recipe.source_url || recipe.sourceUrl);
  const host = librarySync.sourceHost(href);
  if (!href || !host) return "";
  return `<a class="card-source-link" href="${escapeHtml(href)}" target="_blank" rel="noopener noreferrer" aria-label="Open source website ${escapeHtml(host)} for ${escapeHtml(recipe.title)}">${escapeHtml(host)} <span aria-hidden="true">↗</span></a>`;
}

function recipeCardWithSource(cardHtml, recipe) {
  const link = cardSourceLinkHtml(recipe);
  if (!link) return cardHtml;
  return `<div class="recipe-card-wrap">${cardHtml}${link}</div>`;
}


/* ---- v32: one-tap "Sync recipes" merge link ---- */

async function buildLibrarySyncShare() {
  await refresh();
  const payload = librarySync.buildLibrarySyncPayload(state.recipes, String(state.settings?.choose_from || "").trim());
  const z = await swipe.encodeBundleZ(payload);
  const longUrl = `${swipe.APP_BASE_URL}#/add?bundlez=${z}`;
  const shortId = z.length <= librarySync.SHORT_MAX_Z ? await createShortLink(z) : "";
  const url = shortId ? swipe.shortLinkFor(swipe.APP_BASE_URL, shortId) : longUrl;
  const n = payload.recipes.length;
  const text = `My recipes (${n}) — open this link in Recipe App to add any you don't have yet. Nothing on your phone gets deleted:\n${url}`;
  return { payload, z, url, short: Boolean(shortId), text, count: n };
}

async function shareLibrarySync(btn) {
  state.syncShareFallback = "";
  if (btn) btn.disabled = true;
  let built;
  try {
    built = await buildLibrarySyncShare();
  } catch (err) {
    if (btn) btn.disabled = false;
    state.flash = "Couldn't make the sync link. Try again.";
    render();
    return;
  }
  if (btn) btn.disabled = false;
  if (!built.count) {
    state.flash = "You have no recipes to sync yet.";
    render();
    return;
  }
  if (!built.short && built.z.length > librarySync.LONG_LINK_MAX) {
    state.flash = navigator.onLine === false
      ? "You're offline, so the sync link can't be made. Try again when you're online."
      : "The sync link couldn't be made right now. Try again in a moment.";
    render();
    return;
  }
  const linkNote = built.short ? "" : " The short link couldn't be made, so the longer compressed link is included.";
  if (canShareText()) {
    try {
      await navigator.share({ title: "Sync recipes", text: built.text });
      state.flash = "Sync link ready to send." + linkNote;
    } catch (err) {
      if (err && err.name === "AbortError") { state.flash = ""; render(); return; }
      state.syncShareFallback = built.text;
      state.flash = "Send the sync link with one of these buttons." + linkNote;
    }
  } else {
    let copied = false;
    try { await navigator.clipboard.writeText(built.text); copied = true; } catch { copied = false; }
    state.syncShareFallback = built.text;
    state.flash = (copied ? "Sync message copied. You can also send it on WhatsApp." : "Send the sync link with one of these buttons.") + linkNote;
  }
  render();
}

function syncFallbackHtml() {
  if (!state.syncShareFallback) return "";
  return `<div class="share-fallback-bar sync-share-fallback">
      <a class="btn" href="${escapeHtml(swipe.whatsappHref(state.syncShareFallback))}" target="_blank" rel="noopener">Send on WhatsApp</a>
      <button type="button" class="btn" data-action="sync-share-copy">Copy message</button>
    </div>`;
}

async function openLibrarySync(parsed) {
  await refresh();
  const incoming = parsed.recipes.filter((r) => r && typeof r === "object" && String(r.title || "").trim());
  const plan = librarySync.planLibraryMerge(incoming, state.recipes);
  state.librarySync = { recipes: incoming, from: String(parsed.from || "").trim().slice(0, 40), plan, merging: false };
  await storage.clearPendingShare();
  if (location.hash === "#/recipes/sync") render();
  else go("/recipes/sync");
  return true;
}

function librarySyncView() {
  const ls = state.librarySync;
  if (!ls) return `<header class="topbar"><h1>Sync shared recipes</h1></header><p class="empty">Open a Sync recipes link to see it here.</p><p><a class="btn" href="#/recipes">Go to Recipes</a></p>`;
  const total = ls.plan.total;
  const nNew = ls.plan.news.length;
  const dup = ls.plan.duplicates.length;
  const newList = ls.plan.news.length
    ? `<details class="sync-new-list"><summary>See the ${nNew} new recipe${nNew === 1 ? "" : "s"}</summary><ul>${ls.plan.news.map((r) => `<li>${escapeHtml(r.title)}</li>`).join("")}</ul></details>`
    : "";
  return `
    <header class="topbar"><div>
      <h1>Sync shared recipes</h1>
      ${ls.from ? `<div class="sub">From ${escapeHtml(ls.from)}</div>` : ""}
    </div></header>
    ${flashHtml()}
    <section class="card sync-preview">
      <p class="sync-total"><strong>${total}</strong> recipe${total === 1 ? "" : "s"} in this link</p>
      <ul class="sync-counts">
        <li><strong>${nNew}</strong> new — will be added</li>
        <li><strong>${dup}</strong> already on this phone — will be skipped</li>
      </ul>
      <p class="sync-safe">Nothing on your phone will be deleted.</p>
      ${newList}
    </section>
    <div class="toolbar">
      ${nNew
        ? `<button type="button" class="btn btn-primary" data-action="library-sync-merge" ${ls.merging ? "disabled" : ""}>Merge ${nNew} new recipe${nNew === 1 ? "" : "s"}</button>`
        : `<p class="sync-none">All recipes are already on your phone.</p>`}
      <a class="btn" href="#/recipes">${nNew ? "Cancel" : "Back to Recipes"}</a>
    </div>`;
}

/** Add only the new recipes. Never deletes or changes anything already on this phone. */
async function mergeLibrarySync() {
  const ls = state.librarySync;
  if (!ls || ls.merging) return;
  ls.merging = true;
  await refresh();
  // Re-check against what is on the phone now, in case something changed since the preview.
  const plan = librarySync.planLibraryMerge(ls.recipes, state.recipes);
  const existingIds = new Set(state.recipes.map((r) => r.id));
  let added = 0;
  for (const r of plan.news) {
    const draft = draftFromParsed(r, "sync");
    const id = r.id && !existingIds.has(r.id) ? String(r.id) : undefined;
    const saved = await storage.saveRecipe({
      ...draft,
      ...(id ? { id } : {}),
      kind: r.kind || draft.kind || "meal",
      ...(Array.isArray(r.componentIds) ? { componentIds: r.componentIds } : {}),
      ...(Array.isArray(r.groupMethods) && Array.isArray(r.groupTypes) ? { groupMethods: r.groupMethods, groupTypes: r.groupTypes, groupTagsManual: Boolean(r.groupTagsManual) } : {}),
    });
    const sid = saved && typeof saved === "object" ? saved.id : saved;
    if (sid) existingIds.add(sid);
    added += 1;
  }
  const skipped = plan.total - added;
  await refresh();
  state.librarySync = null;
  const msg = librarySync.mergeFlash(added, skipped);
  if (location.hash === "#/recipes") render();
  else go("/recipes");
  setTimeout(() => { state.flash = msg; render(); }, 0);
}

// ---------- v41: calorie estimates and calorie targets ----------
async function ensureKcalTable() {
  if (state.kcalTable || state.kcalLoading) return;
  state.kcalLoading = true;
  try {
    const res = await fetch("./data/kcal-uk.json");
    if (res.ok) state.kcalTable = calories.buildIndex(await res.json());
  } catch {
    state.kcalTable = null;
  } finally {
    state.kcalLoading = false;
  }
  const r = currentRoute();
  if (state.kcalTable && r.view === "recipe") render();
}

function kcalShownIngredients(recipe, servings) {
  const scaled = scaleIngredients(recipe.ingredients, recipe.servings, servings);
  return calories.applySessionTrim(scaled, state.kcalTrim[recipe.id]);
}

function kcalAmountText(ing) {
  const c = convertIng(ing);
  const blank = ing.quantity == null || ing.quantity === "" || (Number(ing.quantity) === 0 && !String(ing.unit || "").trim());
  const q = blank ? "" : c.display;
  return [q, c.name].filter(Boolean).join(" ");
}

function kcalPanelHtml(recipe, info, servings, shownIngredients) {
  if (isWashing(recipe) || (info && info.kind === "washing")) return "";
  if (!state.kcalTable) {
    void ensureKcalTable();
    return "";
  }
  const est = calories.estimateRecipe(shownIngredients, servings, state.kcalTable, state.kcalFixes);
  if (!est.lines.length) return "";
  const trim = state.kcalTrim[recipe.id];
  const open = Boolean(state.kcalOpen[recipe.id]);
  const baby = info.kind === "baby";
  const perLabel = info.kind === "base" ? "for the whole batch" : "per serving";
  const perValue = info.kind === "base" ? est.totalKcal : est.perServing;
  const fixBtn = (l) => `<button type="button" class="link-btn kcal-fix-btn" data-action="kcal-fix-open" data-id="${escapeHtml(recipe.id)}" data-index="${l.index}" aria-label="Fix ${escapeHtml(kcalAmountText(shownIngredients[l.index]) || l.ing.name)}">Fix</button>`;
  const lineText = (l) => escapeHtml(kcalAmountText(shownIngredients[l.index]) || l.ing.name);
  const rows = est.lines.filter((l) => l.counted).map((l) => `
        <li class="kcal-line${l.fixed ? " is-fixed" : ""}"><span class="kcal-line-name">${lineText(l)}${l.assumed ? `<span class="kcal-assumed">${escapeHtml(l.assumed)}</span>` : ""}${l.fixed ? `<span class="kcal-assumed">Fixed by you${l.food ? `: ${escapeHtml(l.food.name)}` : ""}</span>` : (l.food && l.counted && l.basis !== "your kcal" ? "" : "")}</span><span class="kcal-line-val">≈ ${calories.roundKcal(l.kcal)} kcal ${fixBtn(l)}</span></li>`).join("");
  const ncLines = est.lines.filter((l) => !l.counted);
  const nc = ncLines.length
    ? `<div class="kcal-nc"><span>Not counted:</span><ul class="kcal-nc-lines">${ncLines.map((l) => `<li><span>${lineText(l)} <span class="muted">(${escapeHtml(l.reason || "")})</span></span>${fixBtn(l)}</li>`).join("")}</ul></div>` : "";
  const conf = est.lowConfidence
    ? `<p class="kcal-confidence">More than 1 in 5 ingredient lines could not be counted, so this estimate may be low.</p>` : "";
  const breakdown = open ? `
      <div class="kcal-breakdown" id="kcal-breakdown">
        <ul class="kcal-lines">${rows}</ul>
        <p class="kcal-total">Total ≈ ${calories.roundKcal(est.totalKcal)} kcal${est.proteinCounted > 0 ? ` · ≈ ${calories.roundProtein(est.totalProtein)} g protein` : ""} (estimate)${info.kind === "base" ? "" : ` · Serves ${escapeHtml(servings)}`}</p>
        ${nc}
        ${conf}
        ${kcalFixPanelHtml(recipe, shownIngredients)}
        <p class="kcal-credit">${escapeHtml(calories.CREDIT)}. Amounts are worked out from the ingredient lines using typical weights, so treat them as estimates.</p>
      </div>` : "";
  const targetValue = state.kcalTarget[recipe.id] ?? "";
  const targetHtml = baby ? "" : `
      <form class="kcal-target" data-form="kcal-target" data-id="${escapeHtml(recipe.id)}">
        <label for="kcal-target-input">Calorie target <span class="muted">(kcal per person)</span></label>
        <div class="kcal-target-row">
          <input id="kcal-target-input" name="target" type="number" inputmode="numeric" min="50" max="3000" step="10" placeholder="400" value="${escapeHtml(targetValue)}">
          <button type="submit" class="btn btn-primary">Fit recipe</button>
        </div>
      </form>
      ${kcalResultHtml(recipe, info, servings)}`;
  return `
    <section class="kcal-panel card" id="kcal-panel" aria-label="Calorie estimate">
      <p class="kcal-estimate">≈ ${calories.roundKcal(perValue)} kcal ${perLabel}${est.proteinCounted > 0 ? ` · ≈ ${calories.roundProtein(est.proteinPerServing)} g protein ${perLabel}` : ""} <span class="muted">(estimate)</span></p>
      ${trim ? `<p class="kcal-trim-note">Showing lighter amounts for a target of ${escapeHtml(trim.target)} kcal per person (estimate). <button type="button" class="link-btn" data-action="kcal-back-original" data-id="${escapeHtml(recipe.id)}">Back to original</button></p>` : ""}
      <button type="button" class="link-btn kcal-toggle" data-action="kcal-toggle" data-id="${escapeHtml(recipe.id)}" aria-expanded="${open ? "true" : "false"}" aria-controls="kcal-breakdown">${open ? "Hide how this is worked out" : "How is this worked out?"}</button>
      ${breakdown}
      ${baby ? `<p class="kcal-credit">${escapeHtml(calories.CREDIT)}.</p>` : targetHtml}
      ${baby || targetHtml ? "" : ""}
    </section>`;
}



function kcalFixReadInputs() {
  const fx = state.kcalFix;
  if (!fx) return;
  const q = document.getElementById("kcal-fix-search");
  const a = document.getElementById("kcal-fix-amount");
  const u = document.getElementById("kcal-fix-amount-unit");
  const k = document.getElementById("kcal-fix-kcal");
  if (q) fx.query = q.value;
  if (a) fx.amount = a.value;
  if (u) fx.amountUnit = u.value;
  if (k) fx.kcal = k.value;
}

// ---------- v43: tap-to-fix ----------
function kcalFixPanelHtml(recipe, shownIngredients) {
  const fx = state.kcalFix;
  if (!fx || fx.recipeId !== recipe.id || !state.kcalTable) return "";
  const ing = shownIngredients[fx.index];
  if (!ing) return "";
  const key = calories.fixKey(ing.name);
  const saved = state.kcalFixes[key];
  const results = calories.searchFoods(fx.query, state.kcalTable, 25);
  const chosen = fx.food ? state.kcalTable.byKey.get(fx.food) : null;
  return `
        <div class="kcal-fix card" id="kcal-fix" role="dialog" aria-label="Fix calorie line">
          <p class="kcal-subhead">Fix: ${escapeHtml(kcalAmountText(ing) || ing.name)}</p>
          <p class="hint">Remembered for "${escapeHtml(ing.name)}" in every recipe.</p>
          <label for="kcal-fix-search">Food from the calorie table</label>
          <input id="kcal-fix-search" type="search" autocomplete="off" placeholder="Search foods, e.g. cream" value="${escapeHtml(fx.query)}">
          ${chosen ? `<p class="kcal-fix-chosen">Chosen: <strong>${escapeHtml(chosen.name)}</strong> (${escapeHtml(chosen.kcal)} kcal/100 g)</p>` : ""}
          <ul class="kcal-fix-results" id="kcal-fix-results">
            ${results.map((f) => `<li><button type="button" class="kcal-fix-option${fx.food === f.key ? " is-chosen" : ""}" data-action="kcal-fix-pick" data-food="${escapeHtml(f.key)}">${escapeHtml(f.name)} <span class="muted">${escapeHtml(f.kcal)} kcal/100 g</span></button></li>`).join("") || `<li class="muted">No foods match.</li>`}
          </ul>
          <div class="kcal-fix-row">
            <label for="kcal-fix-amount">Amount (optional)</label>
            <input id="kcal-fix-amount" type="number" inputmode="decimal" min="0" step="any" value="${escapeHtml(fx.amount)}">
            <select id="kcal-fix-amount-unit" aria-label="Amount unit"><option value="g"${fx.amountUnit === "g" ? " selected" : ""}>g</option><option value="ml"${fx.amountUnit === "ml" ? " selected" : ""}>ml</option></select>
          </div>
          <div class="kcal-fix-row">
            <label for="kcal-fix-kcal">Or kcal for this line</label>
            <input id="kcal-fix-kcal" type="number" inputmode="decimal" min="0" step="any" value="${escapeHtml(fx.kcal)}">
          </div>
          <p class="kcal-warning" id="kcal-fix-error" ${fx.error ? "" : "hidden"}>${escapeHtml(fx.error || "")}</p>
          <div class="toolbar kcal-actions">
            <button type="button" class="btn btn-primary" data-action="kcal-fix-save" data-id="${escapeHtml(recipe.id)}">Save fix</button>
            <button type="button" class="btn" data-action="kcal-fix-cancel">Cancel</button>
            ${saved ? `<button type="button" class="btn" data-action="kcal-fix-clear" data-id="${escapeHtml(recipe.id)}">Remove fix</button>` : ""}
          </div>
        </div>`;
}

function kcalFixQty(ing) {
  if (!ing || ing.quantity == null || ing.quantity === "") return null;
  const q = Number(ing.quantity);
  return Number.isFinite(q) ? q : null;
}

function kcalResultHtml(recipe, info, servings) {
  const res = state.kcalResult[recipe.id];
  if (!res) return "";
  if (res.error) return `<p class="kcal-warning" role="alert">${escapeHtml(res.error)}</p>`;
  const changed = new Map(res.changes.map((c) => [c.index, c]));
  const lines = res.ingredients.map((ing, i) => {
    const c = changed.get(i);
    if (!c) {
      const blank = ing.quantity == null || ing.quantity === "" || (Number(ing.quantity) === 0 && !String(ing.unit || "").trim());
      return blank ? `<li>${escapeHtml(ing.name)}</li>` : `<li>${escapeHtml(kcalAmountText(ing))}</li>`;
    }
    const oldIng = convertIng({ ...ing, quantity: c.oldQty });
    const newIng = convertIng({ ...ing, quantity: c.newQty });
    return `<li class="kcal-changed"><strong>${escapeHtml(ing.name)}</strong> ${escapeHtml(oldIng.display || calories.formatAmount(c.oldQty))} → ${escapeHtml(newIng.display || calories.formatAmount(c.newQty))}</li>`;
  }).join("");
  const swaps = res.swaps.length
    ? `<div class="kcal-swaps"><p class="kcal-subhead">Lighter swaps (suggestions only)</p><ul>${res.swaps.map((sw) => `<li>${escapeHtml(sw.text)}</li>`).join("")}</ul></div>` : "";
  const status = res.alreadyUnder
    ? `<p class="kcal-status">This recipe is already about ${calories.roundKcal(res.beforePerServing)} kcal per serving (estimate), at or under your target.</p>`
    : (res.warning ? `<p class="kcal-warning" role="alert">${escapeHtml(res.warning)}</p>` : "");
  const unchanged = !res.changes.length && !res.alreadyUnder && !res.warning
    ? `<p class="kcal-status">Nothing could be reduced without spoiling the dish.</p>` : "";
  return `
      <div class="kcal-result" id="kcal-result">
        <p class="kcal-subhead">Calorie target: ${escapeHtml(res.target)} kcal per person</p>
        <p class="kcal-before-after">Before ≈ ${calories.roundKcal(res.beforePerServing)} kcal per serving → after ≈ <strong>${calories.roundKcal(res.afterPerServing)} kcal</strong> per serving <span class="muted">(estimates)</span></p>
        ${status}${unchanged}
        <ul class="kcal-result-lines">${lines}</ul>
        ${swaps}
        <p class="hint">${escapeHtml(calories.METHOD_NOTE)}</p>
        ${res.changes.length ? `<div class="toolbar kcal-actions">
          <button type="button" class="btn btn-primary" data-action="kcal-use-now" data-id="${escapeHtml(recipe.id)}">Use for now</button>
          <button type="button" class="btn" data-action="kcal-save-light" data-id="${escapeHtml(recipe.id)}">Save as Light recipe</button>
          <button type="button" class="btn" data-action="kcal-add-list" data-id="${escapeHtml(recipe.id)}">Add to shopping list</button>
        </div>` : ""}
        <button type="button" class="link-btn" data-action="kcal-close-result" data-id="${escapeHtml(recipe.id)}">Close</button>
      </div>`;
}

function kcalRunTarget(recipe, rawTarget) {
  const info = storage.normaliseRecipeKind(recipe);
  const servings = state.servings || recipe.servings || (info.kind === "base" ? 1 : 4);
  const target = Number(String(rawTarget ?? "").replace(",", "."));
  state.kcalTarget[recipe.id] = String(rawTarget ?? "");
  if (!Number.isFinite(target) || target <= 0) {
    state.kcalResult[recipe.id] = { error: "Enter a calorie target per person, for example 400." };
    return;
  }
  const shown = kcalShownIngredients(recipe, servings);
  // Trim from what is shown; if a session trim is active, start again from the original amounts.
  const original = scaleIngredients(recipe.ingredients, recipe.servings, servings);
  const result = calories.trimToTarget(recipe, original, servings, target, state.kcalTable, state.kcalFixes);
  state.kcalResult[recipe.id] = { ...result, servings, original };
  void shown;
}

// ---------- v42: meal photos ----------
const mealUrls = new Set();

function mealUrl(blob) {
  if (!blob) return "";
  const url = URL.createObjectURL(blob);
  mealUrls.add(url);
  return url;
}

function revokeMealUrls() {
  for (const u of mealUrls) URL.revokeObjectURL(u);
  mealUrls.clear();
}

async function loadMealPhotos(recipeId) {
  try {
    state.mealPhotos[recipeId] = await storage.listMealPhotos(recipeId);
  } catch {
    state.mealPhotos[recipeId] = [];
  }
}

async function loadMealThumbs() {
  try {
    state.mealThumbs = await storage.latestMealPhotoThumbs();
  } catch {
    state.mealThumbs = {};
  }
}


function editorialTone(recipe) {
  const info = storage.normaliseRecipeKind(recipe || {});
  if (info.kind === "base") return "tone-forest";
  if (info.kind === "washing") return "tone-butter";
  const key = String(recipe?.id || recipe?.title || "");
  let h = 0;
  for (let i = 0; i < key.length; i++) h = ((h * 31) + key.charCodeAt(i)) >>> 0;
  return ["tone-sage", "tone-forest", "tone-butter"][h % 3];
}

function editorialKindKicker(recipe) {
  const info = storage.normaliseRecipeKind(recipe || {});
  if (info.kind === "onthego") return "On the Go";
  if (info.kind === "hellofresh") return "Hello Fresh";
  if (info.kind === "base") return "Stocks & sauces";
  if (info.kind === "washing") return "Washing Up";
  if (info.kind === "baby") return info.ageLabel || "Weaning";
  return "Meals";
}

function editorialHeroHtml(recipe) {
  const tone = editorialTone(recipe);
  const kicker = editorialKindKicker(recipe);
  return `<div class="editorial-hero ${tone}" aria-hidden="true">
    <span class="editorial-hero-kicker">${escapeHtml(kicker)}</span>
    <span class="editorial-hero-title">${escapeHtml(recipe.title || "")}</span>
  </div>`;
}

function editorialCardBlockHtml(recipe) {
  if (storage.cleanRecipeImage(recipe?.image)) return "";
  const tone = editorialTone(recipe);
  const kicker = editorialKindKicker(recipe);
  return `<div class="editorial-card-block ${tone}" aria-hidden="true">
    <span class="editorial-card-kicker">${escapeHtml(kicker)}</span>
    <span class="editorial-card-title">${escapeHtml(recipe.title || "")}</span>
  </div>`;
}

function mealPhotoSectionHtml(recipe) {
  if (isWashing(recipe)) return "";
  const photos = state.mealPhotos[recipe.id];
  if (!photos) {
    void loadMealPhotos(recipe.id).then(() => {
      if (currentRoute().view === "recipe" && currentRoute().id === recipe.id) render();
    });
  }
  const list = photos || [];
  const latest = list[0];
  const older = list.slice(1);
  const menuOpen = state.mealMenuOpen === recipe.id;
  const hasCardImg = Boolean(storage.cleanRecipeImage(recipe.image));
  const banner = latest ? `
      <div class="editorial-photo-wrap">
        <button type="button" class="meal-banner-btn" data-action="meal-photo-open" data-id="${escapeHtml(latest.id)}" data-recipe="${escapeHtml(recipe.id)}" aria-label="Open meal photo from ${escapeHtml(mealPhotos.ukPhotoDate(latest.taken_at))}">
          <img class="meal-banner" src="${mealUrl(latest.blob)}" alt="Meal photo from ${escapeHtml(mealPhotos.ukPhotoDate(latest.taken_at))}">
        </button>
        <div class="editorial-photo-cap">
          <small>${escapeHtml(editorialKindKicker(recipe))}</small>
          <span class="meal-banner-date">${escapeHtml(mealPhotos.ukPhotoDate(latest.taken_at))}</span>
        </div>
      </div>` : (hasCardImg ? "" : editorialHeroHtml(recipe));
  const strip = older.length ? `
      <div class="meal-strip" aria-label="Older meal photos">
        ${older.map((ph) => `
          <button type="button" class="meal-strip-item" data-action="meal-photo-open" data-id="${escapeHtml(ph.id)}" data-recipe="${escapeHtml(recipe.id)}">
            <img src="${mealUrl(ph.thumb || ph.blob)}" alt="Meal photo from ${escapeHtml(mealPhotos.ukPhotoDate(ph.taken_at))}" loading="lazy">
            <span>${escapeHtml(mealPhotos.ukPhotoDate(ph.taken_at))}</span>
          </button>`).join("")}
      </div>` : "";
  return `
    <section class="meal-photos" id="meal-photos">
      ${banner}
      ${strip}
      <div class="meal-add">
        <button type="button" class="btn btn-small" data-action="meal-photo-menu" data-id="${escapeHtml(recipe.id)}" aria-expanded="${menuOpen ? "true" : "false"}">📷 Add meal photo</button>
        ${menuOpen ? `<div class="meal-add-menu" role="group" aria-label="Add meal photo">
          <button type="button" class="btn btn-small" data-action="meal-photo-camera" data-id="${escapeHtml(recipe.id)}">Take photo</button>
          <button type="button" class="btn btn-small" data-action="meal-photo-gallery" data-id="${escapeHtml(recipe.id)}">Choose from gallery</button>
        </div>` : ""}
      </div>
      ${state.mealBusy === recipe.id ? `<p class="hint">Saving photo…</p>` : ""}
      <input type="file" id="meal-photo-camera" accept="image/*" capture="environment" class="meal-file-input" tabindex="-1" aria-hidden="true" data-recipe="${escapeHtml(recipe.id)}">
      <input type="file" id="meal-photo-gallery" accept="image/*" class="meal-file-input" tabindex="-1" aria-hidden="true" data-recipe="${escapeHtml(recipe.id)}">
    </section>`;
}

function mealViewerHtml() {
  const v = state.mealViewer;
  if (!v) return "";
  const photos = state.mealPhotos[v.recipeId] || [];
  if (!photos.length) return "";
  const i = Math.min(Math.max(0, v.index), photos.length - 1);
  const ph = photos[i];
  return `
    <div class="meal-viewer" id="meal-viewer" role="dialog" aria-modal="true" aria-label="Meal photo">
      <div class="meal-viewer-top">
        <span class="meal-viewer-count">${i + 1} / ${photos.length}</span>
        <button type="button" class="btn btn-small meal-viewer-close" data-action="meal-viewer-close">Close</button>
      </div>
      <div class="meal-viewer-stage" id="meal-viewer-stage">
        <img src="${mealUrl(ph.blob)}" alt="Meal photo from ${escapeHtml(mealPhotos.ukPhotoDate(ph.taken_at))}">
      </div>
      <div class="meal-viewer-bottom">
        <button type="button" class="btn meal-viewer-arrow" data-action="meal-viewer-prev" ${i === 0 ? "disabled" : ""} aria-label="Newer photo">‹</button>
        <span class="meal-viewer-date">${escapeHtml(mealPhotos.ukPhotoDate(ph.taken_at))}</span>
        <button type="button" class="btn meal-viewer-arrow" data-action="meal-viewer-next" ${i >= photos.length - 1 ? "disabled" : ""} aria-label="Older photo">›</button>
      </div>
      <div class="meal-viewer-actions">
        <button type="button" class="btn btn-danger" data-action="meal-photo-delete" data-id="${escapeHtml(ph.id)}" data-recipe="${escapeHtml(v.recipeId)}">Delete photo</button>
      </div>
    </div>`;
}

function cookPhotoPromptHtml() {
  const pr = state.cookPhotoPrompt;
  if (!pr) return "";
  if (isWashing(state.recipes.find((r) => r.id === pr.recipeId))) return "";
  return `
    <div class="meal-prompt-backdrop" id="cook-photo-prompt" role="dialog" aria-modal="true" aria-labelledby="cook-photo-title">
      <div class="card meal-prompt">
        <h2 id="cook-photo-title">Take a photo of your meal?</h2>
        <div class="toolbar">
          <button type="button" class="btn btn-primary" data-action="cook-photo-take">Take photo</button>
          <button type="button" class="btn" data-action="cook-photo-skip">Not now</button>
        </div>
        <input type="file" id="cook-photo-camera" accept="image/*" capture="environment" class="meal-file-input" tabindex="-1" aria-hidden="true" data-recipe="${escapeHtml(pr.recipeId)}">
        <input type="file" id="cook-photo-gallery" accept="image/*" class="meal-file-input" tabindex="-1" aria-hidden="true" data-recipe="${escapeHtml(pr.recipeId)}">
        <button type="button" class="link-btn" data-action="cook-photo-gallery">Choose from gallery instead</button>
      </div>
    </div>`;
}

function mealThumbHtml(recipeId) {
  const t = state.mealThumbs && state.mealThumbs[recipeId];
  if (!t) return "";
  return `<img class="meal-card-thumb" src="${mealUrl(t.thumb)}" alt="" loading="lazy" decoding="async">`;
}

function addMealThumbsToCards(root) {
  if (!state.mealThumbs) {
    void loadMealThumbs().then(() => render());
    return;
  }
  root.querySelectorAll("a.recipe-card[href^='#/recipe/']").forEach((card) => {
    const id = decodeURIComponent(card.getAttribute("href").slice("#/recipe/".length).split(/[/?]/)[0]);
    if (!state.mealThumbs[id] || card.querySelector(".meal-card-thumb")) return;
    if (isWashing(state.recipes.find((r) => r.id === id))) return;
    card.classList.add("has-meal-thumb");
    const fallback = card.querySelector(":scope > .editorial-card-block");
    if (fallback) fallback.remove();
    // Sit beside the title, below the Hello Fresh card thumbnail if the card has one.
    const hf = card.querySelector(":scope > .recipe-thumb");
    if (hf) hf.insertAdjacentHTML("afterend", mealThumbHtml(id));
    else card.insertAdjacentHTML("afterbegin", mealThumbHtml(id));
  });
}

async function saveMealPhotoFile(recipeId, file) {
  if (!file || !recipeId) return;
  state.mealBusy = recipeId;
  render();
  try {
    const out = await mealPhotos.compressMealPhoto(file);
    await storage.addMealPhoto(recipeId, { blob: out.blob, thumb: out.thumb, width: out.width, height: out.height, taken_at: new Date(file.lastModified || Date.now()).toISOString() });
    await loadMealPhotos(recipeId);
    await loadMealThumbs();
    state.flash = `Meal photo saved (${Math.round(out.blob.size / 1024)} KB).`;
  } catch (err) {
    state.flash = mealPhotos.isQuotaError(err) ? mealPhotos.QUOTA_MESSAGE : `The photo could not be saved. ${err && err.message ? err.message : ""}`.trim();
  } finally {
    state.mealBusy = "";
    state.mealMenuOpen = null;
    render();
  }
}

function recipeView(id) {
  const recipe = state.recipes.find((r) => r.id === id);
  if (!recipe) return recipeNotFoundHtml();
  const info = storage.normaliseRecipeKind(recipe);
  const uses = storage.linkedBases(recipe, state.recipes);
  const servings = state.servings || recipe.servings || (info.kind === "base" ? 1 : 4);
  const washing = info.kind === "washing";
  const shownBase = washing ? (recipe.ingredients || []) : kcalShownIngredients(recipe, servings);
  const scaled = washing ? shownBase.map((ing) => ({ ...ing, display: washingQuantity(ing.quantity, ing.unit, formatQuantity(ing.quantity, ing.unit)) })) : shownBase.map(convertIng);
  const methodText = washing ? String(recipe.method || "") : convertMethodText(recipe.method || "", unitsSystem());
  const ings = scaled.map((ing, i) => `
    <label class="ingredient-line${ing._trimmed ? " kcal-trimmed-line" : ""}">
      <input type="checkbox" data-ing="${i}" ${ing._skip ? "" : "checked"}>
      <span><strong>${escapeHtml(ing.display)}</strong> ${escapeHtml(ing.name)}${ing.note ? `<span class="item-source"> ${escapeHtml(ing.note)}</span>` : ""}</span>
    </label>`).join("");
  const subBits = [
    washing ? [storage.kindLabel(recipe), ...(recipe.tags || [])].join(" · ")
    : info.kind === "baby" ? (info.ageLabel || storage.babyStageLabel(info.stageId) || "Weaning recipe")
      : (info.kind === "base" ? storage.kindLabel(recipe) : ((recipe.tags || []).join(" · ") || "Untagged")),
  ].filter(Boolean);
  const babySourceHtml = info.kind === "baby"
    ? `<p class="weaning-recipe-source">${recipe.source_url ? `Source: <a href="${escapeHtml(recipe.source_url)}" target="_blank" rel="noopener">${escapeHtml(recipe.source_url)}</a>` : "Source not recorded."}${info.checkedDate ? ` · Checked ${escapeHtml(info.checkedDate)}` : ""}</p>`
    : "";
  const babyDisclaimer = info.kind === "baby" && state.weaning ? disclaimerHtml(state.weaning, "top") : (info.kind === "baby" ? `<p class="weaning-disclaimer">${escapeHtml(disclaimerText(state.weaning) || "General guidance from the NHS, not medical advice. Ask your health visitor or GP about your baby, especially with allergies or medical conditions.")}</p>` : "");
  const usesHtml = uses.length
    ? `<p class="uses-line">Uses: ${uses.map((b) => `<a href="#/recipe/${b.id}">${escapeHtml(b.title)}</a>`).join(", ")}</p>`
    : "";
  const onTheGoHtml = washing
    ? (info.kitNeeded || info.storageNote ? `<div class="card otg-detail">${info.kitNeeded ? `<div class="otg-line"><span class="otg-label">Kit needed</span> ${escapeHtml(info.kitNeeded)}</div>` : ""}${info.storageNote ? `<div class="otg-line"><span class="otg-label">Storage</span> ${escapeHtml(info.storageNote)}</div>` : ""}</div>` : "")
    : info.kind === "onthego" ? onTheGoDetailHtml(recipe) : (info.kind === "hellofresh" ? hellofreshDetailHtml(recipe) : "");
  const alsoHtml = (info.kind === "meal" && uses.length)
    ? `<div class="card" id="base-box">${uses.map((b) => `
        <label class="ingredient-line">
          <input type="checkbox" data-base="${escapeHtml(b.id)}">
          <span>Also add ingredients for <strong>${escapeHtml(b.title)}</strong></span>
        </label>`).join("")}</div>`
    : "";
  const amountHtml = washing
    ? `<div class="yield-block"><p class="yield-line">${escapeHtml(washingYield(recipe))}</p></div>`
    : info.kind === "base"
    ? `<div class="yield-block">
        ${info.yieldText ? `<p class="yield-line">Makes ${escapeHtml(info.yieldText)}</p>` : ""}
        ${info.storageNote ? `<p class="storage-note">${escapeHtml(info.storageNote)}</p>` : ""}
      </div>`
    : `<div class="servings">
      <button type="button" data-action="servings" data-delta="-1" aria-label="Fewer servings">−</button>
      <span>Serves ${escapeHtml(servings)}</span>
      <button type="button" data-action="servings" data-delta="1" aria-label="More servings">+</button>
    </div>`;
  return `
    <header class="topbar">
      <div>
        ${info.kind === "baby" ? `<p class="back-link"><a href="#/weaning/recipes">Weaning recipes</a></p>` : ""}
        ${info.kind === "onthego" ? `<p class="back-link"><a href="#/recipes?kind=onthego">Instant Pot On the Go</a></p>` : ""}
        ${washing ? `<p class="back-link"><a href="#/recipes?kind=washing&subtype=${escapeHtml(info.subtype)}">Washing Up</a></p>` : ""}
        ${info.kind === "hellofresh" ? `<p class="back-link"><a href="#/recipes?kind=hellofresh">Hello Fresh</a></p>` : ""}
        <h1>${escapeHtml(recipe.title)}</h1>
        <div class="sub">${escapeHtml(subBits.join(" · "))}</div>
        ${washing ? "" : pickedLineHtml(recipe)}
      </div>
      ${washing ? "" : unitsToggleHtml()}
    </header>
    ${flashHtml()}
    ${washing && !storage.cleanRecipeImage(recipe.image) ? editorialHeroHtml(recipe) : mealPhotoSectionHtml(recipe)}
    <div class="recipe-cook-actions">
      <a class="btn btn-primary" href="#/recipe/${escapeHtml(recipe.id)}/cook">${washing ? "Step by step" : "👩‍🍳 Cook mode"}</a>
      ${washing ? "" : `<button type="button" class="btn" data-action="freeze-portions-open" data-id="${escapeHtml(recipe.id)}">❄ Freeze portions</button>`}
    </div>
    ${freezePanelHtml(recipe.id)}
    ${babyDisclaimer}
    ${recipe.description && (info.kind === "baby" || washing) ? `<p class="hint${washing ? " washing-description" : ""}">${escapeHtml(recipe.description)}</p>` : ""}
    ${babySourceHtml}
    ${recipe.image ? `<img class="recipe-photo" src="${escapeHtml(storage.cleanRecipeImage(recipe.image))}" alt="Photo of the recipe card">` : ""}
    ${amountHtml}
    ${kcalPanelHtml(recipe, info, servings, shownBase)}
    <div class="recipe-top-share"><button type="button" class="btn btn-small" data-action="share-recipe">Share recipe</button></div>
    ${sourceBoxHtml(recipe, info)}
    ${state.recipeShareFallback ? `<div class="choose-fallback recipe-share-fallback">
      <a class="btn" href="${escapeHtml(swipe.whatsappHref(state.recipeShareFallback))}" target="_blank" rel="noopener">Send on WhatsApp</a>
      <button type="button" class="btn" data-action="recipe-share-copy">Copy message</button>
    </div>` : ""}
    ${onTheGoHtml}
    ${usesHtml}
    <p class="hint">Untick anything you already have, then add the rest to your list. Items in your pantry start unticked.</p>
    <div class="card" id="ing-box">${ings || "<p class='muted'>No ingredients.</p>"}</div>
    ${alsoHtml}
    ${methodText ? `<section><h2 class="aisle-heading">Method</h2><div class="card method">${escapeHtml(methodText)}</div></section>` : ""}
    ${notesSectionHtml(recipe)}
    <div class="toolbar export-toolbar">
      <button type="button" class="btn" data-action="print-recipe">Print / Save as PDF</button>
      <button type="button" class="btn" data-action="export-recipe-docx">Word (.docx)</button>
    </div>
    <label class="export-notes-opt">
      <input type="checkbox" id="export-notes" ${state.includeNotesInExport !== false ? "checked" : ""}>
      Include notes in the PDF and Word file
    </label>
    <div class="toolbar">
      <button class="btn btn-primary" data-action="add-to-list">Add to shopping list</button>
      <a class="btn" href="#/edit/${recipe.id}" style="text-decoration:none">Edit</a>
      <button class="btn" data-action="share-recipe">Share</button>
      <button class="btn btn-danger" data-action="delete-recipe">Delete</button>
    </div>
  `;
}


function hellofreshDetailHtml(recipe) {
  const info = storage.normaliseRecipeKind(recipe);
  const rows = [];
  if (info.cookTime) rows.push(`<div class="otg-line"><span class="otg-label">Cooking time</span> ${escapeHtml(info.cookTime)}</div>`);
  if (info.kitNeeded) rows.push(`<div class="otg-line"><span class="otg-label">Bust out</span> ${escapeHtml(info.kitNeeded)}</div>`);
  return rows.length ? `<div class="card otg-detail">${rows.join("")}</div>` : "";
}

function onTheGoDetailHtml(recipe) {
  const info = storage.normaliseRecipeKind(recipe);
  const pot = storage.potSizeLabel(recipe);
  const badge = storage.fitsDefaultPot(recipe)
    ? `<span class="pot-badge">Fits ${escapeHtml(storage.DEFAULT_POT_SIZE)}</span>`
    : (pot ? `<span class="pot-badge pot-badge-other">${escapeHtml(pot)}</span>` : "");
  const rows = [];
  if (pot) rows.push(`<div class="otg-line"><span class="otg-label">Pot size</span> ${escapeHtml(pot)} ${badge}</div>`);
  if (info.pressureRelease) rows.push(`<div class="otg-line"><span class="otg-label">Pressure</span> ${escapeHtml(info.pressureRelease)}</div>`);
  if (info.kitNeeded) rows.push(`<div class="otg-line"><span class="otg-label">Kit needed</span> ${escapeHtml(info.kitNeeded)}</div>`);
  if (!rows.length) return "";
  return `<div class="card otg-detail">${rows.join("")}</div>`;
}

function notesSectionHtml(recipe) {
  const comments = storage.normaliseComments(recipe.comments != null ? recipe.comments : recipe.notes, recipe.created_at);
  const cards = comments.map((c) => {
    if (state.editingCommentId === c.id) {
      return `<div class="card note-card" data-note-id="${escapeHtml(c.id)}">
        <label for="edit-note-text">Edit comment</label>
        <textarea id="edit-note-text">${escapeHtml(c.text)}</textarea>
        <label for="edit-note-author">Your name (optional)</label>
        <input id="edit-note-author" type="text" value="${escapeHtml(c.author || "")}" autocomplete="name">
        <div class="toolbar">
          <button type="button" class="btn btn-primary" data-action="save-comment" data-id="${escapeHtml(c.id)}">Save</button>
          <button type="button" class="btn" data-action="cancel-edit-comment">Cancel</button>
        </div>
      </div>`;
    }
    const meta = [storage.formatCommentDate(c.createdAt), c.author].filter(Boolean).join(" · ");
    return `<div class="card note-card">
      ${meta ? `<div class="note-meta">${escapeHtml(meta)}</div>` : ""}
      <p class="note-text">${escapeHtml(c.text)}</p>
      <div class="toolbar">
        <button type="button" class="btn" data-action="edit-comment" data-id="${escapeHtml(c.id)}">Edit</button>
        <button type="button" class="btn" data-action="delete-comment" data-id="${escapeHtml(c.id)}">Delete</button>
      </div>
    </div>`;
  }).join("");
  return `<section class="notes-section" id="notes">
    <h2 class="aisle-heading">Notes & comments</h2>
    ${cards || `<p class="muted">No comments yet. Add how it turned out, or a tweak you'd make next time.</p>`}
    <div class="card note-form">
      <label for="note-text">Add a comment</label>
      <textarea id="note-text" placeholder="How it turned out, tweaks you'd make…"></textarea>
      <label for="note-author">Your name (optional)</label>
      <input id="note-author" type="text" placeholder="Leave blank if you like" autocomplete="name">
      <div class="toolbar">
        <button type="button" class="btn btn-primary" data-action="add-comment">Add comment</button>
      </div>
    </div>
  </section>`;
}

function importFormHtml() {
  const progress = state.scanStatus
    ? `<p class="scan-progress" id="scan-progress">${escapeHtml(state.scanStatus)}</p>`
    : "";
  return `
    ${flashHtml()}
    ${progress}
    <div class="card">
      <label for="recipe-url">Paste a website address</label>
      <div class="quick-add">
        <input type="url" id="recipe-url" placeholder="https://www.bbcgoodfood.com/…" inputmode="url" autocomplete="url">
        <button class="btn btn-primary" data-action="import-url">Import</button>
      </div>
      <p class="muted">Paste a link from a recipe website, or share the page into the app from your phone.</p>
    </div>
    <div class="card">
      <label>Scan a screenshot or photo</label>
      <p class="muted">The phone reads the text for free. Check it over before saving. Works best on a clear, well-lit picture.</p>
      <div class="toolbar">
        <button class="btn btn-primary" data-action="scan-photo" type="button">Scan screenshot or photo</button>
      </div>
      <input type="file" id="scan-file" accept="image/*" hidden>
      <p class="muted">AI scanning, which is more accurate, can be switched on later.</p>
    </div>
    <div class="card">
      <label for="paste-text">Or paste the page text, or JSON-LD</label>
      <textarea id="paste-text" placeholder="Paste a recipe, or the page source. Several recipes separated by ===== lines are split for review."></textarea>
      <p class="muted">A weekly batch from Instant Pot Chef Bot, with recipes separated by =====, opens a review so you can save them together. An optional “Kit: spoon, tin opener” line after “Serves 1” is saved as kit needed.</p>
      <div class="toolbar">
        <button class="btn btn-primary" data-action="import-paste">Parse text</button>
        <button type="button" class="btn" data-action="add-type-in">Type it in</button>
      </div>
    </div>
  `;
}

/** v22: a link that could not be read, explained, with a box to paste the whole message. */
function linkCutOffHtml() {
  if (!state.linkCutOff) return "";
  const note = state.linkCutOff.note ? `<p class="hint" role="status">${escapeHtml(state.linkCutOff.note)}</p>` : "";
  return `<section class="card link-cutoff" role="alert">
      <p><strong>This link was cut off on the way, so it could not be read in full.</strong></p>
      <p>If it came with a picks message, copy the <em>whole</em> message (the Yes and No lists and the link) and paste it below. The lists say which recipes were picked, so the picks can still be read.</p>
      <p>Or ask for the picks to be sent again.</p>
      <form data-cutoff-paste>
        <label for="cutoff-paste-input"><strong>Paste the whole message</strong></label>
        <textarea id="cutoff-paste-input" rows="4" placeholder="Paste the whole picks message here" autocomplete="off" autocapitalize="off" spellcheck="false"></textarea>
        <button type="submit" class="btn btn-primary">Read picks</button>
        ${note}
      </form>
    </section>`;
}

/** v22: banner on the review screen when the link was cut off. */
function batchCutOffHtml() {
  const c = state.batchCutOff;
  if (!c) return "";
  if (c.complete) {
    const miss = (c.missing || []).length ? ` These recipes were not saved on this phone, so only their names are shown: ${escapeHtml(c.missing.join(", "))}.` : "";
    return `<div class="banner link-cutoff-banner" role="status"><p>The link was cut off on the way, but the Yes and No lists in the message were read, so all the picks are shown below.${miss}</p></div>`;
  }
  return `<div class="banner link-cutoff-banner" role="status"><p><strong>This link was cut off on the way.</strong> Only the recipes that arrived complete are shown below, so some recipes or picks may be missing. To get them all, paste the whole picks message here:</p>
      <form data-cutoff-paste>
        <textarea id="cutoff-paste-input" rows="3" placeholder="Paste the whole picks message here" autocomplete="off" autocapitalize="off" spellcheck="false" aria-label="Paste the whole picks message"></textarea>
        <button type="submit" class="btn btn-primary">Read picks</button>
      </form></div>`;
}

/** v27: the section the Add a recipe screen was opened from. */
function currentAddSection() {
  const route = currentRoute();
  return addSection.addSectionFromParams(route.view, route.params);
}

function addView() {
  const ctx = currentAddSection();
  const label = addSection.addSectionLabel(ctx.section);
  return `
    <header class="topbar"><div><h1>Add a recipe</h1>${label ? `<div class="sub add-section-label">${escapeHtml(label)}</div>` : ""}</div></header>
    ${ctx.section === "hellofresh" ? `<p class="add-hf-link"><a href="#/hellofresh/scan" data-action="hf-start">Or scan a Hello Fresh card (front and back)</a></p>` : ""}
    ${linkCutOffHtml()}
    ${ctx.section === "washing"
      ? `<div class="card"><p>Type in your own ${ctx.stage === "washing-machine" ? "washing machine" : "dishwasher or washing machine"} recipe.</p><button type="button" class="btn btn-primary btn-big" data-action="add-type-in">Type it in</button></div>`
      : `<p class="hint">Most recipes come from a website. Paste the address, share a page from your phone, or scan a screenshot.</p>`}
    ${importFormHtml()}
  `;
}


function syncBatchTitles() {
  const drafts = state.batchDrafts || [];
  document.querySelectorAll("[data-batch-title]").forEach((input) => {
    const i = Number(input.getAttribute("data-batch-title"));
    if (drafts[i]) drafts[i].title = input.value;
  });
  const otg = document.getElementById("batch-onthego");
  if (otg) state.batchAsOnTheGo = otg.checked;
}

function batchReviewView() {
  const drafts = state.batchDrafts || [];
  const fromBundle = Boolean(state.batchFromBundle);
  if (!drafts.length) {
    return `
      <header class="topbar"><h1>Import</h1></header>
      ${flashHtml()}
      <p class="empty">No recipes to review. Paste a batch separated by ===== lines.</p>
      <p><a class="btn" href="#/import">Back to import</a></p>`;
  }
  const included = drafts.filter((d) => d.include !== false).length;
  const undecided = fromBundle ? drafts.filter((d) => !d.decision).length : 0;
  const cards = drafts.map((d, i) => {
    const ings = (d.ingredients || []).map((ing) => {
      const qty = formatQuantity(ing.quantity, ing.unit);
      return `<li>${escapeHtml([qty, ing.name].filter(Boolean).join(" "))}${ing.note ? ` <span class="muted">(${escapeHtml(ing.note)})</span>` : ""}</li>`;
    }).join("");
    const already = state.recipes.some((r) => (r.title || "").trim().toLowerCase() === (d.title || "").trim().toLowerCase());
    const meta = [
      "Serves " + (d.servings || 1),
      d.potSize ? "Pot: " + d.potSize : "",
      d.pressureRelease ? "Pressure: " + d.pressureRelease : "",
      d.kitNeeded ? "Kit: " + d.kitNeeded : "",
    ].filter(Boolean).join(" · ");
    const choice = fromBundle ? `
        <div class="batch-choice" role="group" aria-label="Keep or skip ${escapeHtml(d.title || "this recipe")}">
          <button type="button" class="btn batch-keep${d.decision === "keep" ? " is-on" : ""}" data-action="batch-keep" data-i="${i}" aria-pressed="${d.decision === "keep"}">Keep</button>
          <button type="button" class="btn batch-skip${d.decision === "skip" ? " is-on" : ""}" data-action="batch-skip" data-i="${i}" aria-pressed="${d.decision === "skip"}">Skip</button>
          <span class="muted batch-decision">${d.decision === "keep" ? "Keeping" : d.decision === "skip" ? "Skipping" : "Not decided"}</span>
        </div>` : `
        <div class="select-row batch-title-row">
          <input type="checkbox" data-action="toggle-batch-include" data-i="${i}" aria-label="Include ${escapeHtml(d.title || "this recipe")}" ${d.include !== false ? "checked" : ""}>
          <span>
            <label for="batch-title-${i}">Title</label>
            <input type="text" id="batch-title-${i}" data-batch-title="${i}" value="${escapeHtml(d.title || "")}">
          </span>
        </div>`;
    return `
      <div class="card batch-card${fromBundle && d.decision === "skip" ? " is-skipped" : ""}${fromBundle && d.decision === "keep" ? " is-kept" : ""}">
        ${fromBundle ? `<h2 class="batch-card-title">${escapeHtml(d.title || "Untitled recipe")}</h2>` : ""}
        ${d.picked ? `<p class="week-pick-badge">★ This week's pick</p>` : ""}
        ${fromBundle ? "" : ""}
        ${choice}
        <div class="muted">${escapeHtml(meta)}</div>
        ${fromBundle && !state.batchPicks ? batchDupHtml(d, i) : already ? `<p class="muted batch-already">Already saved.${state.batchPicks ? " It won't be added twice." : fromBundle ? "" : " Untick it to skip a duplicate."}</p>` : ""}
        <details>
          <summary>${(d.ingredients || []).length} ingredients${d.method ? " and method" : ""}</summary>
          <ul class="batch-ings">${ings || "<li>None found</li>"}</ul>
          ${d.method ? `<p class="method">${escapeHtml(d.method)}</p>` : ""}
        </details>
      </div>`;
  }).join("");
  return `
    <header class="topbar">
      <div>
        <h1>Review ${drafts.length} recipe${drafts.length === 1 ? "" : "s"}</h1>
        <div class="sub">${fromBundle ? `${included} kept${undecided ? ` · ${undecided} not decided` : ""}. Tap Keep or Skip for each recipe.` : "Untick any you do not want to save."}</div>
      </div>
    </header>
    ${flashHtml()}
    ${batchCutOffHtml()}
    ${state.batchPicks ? `<p class="batch-picks-note">Choose your recipes${state.batchPicks.label ? ` · ${escapeHtml(state.batchPicks.label)}` : ""} · picks from ${escapeHtml(pickerName(state.batchPicks))}. All ${drafts.length} recipes are kept, and the ones marked ★ are this week's picks.</p>` : ""}
    <label class="export-notes-opt batch-otg-opt">
      <input type="checkbox" id="batch-onthego" data-action="toggle-batch-onthego" ${state.batchAsOnTheGo ? "checked" : ""}>
      Save as On the Go
    </label>
    <p class="muted">On the Go lunches go in Recipes → On the Go, with pot size 2.8 L.</p>
    ${fromBundle ? `<div class="toolbar batch-bulk">
      <button type="button" class="btn" data-action="batch-keep-all">Keep all</button>
      <button type="button" class="btn" data-action="batch-skip-all">Skip all</button>
    </div>` : ""}
    ${cards}
    <div class="toolbar">
      <button type="button" class="btn btn-primary" data-action="save-batch" ${included ? "" : "disabled"}>${fromBundle ? `Save ${included} kept recipe${included === 1 ? "" : "s"}` : `Save ${included} recipe${included === 1 ? "" : "s"}`}</button>
      <a class="btn" href="#/import">Cancel</a>
    </div>`;
}

/* ---------------------------------------------------------------- */
/* Hello Fresh card scanning                                         */
/* ---------------------------------------------------------------- */

const HF_SLOTS = [
  { label: "Front of the card", hint: "Title, cooking time and the ingredients list.", required: true },
  { label: "Back of the card", hint: "The numbered method steps.", required: false },
  { label: "Extra photo (optional)", hint: "Only if the ingredients or steps run over.", required: false },
];

function hfReset() {
  for (const ph of state.hf.photos || []) if (ph.url) URL.revokeObjectURL(ph.url);
  state.hf = { photos: [], busy: false, status: "", fraction: 0, error: "", scanner: state.hf?.scanner || null, replace: null };
}

async function refreshScannerStatus() {
  const next = await scannerStatus();
  if (JSON.stringify(next) !== JSON.stringify(state.hf.scanner)) {
    state.hf.scanner = next;
    if (!state.hf.busy) render();
  }
}

function hfOfflineNoteHtml() {
  const offline = typeof navigator !== "undefined" && navigator.onLine === false;
  const sc = state.hf.scanner;
  if (!offline) return "";
  const msg = sc && sc.message ? sc.message : SCANNER_OFFLINE_MESSAGE;
  return `<p class="hf-offline" role="status">${escapeHtml(msg)}</p>`;
}

function hfAddPhotos(files) {
  const hf = state.hf;
  const incoming = (files || []).filter((f) => f && (!f.type || f.type.startsWith("image/")));
  if (!incoming.length) return;
  hf.error = "";
  for (const file of incoming) {
    const entry = { file, url: URL.createObjectURL(file), name: file.name || "photo" };
    if (hf.replace != null && hf.photos[hf.replace]) {
      URL.revokeObjectURL(hf.photos[hf.replace].url);
      hf.photos[hf.replace] = entry;
      hf.replace = null;
    } else if (hf.photos.length < HF_SLOTS.length) {
      hf.photos.push(entry);
    }
  }
  render();
}

function hellofreshScanView() {
  const hf = state.hf;
  const sc = hf.scanner;
  const photos = hf.photos;
  const next = photos.length < HF_SLOTS.length ? photos.length : -1;
  const offline = typeof navigator !== "undefined" && navigator.onLine === false;
  const notReady = offline && sc && !sc.ready;
  const slots = HF_SLOTS.map((slot, i) => {
    const ph = photos[i];
    const active = i === next;
    if (ph) {
      return `<div class="card hf-slot is-filled">
        <img class="hf-slot-img" src="${escapeHtml(ph.url)}" alt="${escapeHtml(slot.label)}">
        <div class="hf-slot-body">
          <h2>Photo ${i + 1}: ${escapeHtml(slot.label)}</h2>
          <div class="toolbar">
            <button type="button" class="btn" data-action="hf-retake" data-i="${i}" ${hf.busy ? "disabled" : ""}>Retake</button>
            <button type="button" class="btn" data-action="hf-remove" data-i="${i}" ${hf.busy ? "disabled" : ""}>Remove</button>
          </div>
        </div>
      </div>`;
    }
    return `<div class="card hf-slot${active ? " is-active" : ""}">
      <div class="hf-slot-body">
        <h2>Photo ${i + 1}: ${escapeHtml(slot.label)}</h2>
        <p class="muted">${escapeHtml(slot.hint)}${slot.required ? "" : " Optional."}</p>
        ${active ? `<div class="toolbar">
          <button type="button" class="btn btn-primary btn-big" data-action="hf-camera" ${hf.busy ? "disabled" : ""}>Take photo</button>
          <button type="button" class="btn" data-action="hf-gallery" ${hf.busy ? "disabled" : ""}>Choose from gallery</button>
        </div>` : ""}
      </div>
    </div>`;
  }).join("");
  const progress = hf.busy
    ? `<div class="card hf-progress" role="status">
        <p id="hf-status">${escapeHtml(hf.status || "Working…")}</p>
        <progress id="hf-bar" max="100" value="${Math.round((hf.fraction || 0) * 100)}"></progress>
        <p class="muted">Reading happens on this phone. It can take up to a minute per photo.</p>
      </div>`
    : "";
  const warnBack = photos.length === 1 ? `<p class="muted">Only the front so far. Without the back photo there will be no method steps.</p>` : "";
  return `
    <header class="topbar">
      <div>
        <p class="back-link"><a href="#/recipes?kind=hellofresh">Hello Fresh</a></p>
        <h1>Scan a card</h1>
        <div class="sub">Photo the front, then the back</div>
      </div>
    </header>
    ${flashHtml()}
    ${hf.error ? `<div class="banner"><p>${escapeHtml(hf.error)}</p></div>` : ""}
    ${offline ? `<div class="banner hf-offline" role="status"><p>${escapeHtml(sc && sc.message ? sc.message : SCANNER_OFFLINE_MESSAGE)}</p></div>` : (sc && !sc.ready ? "" : (sc && sc.message ? `<p class="hint">${escapeHtml(sc.message)}</p>` : ""))}
    <p class="hint">Lay the card flat in good light, fill the frame and avoid shadows and glare. Take the photo straight on, not at an angle.</p>
    ${slots}
    ${warnBack}
    ${progress}
    <div class="toolbar">
      <button type="button" class="btn btn-primary btn-big" data-action="hf-read" ${photos.length && !hf.busy && !notReady ? "" : "disabled"}>Read the card</button>
      <a class="btn" href="#/recipes?kind=hellofresh" data-action="hf-cancel">Cancel</a>
    </div>
    <input type="file" id="hf-camera" accept="image/*" capture="environment" hidden>
    <input type="file" id="hf-gallery" accept="image/*" multiple hidden>
  `;
}

function hfReviewHtml(recipe) {
  const hf = recipe.hf || {};
  const raw = (hf.raw || []).map((t, i) => `${["Front", "Back", "Extra"][i] || "Photo " + (i + 1)}\n${"-".repeat(24)}\n${String(t || "").trim()}`).join("\n\n");
  const warnings = (hf.warnings || []).length
    ? `<ul class="hf-warnings">${hf.warnings.map((w) => `<li>${escapeHtml(w)}</li>`).join("")}</ul>`
    : `<p class="muted">Nothing looked wrong, but still check the quantities against the card.</p>`;
  return `<div class="card hf-review">
    <h2>Check it against the card</h2>
    <p class="muted">Text reading is never perfect. Fix the title, quantities and steps below, then save.</p>
    ${warnings}
    ${recipe.image ? `<img class="recipe-thumb" src="${escapeHtml(storage.cleanRecipeImage(recipe.image))}" alt="Front of the card">` : ""}
    <details class="hf-raw">
      <summary>Text read from the photos</summary>
      <pre>${escapeHtml(raw || "No text.")}</pre>
    </details>
    <div class="toolbar">
      <button type="button" class="btn" data-action="hf-rescan">Rescan</button>
    </div>
  </div>`;
}

function hfProgressUpdate() {
  const el = document.getElementById("hf-status");
  const bar = document.getElementById("hf-bar");
  if (el) el.textContent = state.hf.status;
  if (bar) bar.value = Math.round((state.hf.fraction || 0) * 100);
}

/**
 * An OCR result is plain text (tests, older callers) or { text, words } from Tesseract.
 * With word boxes we also rebuild the reading order (columns, tables, step grid).
 */
function ocrPageTexts(result) {
  if (typeof result === "string") return { raw: result, laid: "", title: "" };
  const r = result || {};
  let laid = "";
  let title = "";
  try {
    const out = r.words && r.words.length ? layoutText(r.words) : null;
    if (out && out.ok) { laid = out.text; title = out.title || ""; }
  } catch {
    laid = "";
  }
  return { raw: r.text || "", laid, title };
}

/** Parse both the plain and the layout-aware text, and keep whichever recovered more. */
function bestHelloFreshParse(rawTexts, laidTexts, titleHint = "") {
  const plain = parseHelloFreshCard(rawTexts, { titleHint });
  if (!laidTexts.some(Boolean)) return plain;
  const laid = parseHelloFreshCard(laidTexts.map((t, i) => t || rawTexts[i] || ""), { titleHint });
  const score = (p) => p.ingredients.filter((i) => i.quantity != null && !i.uncertain).length
    + p.ingredients.filter((i) => i.quantity != null).length * 0.5
    + p.steps.length * 2 + (p.title ? 1 : 0) + (p.people.length ? 1 : 0)
    - p.ingredients.filter((i) => i.name.length > 45).length * 2;
  const best = score(laid) >= score(plain) ? laid : plain;
  // Always show the plain OCR text as well, for checking against the card.
  best.raw = rawTexts.map((t, i) => (best === laid ? `${t}\n\n— layout-ordered —\n${laidTexts[i] || ""}` : t));
  return best;
}

async function runHelloFreshScan() {
  const hf = state.hf;
  if (hf.busy) return;
  if (!hf.photos.length) {
    hf.error = "Take or choose a photo of the front of the card first.";
    render();
    return;
  }
  const online = typeof navigator === "undefined" ? true : navigator.onLine;
  if (!online && ocrFn === ocrImageWords && !(await scannerIsCached())) {
    hf.error = SCANNER_OFFLINE_MESSAGE;
    render();
    return;
  }
  hf.busy = true;
  hf.error = "";
  hf.fraction = 0;
  hf.status = "Starting…";
  render();
  const total = hf.photos.length;
  const rawTexts = [];
  const laidTexts = [];
  const titleHints = [];
  try {
    for (let i = 0; i < total; i += 1) {
      const prefix = `Photo ${i + 1} of ${total}`;
      hf.status = `${prefix}: preparing the picture…`;
      hf.fraction = i / total;
      hfProgressUpdate();
      const prepared = await preprocessForOcr(hf.photos[i].file).catch(() => hf.photos[i].file);
      const text = await ocrFn(prepared, (msg, fraction) => {
        hf.status = `${prefix}: ${msg}`;
        if (typeof fraction === "number") hf.fraction = (i + fraction) / total;
        hfProgressUpdate();
      });
      const { raw, laid, title } = ocrPageTexts(text);
      rawTexts.push(raw);
      laidTexts.push(laid);
      titleHints.push(title);
    }
    hf.status = "Reading the card layout…";
    hfProgressUpdate();
    const parsed = bestHelloFreshParse(rawTexts, laidTexts, titleHints[0] || "");
    const image = await makeThumbnail(hf.photos[0].file).catch(() => "");
    state.draft = draftFromHelloFresh(parsed, { image });
    hf.busy = false;
    hf.fraction = 1;
    state.flash = "";
    go("/edit/new");
  } catch (err) {
    hf.busy = false;
    hf.error = String(err && err.message ? err.message : err);
    render();
  }
}

function importView() {
  if (currentRoute().id === "batch") return batchReviewView();
  return `
    <header class="topbar"><h1>Import</h1></header>
    <p class="hint">Paste a recipe link, scan a screenshot or photo, or share a page from your phone.</p>
    <p class="hint" id="shared-status" hidden>Checking for something shared from your phone…</p>
    <div class="card" id="shared-box" hidden></div>
    ${importFormHtml()}
  `;
}

/** v24: method and dish-type tag toggles in recipe edit. */
function groupTagEditorHtml(recipe) {
  let methods = Array.isArray(recipe.groupMethods) ? recipe.groupMethods : null;
  let types = Array.isArray(recipe.groupTypes) ? recipe.groupTypes : null;
  if (!methods || !types) {
    const auto = groups.autoGroupTags(recipe);
    methods = methods || auto.methods;
    types = types || auto.types;
  }
  const chip = (t, on, kind) => `<button type="button" class="chip${on ? " active" : ""}" data-action="toggle-group-tag" data-group="${kind}" data-tag="${escapeHtml(t)}" aria-pressed="${on}">${escapeHtml(t)}</button>`;
  return `<fieldset class="group-tag-editor">
      <legend>Groups</legend>
      <p class="muted">${recipe.groupTagsManual ? "Chosen by hand. Automatic tagging won't change these." : "Tagged automatically from the title, method and equipment. Tap to change."}</p>
      <p class="group-edit-label">Cooking method</p>
      <div class="chips">${groups.METHOD_TAGS.map((t) => chip(t, methods.includes(t), "method")).join("")}</div>
      <p class="group-edit-label">Dish type</p>
      <div class="chips">${groups.TYPE_TAGS.map((t) => chip(t, types.includes(t), "type")).join("")}</div>
      ${recipe.groupTagsManual ? `<button type="button" class="btn btn-small" data-action="reset-group-tags">Use automatic tags</button>` : ""}
    </fieldset>`;
}

function editView(id) {
  const isNew = !id || id === "new";
  const recipe = isNew ? (state.draft || { title: "", servings: 4, method: "", ingredients: [blankIng()], tags: [] })
    : (state.draft && state.draft.id === id ? state.draft : state.recipes.find((r) => r.id === id));
  if (!recipe) return `<p class="empty">That recipe was not found.</p>`;
  const ings = (recipe.ingredients && recipe.ingredients.length ? recipe.ingredients : [blankIng()]);
  const ingRows = ings.map((ing, i) => ingredientEditRow(ing, i)).join("");
  const tags = Array.from(new Set([...(isWashing(recipe) ? [] : DEFAULT_TAG_NAMES), ...(recipe.tags || [])]));
  const tagChips = tags.map((t) => {
    const on = (recipe.tags || []).includes(t);
    return `<button type="button" class="chip${on ? " active" : ""}" data-action="toggle-tag" data-tag="${escapeHtml(t)}" aria-pressed="${on}">${escapeHtml(t)}</button>`;
  }).join("");
  return `
    <header class="topbar"><h1>${recipe.hf ? "Review the scan" : (isNew ? "New recipe" : "Edit recipe")}</h1></header>
    ${flashHtml()}
    ${recipe.hf ? hfReviewHtml(recipe) : ""}
    <label for="ed-title">Title</label>
    <input id="ed-title" type="text" value="${escapeHtml(recipe.title || "")}">
    ${kindFieldsHtml(recipe)}
    <label>Ingredients</label>
    <div id="ed-ings">${ingRows}</div>
    <div class="toolbar">
      <button class="btn" data-action="add-ing">Add ingredient</button>
    </div>
    <label for="ed-method">Method</label>
    <textarea id="ed-method">${escapeHtml(recipe.method || "")}</textarea>
    ${isWashing(recipe) ? "" : groupTagEditorHtml(recipe)}
    <label>Tags</label>
    <div class="chips">${tagChips}</div>
    <label for="ed-new-tag">Add a tag</label>
    <div class="quick-add">
      <input id="ed-new-tag" type="text" placeholder="e.g. midweek">
      <button class="btn" data-action="add-tag">Add tag</button>
    </div>
    <div class="toolbar">
      <button class="btn btn-primary" data-action="save-recipe">Save</button>
      <a class="btn" href="${isNew ? (storage.normaliseRecipeKind(recipe).kind === "baby" ? "#/weaning/recipes" : isWashing(recipe) ? "#/recipes?kind=washing" : "#/recipes") : "#/recipe/" + recipe.id}" style="text-decoration:none">Cancel</a>
    </div>
  `;
}


function kindFieldsHtml(recipe) {
  const info = storage.normaliseRecipeKind(recipe);
  const kindToggle = `<div class="kind-toggle edit-kind-toggle" role="group" aria-label="Recipe type">
      <button type="button" class="unit-seg${info.kind === "meal" ? " is-on" : ""}" data-action="set-kind" data-kind="meal" aria-pressed="${info.kind === "meal"}">Meal</button>
      <button type="button" class="unit-seg${info.kind === "baby" ? " is-on" : ""}" data-action="set-kind" data-kind="baby" aria-pressed="${info.kind === "baby"}">Weaning</button>
      <button type="button" class="unit-seg${info.kind === "onthego" ? " is-on" : ""}" data-action="set-kind" data-kind="onthego" aria-pressed="${info.kind === "onthego"}">On the Go</button>
      <button type="button" class="unit-seg${info.kind === "hellofresh" ? " is-on" : ""}" data-action="set-kind" data-kind="hellofresh" aria-pressed="${info.kind === "hellofresh"}">Hello Fresh</button>
      <button type="button" class="unit-seg${info.kind === "base" ? " is-on" : ""}" data-action="set-kind" data-kind="base" aria-pressed="${info.kind === "base"}">Stock, sauce or spice mix</button>
      <button type="button" class="unit-seg${info.kind === "washing" ? " is-on" : ""}" data-action="set-kind" data-kind="washing" aria-pressed="${info.kind === "washing"}">Washing Up</button>
    </div>`;
  if (info.kind === "washing") {
    const opts = WASHING_SUBTYPES.map((s) => `<option value="${s.value}" ${info.subtype === s.value ? "selected" : ""}>${escapeHtml(s.label)}</option>`).join("");
    return `
    <label>Type</label>
    ${kindToggle}
    <label for="ed-subtype">Which kind?</label>
    <select id="ed-subtype">${opts}</select>
    <label for="ed-yield">Makes</label>
    <input id="ed-yield" type="text" value="${escapeHtml(info.yieldText)}" placeholder="e.g. 500 g (25 washes)">
    <label for="ed-description">About this recipe</label>
    <textarea id="ed-description" rows="3">${escapeHtml(recipe.description || "")}</textarea>
    <label for="ed-kit">Kit needed</label>
    <input type="text" id="ed-kit" value="${escapeHtml(info.kitNeeded)}" placeholder="e.g. 500 g jar, 20 g measuring spoon">
    <label for="ed-storage">Storage / shelf life</label>
    <input id="ed-storage" type="text" value="${escapeHtml(info.storageNote)}" placeholder="e.g. Keep in a sealed, labelled jar">
    <p class="hint">These ingredients go in the Household aisle on your shopping list.</p>`;
  }
  if (info.kind === "base") {
    const opts = storage.BASE_SUBTYPES.map((s) =>
      `<option value="${s.value}" ${info.subtype === s.value ? "selected" : ""}>${escapeHtml(s.label)}</option>`
    ).join("");
    return `
    <label>Type</label>
    ${kindToggle}
    <label for="ed-subtype">Which kind?</label>
    <select id="ed-subtype">${opts}</select>
    <label for="ed-yield">Yield</label>
    <input id="ed-yield" type="text" value="${escapeHtml(info.yieldText)}" placeholder="e.g. 1 litre, or 1 jar">
    <label for="ed-storage">Storage / shelf life</label>
    <input id="ed-storage" type="text" value="${escapeHtml(info.storageNote)}" placeholder="e.g. 3 days in the fridge, or 3 months frozen">`;
  }
  if (info.kind === "hellofresh") {
    const people = (recipe.hf && recipe.hf.people) || [];
    const picker = people.length > 1
      ? `<label>Quantities for</label>
    <div class="chips hf-people" role="group" aria-label="Number of people">${people.map((n) => {
        const on = Number(recipe.hf.chosenPeople) === n;
        return `<button type="button" class="chip${on ? " active" : ""}" data-action="hf-people" data-people="${n}" aria-pressed="${on}">${n} people</button>`;
      }).join("")}</div>
    <p class="muted">The card lists quantities for ${people.join(", ")} people. Switching changes the quantities below to that column.</p>`
      : "";
    return `
    <label>Type</label>
    ${kindToggle}
    ${picker}
    <label for="ed-servings">Servings</label>
    <input id="ed-servings" type="number" min="1" value="${escapeHtml(recipe.servings || 2)}">
    <label for="ed-cooktime">Cooking time</label>
    <input type="text" id="ed-cooktime" value="${escapeHtml(info.cookTime)}" placeholder="e.g. 30 min">
    <label for="ed-kit">Bust out (equipment)</label>
    <input type="text" id="ed-kit" value="${escapeHtml(info.kitNeeded)}" placeholder="e.g. large frying pan, baking tray">
    ${recipe.image ? `<label>Card photo</label>
    <div class="hf-photo-edit"><img class="recipe-thumb" src="${escapeHtml(storage.cleanRecipeImage(recipe.image))}" alt="Front of the card"><button type="button" class="btn" data-action="remove-image">Remove photo</button></div>` : ""}`;
  }
  if (info.kind === "onthego") {
    const pot = info.potSize || storage.DEFAULT_POT_SIZE;
    return `
    <label>Type</label>
    ${kindToggle}
    <label for="ed-servings">Servings</label>
    <input id="ed-servings" type="number" min="1" value="${escapeHtml(recipe.servings || 1)}">
    <label for="ed-pot-size">Pot size</label>
    <input type="text" id="ed-pot-size" value="${escapeHtml(pot)}" placeholder="2.8 L">
    <label for="ed-pressure">Pressure time and release</label>
    <input type="text" id="ed-pressure" value="${escapeHtml(info.pressureRelease)}" placeholder="e.g. High 5 min + 10 min natural">
    <label for="ed-kit">Kit needed</label>
    <input type="text" id="ed-kit" value="${escapeHtml(info.kitNeeded)}" placeholder="e.g. spoon, tin opener">`;
  }
  const currentId = recipe.id;
  const bases = state.recipes.filter((r) => storage.normaliseRecipeKind(r).kind === "base" && r.id !== currentId);
  const uses = bases.length
    ? `<div class="card uses-picker">${bases.map((b) => {
        const on = info.componentIds.includes(b.id);
        return `<label class="ingredient-line">
          <input type="checkbox" data-component-id="${escapeHtml(b.id)}" ${on ? "checked" : ""}>
          <span>${escapeHtml(b.title)} <span class="muted">(${escapeHtml(storage.kindLabel(b))})</span></span>
        </label>`;
      }).join("")}</div>`
    : `<p class="muted">Add a stock, sauce or spice mix first, then you can link it here.</p>`;
  if (info.kind === "baby") {
    const stageOpts = [`<option value="">Not set</option>`].concat(storage.BABY_STAGES.map((s) =>
      `<option value="${s.id}" ${info.stageId === s.id ? "selected" : ""}>${escapeHtml(s.label)}</option>`
    )).join("");
    return `
    <label>Type</label>
    ${kindToggle}
    <label for="ed-stage">Age stage (optional)</label>
    <select id="ed-stage">${stageOpts}</select>
    <label for="ed-servings">Servings</label>
    <input id="ed-servings" type="number" min="1" value="${escapeHtml(recipe.servings || 4)}">`;
  }
  return `
    <label>Type</label>
    ${kindToggle}
    <label for="ed-servings">Servings</label>
    <input id="ed-servings" type="number" min="1" value="${escapeHtml(recipe.servings || 4)}">
    <label>Uses (optional)</label>
    ${uses}`;
}

function ingredientEditRow(ing, i) {
  const mapped = unitToChoice(ing.unit);
  const options = UNIT_CHOICES.map((c) =>
    `<option value="${escapeHtml(c.value)}" ${mapped.choice === c.value ? "selected" : ""}>${escapeHtml(c.label)}</option>`
  ).join("");
  const other = mapped.choice === "__other__";
  const custom = other ? (mapped.custom || ing.unit || "") : "";
  const hasNote = Boolean(ing.note);
  const hasExtra = other || hasNote;
  return `
    <div class="ing-edit">
      <input type="text" data-ing-field="quantity" data-i="${i}" value="${escapeHtml(ing.quantity ?? "")}" placeholder="Qty" inputmode="decimal" aria-label="Quantity">
      <select data-ing-field="unit-choice" data-i="${i}" aria-label="Unit">${options}</select>
      <input type="text" data-ing-field="name" data-i="${i}" value="${escapeHtml(ing.name || "")}" placeholder="Ingredient" aria-label="Ingredient">
      <div class="ing-extra"${hasExtra ? "" : " hidden"}>
        <input type="text" data-ing-field="unit-other" data-i="${i}" value="${escapeHtml(custom)}" placeholder="Other unit" aria-label="Other unit" ${other ? "" : "hidden"}>
        <input type="text" data-ing-field="note" data-i="${i}" value="${escapeHtml(ing.note || "")}" placeholder="Note (optional)" aria-label="Note">
      </div>
      <label class="ing-aisle">Aisle
        <select data-ing-field="aisle" data-i="${i}" aria-label="Aisle">${aisleSelectHtml(ing.aisle)}</select>
      </label>
    </div>`;
}

function blankIng() {
  return { name: "", quantity: null, unit: "", aisle: "other" };
}

function shopNamesView() {
  const aliases = state._shopAliases || {};
  const keys = Object.keys(aliases).sort((a, b) => a.localeCompare(b));
  const rows = keys.map((k) => `
    <div class="item">
      <div class="item-main">
        <div class="item-name">${escapeHtml(aliases[k])}</div>
        <div class="item-source">Instead of: ${escapeHtml(sentenceCase(k))}</div>
      </div>
      <button class="btn btn-quiet" data-action="delete-shop-alias" data-key="${escapeHtml(k)}">Delete</button>
    </div>`).join("") || `<p class="empty">No saved shopping names yet. Tap an item on the shopping list and rename it, and the app will use your name next time.</p>`;
  return `
    <header class="topbar"><div><h1>Shopping names</h1><div class="sub">${keys.length} saved</div></div></header>
    ${flashHtml()}
    <p class="hint">When you rename an item that came from a recipe, the app remembers it and uses your name the next time that ingredient is added.</p>
    ${rows}
    <div class="toolbar"><a class="btn" href="#/list">Back to List</a></div>
  `;
}

function pantryView() {
  const rows = (state.pantry || []).map((p) => `
    <div class="item">
      <div class="item-main">
        <div class="item-name">${escapeHtml(p.name)}</div>
        <div class="item-qty">${escapeHtml(formatQuantity(p.quantity, p.unit))}</div>
      </div>
      <button class="btn btn-quiet" data-action="delete-pantry" data-id="${p.id}">Remove</button>
    </div>`).join("") || `<p class="empty">Nothing in the cupboard yet. Add staples you usually have, and they will start unticked when you add a recipe to your list.</p>`;
  return `
    <header class="topbar"><div><h1>Pantry</h1><div class="sub">What you already have</div></div></header>
    ${flashHtml()}
    <form class="quick-add" data-form="add-pantry">
      <input type="text" name="name" placeholder="Flour, onions, stock cubes…" aria-label="Pantry item" required>
      <button class="btn btn-primary" type="submit">Add</button>
    </form>
    ${rows}
  `;
}


/* ---- v17: weekly picks ------------------------------------------------ */

/** v18: the swiper's name. Never fall back to the asker's name (the payload's `from`). */
function pickerName(rec) {
  const n = String(rec?.pickedBy || "").trim();
  return n || "your partner";
}

function activeWeeklyPicks() {
  return (state.weeklyPicks || []).filter((p) => !p.dismissed);
}

function currentWeeklyPick() {
  const live = activeWeeklyPicks();
  if (!live.length) return null;
  const week = mondayIso();
  return live.find((p) => p.weekStart === week) || live[0];
}

function pickRecipes(pick) {
  return (pick?.recipeIds || []).map((id) => state.recipes.find((r) => r.id === id)).filter((r) => r && !isWashing(r));
}


function swipeStats() {
  return storage.summariseSwipeResults(state.swipeResults || [], state.recipes)
    .sort((a, b) => b.pct - a.pct || b.yes - a.yes || a.title.localeCompare(b.title));
}

function statTitleHtml(row) {
  return row.recipeId ? `<a class="picks-title" href="#/recipe/${escapeHtml(row.recipeId)}">${escapeHtml(row.title)}</a>` : `<span class="picks-title">${escapeHtml(row.title)}</span>`;
}

function favouritesView() {
  const rows = swipeStats();
  const top = rows.filter((r) => r.yes > 0).slice(0, 3);
  const never = rows.filter((r) => r.yes === 0);
  const line = (r) => `<li class="fav-row">
      ${statTitleHtml(r)}
      <span class="fav-nums"><strong>${r.pct}%</strong> · ✓ ${r.yes} · ✗ ${r.no} · offered ${r.offered}</span>
    </li>`;
  return `
    <header class="topbar"><div>
      <h1>Favourites</h1>
      <div class="sub">Choose your recipes · swipe results</div>
    </div></header>
    ${flashHtml()}
    <p class="back-link"><a href="#/choose">Back to Choose</a></p>
    ${rows.length ? `
    <section class="card fav-top">
      <h2>★ Most picked</h2>
      ${top.length ? `<ol class="fav-list">${top.map(line).join("")}</ol>` : `<p class="muted">Nothing has been picked yet.</p>`}
    </section>
    <section class="card">
      <h2>All recipes offered</h2>
      <ul class="fav-list">${rows.map(line).join("")}</ul>
    </section>
    <section class="card">
      <h2>Never picked</h2>
      ${never.length ? `<ul class="fav-list">${never.map(line).join("")}</ul>` : `<p class="muted">Every recipe offered so far has been picked at least once.</p>`}
    </section>` : `<p class="empty">No swipe results yet. When picks come back from a Choose your recipes link and you save them, they are counted here.</p>`}`;
}

function pickedLineHtml(recipe) {
  const row = storage.summariseSwipeResults(state.swipeResults || [], state.recipes).find((r) => r.recipeId === recipe.id);
  if (!row || !row.offered) return "";
  return `<p class="muted picked-line">Picked ${row.yes} of ${row.offered} time${row.offered === 1 ? "" : "s"}</p>`;
}

function picksCardHtml() {
  const pick = currentWeeklyPick();
  if (!pick) return "";
  const recipes = pickRecipes(pick);
  const planned = new Set((state._meals || []).flatMap((m) => planWeek.slotRecipeIds(storage.rowSlots(m))));
  const items = recipes.map((r) => `<li class="picks-item">
        <a class="picks-title" href="#/recipe/${escapeHtml(r.id)}">${escapeHtml(r.title)}</a>
        ${planned.has(r.id)
          ? `<span class="muted picks-planned">On this plan</span>`
          : `<button type="button" class="btn btn-small" data-action="pick-add-to-plan" data-id="${escapeHtml(r.id)}">Add to plan</button>`}
      </li>`).join("");
  const past = (state.weeklyPicks || []).length > 1 || (state.weeklyPicks || []).some((p) => p.dismissed);
  return `<section class="card picks-card" aria-label="This week's picks">
      <div class="picks-head">
        <h2>★ This week's picks</h2>
        <span class="muted">${escapeHtml(pick.label || "")} · from ${escapeHtml(pickerName(pick))}</span>
      </div>
      ${recipes.length ? `<ul class="picks-list">${items}</ul>` : `<p class="muted">No recipes were picked this week.</p>`}
      <div class="toolbar picks-actions">
        <a class="btn btn-small" href="#/picks">${past ? "Past picks" : "All picks"}</a>
        <a class="btn btn-small" href="#/favourites">Favourites</a>
        <button type="button" class="btn btn-small" data-action="pick-dismiss" data-id="${escapeHtml(pick.id)}">Dismiss this week</button>
      </div>
    </section>`;
}

function picksHistoryView() {
  const all = state.weeklyPicks || [];
  const weeks = all.map((p) => {
    const recipes = pickRecipes(p);
    return `<section class="card picks-week${p.dismissed ? " is-dismissed" : ""}">
      <div class="picks-head">
        <h2>${escapeHtml(p.label || swipe.weekLabel(p.weekStart))}</h2>
        <span class="muted">from ${escapeHtml(pickerName(p))} · ${recipes.length} picked${p.dismissed ? " · dismissed" : ""}</span>
      </div>
      ${recipes.length ? `<ul class="picks-list">${recipes.map((r) => `<li class="picks-item"><a class="picks-title" href="#/recipe/${escapeHtml(r.id)}">${escapeHtml(r.title)}</a></li>`).join("")}</ul>` : `<p class="muted">None of these recipes are saved now.</p>`}
      <div class="toolbar picks-actions">
        <button type="button" class="btn btn-small" data-action="pick-dismiss" data-id="${escapeHtml(p.id)}" data-to="${p.dismissed ? "0" : "1"}">${p.dismissed ? "Show on Plan again" : "Dismiss"}</button>
        <button type="button" class="btn btn-small btn-danger" data-action="pick-clear" data-id="${escapeHtml(p.id)}">Clear this week</button>
      </div>
    </section>`;
  }).join("");
  return `
    <header class="topbar"><div>
      <h1>Weekly picks</h1>
      <div class="sub">Choose your recipes · picks by week</div>
    </div></header>
    ${flashHtml()}
    <p class="back-link"><a href="#/choose">Back to Choose</a></p>
    ${weeks || `<p class="empty">No weekly picks yet. When picks come back from a Choose your recipes link, they appear here.</p>`}`;
}

function planPickerRecipes(current) {
  let list = withoutWashing(state.recipes);
  if (current && !isWashing(current) && !list.some((r) => r.id === current.id)) list = [current, ...list];
  return list;
}

/* ---- v24: share the weekly plan -------------------------------------------- */
const PLAN_DAY_SHORT = { Monday: "Mon", Tuesday: "Tue", Wednesday: "Wed", Thursday: "Thu", Friday: "Fri", Saturday: "Sat", Sunday: "Sun" };

function planRecipeForBundle(r) {
  return {
    title: r.title,
    servings: r.servings,
    method: r.method || "",
    ingredients: (r.ingredients || []).map((i) => ({ name: i.name, quantity: i.quantity, unit: i.unit || "", aisle: i.aisle || "", optional: Boolean(i.optional), note: i.note || "" })),
    tags: r.tags || [],
    kind: storage.normaliseRecipeKind(r).kind,
    kitNeeded: r.kitNeeded || "",
    cookTime: r.cookTime || "",
    potSize: r.potSize || "",
    pressureRelease: r.pressureRelease || "",
    description: r.description || "",
    ...(Array.isArray(r.groupMethods) ? { groupMethods: r.groupMethods } : {}),
    ...(Array.isArray(r.groupTypes) ? { groupTypes: r.groupTypes } : {}),
    ...(r.groupTagsManual ? { groupTagsManual: true } : {}),
  };
}

async function planShoppingLines(week) {
  const meals = await storage.getWeekPlan(week);
  const items = [];
  for (const meal of meals) {
    for (const recipe of dayRecipes(meal)) {
      const prepared = await forShoppingList((recipe.ingredients || []).map((ing) => ({ ...ing, sourceTitle: recipe.title })));
      items.push(...prepared.items);
    }
  }
  return mergeListItems(items, { system: METRIC, aliases: state._shopAliases || {} }).map((m) => [m.display, m.name].filter(Boolean).join(" "));
}

/** Build the plan payload, message text and links for a week. */
async function buildPlanShare(week, includeShopping) {
  const meals = await storage.getWeekPlan(week);
  const byDay = Object.fromEntries(meals.map((m) => [m.day, m]));
  const recipes = [];
  const idxOf = (recipe) => { let idx = recipes.findIndex((r) => r.id === recipe.id); if (idx < 0) { recipes.push(recipe); idx = recipes.length - 1; } return idx; };
  const recipeOf = (id) => state.recipes.find((r) => r.id === id) || null;
  const days = DAYS.map((day) => {
    const meal = byDay[day];
    const slots = storage.rowSlots(meal);
    const location = planWeek.cleanLocation(meal?.location);
    // Dinner recipes stay in title/more so older apps still read the plan.
    const dinnerRecipes = slots.dinner.filter((e) => e.t === "r").map((e) => recipeOf(e.id)).filter(Boolean);
    const [first, ...rest] = dinnerRecipes;
    const shared = {};
    let usesSlots = false;
    for (const slot of planWeek.MEAL_SLOTS) {
      shared[slot] = slots[slot].map((e) => {
        if (e.t === "m") return { m: e.text };
        const r = recipeOf(e.id);
        return r ? { title: r.title, r: idxOf(r) } : null;
      }).filter(Boolean);
      if (slot !== "dinner" && shared[slot].length) usesSlots = true;
      if (slots[slot].some((e) => e.t === "m")) usesSlots = true;
    }
    return {
      day,
      title: first ? first.title : "",
      r: first ? idxOf(first) : -1,
      location,
      more: rest.map((r) => ({ title: r.title, r: idxOf(r) })),
      slots: usesSlots || shared.breakfast.length || shared.lunch.length ? shared : null,
      labels: Object.fromEntries(planWeek.MEAL_SLOTS.map((slot) => [slot, slots[slot].map(slotEntryLabel).filter(Boolean)])),
    };
  });
  const shopping = includeShopping ? await planShoppingLines(week) : [];
  const from = String(state.settings?.choose_from || "Danny").trim() || "Danny";
  const planId = planReply.newPlanId();
  const payload = {
    keepAll: true,
    planShare: true,
    planId,
    weekStart: week,
    from,
    days: days.map((d) => ({ ...(d.title ? { day: d.day, title: d.title, r: d.r } : { day: d.day, title: "" }), ...(d.more && d.more.length ? { more: d.more } : {}), ...(d.location ? { location: d.location } : {}), ...(d.slots ? { slots: d.slots, v34: 1 } : {}) })),
    recipes: recipes.map(planRecipeForBundle),
    ...(shopping.length ? { shopping } : {}),
  };
  const z = await swipe.encodeBundleZ(payload);
  const longUrl = `${swipe.APP_BASE_URL}#/add?bundlez=${z}`;
  const shortId = await createShortLink(z);
  const url = shortId ? swipe.shortLinkFor(swipe.APP_BASE_URL, shortId) : longUrl;
  const lines = [`Weekly meal plan from ${from}`, `${swipe.weekLabel(week)}`, ""];
  for (const d of days) {
    const short = PLAN_DAY_SHORT[d.day];
    if (d.slots) {
      const parts = planWeek.MEAL_SLOTS.filter((slot) => d.labels[slot].length).map((slot) => `${planWeek.SLOT_LABEL[slot]}: ${d.labels[slot].join(" + ")}`);
      lines.push(planWeek.planDayLine(short, parts.join("; "), d.location));
    } else {
      lines.push(planWeek.planDayLine(short, [d.title, ...(d.more || []).map((m) => m.title)].filter(Boolean).join(" + "), d.location));
    }
  }
  if (shopping.length) {
    lines.push("", "Shopping list:");
    for (const s of shopping) lines.push(`- ${s}`);
  }
  lines.push("", "Open the plan with the full recipes:", url);
  const planned = days.filter((d) => d.title || d.location || d.slots).length;
  return { payload, planId, days, text: lines.join("\n"), url, short: Boolean(shortId), planned };
}

async function shareWeeklyPlan(week) {
  const box = document.getElementById("plan-share-shopping");
  const includeShopping = box ? box.checked : Boolean(state.planShareShopping);
  state.planShareShopping = includeShopping;
  state.planShareFallback = "";
  const built = await buildPlanShare(week, includeShopping);
  if (!built.planned) {
    state.flash = "Add some recipes to the week first.";
    render();
    return;
  }
  const linkNote = built.short ? "Short link included." : "The short link couldn't be made, so the long link is included.";
  if (canShareText()) {
    try {
      await navigator.share({ title: `${swipe.weekLabel(week)}`, text: built.text });
      state.flash = "Plan shared. " + linkNote;
      await recordPlanSent(week, built);
    } catch (err) {
      if (err && err.name === "AbortError") state.flash = "";
      else { state.planShareFallback = built.text; state.flash = linkNote; await recordPlanSent(week, built); }
    }
  } else {
    state.planShareFallback = built.text;
    state.flash = linkNote;
    await recordPlanSent(week, built);
  }
  render();
}

/* ---- v26: replies to a shared weekly plan --------------------------------- */

/** Remember that this week's plan went out, so the strip can say "Sent, waiting for …". */
async function recordPlanSent(week, built) {
  const prev = (state.planReplies || {})[week] || null;
  const rec = planReply.sentRecord(prev, { planId: built.planId, weekStart: week, days: built.days });
  state.planReplies = await storage.savePlanRecord(week, rec);
}

function partnerName() {
  const fromSettings = String(state.settings?.partner_name || "").trim();
  if (fromSettings) return fromSettings;
  const pick = (state.weeklyPicks || []).find((p) => p && p.pickedBy);
  return pick ? String(pick.pickedBy) : "your partner";
}

function planRepliesUnreviewed() {
  return Object.entries(state.planReplies || {}).filter(([, rec]) => planReply.isUnreviewed(rec)).map(([week]) => week);
}

/** Danny changed the plan himself: clear an approval (or "sent") for that week. */
async function noteManualPlanEdit(week) {
  const rec = (state.planReplies || {})[week];
  if (!rec) return;
  const next = planReply.markEdited(rec);
  if (next === rec || next.status === rec.status) return;
  state.planReplies = await storage.savePlanRecord(week, next);
}

/** Save a recipe that arrived in a link, reusing a match (title, then title plus ingredients). */
async function saveIncomingRecipe(r) {
  const match = planReply.findExistingRecipe(r, state.recipes, similar.findSimilar);
  if (match) return { id: match.id, added: false, title: match.title };
  const draft = draftFromParsed(r, "share");
  const saved = await storage.saveRecipe({
    ...draft,
    kind: r.kind || draft.kind || "meal",
    ...(Array.isArray(r.groupMethods) && Array.isArray(r.groupTypes) ? { groupMethods: r.groupMethods, groupTypes: r.groupTypes, groupTagsManual: Boolean(r.groupTagsManual) } : {}),
  });
  const id = saved && typeof saved === "object" ? saved.id : saved;
  state.recipes = await storage.listRecipes();
  return { id, added: true, title: r.title };
}

/** A reply link from the person the plan was shared with. */
async function openPlanReply(parsed) {
  await refresh();
  const reply = planReply.parseReply(parsed);
  await storage.clearPendingShare();
  if (!reply) {
    go("/plan");
    setTimeout(() => { state.flash = "That reply link couldn't be read."; render(); }, 0);
    return true;
  }
  const match = planReply.matchReplyRecord(state.planReplies, reply);
  const week = match.week || mondayIso();
  const rec = planReply.applyReplyToRecord(match.record, reply, new Date().toISOString(), week);
  rec.earlier = match.earlier;
  state.planReplies = await storage.savePlanRecord(week, rec);
  if (reply.by && reply.by !== state.settings?.partner_name) {
    try { await storage.saveSettings({ partner_name: reply.by }); state.settings = await storage.getSettings(); } catch { /* optional */ }
  }
  state.planReviewWeek = week;
  // Go to the week the reply is about when it is this week or later; an old week opens
  // on this week's Plan with the reply clearly labelled, so the current plan is untouched.
  const target = week >= mondayIso() ? "/plan?week=" + encodeURIComponent(week) : "/plan";
  const who = rec.by || partnerName();
  const msg = rec.repeat ? "You've already opened this reply." : reply.status === "approved" ? `${who} is happy with the plan.` : `${who} suggested changes to the plan.`;
  if (location.hash === "#" + target) render();
  else go(target);
  setTimeout(() => { state.flash = msg; render(); }, 0);
  return true;
}

function planStatusHtml(week) {
  const rec = (state.planReplies || {})[week];
  if (!rec) return "";
  const text = planReply.statusText(rec, partnerName());
  if (!text) return "";
  return `<div class="plan-status plan-status-${escapeHtml(rec.status)}" role="status">${escapeHtml(text)}</div>`;
}

function changeLineText(c) {
  const d = PLAN_DAY_SHORT[c.day] || c.day;
  return c.action === "swap" ? `${d}: ${c.fromTitle || "–"} → ${c.toTitle}` : `${d}: clear ${c.fromTitle || "this day"}`;
}

/** The review panel at the top of Plan. */
function planReviewHtml(viewWeek) {
  const weeks = planRepliesUnreviewed();
  const week = weeks.includes(viewWeek) ? viewWeek : weeks.includes(state.planReviewWeek) ? state.planReviewWeek : weeks[0];
  if (!week) return "";
  const rec = state.planReplies[week];
  const who = rec.by || partnerName();
  const otherWeek = week !== viewWeek;
  const weekNote = otherWeek ? `<p class="plan-review-week">For week of ${escapeHtml(planReply.weekDateLabel(week))} · <a href="#/plan?week=${escapeHtml(week)}">Open that week</a></p>` : "";
  const earlier = rec.earlier ? `<p class="muted">This reply is about an earlier version of the plan you shared.</p>` : "";
  if (rec.status === "approved") {
    return `<section class="plan-review plan-review-approved" aria-label="Reply to your plan">
        <p class="approved-banner">Approved by ${escapeHtml(who)} ✓</p>
        ${weekNote}${earlier}
        <button type="button" class="btn" data-action="plan-reply-seen" data-week="${escapeHtml(week)}">OK</button>
      </section>`;
  }
  if (rec.status === "reviewed") {
    return `<section class="plan-review" aria-label="Reply to your plan">
        <p><strong>All changes from ${escapeHtml(who)} reviewed ✓</strong></p>${weekNote}
        <button type="button" class="btn" data-action="plan-reply-seen" data-week="${escapeHtml(week)}">OK</button>
      </section>`;
  }
  const current = !otherWeek ? Object.fromEntries((state._meals || []).map((m) => [m.day, dinnerTitles(m)])) : null;
  const rows = (rec.changes || []).map((c) => {
    const known = c.action === "swap" ? planReply.findExistingRecipe(c.recipe || { title: c.toTitle }, state.recipes, similar.findSimilar) : null;
    const extra = [];
    if (c.action === "swap" && !known) extra.push(c.recipe ? "New recipe – it will be added to Recipes." : "Recipe details weren't included.");
    if (current && planReply.titleKey(current[c.day] || "") !== planReply.titleKey(c.fromTitle)) extra.push(`Your plan now has ${current[c.day] || "nothing"} on this day.`);
    const decided = c.decision === "accepted" ? `<span class="review-done">Accepted</span>` : c.decision === "kept" ? `<span class="review-done">Kept yours</span>` : `
          <button type="button" class="btn btn-primary" data-action="plan-reply-accept" data-week="${escapeHtml(week)}" data-day="${escapeHtml(c.day)}" ${c.action === "swap" && !known && !c.recipe ? "disabled" : ""}>Accept</button>
          <button type="button" class="btn" data-action="plan-reply-keep" data-week="${escapeHtml(week)}" data-day="${escapeHtml(c.day)}">Keep mine</button>`;
    return `<li class="review-change${c.decision ? " is-decided" : ""}">
        <div class="review-line">${escapeHtml(changeLineText(c))}</div>
        ${extra.map((x) => `<div class="muted">${escapeHtml(x)}</div>`).join("")}
        <div class="toolbar">${decided}</div>
      </li>`;
  }).join("");
  const notes = Object.entries(rec.notes || {}).map(([d, n]) => `<li>${escapeHtml(PLAN_DAY_SHORT[d] || d)} note: ${escapeHtml(n)}</li>`).join("");
  const pending = planReply.pendingChanges(rec).length;
  return `<section class="plan-review" aria-label="Changes suggested to your plan">
      <h2>${escapeHtml(who)} suggested changes</h2>
      ${weekNote}${earlier}
      <ul class="review-changes">${rows}</ul>
      ${notes ? `<ul class="review-notes">${notes}</ul>` : ""}
      ${pending > 1 ? `<button type="button" class="btn btn-primary" data-action="plan-reply-accept-all" data-week="${escapeHtml(week)}">Accept all (${pending})</button>` : ""}
    </section>`;
}

/** Accept or keep one suggested change. Accepting never counts as Danny editing the plan. */
async function decidePlanChange(week, day, decision) {
  let rec = (state.planReplies || {})[week];
  if (!rec) return "";
  const c = (rec.changes || []).find((x) => x.day === day && !x.decision);
  if (!c) return "";
  let msg = "";
  if (decision === "accept") {
    if (c.action === "swap") {
      const src = c.recipe || planReply.findExistingRecipe({ title: c.toTitle }, state.recipes, similar.findSimilar);
      if (!src) return "That recipe's details weren't in the reply.";
      const res = await saveIncomingRecipe(src);
      if (!res.id) return "Couldn't save that recipe.";
      // v30: replace the suggested recipe (matched by its old title) and keep any other recipes on that day.
      const meal = (await storage.getWeekPlan(week)).find((m) => m.day === day);
      const ids = storage.dayRecipeIds(meal);
      const titles = ids.map((id) => (state.recipes.find((r) => r.id === id) || {}).title || "");
      const key = planReply.titleKey(c.fromTitle || "");
      // The reply names the day by all its recipes joined with " + " (v30) or by its single recipe (older).
      let at = key ? titles.findIndex((t) => planReply.titleKey(t) === key) : -1;
      const wholeDay = ids.length > 1 && key && planReply.titleKey(titles.join(" + ")) === key;
      if (wholeDay) await storage.setDayRecipes(week, day, [res.id]);
      else if (ids.length > 1 && at >= 0) await storage.swapMealOnDay(week, day, at, res.id);
      else if (ids.length > 1 && !key) await storage.addMealToDay(week, day, res.id);
      else await storage.setMeal(week, day, res.id);
      msg = `${day}: ${res.title}${res.added ? " (added to Recipes)" : ""}.`;
    } else {
      // v34: clear the dinner the suggestion was about; breakfast and lunch stay.
      const meal = (await storage.getWeekPlan(week)).find((m) => m.day === day);
      const slots = storage.rowSlots(meal);
      await storage.setDaySlots(week, day, { ...slots, dinner: [] });
      msg = `${day} cleared.`;
    }
  } else {
    msg = `${day}: kept yours.`;
  }
  rec = planReply.decideChange(rec, day, decision);
  state.planReplies = await storage.savePlanRecord(week, rec);
  return msg;
}

/* ---- v26: receiver side (reply to a shared plan) ---- */

function replyName() {
  try { return localStorage.getItem("djk-swiper-name") || ""; } catch { return ""; }
}

function replyEditChanged(e) {
  return Boolean(e && (e.action || String(e.note || "").trim()));
}

function sharedPlanEditDayHtml(sp, d, i) {
  // location shown under the title (v28)
  const e = sp.edits[d.day] || {};
  const changed = replyEditChanged(e);
  const swapped = e.action === "swap" ? state.recipes.find((r) => r.id === e.recipeId) : null;
  const allTitles = sharedDayAllTitles(d);
  const shownTitle = e.action === "swap" && swapped ? swapped.title : e.action === "clear" ? "" : allTitles;
  const slotted = sharedSlotsUsed(d) && !e.action;
  return `
      <div class="plan-day shared-plan-day${changed ? " is-changed" : shownTitle || sharedDayHasMeals(d) ? " is-planned" : ""}" data-day="${escapeHtml(d.day)}">
        <strong>${escapeHtml(d.day)} · ${escapeHtml(formatDateUK(addDays(sp.weekStart, i)))}${changed ? ` <span class="changed-tag">Changed</span>` : ""}</strong>
        ${slotted ? sharedSlotsHtml(d) : sharedDayTitlesHtml(d, shownTitle, e.action)}
        ${d.location ? `<div class="plan-day-location">📍 ${escapeHtml(d.location)}</div>` : ""}
        ${e.action ? `<div class="muted was-line">Was: ${escapeHtml(allTitles || "nothing")}</div>` : ""}
        ${state.recipes.length ? `<div class="plan-slot-picker plan-search" data-plan-search data-mode="reply-swap" data-day="${escapeHtml(d.day)}" data-slot="dinner">
          <form class="plan-search-form" data-form="plan-search" data-day="${escapeHtml(d.day)}" data-slot="dinner">
            <input type="text" class="plan-search-input" name="meal" maxlength="80" value="" placeholder="${d.title ? "Search my recipes to swap…" : "Search my recipes to add…"}" aria-label="Swap ${escapeHtml(d.day)} for one of your recipes" autocomplete="off" spellcheck="false" enterkeyhint="done" role="combobox" aria-autocomplete="list" aria-expanded="false" aria-controls="plan-search-reply-${i}">
          </form>
          <div class="plan-suggestions" id="plan-search-reply-${i}" role="listbox" aria-label="Recipe suggestions" hidden></div>
        </div>` : ""}
        <div class="toolbar">
          ${sharedDayHasMeals(d) && e.action !== "clear" ? `<button type="button" class="btn btn-small" data-action="reply-clear" data-day="${escapeHtml(d.day)}">Clear</button>` : ""}
          ${changed ? `<button type="button" class="btn btn-small" data-action="reply-undo" data-day="${escapeHtml(d.day)}">Undo</button>` : ""}
        </div>
        <input type="text" class="reply-note" data-day="${escapeHtml(d.day)}" maxlength="140" value="${escapeHtml(e.note || "")}" placeholder="Add a note for ${escapeHtml(d.day)}" aria-label="Note for ${escapeHtml(d.day)}">
      </div>`;
}

function sharedPlanReplyHtml(sp) {
  const name = replyName();
  const nameBox = `<label class="reply-name">Your name <input type="text" id="plan-reply-name" maxlength="40" value="${escapeHtml(name)}" placeholder="So ${escapeHtml(sp.from || "they")} know it's you"></label>`;
  const fallback = sp.replyFallback ? `<div class="choose-fallback plan-share-fallback">
        <a class="btn" href="${escapeHtml(swipe.whatsappHref(sp.replyFallback))}" target="_blank" rel="noopener">Send on WhatsApp</a>
        <button type="button" class="btn" data-action="plan-reply-copy">Copy message</button>
      </div>` : "";
  const sent = sp.replied ? `<p class="reply-sent">${sp.replied === "approved" ? "You said you're happy with this plan." : "You sent your changes."} You can send another reply if you change your mind.</p>` : "";
  if (sp.mode === "edit") {
    const count = Object.values(sp.edits).filter(replyEditChanged).length;
    return `${nameBox}
      <div class="toolbar reply-actions">
        <button type="button" class="btn btn-primary" data-action="plan-reply-send" ${count ? "" : "disabled"}>Send changes${count ? ` (${count})` : ""}</button>
        <button type="button" class="btn" data-action="plan-reply-cancel-edit">Cancel</button>
      </div>${fallback}`;
  }
  return `${sent}${nameBox}
    <div class="toolbar reply-actions">
      <button type="button" class="btn btn-ok" data-action="plan-reply-approve">Happy with this plan ✓</button>
      <button type="button" class="btn" data-action="plan-reply-edit">Suggest changes</button>
    </div>${fallback}`;
}

/** Send the reply: short link (long link if that fails), share sheet, or WhatsApp/Copy. */
async function sendPlanReply(status) {
  const sp = state.sharedPlan;
  if (!sp) return;
  sp.replyFallback = "";
  const edits = {};
  for (const [day, e] of Object.entries(sp.edits || {})) {
    if (!replyEditChanged(e)) continue;
    const r = e.action === "swap" ? state.recipes.find((x) => x.id === e.recipeId) : null;
    edits[day] = { action: e.action === "swap" && r ? "swap" : e.action === "clear" ? "clear" : "", recipe: r ? planRecipeForBundle(r) : null, note: e.note || "" };
  }
  // v30: a day with several recipes is named by all of them in the reply ("Chilli + Rice").
  // v34: the day's dinner (recipes and typed meals) is what a suggestion refers to.
  const replyDays = sp.days.map((d) => ({ ...d, title: d.hasSlots && d.slots ? d.slots.dinner.map((x) => x.title).filter(Boolean).join(" + ") : sharedDayTitles(d) }));
  const payload = planReply.buildReplyPayload({ planId: sp.planId, weekStart: sp.weekStart, from: sp.from, by: replyName(), days: replyDays, edits, status });
  if (status !== "approved" && !payload.changes.length) {
    state.flash = "Make a change first: swap or clear a day, or add a note.";
    render();
    return;
  }
  const z = await swipe.encodeBundleZ(payload);
  const longUrl = `${swipe.APP_BASE_URL}#/add?bundlez=${z}`;
  const shortId = await createShortLink(z);
  const url = shortId ? swipe.shortLinkFor(swipe.APP_BASE_URL, shortId) : longUrl;
  const text = planReply.buildReplyMessage(payload, url);
  const linkNote = shortId ? "" : " The short link couldn't be made, so the long link is included.";
  const done = (how) => {
    sp.replied = status;
    sp.mode = "view";
    state.flash = how + linkNote;
  };
  if (canShareText()) {
    try {
      await navigator.share({ title: "Meal plan reply", text });
      done(`Reply sent${sp.from ? " to " + sp.from : ""}.`);
    } catch (err) {
      if (err && err.name === "AbortError") { state.flash = ""; render(); return; }
      sp.replyFallback = text;
      done("Send your reply with one of these buttons.");
      sp.mode = status === "approved" ? "view" : "edit";
    }
  } else {
    sp.replyFallback = text;
    done("Send your reply with one of these buttons.");
    sp.mode = status === "approved" ? "view" : "edit";
  }
  render();
}

/** v24: a shared weekly plan opened from a link. */
async function openSharedPlan(parsed) {
  const recipes = (Array.isArray(parsed.recipes) ? parsed.recipes : []).filter((r) => r && typeof r === "object" && r.title);
  const days = DAYS.map((day) => {
    const d = (Array.isArray(parsed.days) ? parsed.days : []).find((x) => x && x.day === day) || {};
    const idx = Number.isInteger(d.r) ? d.r : recipes.findIndex((r) => titleKey(r.title) === titleKey(d.title));
    const recipe = idx >= 0 ? recipes[idx] || null : null;
    // v30: extra recipes on the same day travel in `more` (older links simply don't have it).
    const more = (Array.isArray(d.more) ? d.more : []).map((m) => {
      if (!m || typeof m !== "object") return null;
      const mi = Number.isInteger(m.r) ? m.r : recipes.findIndex((r) => titleKey(r.title) === titleKey(m.title));
      const mr = mi >= 0 ? recipes[mi] || null : null;
      return m.title || mr ? { title: String(m.title || mr.title || ""), recipe: mr } : null;
    }).filter(Boolean);
    const title = String(d.title || "");
    // v34: breakfast / lunch / dinner with typed meals. Older links have no slots: everything is dinner.
    let slots = null;
    if (d.slots && typeof d.slots === "object" && !Array.isArray(d.slots)) {
      slots = {};
      for (const slot of planWeek.MEAL_SLOTS) {
        slots[slot] = (Array.isArray(d.slots[slot]) ? d.slots[slot] : []).map((m) => {
          if (!m || typeof m !== "object") return null;
          if (typeof m.m === "string") { const text = planWeek.cleanMealText(m.m); return text ? { title: text, recipe: null, typed: true } : null; }
          const mi = Number.isInteger(m.r) ? m.r : recipes.findIndex((r) => titleKey(r.title) === titleKey(m.title));
          const mr = mi >= 0 ? recipes[mi] || null : null;
          return m.title || mr ? { title: String(m.title || mr.title || ""), recipe: mr, typed: false } : null;
        }).filter(Boolean);
      }
    } else {
      const dinner = title || recipe ? [{ title: title || recipe.title || "", recipe, typed: false }, ...more.map((m) => ({ ...m, typed: false }))] : [];
      slots = { breakfast: [], lunch: [], dinner };
    }
    return { day, title, recipe, more: title || recipe ? more : [], location: planWeek.cleanLocation(d.location), slots, hasSlots: Boolean(d.slots) };
  });
  state.sharedPlan = {
    planId: String(parsed.planId || ""),
    mode: "view",
    edits: {},
    replied: "",
    replyFallback: "",
    weekStart: /^\d{4}-\d{2}-\d{2}$/.test(parsed.weekStart) ? parsed.weekStart : mondayIso(),
    from: String(parsed.from || "").trim().slice(0, 40),
    days,
    recipes,
    shopping: (Array.isArray(parsed.shopping) ? parsed.shopping : []).map(String).filter(Boolean),
    saved: null,
  };
  state.batchDrafts = null;
  await storage.clearPendingShare();
  if (location.hash === "#/plan/shared") render();
  else go("/plan/shared");
  return true;
}

function sharedPlanView() {
  const sp = state.sharedPlan;
  if (!sp) return `<header class="topbar"><h1>Shared plan</h1></header><p class="empty">Open a shared weekly plan link to see it here.</p><p><a class="btn" href="#/plan">Go to Plan</a></p>`;
  const editing = sp.mode === "edit";
  const rows = editing ? sp.days.map((d, i) => sharedPlanEditDayHtml(sp, d, i)).join("") : sp.days.map((d, i) => `
      <div class="plan-day shared-plan-day${sharedDayHasMeals(d) ? " is-planned" : ""}">
        <strong>${escapeHtml(d.day)} · ${escapeHtml(formatDateUK(addDays(sp.weekStart, i)))}</strong>
        ${sharedSlotsUsed(d) ? sharedSlotsHtml(d, { withRecipes: true }) : sharedDayTitlesHtml(d, d.title, "")}
        ${d.location ? `<div class="plan-day-location">📍 ${escapeHtml(d.location)}</div>` : ""}
        ${sharedSlotsUsed(d) ? "" : sharedAllRecipes(d).filter((x) => x.recipe).map((x) => `<details class="shared-plan-recipe"><summary>See recipe${(d.more || []).length || (d.hasSlots && sharedAllRecipes(d).length > 1) ? ": " + escapeHtml(x.title) : ""}</summary>
          <p class="muted">Serves ${escapeHtml(String(x.recipe.servings || 4))}</p>
          <h3>Ingredients</h3>
          <ul>${(x.recipe.ingredients || []).map((ing) => `<li>${escapeHtml([ing.quantity ?? "", ing.unit || "", ing.name || ""].join(" ").replace(/\s+/g, " ").trim())}</li>`).join("")}</ul>
          <h3>Method</h3>
          <div class="shared-plan-method">${escapeHtml(Array.isArray(x.recipe.method) ? x.recipe.method.join("\n") : String(x.recipe.method || "")).replace(/\n/g, "<br>")}</div>
        </details>`).join("")}
      </div>`).join("");
  return `
    <header class="topbar"><div>
      <h1>Shared weekly plan</h1>
      <div class="sub">${escapeHtml(swipe.weekLabel(sp.weekStart))}${sp.from ? " · from " + escapeHtml(sp.from) : ""}</div>
    </div></header>
    ${flashHtml()}
    ${editing ? `<p class="reply-help">Search on any day to swap it for one of your recipes, clear it, or add a note. Changed days turn orange.</p>
    ${state.recipes.length ? "" : `<p class="muted">You have no saved recipes to swap in yet. You can still clear days and add notes.</p>`}` : ""}
    <div class="plan-grid">${rows}</div>
    <section class="card plan-reply-card">${sharedPlanReplyHtml(sp)}</section>
    ${sp.shopping.length ? `<section class="card shared-plan-shopping"><h2>Shopping list</h2><ul>${sp.shopping.map((s) => `<li>${escapeHtml(s)}</li>`).join("")}</ul></section>` : ""}
    <div class="toolbar">
      <button type="button" class="btn btn-primary" data-action="shared-plan-save">Save recipes and plan</button>
      <a class="btn" href="#/plan">Go to Plan</a>
    </div>
    <p class="muted">Saving adds any recipes you don't already have to Recipes, and puts this week's meals into your Plan. Nothing already saved is duplicated.</p>`;
}

/** Save a shared plan: recipes into Recipes (existing duplicate check), meals into Plan. */
async function saveSharedPlan() {
  const sp = state.sharedPlan;
  if (!sp) return;
  await refresh();
  const idFor = new Map();
  let added = 0;
  for (const r of sp.recipes) {
    const res = await saveIncomingRecipe(r);
    idFor.set(r, res.id);
    if (res.added) { added += 1; await refresh(); }
  }
  let planned = 0;
  let located = 0;
  for (const d of sp.days) {
    if (d.location) {
      await storage.setDayLocation(sp.weekStart, d.day, d.location);
      located += 1;
    }
    if (d.hasSlots && d.slots) {
      // v34: save every slot, typed meals included (replaces that day).
      const slots = {};
      let n = 0;
      for (const slot of planWeek.MEAL_SLOTS) {
        slots[slot] = d.slots[slot].map((x) => {
          if (x.typed) return { t: "m", text: x.title };
          const id = x.recipe ? idFor.get(x.recipe) : null;
          return id ? { t: "r", id } : null;
        }).filter(Boolean);
        n += slots[slot].length;
      }
      if (!n) continue;
      await storage.setDaySlots(sp.weekStart, d.day, slots);
      planned += n;
      continue;
    }
    const ids = sharedDayRecipes(d).map((x) => (x.recipe ? idFor.get(x.recipe) : null)).filter(Boolean);
    if (!ids.length) continue;
    // v30: save every recipe on the day (replaces that day, as before). Older links only carry dinner.
    await storage.setDayRecipes(sp.weekStart, d.day, ids);
    planned += ids.length;
  }
  if (located) {
    // v29: remember the shared plan's locations in the saved dropdown list.
    try {
      await ensureSavedLocations();
      let list = savedLocations();
      for (const d of sp.days) if (d.location) list = planWeek.addSavedLocation(list, d.location).list;
      await storage.saveSettings({ plan_saved_locations: list });
    } catch (err) { console.warn("Shared plan locations were not added to the list.", err); }
  }
  if (located && !state.settings?.plan_show_location) await storage.saveSettings({ plan_show_location: true });
  if (planned) await noteManualPlanEdit(sp.weekStart);
  state._meals = null;
  await refresh();
  const savedMsg = `Saved. ${added} new recipe${added === 1 ? "" : "s"} added to Recipes, and ${planned} meal${planned === 1 ? "" : "s"} put in your Plan for ${swipe.weekLabel(sp.weekStart).replace(/^Week of/, "the week of")}.`;
  const target = "#/plan?week=" + encodeURIComponent(sp.weekStart);
  if (location.hash === target) render();
  else go(target.slice(1));
  // hashchange clears the flash, so show the message after the navigation.
  setTimeout(() => { state.flash = savedMsg; render(); }, 0);
}

/* ---- v30: several recipes per day on Plan ---- */
/** Recipes planned on a day row, in order (older rows have a single recipe_id). */
function dayRecipes(meal) {
  // v34/v48: recipes from breakfast, lunch and dinner, preserving per-meal planned portions.
  const slots = storage.rowSlots(meal);
  const entries = planWeek.MEAL_SLOTS.flatMap((slot) => (slots[slot] || []).filter((e) => e.t === "r"));
  return planWeek.slotRecipeIds(storage.rowSlots(meal)).map((id, idx) => {
    const r = state.recipes.find((x) => x.id === id);
    if (!r) return null;
    const p = entries[idx] && entries[idx].id === id ? entries[idx].portions : null;
    return p ? { ...r, _planPortions: p } : r;
  }).filter(Boolean);
}
function dayHasAnything(meal) {
  return Boolean(meal && planWeek.slotHasEntries(storage.rowSlots(meal)));
}
function dayTitles(meal) {
  return dayRecipes(meal).map((r) => r.title).join(" + ");
}
/** v34: dinner titles only, matching what shared plans and replies call the day's meal. */
function dinnerTitles(meal) {
  return storage.rowSlots(meal).dinner.filter((e) => e.t === "r").map((e) => (state.recipes.find((r) => r.id === e.id) || {}).title || "").filter(Boolean).join(" + ");
}
/** Recipes on a shared-plan day: [{ title, recipe }]. */
function sharedDayRecipes(d) {
  if (!d || !(d.title || d.recipe)) return [];
  return [{ title: d.title || (d.recipe && d.recipe.title) || "", recipe: d.recipe || null }, ...(d.more || [])];
}
function sharedSlotsUsed(d) {
  return Boolean(d && d.slots && (d.hasSlots || d.slots.breakfast.length || d.slots.lunch.length));
}
function sharedDayHasMeals(d) {
  if (!d) return false;
  if (d.slots && planWeek.MEAL_SLOTS.some((slot) => d.slots[slot].length)) return true;
  return Boolean(d.title);
}
function sharedRecipeDetailsHtml(x, label) {
  return `<details class="shared-plan-recipe shared-plan-recipe-inline"><summary>See recipe${label ? ": " + escapeHtml(x.title) : ""}</summary>
              <p class="muted">Serves ${escapeHtml(String(x.recipe.servings || 4))}</p>
              <h3>Ingredients</h3>
              <ul>${(x.recipe.ingredients || []).map((ing) => `<li>${escapeHtml([ing.quantity ?? "", ing.unit || "", ing.name || ""].join(" ").replace(/\s+/g, " ").trim())}</li>`).join("")}</ul>
              <h3>Method</h3>
              <div class="shared-plan-method">${escapeHtml(Array.isArray(x.recipe.method) ? x.recipe.method.join("\n") : String(x.recipe.method || "")).replace(/\n/g, "<br>")}</div>
            </details>`;
}

/** v34: slots on a received plan; each recipe's "See recipe" sits directly under that recipe, inside its slot. */
function sharedSlotsHtml(d, { withRecipes = false } = {}) {
  if (!sharedSlotsUsed(d)) return "";
  const many = sharedAllRecipes(d).filter((x) => x.recipe).length > 1;
  return `<div class="shared-plan-slots">${planWeek.MEAL_SLOTS.filter((slot) => d.slots[slot].length).map((slot) => `
          <div class="plan-slot plan-slot-${slot}"><div class="plan-slot-label">${planWeek.SLOT_LABEL[slot]}</div>
            <ul class="plan-day-recipes shared-plan-recipes">${d.slots[slot].map((x) => `<li class="plan-recipe-row shared-plan-slot-row"><span class="plan-recipe-title${x.typed ? " plan-typed-meal" : ""}">${escapeHtml(x.title)}</span>${withRecipes && !x.typed && x.recipe ? sharedRecipeDetailsHtml(x, many) : ""}</li>`).join("")}</ul>
          </div>`).join("")}</div>`;
}
function sharedAllRecipes(d) {
  if (d && d.slots && d.hasSlots) return planWeek.MEAL_SLOTS.flatMap((slot) => d.slots[slot]).filter((x) => !x.typed);
  return sharedDayRecipes(d);
}
function sharedDayAllTitles(d) {
  if (d && d.slots && d.hasSlots) {
    const parts = planWeek.MEAL_SLOTS.filter((slot) => d.slots[slot].length).map((slot) => `${planWeek.SLOT_LABEL[slot]}: ${d.slots[slot].map((x) => x.title).join(" + ")}`);
    return parts.join("; ");
  }
  return sharedDayTitles(d);
}

function sharedDayTitles(d) {
  return sharedDayRecipes(d).map((x) => x.title).filter(Boolean).join(" + ");
}
/** Titles on a shared-plan day. One recipe keeps the old single line. */
function sharedDayTitlesHtml(d, shownTitle, action) {
  const list = sharedDayRecipes(d);
  if (!action && list.length > 1) {
    return `<ul class="plan-day-recipes shared-plan-recipes">${list.map((x) => `<li class="plan-recipe-row"><span class="plan-recipe-title">${escapeHtml(x.title)}</span></li>`).join("")}</ul>`;
  }
  return `<div>${shownTitle ? escapeHtml(shownTitle) : "<span class='muted'>–</span>"}</div>`;
}



/* ---- v28/v29: day locations on Plan ---- */

/** v29: one-off merge of v28 recent locations and locations already on plans into the saved dropdown list. Additive. */
async function ensureSavedLocations() {
  const settings = await storage.getSettings();
  if (settings.plan_locations_seeded) return;
  let dayLocs = [];
  try { dayLocs = (await storage.getAll("meal_plans")).map((m) => m.location).filter(Boolean); } catch { dayLocs = []; }
  const list = planWeek.seedSavedLocations(settings.plan_saved_locations, settings.plan_locations, dayLocs);
  await storage.saveSettings({ plan_saved_locations: list, plan_locations_seeded: true });
  state.settings = await storage.getSettings();
}

function savedLocations() {
  return planWeek.normaliseSavedLocations(state.settings?.plan_saved_locations);
}

function planLocationHtml(day, location) {
  const { options, selected } = planWeek.locationDropdownOptions(savedLocations(), location);
  const adding = state.planLocAdd && state.planLocAdd.day === day;
  const d = escapeHtml(day);
  return `<div class="plan-location">
          <select class="plan-location-select" data-day="${d}" aria-label="Location for ${d}">
            <option value="" ${selected ? "" : "selected"}>None</option>
            ${options.map((o) => `<option value="${escapeHtml(o)}" ${o === selected ? "selected" : ""}>${escapeHtml(o)}</option>`).join("")}
            <option value="${planWeek.ADD_LOCATION_VALUE}">+ Add location…</option>
          </select>
          ${adding ? `<div class="plan-location-add">
            <input type="text" class="plan-location-new" data-day="${d}" maxlength="60" value="${escapeHtml(state.planLocAdd.draft || "")}" placeholder="New location (e.g. Danny's Parents)" aria-label="New location for ${d}" autocomplete="off" enterkeyhint="done">
            <div class="plan-location-add-btns">
              <button type="button" class="btn btn-small btn-primary" data-action="plan-location-add" data-day="${d}">Add</button>
              <button type="button" class="btn btn-small" data-action="plan-location-cancel" data-day="${d}">Cancel</button>
            </div>
          </div>` : ""}
        </div>`;
}

function planLocationEditHtml() {
  const custom = savedLocations();
  return `<section class="card plan-location-edit" aria-label="Edit locations list">
      <h2>Locations list</h2>
      <ul class="plan-location-edit-list">
        <li><span class="plan-location-edit-name">Home</span> <span class="muted plan-location-default">(default)</span></li>
        ${custom.map((c) => `<li><span class="plan-location-edit-name">${escapeHtml(c)}</span> <button type="button" class="plan-location-remove" data-action="plan-location-remove" data-loc="${escapeHtml(c)}" aria-label="Remove ${escapeHtml(c)}">×</button></li>`).join("")}
      </ul>
      ${custom.length ? "" : `<p class="muted">No other places yet. Add one below.</p>`}
      <div class="plan-location-add">
        <input type="text" class="plan-location-new" data-edit="1" maxlength="60" value="${escapeHtml(state.planLocEditDraft || "")}" placeholder="Add a location" aria-label="Add a location to the list" autocomplete="off" enterkeyhint="done">
        <div class="plan-location-add-btns">
          <button type="button" class="btn btn-small btn-primary" data-action="plan-location-edit-add">Add</button>
          <button type="button" class="btn btn-small" data-action="plan-location-edit-close">Done</button>
        </div>
      </div>
      <p class="muted plan-location-edit-hint">Removing a place only takes it off this list. Days that already use it keep it.</p>
    </section>`;
}

async function saveDayLocation(day, value) {
  const week = currentRoute().params.get("week") || mondayIso();
  const loc = planWeek.cleanLocation(value);
  await storage.setDayLocation(week, day, loc);
  await refresh();
  state._meals = await storage.getWeekPlan(week);
}

/** v29: store a typed location in the saved list and (optionally) select it for a day. */
async function addLocationFromInput(value, day = null) {
  await ensureSavedLocations();
  const res = planWeek.addSavedLocation(savedLocations(), value);
  if (!res.name) return "";
  if (res.added) await storage.saveSettings({ plan_saved_locations: res.list });
  if (day) await saveDayLocation(day, res.name);
  else await refresh();
  return res.name;
}

function focusLocationInput(selector) {
  setTimeout(() => {
    const el = document.querySelector(selector);
    if (!el) return;
    el.focus({ preventScroll: true });
    // Keep the Add / Cancel buttons clear of the bottom navigation bar.
    const box = el.closest(".plan-location-add") || el;
    const r = box.getBoundingClientRect();
    const nav = document.querySelector(".tabbar");
    const limit = window.innerHeight - (nav ? nav.getBoundingClientRect().height : 64) - 12;
    if (r.bottom > limit) window.scrollBy(0, r.bottom - limit);
  }, 0);
}

/** v28: week header extras — "This week"/"Next week" and Back to this week. */
function planWeekHeaderHtml(week) {
  const current = mondayIso();
  if (week === current) return "";
  return `<div class="plan-week-nav">
      <button type="button" class="btn btn-small" data-action="plan-this-week">Back to this week</button>
    </div>`;
}

/* ---- v34: meal slots and typed meals on Plan ---- */

function mealSlotsOn() {
  return state.settings?.plan_meal_slots !== false;
}

function slotOf(value) {
  return planWeek.MEAL_SLOTS.includes(value) ? value : "dinner";
}

function slotEntryLabel(e) {
  if (e.t === "m") return e.text;
  const r = state.recipes.find((x) => x.id === e.id);
  return r ? r.title : "";
}

/* ---- v37: one type-to-search box for every Plan picker ---- */
let planSearchSeq = 0;
let planSearchBusy = false;

function slotPickerHtml(day, slot, label, { cancel = true, index = null, value = "" } = {}) {
  const dd = escapeHtml(day);
  const ss = escapeHtml(slot);
  const idx = index == null ? "" : ` data-index="${index}"`;
  const id = "plan-search-" + (++planSearchSeq);
  const what = index == null ? `Search recipes or type a meal for ${dd} ${planWeek.SLOT_LABEL[slot] || ""}` : `Search recipes or type a meal to swap ${dd} ${planWeek.SLOT_LABEL[slot] || ""}`;
  return `<div class="plan-slot-picker plan-search" data-plan-search data-day="${dd}" data-slot="${ss}"${idx}>
          <form class="plan-search-form" data-form="plan-search" data-day="${dd}" data-slot="${ss}"${idx}>
            <input type="text" class="plan-search-input" name="meal" maxlength="80" value="${escapeHtml(value)}" placeholder="Search recipes or type a meal" aria-label="${escapeHtml(what.trim())}" autocomplete="off" autocapitalize="sentences" spellcheck="false" enterkeyhint="done" role="combobox" aria-autocomplete="list" aria-expanded="false" aria-controls="${id}">
          </form>
          <div class="plan-suggestions" id="${id}" role="listbox" aria-label="Recipe suggestions" hidden></div>
        </div>`;
}

function planSearchPool() {
  return planPickerRecipes(null);
}

function planSearchFavourites() {
  try {
    return storage.summariseSwipeResults(state.swipeResults || [], state.recipes || [])
      .filter((r) => r.recipeId && r.yes > 0)
      .sort((a, b) => b.yes - a.yes || b.pct - a.pct || String(a.title).localeCompare(String(b.title)))
      .map((r) => r.recipeId);
  } catch { return []; }
}

function updatePlanSearch(box) {
  if (!box || !box.isConnected) return;
  const input = box.querySelector(".plan-search-input");
  const list = box.querySelector(".plan-suggestions");
  if (!input || !list) return;
  const pool = planSearchPool();
  const text = input.value;
  let items;
  let heading = "";
  if (text.trim()) {
    items = planSearch.searchPlanRecipes(pool, text);
  } else if (box.hasAttribute("data-index") && state.planPick && state.planPick.mode === "swap") {
    const day = box.getAttribute("data-day");
    const slot = slotOf(box.getAttribute("data-slot"));
    const curRows = state._meals || [];
    const existingByDay = Object.fromEntries(DAYS.map((d) => [d, storage.rowSlots(curRows.find((m) => m.day === d))]));
    const curSlot = existingByDay[day]?.[slot] || [];
    const curEntry = curSlot[Number(box.getAttribute("data-index"))];
    const ranked = planner.rankedAlternatives({
      day,
      slot,
      excludeIds: curEntry && curEntry.t === "r" ? [curEntry.id] : [],
      existingSlotsByDay: existingByDay,
      recipes: state.recipes || [],
      settings: plannerSettings(),
      table: state.kcalTable,
      fixes: state.kcalFixes,
      limit: 10,
    });
    if (ranked.length) {
      heading = "Suggested swaps";
      items = ranked.map((r) => {
        const parts = [];
        if (r.kcalPerServing != null) parts.push(`≈ ${r.kcalPerServing} kcal`);
        if (r.proteinPerServing != null) parts.push(`${r.proteinPerServing} g protein`);
        if (r.usesUp && r.usesUp.length) parts.push(`Uses up ${r.usesUp[0].label}`);
        return { recipe: r.recipe, detail: parts.join(" · "), source: "ranked" };
      });
    } else {
      const rows = state._planSearchRows || state._meals || [];
      const recent = planSearch.recentPlannedIds(rows, storage.rowSlots, mondayIso());
      const short = planSearch.planShortcuts(pool, recent, planSearchFavourites());
      items = short.items;
      heading = short.heading;
    }
  } else {
    const rows = state._planSearchRows || state._meals || [];
    const recent = planSearch.recentPlannedIds(rows, storage.rowSlots, mondayIso());
    const short = planSearch.planShortcuts(pool, recent, planSearchFavourites());
    items = short.items;
    heading = short.heading;
  }
  let html = "";
  if (heading && items.length) html += `<div class="plan-suggest-heading" role="presentation">${escapeHtml(heading)}</div>`;
  items.forEach((it, i) => {
    if (!text.trim() && it.source === "favourite" && i > 0 && items[i - 1].source === "recent") {
      html += `<div class="plan-suggest-heading" role="presentation">Favourites</div>`;
    }
    html += `<button type="button" class="plan-suggestion" role="option" aria-selected="false" tabindex="-1" id="${list.id}-r${i}" data-action="plan-search-recipe" data-id="${escapeHtml(it.recipe.id)}">
        <span class="plan-suggest-title">${escapeHtml(it.recipe.title)}</span>
        <span class="plan-suggest-detail">${escapeHtml(it.detail || "")}</span>
      </button>`;
  });
  const replyMode = box.getAttribute("data-mode") === "reply-swap";
  if (text.trim()) {
    if (!items.length) html += `<div class="plan-suggest-hint" role="presentation">No matching recipes.</div>`;
    if (!replyMode) {
      html += `<button type="button" class="plan-suggestion plan-suggest-typed" role="option" aria-selected="false" tabindex="-1" id="${list.id}-typed" data-action="plan-search-typed">
        <span class="plan-suggest-title">${escapeHtml(planSearch.typedMealLabel(text))}</span>
      </button>`;
    }
  } else if (!items.length) {
    html += `<div class="plan-suggest-hint" role="presentation">Type a meal name to add it.</div>`;
  }
  list.innerHTML = html;
  list.hidden = false;
  list.scrollTop = 0;
  input.setAttribute("aria-expanded", "true");
  input.removeAttribute("aria-activedescendant");
  sizePlanSearchList(box);
}

function closePlanSearch(box) {
  if (!box) return;
  const input = box.querySelector(".plan-search-input");
  const list = box.querySelector(".plan-suggestions");
  if (list) list.hidden = true;
  if (input) {
    input.setAttribute("aria-expanded", "false");
    input.removeAttribute("aria-activedescendant");
  }
}

function closeAllPlanSearches(except = null) {
  document.querySelectorAll("[data-plan-search]").forEach((box) => { if (box !== except) closePlanSearch(box); });
}

function planSearchBounds() {
  const vv = window.visualViewport;
  const top = vv ? vv.offsetTop : 0;
  let bottom = vv ? vv.offsetTop + vv.height : window.innerHeight;
  const nav = document.querySelector(".tabbar");
  if (nav) {
    const n = nav.getBoundingClientRect();
    if (n.height && n.top > top && n.top < bottom) bottom = n.top;
  }
  return { top: top + 10, bottom: bottom - 10 };
}

function sizePlanSearchList(box) {
  const input = box.querySelector(".plan-search-input");
  const list = box.querySelector(".plan-suggestions");
  if (!input || !list || list.hidden) return;
  const { top, bottom } = planSearchBounds();
  const cancel = box.querySelector('[data-action="plan-pick-cancel"]');
  const cancelH = cancel ? cancel.getBoundingClientRect().height + 8 : 0;
  const available = bottom - top - input.getBoundingClientRect().height - cancelH - 16;
  list.style.maxHeight = `${Math.max(140, Math.floor(available))}px`;
}

/** v37: like the location fix, keep the box and its suggestions clear of the bottom bar and keyboard. */
function scrollPlanSearchIntoView(box) {
  if (!box || !box.isConnected) return;
  const input = box.querySelector(".plan-search-input");
  const list = box.querySelector(".plan-suggestions");
  if (!input || !list || list.hidden || document.activeElement !== input) return;
  sizePlanSearchList(box);
  const { top, bottom } = planSearchBounds();
  const r = input.getBoundingClientRect();
  const end = box.getBoundingClientRect().bottom;
  if (r.top < top) {
    window.scrollBy(0, r.top - top);
  } else if (end > bottom) {
    const delta = Math.min(end - bottom, r.top - top);
    if (delta > 0) window.scrollBy(0, delta);
  }
}

async function openPlanSearch(input, { scroll = false } = {}) {
  const box = input.closest("[data-plan-search]");
  if (!box) return;
  closeAllPlanSearches(box);
  updatePlanSearch(box);
  if (scroll) {
    scrollPlanSearchIntoView(box);
    setTimeout(() => scrollPlanSearchIntoView(box), 300);
  }
  try {
    const rows = await storage.getAll("meal_plans");
    state._planSearchRows = rows;
    const list = box.querySelector(".plan-suggestions");
    if (box.isConnected && list && !list.hidden && !input.value.trim() && document.activeElement === input && !input.getAttribute("aria-activedescendant")) {
      updatePlanSearch(box);
      if (scroll) scrollPlanSearchIntoView(box);
    }
  } catch (err) {
    console.warn("Recent plans could not be loaded.", err);
  }
}

async function commitPlanSearch(box, choice) {
  if (!box || !choice || planSearchBusy) return;
  planSearchBusy = true;
  try {
    if (box.getAttribute("data-mode") === "reply-swap" && state.sharedPlan) {
      if (choice.type !== "recipe") return;
      const day = box.getAttribute("data-day");
      const sp = state.sharedPlan;
      const prev = sp.edits[day] || {};
      sp.edits[day] = { ...prev, action: "swap", recipeId: choice.id };
      closePlanSearch(box);
      const input = box.querySelector(".plan-search-input");
      if (input) { input.value = ""; input.blur(); }
      render();
      return;
    }
    const week = currentRoute().params.get("week") || mondayIso();
    const day = box.getAttribute("data-day");
    const slot = slotOf(box.getAttribute("data-slot"));
    const pick = state.planPick;
    const swapping = box.hasAttribute("data-index") && pick && pick.mode === "swap";
    const entry = choice.type === "recipe" ? { id: choice.id, manual: true, portions: plannerSettings().people } : { text: planWeek.cleanMealText(choice.text), manual: true };
    closePlanSearch(box);
    const input = box.querySelector(".plan-search-input");
    if (input) input.blur();
    if (swapping) await storage.setSlotEntry(week, day, slot, Number(box.getAttribute("data-index")), entry);
    else await storage.addSlotEntry(week, day, slot, entry);
    await noteManualPlanEdit(week);
    if (choice.type === "recipe") {
      await clearRecentPickForPlan(choice.id);
      await refresh();
    }
    state.planPick = null;
    state._meals = await storage.getWeekPlan(week);
    try { state._planSearchRows = await storage.getAll("meal_plans"); } catch { state._planSearchRows = null; }
    render();
  } finally {
    planSearchBusy = false;
  }
}

/* ---- v38: tapping away, leaving the box or hiding the keyboard discards the unfinished search ---- */
let planSuggestionPress = null;
let planPointerInput = null;
let planKeyboard = window.visualViewport ? planSearch.keyboardState(Math.max(window.visualViewport.height, window.innerHeight), window.innerWidth) : null;

function planSearchOwnsPick(box, pick = state.planPick) {
  if (!box || !pick || (pick.mode !== "swap" && pick.mode !== "add")) return false;
  if (box.getAttribute("data-day") !== pick.day) return false;
  if (slotOf(box.getAttribute("data-slot")) !== slotOf(pick.slot)) return false;
  if (pick.mode === "swap") return box.hasAttribute("data-index") && Number(box.getAttribute("data-index")) === pick.index;
  return !box.hasAttribute("data-index");
}

function planFocusSelector(el) {
  if (!el || el === document.body || el === document.documentElement) return null;
  if (el.classList && el.classList.contains("plan-search-input")) {
    const box = el.closest("[data-plan-search]");
    if (!box) return null;
    return `[data-plan-search][data-day="${CSS.escape(box.getAttribute("data-day"))}"][data-slot="${CSS.escape(box.getAttribute("data-slot"))}"] .plan-search-input`;
  }
  if (el.id) return "#" + CSS.escape(el.id);
  return null;
}

function collapsePlanSearch(box, expectedPick = state.planPick) {
  if (!box || planSearchBusy) return;
  const input = box.querySelector(".plan-search-input");
  closePlanSearch(box);
  if (input) {
    input.value = "";
    if (document.activeElement === input) input.blur();
  }
  if (state.planPick && state.planPick === expectedPick && planSearchOwnsPick(box, expectedPick)) {
    const active = document.activeElement;
    const selector = active !== input ? planFocusSelector(active) : null;
    const activeValue = selector && active ? active.value : undefined;
    const y = window.scrollY;
    state.planPick = null;
    render();
    window.scrollTo(0, y);
    if (selector) {
      const again = document.querySelector(selector);
      if (again && again !== document.activeElement) {
        if (typeof activeValue === "string" && "value" in again && again.matches("input[type='text'], input[type='search'], textarea")) again.value = activeValue;
        again.focus({ preventScroll: true });
      }
    }
  }
}

function suggestionPressActive(box) {
  return Boolean(planSuggestionPress && (!box || planSuggestionPress === box));
}

function schedulePlanSearchCollapse(box, delay = 0) {
  if (!box || planSearchBusy) return;
  const pick = state.planPick;
  const run = (attempt = 0) => {
    if (planSearchBusy) return;
    const current = box.isConnected ? box : [...document.querySelectorAll("[data-plan-search]")].find((b) =>
      b.getAttribute("data-day") === box.getAttribute("data-day") && b.getAttribute("data-slot") === box.getAttribute("data-slot"));
    if (suggestionPressActive(box) && attempt < 8) {
      setTimeout(() => run(attempt + 1), 80);
      return;
    }
    if (suggestionPressActive(box)) planSuggestionPress = null;
    if (!current) {
      // A background render may have removed the box; only fold away the same Swap / Add another.
      if (!box.isConnected && pick && state.planPick === pick && planSearchOwnsPick(box, pick)) {
        if (currentRoute().view === "plan" && currentRoute().id !== "shared") { state.planPick = null; render(); }
      }
      return;
    }
    const input = current.querySelector(".plan-search-input");
    if (input && document.activeElement === input) {
      if (current.dataset.planDismiss === "1") collapsePlanSearch(current, pick);
      else if (!box.isConnected && state.planPick === pick && planSearchOwnsPick(current, pick)) collapsePlanSearch(current, pick);
      // Otherwise the user selected this box again; leave it open.
    } else {
      collapsePlanSearch(current, pick);
    }
    current.removeAttribute("data-plan-dismiss");
  };
  setTimeout(() => run(), delay);
}

function dismissPlanSearchNow(box) {
  if (!box || planSearchBusy) return;
  const input = box.querySelector(".plan-search-input");
  box.dataset.planDismiss = "1";
  if (input && document.activeElement === input) input.blur();
  collapsePlanSearch(box, state.planPick);
  box.removeAttribute("data-plan-dismiss");
}

document.addEventListener("focusin", (e) => {
  const t = e.target;
  if (t && t.classList && t.classList.contains("plan-search-input")) {
    const box = t.closest("[data-plan-search]");
    if (box) box.removeAttribute("data-plan-dismiss");
    void openPlanSearch(t, { scroll: true });
  }
});

document.addEventListener("pointerdown", (e) => {
  const t = e.target;
  const list = t && t.closest ? t.closest(".plan-search .plan-suggestions") : null;
  if (list) planSuggestionPress = list.closest("[data-plan-search]");
  else planSuggestionPress = null;
  planPointerInput = t && t.classList && t.classList.contains("plan-search-input") ? t : null;
}, true);
document.addEventListener("pointercancel", () => { planPointerInput = null; }, true);

function releasePlanSuggestionPress() {
  if (!planSuggestionPress) return;
  const pressed = planSuggestionPress;
  setTimeout(() => { if (planSuggestionPress === pressed) planSuggestionPress = null; }, 350);
}
document.addEventListener("pointerup", releasePlanSuggestionPress, true);
document.addEventListener("pointercancel", () => { planSuggestionPress = null; }, true);

document.addEventListener("click", (e) => {
  const t = e.target;
  if (!t || !t.closest) return;
  if (planSearchBusy) return;
  let inside = t.closest("[data-plan-search]");
  const started = planPointerInput;
  planPointerInput = null;
  // Closing the previous list can shift the page, so the click lands outside the box that was tapped.
  if (started && started.isConnected && inside !== started.closest("[data-plan-search]")) {
    inside = started.closest("[data-plan-search]");
    started.removeAttribute("data-plan-dismiss");
    inside.removeAttribute("data-plan-dismiss");
    if (document.activeElement !== started) started.focus({ preventScroll: true });
    e.stopPropagation();
  }
  if (inside && t.classList.contains("plan-search-input")) {
    const list = inside.querySelector(".plan-suggestions");
    if (list && list.hidden) {
      t.value = "";
      if (document.activeElement !== t) t.focus({ preventScroll: true });
      else void openPlanSearch(t, { scroll: true });
    }
  }
  document.querySelectorAll("[data-plan-search]").forEach((box) => {
    if (box === inside) return;
    const input = box.querySelector(".plan-search-input");
    const list = box.querySelector(".plan-suggestions");
    const active = (list && !list.hidden) || (input && (input.value || document.activeElement === input)) || planSearchOwnsPick(box);
    if (!active) return;
    if (input && document.activeElement === input) input.blur();
    closePlanSearch(box);
    if (input) input.value = "";
    // Let the tapped control handle its own click before re-rendering.
    schedulePlanSearchCollapse(box, 0);
  });
}, true);

document.addEventListener("mousedown", (e) => {
  // Keep the keyboard and focus in the search box until a suggestion is chosen.
  if (e.target && e.target.closest && e.target.closest(".plan-suggestions")) e.preventDefault();
});

document.addEventListener("focusout", (e) => {
  const t = e.target;
  if (!t || !t.classList || !t.classList.contains("plan-search-input")) return;
  if (planSearchBusy) return;
  const box = t.closest("[data-plan-search]");
  if (!box) return;
  const next = e.relatedTarget;
  if (next && box.contains(next) && next.closest(".plan-suggestions")) return;
  schedulePlanSearchCollapse(box, 120);
});

document.addEventListener("input", (e) => {
  const t = e.target;
  if (!t || !t.classList || !t.classList.contains("plan-search-input")) return;
  const box = t.closest("[data-plan-search]");
  if (!box) return;
  closeAllPlanSearches(box);
  updatePlanSearch(box);
  scrollPlanSearchIntoView(box);
});

document.addEventListener("keydown", (e) => {
  const t = e.target;
  if (!t || !t.classList || !t.classList.contains("plan-search-input")) return;
  const box = t.closest("[data-plan-search]");
  if (!box) return;
  const list = box.querySelector(".plan-suggestions");
  if (e.key === "ArrowDown" || e.key === "ArrowUp") {
    e.preventDefault();
    if (list.hidden) { void openPlanSearch(t); return; }
    const opts = [...list.querySelectorAll(".plan-suggestion")];
    if (!opts.length) return;
    let i = opts.findIndex((o) => o.id === t.getAttribute("aria-activedescendant"));
    if (e.key === "ArrowDown") i = i + 1 >= opts.length ? 0 : i + 1;
    else i = i <= 0 ? opts.length - 1 : i - 1;
    opts.forEach((o, n) => {
      o.classList.toggle("is-active", n === i);
      o.setAttribute("aria-selected", n === i ? "true" : "false");
    });
    t.setAttribute("aria-activedescendant", opts[i].id);
    const o = opts[i];
    if (o.offsetTop < list.scrollTop) list.scrollTop = o.offsetTop;
    else if (o.offsetTop + o.offsetHeight > list.scrollTop + list.clientHeight) list.scrollTop = o.offsetTop + o.offsetHeight - list.clientHeight;
  } else if (e.key === "Enter") {
    if (e.isComposing) return;
    e.preventDefault();
    const active = !list.hidden && t.getAttribute("aria-activedescendant");
    const opt = active ? document.getElementById(active) : null;
    if (opt) opt.click();
    else void commitPlanSearch(box, planSearch.resolvePlanEntry(planSearchPool(), t.value));
  } else if (e.key === "Escape") {
    e.preventDefault();
    dismissPlanSearchNow(box);
  }
});

function onPlanSearchViewportResize() {
  const vv = window.visualViewport;
  const t = document.activeElement;
  const focused = Boolean(t && t.classList && t.classList.contains("plan-search-input"));
  const change = planSearch.trackKeyboard(planKeyboard, {
    height: vv ? vv.height : window.innerHeight,
    innerHeight: window.innerHeight,
    width: window.innerWidth,
    scale: vv ? vv.scale : 1,
  });
  planKeyboard = change.state;
  if (!focused) return;
  const box = t.closest("[data-plan-search]");
  if (change.dismissed) {
    // Give a tap on a suggestion time to finish before treating the hidden keyboard as done.
    setTimeout(() => {
      if (planSearchBusy || !box || !box.isConnected) return;
      if (planKeyboard && planKeyboard.open) return;
      if (document.activeElement !== t) return;
      const finish = () => {
        if (planSearchBusy || !box.isConnected || document.activeElement !== t) return;
        if (planKeyboard && planKeyboard.open) return;
        dismissPlanSearchNow(box);
      };
      if (suggestionPressActive(box)) setTimeout(finish, 400);
      else finish();
    }, 150);
    return;
  }
  scrollPlanSearchIntoView(box);
}
if (window.visualViewport) window.visualViewport.addEventListener("resize", onPlanSearchViewportResize);
window.addEventListener("resize", onPlanSearchViewportResize);


function plannerSettings() {
  return planner.normalisePlannerSettings(state.plannerSettings || null);
}

function planSetupDraft() {
  if (!state.planSetupDraft) state.planSetupDraft = planner.normalisePlannerSettings(state.plannerSettings || null);
  return state.planSetupDraft;
}

function recipeQuickNutrition(recipe) {
  if (!recipe || !state.kcalTable) return null;
  const est = calories.estimateRecipe(recipe.ingredients || [], recipe.servings || 4, state.kcalTable, state.kcalFixes || null);
  if (!est || !est.counted) return null;
  return {
    kcal: calories.roundKcal(est.perServing),
    protein: est.proteinCounted > 0 ? calories.roundProtein(est.proteinPerServing) : null,
  };
}

function planDayTotals(slots) {
  let kcal = 0;
  let protein = 0;
  let meals = 0;
  let hasKcal = false;
  let hasProtein = false;
  for (const slot of planWeek.MEAL_SLOTS) {
    for (const e of slots[slot] || []) {
      meals += 1;
      if (e.t !== "r") continue;
      const r = state.recipes.find((x) => x.id === e.id);
      const nut = recipeQuickNutrition(r);
      if (nut) {
        kcal += nut.kcal;
        hasKcal = true;
        if (nut.protein != null) { protein += nut.protein; hasProtein = true; }
      }
    }
  }
  return { kcal, protein, meals, hasKcal, hasProtein };
}

function planSetupView() {
  const d = planSetupDraft();
  const customAllergies = d.allergies.filter((a) => !planner.BUILTIN_ALLERGIES.some((b) => b.id === a.toLowerCase()));
  const minLabel = d.maxMinutes <= 0 ? "No limit" : (d.maxMinutes >= 120 ? `${Math.round(d.maxMinutes / 60 * 10) / 10} hr` : `${d.maxMinutes} min`);
  return `
    <div class="plan-setup-page">
      <a class="plan-setup-back" href="#/plan">← This week</a>
      <p class="editorial-kicker" style="margin-top:14px">Planner preferences</p>
      <h1 class="plan-setup-title">Set the<br>table.</h1>
      <p class="plan-setup-desc">Tell us who you're cooking for and what suits them. We'll plan the week on your device using your own recipes.</p>
      ${flashHtml()}

      <section class="setup-field">
        <div class="setup-field-head"><div><span class="setup-num">01</span><h2>People in the household</h2></div></div>
        <div class="setup-bigstep">
          <button type="button" class="setup-circle" data-action="setup-people" data-delta="-1" aria-label="Fewer people">−</button>
          <span class="setup-bignum" id="setup-people-val">${d.people}</span>
          <button type="button" class="setup-circle is-fill" data-action="setup-people" data-delta="1" aria-label="More people">+</button>
          <small>Default portions<br>per meal</small>
        </div>
      </section>

      <section class="setup-field">
        <div class="setup-field-head"><div><span class="setup-num">02</span><h2>Diet</h2></div></div>
        <div class="setup-chips">
          ${planner.DIET_OPTIONS.map((opt) => `<button type="button" class="chip${d.diet === opt.id ? " active" : ""}" data-action="setup-diet" data-diet="${opt.id}" aria-pressed="${d.diet === opt.id}">${escapeHtml(opt.label)}</button>`).join("")}
        </div>
      </section>

      <section class="setup-field">
        <div class="setup-field-head"><div><span class="setup-num">03</span><h2>Allergies &amp; intolerances</h2></div></div>
        <div class="setup-chips">
          ${planner.BUILTIN_ALLERGIES.map((al) => {
            const on = d.allergies.includes(al.id);
            return al.locked
              ? `<span class="chip active is-locked" aria-label="${escapeHtml(al.label)} (always on for baby)">${escapeHtml(al.label)} 🔒</span>`
              : `<button type="button" class="chip${on ? " active" : ""}" data-action="setup-allergy" data-allergy="${al.id}" aria-pressed="${on}">${escapeHtml(al.label)}${on ? " ✕" : ""}</button>`;
          }).join("")}
          ${customAllergies.map((al) => `<button type="button" class="chip active" data-action="setup-allergy-remove" data-allergy="${escapeHtml(al)}">${escapeHtml(al)} ✕</button>`).join("")}
        </div>
        <form class="setup-inline-add" data-form="setup-add-allergy">
          <input type="text" name="allergy" maxlength="40" placeholder="Add another allergy or intolerance" aria-label="Add another allergy">
          <button type="submit" class="btn btn-small">+ Add</button>
        </form>
        <div class="setup-baby-note">No nuts and no honey are always on for the baby.</div>
      </section>

      <section class="setup-field">
        <div class="setup-field-head"><div><span class="setup-num">04</span><h2>Dislikes</h2></div></div>
        <div class="setup-chips">
          ${d.dislikes.map((item) => `<button type="button" class="chip is-outline" data-action="setup-dislike-remove" data-dislike="${escapeHtml(item)}">${escapeHtml(item)} ✕</button>`).join("") || `<span class="muted">None added yet.</span>`}
        </div>
        <form class="setup-inline-add" data-form="setup-add-dislike">
          <input type="text" name="dislike" maxlength="40" placeholder="e.g. mushrooms, olives" aria-label="Add a disliked food">
          <button type="submit" class="btn btn-small">+ Add a dislike</button>
        </form>
      </section>

      <section class="setup-field">
        <div class="setup-field-head"><div><span class="setup-num">05</span><h2>Max cooking time</h2></div><span class="setup-val" id="setup-time-val">${escapeHtml(minLabel)}</span></div>
        <input type="range" class="setup-range" id="setup-max-minutes" min="15" max="120" step="5" value="${d.maxMinutes <= 0 ? 120 : Math.min(120, d.maxMinutes)}" aria-label="Preferred maximum cooking time">
        <div class="setup-ticks"><span>15 min</span><span>2 hr</span></div>
        <label class="ingredient-line setup-check"><input type="checkbox" id="setup-no-time-limit" ${d.maxMinutes <= 0 ? "checked" : ""}> <span>No cooking time limit</span></label>
      </section>

      <section class="setup-field">
        <div class="setup-field-head"><div><span class="setup-num">06</span><h2>Calorie target</h2></div><span class="setup-val" id="setup-kcal-val">${d.kcalTarget.toLocaleString("en-GB")} kcal</span></div>
        <input type="range" class="setup-range" id="setup-kcal-target" min="1200" max="3000" step="50" value="${d.kcalTarget}" aria-label="Daily calorie target">
        <div class="setup-ticks"><span>1,200</span><span>3,000</span></div>
        <p class="muted setup-sub">Per adult, per day</p>
      </section>

      <section class="setup-field">
        <div class="setup-field-head"><div><span class="setup-num">07</span><h2>Protein target</h2></div><span class="setup-val" id="setup-protein-val">${d.proteinTarget} g</span></div>
        <input type="range" class="setup-range" id="setup-protein-target" min="40" max="180" step="5" value="${d.proteinTarget}" aria-label="Daily protein target">
        <div class="setup-ticks"><span>40 g</span><span>180 g</span></div>
        <p class="muted setup-sub">Per adult, per day</p>
      </section>

      <section class="setup-field is-last">
        <div class="setup-field-head"><div><span class="setup-num">08</span><h2>Meals per day</h2></div></div>
        <div class="setup-meals-seg" role="group" aria-label="Meals to plan">
          ${["breakfast", "lunch", "dinner"].map((slot) => `<button type="button" class="setup-meal-btn${d.meals[slot] ? " is-on" : ""}" data-action="setup-meal-toggle" data-slot="${slot}" aria-pressed="${d.meals[slot]}">${planWeek.SLOT_LABEL[slot]}</button>`).join("")}
        </div>
        <label class="ingredient-line setup-check"><input type="checkbox" id="setup-include-baby" ${d.includeBabyMeals ? "checked" : ""}> <span>Include baby meals (breakfast only)</span></label>
      </section>

      <div class="setup-actions">
        <button type="button" class="btn btn-primary" data-action="setup-save-and-plan">Save &amp; plan the week</button>
        <button type="button" class="btn" data-action="setup-save-only">Save settings</button>
      </div>
    </div>
  `;
}

async function runPlannerGeneration({ week, onlyDays = null, forceOverwrite = false }) {
  await ensureKcalTable();
  const s = plannerSettings();
  const rows = await storage.getWeekPlan(week);
  const existingByDay = Object.fromEntries(DAYS.map((d) => [d, storage.rowSlots(rows.find((m) => m.day === d))]));
  const targetDays = onlyDays || DAYS;
  const protectedCount = planner.countProtectedEntries(existingByDay, targetDays);
  let keepProtected = true;
  if (protectedCount > 0 && forceOverwrite) {
    keepProtected = false;
  } else if (protectedCount > 0) {
    const label = onlyDays ? "this day" : "this week";
    const overwrite = window.confirm(`${protectedCount} locked or manually added ${protectedCount === 1 ? "meal is" : "meals are"} in ${label}. Tap OK to replace them too, or Cancel to keep them and fill around them.`);
    keepProtected = !overwrite;
  }
  state._plannerSeed = (state._plannerSeed || 0) + 1;
  const result = planner.generateWeekPlan({
    recipes: state.recipes || [],
    settings: s,
    table: state.kcalTable,
    fixes: state.kcalFixes || null,
    existingSlotsByDay: existingByDay,
    keepProtected,
    onlyDays,
    seed: state._plannerSeed,
  });
  for (const day of targetDays) {
    await storage.setDaySlots(week, day, result.days[day]);
  }
  if ((s.meals.breakfast || s.meals.lunch) && state.settings && state.settings.plan_meal_slots === false) {
    state.settings = await storage.saveSettings({ plan_meal_slots: true });
  }
  state.planNotes = result.notes || [];
  state._meals = await storage.getWeekPlan(week);
  state.planPick = null;
  const reused = planner.countWeekLeftovers(result.days);
  state.flash = onlyDays
    ? `${onlyDays[0]} regenerated.${reused ? ` Leftover ingredients used this week: ${reused}.` : ""}`
    : `Week planned.${reused ? ` Leftover ingredients used: ${reused}.` : ""}`;
  render();
}

function slotEntriesHtml(day, slot, entries, pick) {
  const dd = escapeHtml(day);
  const ss = escapeHtml(slot);
  if (!entries.length) return "";
  const defaultPortions = plannerSettings().people;
  return `<ul class="plan-day-recipes">${entries.map((e, idx) => {
    const label = slotEntryLabel(e);
    if (!label) return "";
    const editing = pick && pick.slot === slot && pick.mode === "edit" && pick.index === idx;
    const swapping = pick && pick.slot === slot && pick.mode === "swap" && pick.index === idx;
    const recipe = e.t === "r" ? state.recipes.find((r) => r.id === e.id) : null;
    const nut = recipe ? recipeQuickNutrition(recipe) : null;
    const portions = e.portions || (recipe && recipe.servings) || defaultPortions;
    const locked = Boolean(e.locked);
    const usesBadges = Array.isArray(e.usesUp) && e.usesUp.length
      ? e.usesUp.map((u) => `<span class="plan-uses-badge">↻ Uses up: ${escapeHtml(u.label)}</span>`).join("")
      : "";
    const nutHtml = nut
      ? `<div class="plan-meal-meta">≈ ${nut.kcal} kcal${nut.protein != null ? ` · ≈ ${nut.protein} g protein` : ""} · per serving</div>`
      : "";
    const title = e.t === "m"
      ? `<span class="plan-recipe-title plan-typed-meal">${escapeHtml(label)}</span>`
      : `<a class="plan-recipe-title" href="#/recipe/${escapeHtml(e.id)}">${escapeHtml(label)}</a>`;
    const lockBtn = `<button type="button" class="plan-lock-btn${locked ? " is-locked" : ""}" data-action="plan-lock" data-day="${dd}" data-slot="${ss}" data-index="${idx}" aria-pressed="${locked}" aria-label="${locked ? "Unlock" : "Lock"} ${escapeHtml(label)} on ${dd}" title="${locked ? "Locked (won't be overwritten)" : "Lock this meal"}">${locked ? "🔒" : "🔓"}</button>`;
    const removeBtn = `<button type="button" class="plan-recipe-remove" data-action="plan-remove" data-day="${dd}" data-slot="${ss}" data-index="${idx}" aria-label="Remove ${escapeHtml(label)} from ${dd}">×</button>`;
    if (e.t === "m") {
      return `
          <li class="plan-recipe-row">
            ${title}
            <span class="plan-recipe-btns">
              ${lockBtn}
              <button type="button" class="btn btn-small" data-action="plan-typed-edit" data-day="${dd}" data-slot="${ss}" data-index="${idx}" aria-label="Edit ${escapeHtml(label)} on ${dd}">Edit</button>
              ${removeBtn}
            </span>
          </li>
          ${editing ? `<li class="plan-pick-row"><form class="plan-typed-form" data-form="plan-typed-edit" data-day="${dd}" data-slot="${ss}" data-index="${idx}"><input type="text" name="meal" maxlength="80" value="${escapeHtml(label)}" aria-label="Edit meal" autocomplete="off"><button type="submit" class="btn btn-small btn-primary">Save</button><button type="button" class="btn btn-small" data-action="plan-pick-cancel">Cancel</button></form></li>` : ""}`;
    }
    return `
          <li class="plan-recipe-row is-editorial-meal${locked ? " is-locked-meal" : ""}">
            <div class="plan-meal-top">
              ${title}
              <span class="plan-meal-top-right">${lockBtn}${removeBtn}</span>
            </div>
            ${usesBadges ? `<div class="plan-uses-row">${usesBadges}</div>` : ""}
            ${nutHtml}
            <div class="plan-meal-ctrls">
              <button type="button" class="btn btn-small" data-action="plan-replace" data-day="${dd}" data-slot="${ss}" data-index="${idx}" aria-label="Replace ${escapeHtml(label)} on ${dd}">Replace</button>
              <button type="button" class="btn btn-small" data-action="plan-swap" data-day="${dd}" data-slot="${ss}" data-index="${idx}" aria-label="Swap ${escapeHtml(label)} on ${dd}">Swap</button>
              <span class="plan-meal-spacer"></span>
              <span class="plan-portion-step" aria-label="Portions for ${escapeHtml(label)}">
                <button type="button" class="plan-step-btn" data-action="plan-portions" data-delta="-1" data-day="${dd}" data-slot="${ss}" data-index="${idx}" aria-label="Fewer portions">−</button>
                <span class="plan-step-num">${portions}</span>
                <button type="button" class="plan-step-btn" data-action="plan-portions" data-delta="1" data-day="${dd}" data-slot="${ss}" data-index="${idx}" aria-label="More portions">+</button>
              </span>
            </div>
          </li>
          ${swapping ? `<li class="plan-pick-row">${slotPickerHtml(day, slot, "Swap for…", { index: idx })}</li>` : ""}`;
  }).join("")}
        </ul>`;
}

function slotAddHtml(day, slot, entries, pick) {
  if (pick && pick.slot === slot && pick.mode === "add") {
    return `<div class="plan-pick-row">${slotPickerHtml(day, slot, "Add another recipe…")}</div>`;
  }
  if (!entries.length) {
    return slotPickerHtml(day, slot, "Choose a recipe", { cancel: false });
  }
  return `<div class="toolbar"><button type="button" class="btn btn-small plan-add-another" data-action="plan-add-another" data-day="${escapeHtml(day)}" data-slot="${escapeHtml(slot)}">+ Add another</button></div>`;
}

function planView(params) {
  const week = params.get("week") || mondayIso();
  const meals = state._meals || [];
  const showLocations = Boolean(state.settings?.plan_show_location);
  const slotsOn = mealSlotsOn();
  const byDay = Object.fromEntries(meals.map((m) => [m.day, m]));
  const replyRec = (state.planReplies || {})[week] || null;
  const who = (replyRec && replyRec.by) || partnerName();
  const days = DAYS.map((day, i) => {
    const meal = byDay[day];
    const slots = storage.rowSlots(meal);
    const date = formatDateUK(addDays(week, i));
    const pend = replyRec ? planReply.pendingChanges(replyRec).find((c) => c.day === day) : null;
    const location = planWeek.cleanLocation(meal?.location);
    const note = replyRec && replyRec.notes ? replyRec.notes[day] : "";
    const pick = state.planPick && state.planPick.day === day ? { ...state.planPick, slot: slotOf(state.planPick.slot) } : null;
    const dd = escapeHtml(day);
    const planned = planWeek.slotHasEntries(slots);
    let body = "";
    if (slotsOn) {
      for (const slot of planWeek.MEAL_SLOTS) {
        const entries = slots[slot];
        const opened = state.planSlotOpen && state.planSlotOpen[`${week}:${day}:${slot}`];
        const picking = pick && pick.slot === slot;
        if (slot !== "dinner" && !entries.length && !opened && !picking) continue;
        body += `
        <div class="plan-slot plan-slot-${slot}" data-slot="${slot}">
          <div class="plan-slot-head"><div class="plan-slot-label">${planWeek.SLOT_LABEL[slot]}</div>${slot !== "dinner" ? `<button type="button" class="link-btn plan-slot-remove" data-action="plan-slot-remove" data-day="${dd}" data-slot="${slot}" aria-label="Remove ${planWeek.SLOT_LABEL[slot].toLowerCase()} from ${dd}">Remove</button>` : ""}</div>
          ${slotEntriesHtml(day, slot, entries, pick)}
          ${slotAddHtml(day, slot, entries, pick)}
        </div>`;
      }
      const hidden = ["breakfast", "lunch"].filter((slot) => !slots[slot].length && !(state.planSlotOpen && state.planSlotOpen[`${week}:${day}:${slot}`]) && !(pick && pick.slot === slot));
      if (hidden.length) {
        body += `<div class="plan-slot-add-links">${hidden.map((slot) => `<button type="button" class="link-btn plan-slot-open" data-action="plan-slot-open" data-day="${dd}" data-slot="${slot}">+ ${planWeek.SLOT_LABEL[slot]}</button>`).join("")}</div>`;
      }
    } else {
      // Single view: every meal of the day together, with its slot label when it isn't dinner.
      const flat = [];
      for (const slot of planWeek.MEAL_SLOTS) slots[slot].forEach((e, idx) => flat.push({ slot, e, idx }));
      if (flat.length) {
        body += `<ul class="plan-day-recipes">${flat.map(({ slot, e, idx }) => {
          const label = slotEntryLabel(e);
          if (!label) return "";
          const ss = slot;
          const editing = pick && pick.slot === slot && pick.mode === "edit" && pick.index === idx;
          const swapping = pick && pick.slot === slot && pick.mode === "swap" && pick.index === idx;
          const tag = slot !== "dinner" || slots.breakfast.length || slots.lunch.length ? `<span class="plan-slot-tag">${planWeek.SLOT_LABEL[slot]}</span> ` : "";
          const title = e.t === "m" ? `<span class="plan-recipe-title plan-typed-meal">${escapeHtml(label)}</span>` : `<a class="plan-recipe-title" href="#/recipe/${escapeHtml(e.id)}">${escapeHtml(label)}</a>`;
          const btn = e.t === "m"
            ? `<button type="button" class="btn btn-small" data-action="plan-typed-edit" data-day="${dd}" data-slot="${ss}" data-index="${idx}" aria-label="Edit ${escapeHtml(label)} on ${dd}">Edit</button>`
            : `<button type="button" class="btn btn-small" data-action="plan-swap" data-day="${dd}" data-slot="${ss}" data-index="${idx}" aria-label="Swap ${escapeHtml(label)} on ${dd}">Swap</button>`;
          return `
          <li class="plan-recipe-row">${tag}${title}<span class="plan-recipe-btns">${btn}<button type="button" class="plan-recipe-remove" data-action="plan-remove" data-day="${dd}" data-slot="${ss}" data-index="${idx}" aria-label="Remove ${escapeHtml(label)} from ${dd}">×</button></span></li>
          ${swapping ? `<li class="plan-pick-row">${slotPickerHtml(day, slot, "Swap for…", { index: idx })}</li>` : ""}
          ${editing ? `<li class="plan-pick-row"><form class="plan-typed-form" data-form="plan-typed-edit" data-day="${dd}" data-slot="${ss}" data-index="${idx}"><input type="text" name="meal" maxlength="80" value="${escapeHtml(label)}" aria-label="Edit meal" autocomplete="off"><button type="submit" class="btn btn-small btn-primary">Save</button><button type="button" class="btn btn-small" data-action="plan-pick-cancel">Cancel</button></form></li>` : ""}`;
        }).join("")}</ul>`;
      } else {
        body += `<div><span class='muted'>No recipe</span></div>`;
      }
      if (pick && pick.mode === "add") {
        body += `<div class="plan-pick-row">${slotPickerHtml(day, pick.slot, "Add another recipe…")}</div>`;
      } else if (!flat.length) {
        body += slotPickerHtml(day, "dinner", "Choose a recipe", { cancel: false });
      } else {
        body += `<div class="toolbar plan-single-add">${planWeek.MEAL_SLOTS.filter((slot) => slot === "dinner" || slots[slot].length || slots.breakfast.length || slots.lunch.length).map((slot) => `<button type="button" class="btn btn-small plan-add-another" data-action="plan-add-another" data-day="${dd}" data-slot="${slot}">+ ${slot === "dinner" && !(slots.breakfast.length || slots.lunch.length) ? "Add another" : planWeek.SLOT_LABEL[slot]}</button>`).join("")}</div>`;
      }
    }
    return {
      day,
      short: day.slice(0, 3),
      dayNum: Number(addDays(week, i).slice(8, 10)),
      date,
      planned,
      pend: Boolean(pend),
      html: `
      <div class="plan-day${planned ? " is-planned" : ""}${pend ? " has-suggestion" : ""}" data-day="${dd}">
        <div class="plan-day-title-row"><strong>${dd} · ${escapeHtml(date)}</strong><button type="button" class="link-btn plan-day-regen" data-action="plan-regenerate-day" data-day="${dd}">↻ Regenerate</button></div>${body}
        ${pend ? `<div class="suggest-tag">${escapeHtml(who)} suggests… ${pend.action === "swap" ? escapeHtml(pend.toTitle) : "clearing this day"}</div>` : ""}
        ${note ? `<div class="plan-day-note">Note from ${escapeHtml(who)}: ${escapeHtml(note)}</div>` : ""}
        ${showLocations ? planLocationHtml(day, location) : (!showLocations && location ? `<div class="plan-day-location">📍 ${escapeHtml(location)}</div>` : "")}
      </div>`,
    };
  });
  const paramView = params.get("view");
  const viewMode = (paramView === "week" || paramView === "day") ? paramView : (state.planViewMode || "day");
  const todayIdx = (new Date().getDay() + 6) % 7;
  const defaultDay = week === mondayIso() ? DAYS[todayIdx] : "Monday";
  const selectedDay = DAYS.includes(state.planDay) ? state.planDay : defaultDay;
  const activeDayObj = days.find((d) => d.day === selectedDay) || days[0];
  const dayStripHtml = `
    <div class="plan-day-strip" role="tablist" aria-label="Days of the week">
      ${days.map((d) => {
        const active = viewMode === "day" && d.day === selectedDay;
        return `<button type="button" role="tab" aria-selected="${active ? "true" : "false"}" class="plan-strip-btn${active ? " is-active" : ""}${d.planned ? " is-planned" : ""}${d.pend ? " has-suggestion" : ""}" data-action="plan-select-day" data-day="${escapeHtml(d.day)}">
          <span class="plan-strip-dow">${escapeHtml(d.short)}</span>
          <span class="plan-strip-num">${d.dayNum}</span>
          <span class="plan-strip-dot" aria-hidden="true"></span>
        </button>`;
      }).join("")}
    </div>`;
  const viewToggleHtml = `
    <div class="plan-view-bar">
      <div class="plan-view-toggle" role="group" aria-label="Plan view">
        <button type="button" class="plan-view-seg${viewMode === "day" ? " is-on" : ""}" data-action="plan-view-mode" data-mode="day" aria-pressed="${viewMode === "day"}">Day</button>
        <button type="button" class="plan-view-seg${viewMode === "week" ? " is-on" : ""}" data-action="plan-view-mode" data-mode="week" aria-pressed="${viewMode === "week"}">Whole week</button>
      </div>
      <div class="plan-week-nav">
        <button class="btn btn-small" data-action="week" data-delta="-7">Previous</button>
        <button class="btn btn-small" data-action="week" data-delta="7">Next</button>
      </div>
    </div>`;
  const activeSlots = storage.rowSlots(byDay[activeDayObj.day]);
  const totals = planDayTotals(activeSlots);
  const dayTotalsHtml = totals.meals > 0 ? `
    <div class="plan-day-totals" aria-label="Day nutrition totals">
      <div><small>Day total</small><b>${totals.hasKcal ? `≈ ${totals.kcal} kcal` : "—"}</b></div>
      <div><small>Protein</small><b>${totals.hasProtein ? `≈ ${totals.protein} g` : "—"}</b></div>
      <div><small>Meals</small><b>${totals.meals}</b></div>
    </div>` : "";
  const daySpreadHtml = `
    <div class="plan-day-spread">
      <div class="plan-day-spread-head">
        <div>
          <span class="editorial-kicker">${week === mondayIso() && activeDayObj.day === DAYS[todayIdx] ? "Today" : escapeHtml(activeDayObj.date)}</span>
          <h2 class="plan-day-spread-title">${escapeHtml(activeDayObj.day)}</h2>
        </div>
        <div class="plan-day-head-actions">
          <button type="button" class="link-btn plan-regen-link" data-action="plan-regenerate-day" data-day="${escapeHtml(activeDayObj.day)}">↻ Regenerate day</button>
          <button type="button" class="link-btn plan-whole-link" data-action="plan-view-mode" data-mode="week">Whole week →</button>
        </div>
      </div>
      <div class="plan-grid plan-grid-single">${activeDayObj.html}</div>
      ${dayTotalsHtml}
    </div>`;
  const planBodyHtml = viewMode === "week"
    ? `<div class="plan-grid">${days.map((d) => d.html).join("")}</div>`
    : daySpreadHtml;
  return `
    ${picksCardHtml()}
    <header class="topbar">
      <div>
        <h1>${escapeHtml(planWeek.weekRelation(week, mondayIso()) || "This week")}</h1>
        <div class="sub">Week of ${formatDateUK(week)}</div>
      </div>
      <button type="button" class="btn btn-icon plan-settings-btn${state.planSettingsOpen ? " is-open" : ""}" data-action="plan-settings-toggle" aria-label="Plan settings" aria-expanded="${state.planSettingsOpen ? "true" : "false"}">⚙</button>
    </header>
    ${firstVisitTipHtml("plan", "Tap ⚙ for location and meal slots.")}
    ${planStatusHtml(week)}
    ${flashHtml()}
    ${state.planSettingsOpen ? `<section class="card plan-settings-panel" aria-label="Plan settings">
      <div class="list-menu-head">
        <h2>Plan settings</h2>
        <button type="button" class="btn btn-small" data-action="plan-settings-toggle">Done</button>
      </div>
      <label class="ingredient-line list-menu-check"><input type="checkbox" id="plan-show-location" ${showLocations ? "checked" : ""}> <span>Show location on each day</span></label>
      <label class="ingredient-line list-menu-check"><input type="checkbox" id="plan-meal-slots" ${slotsOn ? "checked" : ""}> <span>Breakfast, lunch &amp; dinner slots</span></label>
      <div class="toolbar">
        <button type="button" class="btn btn-small" data-action="plan-location-edit">${state.planLocEdit ? "Close locations list" : "Edit locations"}</button>
      </div>
    </section>` : ""}
    ${state.planLocEdit ? planLocationEditHtml() : ""}
    ${planReviewHtml(week)}
    <div class="plan-gen-bar">
      <button type="button" class="btn btn-primary" data-action="plan-generate-week">Generate week</button>
      <a class="btn" href="#/plan/setup">Plan setup</a>
    </div>
    ${(() => {
      const slotsByDay = Object.fromEntries(DAYS.map((d) => [d, storage.rowSlots(byDay[d])]));
      const reused = planner.countWeekLeftovers(slotsByDay);
      const notes = state.planNotes || [];
      let out = "";
      if (reused > 0) out += `<div class="plan-leftover-summary">↻ Leftover ingredients used: <strong>${reused}</strong></div>`;
      if (notes.length) out += `<div class="plan-gap-notes" role="status">${notes.map((n) => `<p>${escapeHtml(n)}</p>`).join("")}</div>`;
      return out;
    })()}
    ${viewToggleHtml}
    ${planWeekHeaderHtml(week)}
    ${dayStripHtml}
    ${planBodyHtml}
    <div class="toolbar">
      <button class="btn btn-primary" data-action="plan-to-list">Add this week to the list</button>
      <button class="btn" data-action="plan-share" data-week="${escapeHtml(week)}">Share weekly plan</button>
    </div>
    <label class="plan-share-opt"><input type="checkbox" id="plan-share-shopping" ${state.planShareShopping ? "checked" : ""}> Include this week's shopping list</label>
    ${state.planShareFallback ? `<div class="choose-fallback plan-share-fallback">
        <a class="btn" href="${escapeHtml(swipe.whatsappHref(state.planShareFallback))}" target="_blank" rel="noopener">Send on WhatsApp</a>
        <button type="button" class="btn" data-action="plan-share-copy">Copy message</button>
      </div>` : ""}
  `;
}

function moreView() {
  return `
    <header class="topbar"><div><h1>More</h1></div></header>
    ${flashHtml()}
    <h2 class="aisle-heading">Household</h2>
    <a class="card weaning-nav-card" href="#/weaning/recipes">
      <h2>Baby &amp; weaning</h2>
      <div class="muted">Guide and NHS weaning recipes.</div>
    </a>
    <h2 class="aisle-heading">Backup</h2>
    <div class="card">
      <p class="muted" style="margin-top:0">Save a copy of your recipes, shopping list, plan, stock and settings, or restore from a backup file.</p>
      <label class="backup-photos-opt">
        <input type="checkbox" id="backup-include-photos">
        Include meal photos (bigger file)
      </label>
      <div class="toolbar">
        <button type="button" class="btn" data-action="export">Export backup</button>
        <button type="button" class="btn" data-action="import-backup">Import backup</button>
      </div>
      <input type="file" id="backup-file" accept="application/json" hidden>
      <p class="hint">Install this app on your Pixel from the browser menu (Add to Home screen) so you can share photos and links into it, and use the list offline in the shop.</p>
    </div>
    <h2 class="aisle-heading">App</h2>
    <a class="card weaning-nav-card" href="#/help">
      <h2>Help</h2>
      <div class="muted">Quick guide to each tab.</div>
    </a>
    <div class="card app-version">
      <p class="muted" id="app-version" style="margin-top:0">App version ${APP_VERSION}</p>
      <button type="button" class="btn" data-action="check-updates">Check for updates</button>
      <p class="hint">Checking for updates never removes your recipes, lists or settings.</p>
    </div>
  `;
}

function helpView() {
  return `
    <header class="topbar">
      <div>
        <h1>Help</h1>
        <div class="sub">Quick guide to the app</div>
      </div>
      <a class="btn btn-small" href="#/more">Back</a>
    </header>
    <section class="card help-card">
      <h2>List</h2>
      <p>Your live shopping list, grouped by supermarket aisle. Tick items as you shop — they move into <strong>In the trolley</strong> at the bottom, and an <strong>Undo</strong> bar appears in case you mis-tap. Tap any item’s name to edit its amount, aisle or usual shopping name.</p>
      <p>Tap <strong>New shop</strong> to clear ticked items, keep anything you still need, and add your starred weekly regulars. Tap <strong>⋯</strong> at the top right to switch supermarket, edit aisle order, change Metric/Imperial units or clear the whole list.</p>
    </section>
    <section class="card help-card">
      <h2>Recipes</h2>
      <p>Add recipes by pasting a web link, scanning a recipe card or typing them in. Open any recipe to scale servings, tick what you need and send ingredients straight to your List.</p>
    </section>
    <section class="card help-card">
      <h2>Choose</h2>
      <p>Build a shortlist of meals and send a swipe link to your partner. Their picks come back to your Plan, and your <strong>Most picked</strong> recipes appear right on Choose.</p>
    </section>
    <section class="card help-card">
      <h2>Plan</h2>
      <p>Plan each day of the week by typing in any box to search your recipes or add your own meal. Tap <strong>⚙</strong> at the top right to toggle day locations and Breakfast, lunch &amp; dinner slots.</p>
    </section>
    <section class="card help-card">
      <h2>Stock</h2>
      <p>Keep track of what’s in your <strong>Freezer</strong> (with dates and 3+ month highlights) and <strong>Cupboard</strong> staples. Matching items on your shopping list automatically show an <strong>In freezer</strong> or <strong>In cupboard</strong> badge.</p>
    </section>
    <section class="card help-card">
      <h2>Backup &amp; updates</h2>
      <p>Everything is stored safely on your device. Use <strong>Export backup</strong> in More whenever you want a copy, and <strong>Check for updates</strong> to pull the latest version without losing any data.</p>
    </section>
  `;
}

function bind(root, route) {
  root.addEventListener("click", onClick);
  root.addEventListener("change", onChange);
  root.addEventListener("submit", onSubmit);
  root.addEventListener("input", onInput);
  root.addEventListener("keydown", onLocationKeydown);
  if (route.view === "import") void loadShared();
  if (route.view === "hellofresh" || (route.view === "recipes" && recipesSection() === "hellofresh")) void refreshScannerStatus();
  if (route.view === "recipe" && route.id) void applyPantryDefaults(route.id);
  if (route.view === "plan") { void loadPlan(); void ensureKcalTable(); }
  if (route.view === "list" || route.view === "more" || route.view === "weaning" || route.view === "edit" || route.view === "add") void loadAisles();
  if (route.view === "weaning") void ensureWeaning();
  if (route.view === "swipe" || route.view === "s") bindSwipeGestures();
}

async function loadAisles() {
  const order = await aisleOrder();
  const same = JSON.stringify(order) === JSON.stringify(state._aisles || []);
  if (!same) {
    state._aisles = order;
    render();
  }
}

async function loadPlan() {
  try {
    if (!state.settings?.plan_locations_seeded) { await ensureSavedLocations(); render(); }
  } catch (err) { console.warn("Saved locations were not updated.", err); }
  const week = currentRoute().params.get("week") || mondayIso();
  const meals = await storage.getWeekPlan(week);
  if (JSON.stringify(meals) !== JSON.stringify(state._meals || [])) {
    state._meals = meals;
    render();
  }
}

async function applyPantryDefaults(id) {
  const recipe = state.recipes.find((r) => r.id === id);
  if (!recipe) return;
  const box = document.getElementById("ing-box");
  if (!box) return;
  const pantry = state.pantry;
  box.querySelectorAll("input[type=checkbox]").forEach((cb) => {
    const i = Number(cb.getAttribute("data-ing"));
    const ing = recipe.ingredients[i];
    if (ing && storage.pantryHas(pantry, ing.name)) cb.checked = false;
  });
}

async function loadShared() {
  const status = document.getElementById("shared-status");
  const box = document.getElementById("shared-box");
  if (!status || !box) return;
  const pending = await storage.getPendingShare();
  if (!pending) {
    status.hidden = true;
    box.hidden = true;
    box.innerHTML = "";
    return;
  }
  const extracted = extractRecipeUrl(pending.url) || extractRecipeUrl(pending.text);
  if (extracted && !pending.hasImage && !state._autoImported) {
    state._autoImported = true;
    status.hidden = false;
    status.textContent = "Importing the shared link…";
    box.hidden = true;
    await importFromUrl(extracted);
    return;
  }
  status.hidden = false;
  box.hidden = false;
  const bits = [];
  if (extracted) bits.push(`<p>Shared link: ${escapeHtml(extracted)}</p>`);
  else if (pending.url) bits.push(`<p>Shared link: ${escapeHtml(pending.url)}</p>`);
  if (pending.text && !extracted) bits.push(`<p>Shared text:</p><pre style="white-space:pre-wrap">${escapeHtml(pending.text)}</pre>`);
  if (pending.hasImage) bits.push(`<p>A photo or scan is attached (${escapeHtml(pending.imageName || "image")}). You can read it on this phone for free.</p>`);
  if (pending.title) bits.push(`<p class="muted">${escapeHtml(pending.title)}</p>`);
  box.innerHTML = bits.join("") + `
    <div class="toolbar">
      ${extracted ? `<button class="btn btn-primary" data-action="import-shared-url">Import this link</button>` : ""}
      ${pending.hasImage ? `<button class="btn btn-primary" data-action="scan-shared-image">Scan this photo</button>` : ""}
      ${pending.text && !extracted ? `<button class="btn btn-primary" data-action="import-shared-text">Parse shared text</button>` : ""}
      <button class="btn" data-action="clear-shared">Dismiss</button>
    </div>`;
  status.textContent = "Something was shared into the app.";
}

async function onClick(e) {
  const btn = e.target.closest("[data-action]");
  if (!btn) return;
  const action = btn.getAttribute("data-action");
  try {
    if (btn.tagName === "A" && /^swipe-/.test(action)) e.preventDefault();
    await handleAction(action, btn, e);
  } catch (err) {
    state.flash = String(err.message || err);
    render();
  }
}

async function handleAction(action, btn, e) {
  if (action === "list-menu-toggle") {
    state.listMenuOpen = !state.listMenuOpen;
    render();
    return;
  }
  if (action === "plan-settings-toggle") {
    state.planSettingsOpen = !state.planSettingsOpen;
    if (!state.planSettingsOpen) state.planLocEdit = false;
    render();
    return;
  }
  if (action === "plan-view-mode") {
    const mode = btn.dataset.mode === "week" ? "week" : "day";
    state.planViewMode = mode;
    render();
    return;
  }
  if (action === "plan-select-day") {
    const day = btn.dataset.day;
    if (DAYS.includes(day)) {
      state.planDay = day;
      state.planViewMode = "day";
      render();
    }
    return;
  }
  if (action === "plan-generate-week") {
    const week = currentRoute().params.get("week") || mondayIso();
    await runPlannerGeneration({ week });
    return;
  }
  if (action === "plan-regenerate-day") {
    const week = currentRoute().params.get("week") || mondayIso();
    const day = btn.getAttribute("data-day");
    if (DAYS.includes(day)) await runPlannerGeneration({ week, onlyDays: [day] });
    return;
  }
  if (action === "plan-replace") {
    const week = currentRoute().params.get("week") || mondayIso();
    const day = btn.getAttribute("data-day");
    const slot = slotOf(btn.getAttribute("data-slot"));
    const idx = Number(btn.getAttribute("data-index"));
    await ensureKcalTable();
    const rows = await storage.getWeekPlan(week);
    const existingByDay = Object.fromEntries(DAYS.map((d) => [d, storage.rowSlots(rows.find((m) => m.day === d))]));
    const cur = existingByDay[day]?.[slot]?.[idx];
    const ranked = planner.rankedAlternatives({
      day,
      slot,
      excludeIds: cur && cur.t === "r" ? [cur.id] : [],
      existingSlotsByDay: existingByDay,
      recipes: state.recipes || [],
      settings: plannerSettings(),
      table: state.kcalTable,
      fixes: state.kcalFixes || null,
      limit: 5,
    });
    if (!ranked.length) {
      state.flash = `No other ${slot} recipes in your library match your settings.`;
      render();
      return;
    }
    const next = ranked[0];
    const entry = {
      t: "r",
      id: next.recipe.id,
      portions: (cur && cur.portions) || plannerSettings().people,
    };
    if (next.usesUp && next.usesUp.length) entry.usesUp = next.usesUp;
    await storage.setSlotEntry(week, day, slot, idx, entry);
    state._meals = await storage.getWeekPlan(week);
    state.flash = `Replaced with ${next.recipe.title}.`;
    render();
    return;
  }
  if (action === "plan-portions") {
    const week = currentRoute().params.get("week") || mondayIso();
    const day = btn.getAttribute("data-day");
    const slot = slotOf(btn.getAttribute("data-slot"));
    const idx = Number(btn.getAttribute("data-index"));
    const delta = Number(btn.getAttribute("data-delta")) || 0;
    const rows = await storage.getWeekPlan(week);
    const cur = storage.rowSlots(rows.find((m) => m.day === day))[slot]?.[idx];
    if (!cur) return;
    const recipe = cur.t === "r" ? state.recipes.find((r) => r.id === cur.id) : null;
    const base = cur.portions || (recipe && recipe.servings) || plannerSettings().people;
    const nextPortions = Math.min(20, Math.max(1, base + delta));
    await storage.patchSlotEntry(week, day, slot, idx, { portions: nextPortions });
    state._meals = await storage.getWeekPlan(week);
    render();
    return;
  }
  if (action === "plan-lock") {
    const week = currentRoute().params.get("week") || mondayIso();
    const day = btn.getAttribute("data-day");
    const slot = slotOf(btn.getAttribute("data-slot"));
    const idx = Number(btn.getAttribute("data-index"));
    const rows = await storage.getWeekPlan(week);
    const cur = storage.rowSlots(rows.find((m) => m.day === day))[slot]?.[idx];
    if (!cur) return;
    await storage.patchSlotEntry(week, day, slot, idx, { locked: !cur.locked });
    state._meals = await storage.getWeekPlan(week);
    render();
    return;
  }
  if (action === "setup-people") {
    const d = planSetupDraft();
    d.people = Math.min(12, Math.max(1, d.people + (Number(btn.dataset.delta) || 0)));
    render();
    return;
  }
  if (action === "setup-diet") {
    const d = planSetupDraft();
    d.diet = btn.dataset.diet || "everything";
    render();
    return;
  }
  if (action === "setup-allergy") {
    const d = planSetupDraft();
    const al = btn.dataset.allergy;
    if (!al || planner.LOCKED_ALLERGIES.includes(al)) return;
    if (d.allergies.includes(al)) d.allergies = d.allergies.filter((x) => x !== al);
    else d.allergies = [...d.allergies, al];
    render();
    return;
  }
  if (action === "setup-allergy-remove") {
    const d = planSetupDraft();
    const al = btn.dataset.allergy;
    if (!al || planner.LOCKED_ALLERGIES.includes(al.toLowerCase())) return;
    d.allergies = d.allergies.filter((x) => x !== al);
    render();
    return;
  }
  if (action === "setup-dislike-remove") {
    const d = planSetupDraft();
    const dis = btn.dataset.dislike;
    d.dislikes = d.dislikes.filter((x) => x !== dis);
    render();
    return;
  }
  if (action === "setup-meal-toggle") {
    const d = planSetupDraft();
    const slot = btn.dataset.slot;
    if (!planWeek.MEAL_SLOTS.includes(slot)) return;
    const next = { ...d.meals, [slot]: !d.meals[slot] };
    if (!next.breakfast && !next.lunch && !next.dinner) {
      state.flash = "Keep at least one meal per day turned on.";
      render();
      return;
    }
    d.meals = next;
    render();
    return;
  }
  if (action === "setup-save-only" || action === "setup-save-and-plan") {
    const clean = planner.normalisePlannerSettings(planSetupDraft());
    state.plannerSettings = clean;
    state.planSetupDraft = null;
    await storage.savePlannerSettings(clean);
    if (action === "setup-save-and-plan") {
      const week = mondayIso();
      go("/plan");
      await runPlannerGeneration({ week });
    } else {
      state.flash = "Planner settings saved.";
      go("/plan");
    }
    return;
  }
  if (action === "dismiss-tip") {
    const tip = btn.getAttribute("data-tip");
    if (tip === "list" || tip === "plan") {
      await storage.saveSettings({ [`tip_${tip}_seen`]: true });
      state.settings = await storage.getSettings();
      render();
    }
    return;
  }
  if (action === "choose-add-sort") {
    state.chooseAddSort = btn.getAttribute("data-sort") === "popular" ? "popular" : "az";
    render();
    return;
  }
  if (action === "plan-share") {
    await shareWeeklyPlan(btn.getAttribute("data-week") || mondayIso());
    return;
  }
  if (action === "plan-share-copy") {
    try {
      await navigator.clipboard.writeText(state.planShareFallback || "");
      state.flash = "Message copied.";
    } catch {
      state.flash = "Could not copy. Press and hold the message to copy it.";
    }
    render();
    return;
  }
  if (action === "plan-reply-approve") { await sendPlanReply("approved"); return; }
  if (action === "plan-reply-edit" && state.sharedPlan) { state.sharedPlan.mode = "edit"; state.sharedPlan.replyFallback = ""; state.flash = ""; render(); return; }
  if (action === "plan-reply-cancel-edit" && state.sharedPlan) { state.sharedPlan.mode = "view"; state.sharedPlan.edits = {}; state.sharedPlan.replyFallback = ""; render(); return; }
  if (action === "reply-clear" && state.sharedPlan) {
    const day = btn.getAttribute("data-day");
    state.sharedPlan.edits[day] = { ...(state.sharedPlan.edits[day] || {}), action: "clear", recipeId: "" };
    render();
    return;
  }
  if (action === "reply-undo" && state.sharedPlan) {
    delete state.sharedPlan.edits[btn.getAttribute("data-day")];
    render();
    return;
  }
  if (action === "plan-reply-send") { await sendPlanReply("changes"); return; }
  if (action === "plan-reply-copy") {
    try {
      await navigator.clipboard.writeText((state.sharedPlan && state.sharedPlan.replyFallback) || "");
      state.flash = "Reply copied. Paste it into your chat.";
    } catch {
      state.flash = "Could not copy. Press and hold the message to copy it.";
    }
    render();
    return;
  }
  if (action === "plan-reply-accept" || action === "plan-reply-keep") {
    const week = btn.getAttribute("data-week");
    const msg = await decidePlanChange(week, btn.getAttribute("data-day"), action === "plan-reply-accept" ? "accept" : "keep");
    await refresh();
    state._meals = await storage.getWeekPlan(currentRoute().params.get("week") || mondayIso());
    state.flash = msg;
    render();
    return;
  }
  if (action === "plan-reply-accept-all") {
    const week = btn.getAttribute("data-week");
    const rec = (state.planReplies || {})[week];
    let n = 0;
    for (const c of planReply.pendingChanges(rec)) {
      const msg = await decidePlanChange(week, c.day, "accept");
      if (msg) n += 1;
    }
    await refresh();
    state._meals = await storage.getWeekPlan(currentRoute().params.get("week") || mondayIso());
    state.flash = `${n} change${n === 1 ? "" : "s"} accepted.`;
    render();
    return;
  }
  if (action === "plan-reply-seen") {
    const week = btn.getAttribute("data-week");
    const rec = (state.planReplies || {})[week];
    if (rec) state.planReplies = await storage.savePlanRecord(week, { ...rec, seen: true });
    render();
    return;
  }
  if (action === "shared-plan-save") {
    await saveSharedPlan();
    return;
  }
  if (action === "toggle-group-tag") {
    collectDraft();
    const kind = btn.getAttribute("data-group");
    const tag = btn.getAttribute("data-tag");
    const key = kind === "method" ? "groupMethods" : "groupTypes";
    const cur = Array.isArray(state.draft[key]) ? state.draft[key] : [];
    state.draft[key] = cur.includes(tag) ? cur.filter((t) => t !== tag) : [...cur, tag];
    state.draft.groupTagsManual = true;
    state.draft.groupTagsTouched = true;
    render();
    return;
  }
  if (action === "reset-group-tags") {
    collectDraft();
    const auto = groups.autoGroupTags(state.draft);
    state.draft.groupMethods = auto.methods;
    state.draft.groupTypes = auto.types;
    state.draft.groupTagsManual = false;
    state.draft.groupTagsTouched = true;
    render();
    return;
  }
  if (action === "choose-start") {
    state.chooseMode = true;
    state.selectMode = false;
    state.selectedIds = new Set();
    state.chooseFallback = "";
    state.chooseNote = "";
    render();
    return;
  }
  if (action === "choose-cancel") {
    state.chooseMode = false;
    state.selectedIds = new Set();
    state.chooseFallback = "";
    state.chooseNote = "";
    render();
    return;
  }
  if (action === "choose-remove") {
    await storage.removeFromChooseShortlist(btn.dataset.id);
    state.chooseList = await storage.getChooseShortlist();
    state.chooseFallback = "";
    state.chooseNote = "";
    render();
    return;
  }
  if (action === "choose-clear") {
    if (!confirm("Clear the Choose list? Your recipes stay saved in Recipes.")) return;
    const list = await storage.getChooseShortlist();
    await storage.saveChooseShortlist({ ...list, seeded: true, ids: [] });
    state.chooseList = await storage.getChooseShortlist();
    state.chooseFallback = "";
    state.chooseNote = "";
    render();
    return;
  }
  if (action === "choose-pick-add") {
    const ids = Array.from(state.choosePickIds || []);
    if (ids.length) await storage.addToChooseShortlist(ids);
    state.chooseList = await storage.getChooseShortlist();
    state.choosePickIds = new Set();
    state.choosePickQuery = "";
    state.chooseFallback = "";
    state.chooseNote = "";
    state.flash = ids.length ? `${ids.length} added to Choose.` : "";
    go("/choose");
    return;
  }
  if (action === "suggestion-add" || action === "suggestion-skip" || action === "suggestion-to-choose") {
    await handleSuggestionAction(action, btn);
    return;
  }
  if (action === "compare-keep-both" || action === "compare-replace" || action === "compare-skip") {
    await handleCompareAction(action, btn);
    return;
  }
  if (action === "choose-send") {
    await sendChooseLink();
    return;
  }
  if (action === "choose-copy") {
    try {
      await navigator.clipboard.writeText(state.chooseFallback || "");
      state.chooseNote = "Link copied.";
    } catch {
      state.chooseNote = "Could not copy. Press and hold the link to copy it.";
    }
    render();
    return;
  }

  if (action === "recent-add-to-plan") {
    // v23: same as the Plan card's "Add to plan": first free day of this week.
    const id = btn.getAttribute("data-id");
    const week = mondayIso();
    const meals = await storage.getWeekPlan(week);
    const taken = new Set(meals.filter((m) => dayHasAnything(m)).map((m) => m.day));
    const day = DAYS.find((d) => !taken.has(d));
    const recipe = state.recipes.find((r) => r.id === id);
    if (!day) {
      state.flash = "Every day this week already has a recipe. Clear a day on Plan first.";
      render();
      return;
    }
    await storage.setMeal(week, day, id);
    await noteManualPlanEdit(week);
    await clearRecentPickForPlan(id);
    await refresh();
    state._meals = await storage.getWeekPlan(week);
    state.flash = `${recipe ? recipe.title : "Recipe"} added to ${day}.`;
    render();
    return;
  }
  if (action === "pick-add-to-plan") {
    const id = btn.getAttribute("data-id");
    const week = currentRoute().params.get("week") || mondayIso();
    const meals = await storage.getWeekPlan(week);
    const taken = new Set(meals.filter((m) => dayHasAnything(m)).map((m) => m.day));
    const day = DAYS.find((d) => !taken.has(d));
    const recipe = state.recipes.find((r) => r.id === id);
    if (!day) {
      state.flash = "Every day this week already has a recipe. Clear a day first.";
      render();
      return;
    }
    await storage.setMeal(week, day, id);
    await noteManualPlanEdit(week);
    await clearRecentPickForPlan(id);
    await refresh();
    state._meals = await storage.getWeekPlan(week);
    state.flash = `${recipe ? recipe.title : "Recipe"} added to ${day}.`;
    render();
    return;
  }
  if (action === "pick-dismiss") {
    const id = btn.getAttribute("data-id");
    const dismiss = btn.getAttribute("data-to") !== "0";
    await storage.setWeeklyPickDismissed(id, dismiss);
    state.weeklyPicks = await storage.listWeeklyPicks();
    state.flash = dismiss ? "Week dismissed. You can find it under Past picks." : "Week shown on Plan again.";
    render();
    return;
  }
  if (action === "pick-clear") {
    const id = btn.getAttribute("data-id");
    if (!window.confirm("Clear this week's picks record? The recipes themselves stay saved.")) return;
    await storage.deleteWeeklyPick(id);
    state.weeklyPicks = await storage.listWeeklyPicks();
    state.flash = "Picks record cleared. The recipes stay saved.";
    render();
    return;
  }

  if (action === "swipe-yes") { chooseSwipe("yes"); return; }
  if (action === "swipe-no") { chooseSwipe("no"); return; }
  if (action === "swipe-undo") {
    if (state.swipe) swipe.undoChoice(state.swipe);
    render();
    return;
  }
  if (action === "swipe-flip") {
    if (state.swipe) swipe.flipChoice(state.swipe, Number(btn.getAttribute("data-i")));
    render();
    return;
  }
  if (action === "swipe-send") { await sendSwipePicks(); return; }
  if (action === "swipe-whatsapp") {
    // Build the full message (with the add-back link) before opening WhatsApp.
    const href = swipe.whatsappHref(await picksMessageToSend(state.swipe));
    markSwipeSent();
    window.open(href, "_blank", "noopener");
    return;
  }
  if (action === "swipe-copy") {
    const text = state.swipe ? await picksMessageToSend(state.swipe) : "";
    try { await navigator.clipboard.writeText(text); state.flash = ""; } catch { /* ignore */ }
    markSwipeSent();
    return;
  }
  if (action === "swipe-retry") {
    if (state.swipe) state.swipe.retry = true;
    await openBundleFromUrl();
    render();
    return;
  }

  if (action === "swipe-update") {
    // Keep the link for this tab, then fetch the newest app and reload; the link is retried after the reload.
    rememberSwipeLink();
    try {
      const kept = keptSwipeLink();
      if (!kept) sessionStorage.setItem(SWIPE_KEEP_KEY, JSON.stringify({ href: location.href, at: Date.now() }));
    } catch { /* ignore */ }
    await checkForUpdates();
    return;
  }

  if (action === "swipe-save") {
    await saveSwipeRecipes();
    return;
  }

  if (action === "check-updates") {
    btn.disabled = true;
    btn.textContent = "Checking…";
    await checkForUpdates();
    return;
  }

  if (action === "tick") {
    const ids = (btn.getAttribute("data-ids") || "").split(",").filter(Boolean);
    const list = await storage.getActiveList();
    const matched = list.items.filter((i) => ids.includes(i.id));
    const first = matched[0];
    if (!first) return;
    const next = !first.ticked;
    const before = matched.map((i) => ({ ...i }));
    for (const item of matched) {
      await storage.saveListItem({ ...item, ticked: next });
    }
    if (next) {
      const aliases = state._shopAliases || {};
      const label = first.shop_v === 12 && !first.renamed && aliases[first.shop_key] ? aliases[first.shop_key] : first.name;
      showUndoToast(`Ticked ${label}.`, before);
    }
    state.editingListItem = null;
    await refresh();
    render();
    return;
  }
  if (action === "edit-item") {
    const idsKey = btn.getAttribute("data-ids") || "";
    if (state.editingListItem && state.editingListItem.idsKey === idsKey) {
      state.editingListItem = null;
      render();
      return;
    }
    const ids = idsKey.split(",").filter(Boolean);
    const list = await storage.getActiveList();
    const item = list.items.find((i) => ids.includes(i.id));
    if (!item) return;
    const aliases = await storage.getShopAliases();
    const currentName = item.shop_v === 12 && !item.renamed && aliases[item.shop_key] ? aliases[item.shop_key] : item.name;
    state.editingListItem = {
      idsKey,
      ids,
      name: currentName,
      currentName,
      qty: item.quantity == null ? "" : String(item.quantity),
      unit: item.unit || "",
      aisle: item.aisle || "other",
      shopV: item.shop_v === 12,
      shopKey: item.shop_key || aliasKey(item.name),
    };
    render();
    return;
  }
  if (action === "edit-item-cancel") {
    state.editingListItem = null;
    render();
    return;
  }
  if (action === "delete-shop-alias") {
    const key = btn.getAttribute("data-key") || "";
    await storage.deleteShopAlias(key);
    await refresh();
    state.flash = "Shopping name removed.";
    render();
    return;
  }
  if (action === "remove-item") {
    const idsKey = btn.getAttribute("data-ids") || "";
    const ids = idsKey.split(",").filter(Boolean);
    const list = await storage.getActiveList();
    const removed = list.items.filter((i) => ids.includes(i.id));
    for (const item of removed) await storage.deleteListItem(item.id);
    if (state.editingListItem && state.editingListItem.idsKey === idsKey) state.editingListItem = null;
    const label = removed.length === 1 ? "Item removed." : "Items removed.";
    showUndoToast(label, removed);
    await refresh();
    render();
    return;
  }
  if (action === "new-shop") {
    const ok = window.confirm("Start a new shop? Ticked items will be removed. Unticked items stay.");
    if (!ok) return;
    await storage.clearTickedItems();
    state._showReceiptReminder = Boolean(state.settings?.receipt_reminder);
    await storage.setMeta("last_cleared", new Date().toISOString());
    state.listMenuOpen = false;
    state.editingListItem = null;
    await loadSavedItems();
    await refresh();
    const onListKeys = new Set((state.list?.items || []).filter((i) => !i.ticked).map((i) => aliasKey(i.name)));
    const regs = savedItems.regularItems(state.savedItems?.items || []);
    const selected = new Set(regs.filter((r) => !onListKeys.has(r.key)).map((r) => r.key));
    state.regularsPrompt = { selected };
    render();
    return;
  }
  if (action === "cook-exit") {
    // v42: offer a meal photo once per cook-mode session if anything was ticked.
    const cookedSomething = cook.recipeId === state.id && (cook.steps.size > 0 || cook.ings.size > 0);
    if (cookedSomething && !cook.photoOffered && state.recipes.some((r) => r.id === state.id && !isWashing(r))) {
      cook.photoOffered = true;
      state.cookPhotoPrompt = { recipeId: state.id, exit: true };
      render();
      return;
    }
    cookReleaseWakeLock();
    go("/recipe/" + (state.id || ""));
    return;
  }
  if (action === "cook-step-toggle") {
    const i = Number(btn.getAttribute("data-step"));
    cookEnsure(state.id);
    if (cook.steps.has(i)) cook.steps.delete(i);
    else cook.steps.add(i);
    // v42: offer a meal photo once when the last step is ticked.
    const stepCount = document.querySelectorAll(".cook-step").length;
    if (stepCount > 0 && cook.steps.size >= stepCount && !cook.photoOffered && state.recipes.some((r) => r.id === state.id && !isWashing(r))) {
      cook.photoOffered = true;
      state.cookPhotoPrompt = { recipeId: state.id };
    }
    render();
    return;
  }
  if (action === "cook-timer-start") {
    // Unlock audio on this tap so the beep can play when the timer ends.
    try {
      const Ctx = window.AudioContext || window.webkitAudioContext;
      if (Ctx && !cook.audio) cook.audio = new Ctx();
      cook.audio?.resume?.();
    } catch { /* optional */ }
    cookSeq += 1;
    const seconds = Number(btn.getAttribute("data-seconds")) || 60;
    cook.timers.push({
      ...cookTimers.startTimer({
        id: "t" + cookSeq,
        label: btn.getAttribute("data-label") || cookTimers.durationLabel(seconds),
        seconds,
        stepIndex: Number(btn.getAttribute("data-step")) || 0,
        recipeId: state.id,
      }),
      seconds,
    });
    cookStartTicker();
    render();
    return;
  }
  if (action === "cook-timer-pause") {
    const id = btn.getAttribute("data-id");
    cook.timers = cook.timers.map((t) => (t.id === id ? (t.paused ? cookTimers.resumeTimer(t) : cookTimers.pauseTimer(t)) : t));
    render();
    return;
  }
  if (action === "cook-timer-cancel" || action === "cook-timer-dismiss") {
    const id = btn.getAttribute("data-id");
    cook.timers = cook.timers.filter((t) => t.id !== id);
    cookStopTickerIfIdle();
    render();
    return;
  }
  if (action === "freeze-portions-open") {
    const id = btn.getAttribute("data-id") || state.id;
    if (isWashing(state.recipes.find((r) => r.id === id))) return;
    state.freezePanel = { recipeId: id, portions: "1", note: "Leftovers", category: "batch", date: freezer.localToday() };
    render();
    setTimeout(() => document.querySelector(".freeze-panel")?.scrollIntoView({ block: "center", behavior: "smooth" }), 30);
    return;
  }
  if (action === "freeze-portions-cancel") {
    state.freezePanel = null;
    render();
    return;
  }
  if (action === "regulars-select-all") {
    // v40: tick every regular not already on the list, or untick them all.
    if (!state.regularsPrompt) return;
    const selectable = regularsSelectableKeys();
    state.regularsPrompt.selected = savedItems.toggleSelectAll(state.regularsPrompt.selected || new Set(), selectable).selected;
    render();
    return;
  }
  if (action === "saved-select-all") {
    // v40: tick every saved item currently shown, or untick them all.
    const pick = savedPickState();
    pick.selected = savedItems.toggleSelectAll(pick.selected, savedVisibleKeys()).selected;
    render();
    return;
  }
  if (action === "regulars-add") {
    const keys = [...((state.regularsPrompt && state.regularsPrompt.selected) || [])];
    state.regularsPrompt = null;
    if (keys.length) {
      const added = await storage.addRegularsToList(keys);
      await refresh();
      state.flash = `Added ${added.length} regular${added.length === 1 ? "" : "s"} to your list.`;
    }
    render();
    return;
  }
  if (action === "regulars-dismiss") {
    state.regularsPrompt = null;
    render();
    return;
  }
  if (action === "clear-ticked") {
    const removed = await storage.clearTickedItems();
    state._showReceiptReminder = Boolean(state.settings?.receipt_reminder);
    await storage.setMeta("last_cleared", new Date().toISOString());
    if (removed.length) showUndoToast("Ticked items cleared.", removed);
    else state.flash = "Nothing was ticked.";
    await refresh();
    render();
    return;
  }
  if (action === "clear-all") {
    const list = await storage.getActiveList();
    if (!list.items.length) return;
    const ok = window.confirm("Clear the whole shopping list? Your saved items will not be changed.");
    if (!ok) return;
    state.listMenuOpen = false;
    state.editingListItem = null;
    const removed = await storage.clearCurrentListItems();
    showUndoToast("List cleared.", removed);
    await refresh();
    render();
    return;
  }
  if (action === "undo-list") {
    if (toastTimer) {
      clearTimeout(toastTimer);
      toastTimer = null;
    }
    const items = (state.toast && state.toast.items) || [];
    state.toast = null;
    if (items.length) await storage.restoreListItems(items);
    await refresh();
    render();
    return;
  }
  if (action === "save-weekly") {
    await storage.saveWeeklyTemplate();
    state.flash = "Saved as your weekly list.";
    render();
    return;
  }
  if (action === "saved-tab") {
    savedPickState().tab = btn.getAttribute("data-tab") === "regulars" ? "regulars" : "all";
    render();
    return;
  }
  if (action === "saved-toggle-regular") {
    const key = btn.getAttribute("data-key") || "";
    state.savedItems = await storage.toggleSavedRegular(key);
    render();
    return;
  }
  if (action === "saved-remove") {
    const key = btn.getAttribute("data-key") || "";
    state.savedItems = await storage.removeSavedItem(key);
    const pick = savedPickState();
    pick.selected.delete(key);
    pick.note = "";
    render();
    return;
  }
  if (action === "saved-add-selected") {
    const pick = savedPickState();
    const keys = [...pick.selected];
    if (!keys.length) return;
    const added = await storage.addSavedItemsToList(keys);
    pick.selected = new Set();
    pick.query = "";
    pick.note = "";
    await refresh();
    const msg = `Added ${added.length} saved item${added.length === 1 ? "" : "s"} to the top of your list.`;
    go("/list");
    // hashchange clears the flash, so show the message after the navigation.
    setTimeout(() => { state.flash = msg; render(); }, 0);
    return;
  }
  if (action === "freezer-plus" || action === "freezer-minus") {
    const res = await storage.changeFreezerCount(btn.getAttribute("data-id"), action === "freezer-plus" ? 1 : -1);
    state.freezer = res.state;
    if (res.moved) { state.flash = `${res.moved.name} moved to Recently taken out.`; state.freezerHistoryOpen = true; }
    render();
    return;
  }
  if (action === "freezer-takeout") {
    const res = await storage.takeOutFreezerItem(btn.getAttribute("data-id"));
    state.freezer = res.state;
    if (res.moved) { state.flash = `${res.moved.name} moved to Recently taken out.`; state.freezerHistoryOpen = true; }
    render();
    return;
  }
  if (action === "freezer-putback") {
    const res = await storage.putBackFreezerItem(btn.getAttribute("data-id"));
    state.freezer = res.state;
    if (res.item) state.flash = `${res.item.name} put back in the freezer.`;
    render();
    return;
  }
  if (action === "freezer-add-to-list") {
    const h = freezerState().history.find((x) => x.id === btn.getAttribute("data-id"));
    if (!h) return;
    await storage.addItemsToList([{ name: h.name, quantity: null, unit: "", aisle: guessAisle(h.name) }], "", { manual: true });
    await refresh();
    state.flash = `Added ${h.name} to the list.`;
    render();
    return;
  }
  if (action === "freezer-clear-history") {
    if (!window.confirm("Clear the Recently taken out history? Items in the freezer stay.")) return;
    state.freezer = await storage.clearFreezerHistory();
    render();
    return;
  }
  if (action === "freezer-cat") {
    freezerFilter().category = btn.getAttribute("data-cat") || "all";
    render();
    return;
  }
  if (action === "load-weekly") {
    const loaded = await storage.loadWeeklyTemplate();
    state.flash = loaded ? "Weekly list loaded." : "No weekly list has been saved yet.";
    await refresh();
    render();
    return;
  }
  if (action === "dismiss-receipt") {
    state._showReceiptReminder = false;
    render();
    return;
  }
  if (action === "set-units") {
    const next = btn.getAttribute("data-units") === IMPERIAL ? IMPERIAL : METRIC;
    await storage.saveSettings({ units: next });
    state.settings = await storage.getSettings();
    render();
    return;
  }
  if (action === "filter-tag") {
    go(recipesHref({ tag: btn.getAttribute("data-tag") || "" }));
    return;
  }

  if (action === "hf-start") {
    hfReset();
    return;
  }
  if (action === "hf-camera") {
    state.hf.replace = null;
    document.getElementById("hf-camera")?.click();
    return;
  }
  if (action === "hf-gallery") {
    state.hf.replace = null;
    document.getElementById("hf-gallery")?.click();
    return;
  }
  if (action === "hf-retake") {
    state.hf.replace = Number(btn.getAttribute("data-i"));
    document.getElementById("hf-camera")?.click();
    return;
  }
  if (action === "hf-remove") {
    const i = Number(btn.getAttribute("data-i"));
    const ph = state.hf.photos[i];
    if (ph) URL.revokeObjectURL(ph.url);
    state.hf.photos.splice(i, 1);
    render();
    return;
  }
  if (action === "hf-cancel") {
    hfReset();
    return;
  }
  if (action === "hf-read") {
    await runHelloFreshScan();
    return;
  }
  if (action === "hf-rescan") {
    collectDraft();
    state.draft = null;
    state.hf.error = "";
    go("/hellofresh/scan");
    return;
  }
  if (action === "hf-people") {
    collectDraft();
    const people = Number(btn.getAttribute("data-people"));
    const draft = state.draft;
    if (draft && draft.hf) {
      const rows = ingredientsForPeople(draft.ingredients, people);
      state.draft = { ...draft, servings: people, ingredients: rows, hf: { ...draft.hf, chosenPeople: people } };
    }
    render();
    return;
  }
  if (action === "remove-image") {
    collectDraft();
    state.draft = { ...state.draft, image: "" };
    render();
    return;
  }
  if (action === "set-kind") {
    collectDraft();
    const raw = btn.getAttribute("data-kind");
    const kind = raw === "base" || raw === "baby" || raw === "onthego" || raw === "hellofresh" || raw === "washing" ? raw : "meal";
    const subtype = kind === "washing" ? washingSubtype(state.draft.subtype) : kind === "base" ? (state.draft.kind === "washing" ? "sauce" : (state.draft.subtype || "sauce")) : "";
    if (kind === "washing") state.draft = { ...state.draft, ingredients: (state.draft.ingredients || []).map((ing) => ({ ...ing, aisle: "household" })) };
    const servings = kind === "base" || kind === "onthego" ? (state.draft.servings || 1) : (kind === "hellofresh" ? (state.draft.servings || 2) : (state.draft.servings || 4));
    const potSize = kind === "onthego" ? (state.draft.potSize || storage.DEFAULT_POT_SIZE) : (state.draft.potSize || "");
    const pressureRelease = kind === "onthego" && !state.draft.pressureRelease
      ? extractPressureRelease(state.draft.method || "")
      : (state.draft.pressureRelease || "");
    if (state.draft.kind === "washing" && kind !== "washing") {
      state.draft = { ...state.draft, kind, groupMethods: undefined, groupTypes: undefined, groupTagsManual: false };
    }
    if (kind === "washing") {
      state.draft = { ...state.draft, tags: (state.draft.tags || []).filter((t) => String(t).toLowerCase() !== "baby friendly"), stageId: "", ageLabel: "" };
    }
    state.draft = { ...state.draft, kind, subtype, servings, potSize, pressureRelease };
    render();
    return;
  }
  if (action === "add-in-section") {
    // v27: every section opens the Add a recipe screen, carrying the section.
    const route = currentRoute();
    const section = addSection.addSectionFor(route, state.settings?.recipes_segment || "");
    state.draft = null;
    const washingFilter = section === "washing" && route.params.get("subtype") === "washing-machine" ? "&subtype=washing-machine" : "";
    go(addSection.addHrefForSection(section, route.params.get("stage") || "") + washingFilter);
    return;
  }
  if (action === "add-type-in") {
    // v27: "Type it in" keeps the section's defaults.
    const ctx = currentAddSection();
    const typed = addSection.typedDraftForSection(ctx.section, ctx.stage, { blankIng, onTheGoTags: storage.ON_THE_GO_TAGS, defaultPotSize: storage.DEFAULT_POT_SIZE, hfTag: HF_TAG });
    if (typed) state.draft = typed;
    go("/edit/new");
    return;
  }
  if (action === "meal-photo-menu") {
    const id = btn.getAttribute("data-id");
    state.mealMenuOpen = state.mealMenuOpen === id ? null : id;
    render();
    return;
  }
  if (action === "meal-photo-camera" || action === "meal-photo-gallery") {
    const input = document.getElementById(action === "meal-photo-camera" ? "meal-photo-camera" : "meal-photo-gallery");
    input?.click();
    return;
  }
  if (action === "meal-photo-open") {
    const recipeId = btn.getAttribute("data-recipe");
    const photos = state.mealPhotos[recipeId] || [];
    const index = Math.max(0, photos.findIndex((ph) => ph.id === btn.getAttribute("data-id")));
    state.mealViewer = { recipeId, index };
    render();
    return;
  }
  if (action === "meal-viewer-close") {
    state.mealViewer = null;
    render();
    return;
  }
  if (action === "meal-viewer-prev" || action === "meal-viewer-next") {
    if (state.mealViewer) {
      state.mealViewer.index += action === "meal-viewer-next" ? 1 : -1;
      render();
    }
    return;
  }
  if (action === "meal-photo-delete") {
    if (!window.confirm("Delete this meal photo?")) return;
    const recipeId = btn.getAttribute("data-recipe");
    await storage.deleteMealPhoto(btn.getAttribute("data-id"));
    await loadMealPhotos(recipeId);
    await loadMealThumbs();
    if (state.mealViewer) {
      const left = (state.mealPhotos[recipeId] || []).length;
      if (!left) state.mealViewer = null;
      else state.mealViewer.index = Math.min(state.mealViewer.index, left - 1);
    }
    state.flash = "Meal photo deleted.";
    render();
    return;
  }
  if (action === "cook-photo-take" || action === "cook-photo-gallery") {
    document.getElementById(action === "cook-photo-take" ? "cook-photo-camera" : "cook-photo-gallery")?.click();
    return;
  }
  if (action === "cook-photo-skip") {
    const pr = state.cookPhotoPrompt;
    state.cookPhotoPrompt = null;
    // Shown after the last step while still cooking: stay in cook mode. Shown on Exit: leave.
    if (pr && pr.exit) {
      cookReleaseWakeLock();
      go("/recipe/" + (pr.recipeId || state.id || ""));
    }
    render();
    return;
  }
  if (action === "kcal-fix-open") {
    const id = btn.getAttribute("data-id");
    const index = Number(btn.getAttribute("data-index"));
    const recipe = state.recipes.find((r) => r.id === id);
    if (!recipe) return;
    const servings = state.servings || recipe.servings || 4;
    const ing = kcalShownIngredients(recipe, servings)[index];
    if (!ing) return;
    const saved = state.kcalFixes[calories.fixKey(ing.name)];
    state.kcalFix = {
      recipeId: id, index, query: saved && saved.food ? "" : String(ing.name || ""),
      food: saved && saved.food ? saved.food : "",
      amount: "", amountUnit: "g", kcal: saved && saved.kcal != null ? String(saved.kcal) : "", error: "",
    };
    if (!saved || !saved.food) {
      // Start with the ingredient name if it finds something, otherwise its last word.
      const name = String(ing.name || "");
      state.kcalFix.query = calories.searchFoods(name, state.kcalTable, 1).length ? name : (name.split(/\s+/).slice(-1)[0] || "");
    }
    render();
    document.getElementById("kcal-fix")?.scrollIntoView({ block: "nearest" });
    return;
  }
  if (action === "kcal-fix-pick") {
    if (!state.kcalFix) return;
    kcalFixReadInputs();
    state.kcalFix.food = btn.getAttribute("data-food");
    render();
    return;
  }
  if (action === "kcal-fix-cancel") {
    state.kcalFix = null;
    render();
    return;
  }
  if (action === "kcal-fix-save" || action === "kcal-fix-clear") {
    const fx = state.kcalFix;
    if (!fx) return;
    const recipe = state.recipes.find((r) => r.id === fx.recipeId);
    if (!recipe) return;
    const servings = state.servings || recipe.servings || 4;
    const ing = kcalShownIngredients(recipe, servings)[fx.index];
    if (!ing) return;
    const key = calories.fixKey(ing.name);
    const next = { ...state.kcalFixes };
    if (action === "kcal-fix-clear") {
      delete next[key];
    } else {
      kcalFixReadInputs();
      const amount = fx.amount === "" ? null : Number(fx.amount);
      const kcal = fx.kcal === "" ? null : Number(fx.kcal);
      const entry = { qty: kcalFixQty(ing), unit: String(ing.unit || ""), name: String(ing.name || "") };
      if (kcal != null && Number.isFinite(kcal) && kcal >= 0) {
        entry.kcal = kcal;
      } else {
        if (fx.food) entry.food = fx.food;
        if (amount != null && Number.isFinite(amount) && amount > 0) {
          const food = fx.food ? state.kcalTable.byKey.get(fx.food) : (calories.matchFood(ing.name, state.kcalTable) || {}).food;
          const density = fx.amountUnit === "ml" ? (food && Number.isFinite(food.density) ? food.density : 1) : 1;
          entry.grams = Math.round(amount * density * 10) / 10;
        }
        if (!entry.food && entry.grams == null) {
          fx.error = "Choose a food, enter an amount, or enter kcal for this line.";
          render();
          return;
        }
      }
      next[key] = entry;
    }
    try {
      await storage.setMeta("kcal_fixes", next);
    } catch (err) {
      fx.error = "The fix could not be saved on this phone.";
      render();
      return;
    }
    state.kcalFixes = calories.cleanFixes(next);
    state.kcalFix = null;
    delete state.kcalResult[recipe.id];
    state.flash = action === "kcal-fix-clear" ? "Calorie fix removed." : "Calorie fix saved.";
    render();
    return;
  }
  if (action === "kcal-toggle") {
    const id = btn.getAttribute("data-id");
    state.kcalOpen[id] = !state.kcalOpen[id];
    render();
    return;
  }
  if (action === "kcal-close-result") {
    delete state.kcalResult[btn.getAttribute("data-id")];
    render();
    return;
  }
  if (action === "kcal-back-original") {
    delete state.kcalTrim[btn.getAttribute("data-id")];
    render();
    return;
  }
  if (action === "kcal-use-now") {
    const id = btn.getAttribute("data-id");
    const res = state.kcalResult[id];
    const recipe = state.recipes.find((r) => r.id === id);
    if (!res || !recipe || res.error) return;
    state.kcalTrim[id] = { factors: calories.trimFactors(res.original, res.ingredients), target: res.target };
    delete state.kcalResult[id];
    state.flash = `Showing lighter amounts (estimate, target ${res.target} kcal per person) for this session.`;
    render();
    return;
  }
  if (action === "kcal-save-light") {
    const id = btn.getAttribute("data-id");
    const res = state.kcalResult[id];
    const recipe = state.recipes.find((r) => r.id === id);
    if (!res || !recipe || res.error) return;
    const copy = calories.lightRecipeCopy(recipe, res.ingredients, res.servings, res.target);
    const saved = await storage.saveRecipe(copy);
    await refresh();
    state.flash = `Saved "${saved.title}". The original recipe is unchanged.`;
    state.servings = null;
    go("/recipe/" + saved.id);
    return;
  }
  if (action === "kcal-add-list") {
    const id = btn.getAttribute("data-id");
    const res = state.kcalResult[id];
    const recipe = state.recipes.find((r) => r.id === id);
    if (!res || !recipe || res.error) return;
    const info = storage.normaliseRecipeKind(recipe);
    const base = Number(recipe.servings) || Number(res.servings) || 1;
    const trimmedRecipe = { ...recipe, ingredients: res.ingredients };
    const chosen = listIngredientsFromRecipe(trimmedRecipe, {
      servings: res.servings,
      recipes: state.recipes,
    });
    // listIngredientsFromRecipe scales from recipe.servings to the servings asked for; the trimmed
    // lines are already at res.servings, so undo that scaling.
    const undo = base / (Number(res.servings) || base);
    const items = chosen.map((it) => (it.quantity == null ? it : { ...it, quantity: Math.round(Number(it.quantity) * undo * 1000) / 1000 }));
    const prepared = await forShoppingList(items);
    await storage.addItemsToList(prepared.items, `${recipe.title} (Light, ~${calories.roundKcal(res.target)} kcal)`);
    await refresh();
    state.flash = `Added ${prepared.items.length} lighter item${prepared.items.length === 1 ? "" : "s"} to the list.` + skippedNote(prepared.skipped);
    go("/list");
    return;
  }
  if (action === "servings") {
    const recipe = state.recipes.find((r) => r.id === currentRoute().id);
    const current = state.servings || recipe?.servings || 4;
    state.servings = Math.max(1, current + Number(btn.getAttribute("data-delta")));
    render();
    return;
  }
  if (action === "add-to-list") {
    const recipe = state.recipes.find((r) => r.id === currentRoute().id);
    if (!recipe) return;
    const servings = isWashing(recipe) ? (recipe.servings || 1) : (state.servings || recipe.servings || 4);
    const box = document.getElementById("ing-box");
    const includeIngredientIndexes = (recipe.ingredients || []).map((_, i) => i).filter((i) => {
      const cb = box?.querySelector(`input[data-ing="${i}"]`);
      return cb ? cb.checked : true;
    });
    const includeBaseIds = [...document.querySelectorAll("input[data-base]:checked")].map((el) => el.getAttribute("data-base"));
    const chosen = listIngredientsFromRecipe(!isWashing(recipe) && state.kcalTrim[recipe.id] ? { ...recipe, ingredients: kcalShownIngredients(recipe, recipe.servings || servings) } : recipe, {
      servings,
      includeIngredientIndexes,
      includeBaseIds,
      recipes: state.recipes,
    });
    const prepared = await forShoppingList(chosen);
    await storage.addItemsToList(prepared.items, recipe.title);
    await refresh();
    state.flash = `Added ${prepared.items.length} item${prepared.items.length === 1 ? "" : "s"} to the list.` + skippedNote(prepared.skipped);
    go("/list");
    return;
  }
  if (action === "delete-recipe") {
    if (!window.confirm("Delete this recipe?")) return;
    await storage.deleteRecipe(currentRoute().id);
    await refresh();
    state.flash = "Recipe deleted.";
    go("/recipes");
    return;
  }
  if (action === "sync-recipes") {
    await shareLibrarySync(btn);
    return;
  }
  if (action === "sync-share-copy") {
    try { await navigator.clipboard.writeText(state.syncShareFallback || ""); state.flash = "Sync message copied."; } catch { state.flash = "Could not copy. Press and hold the message to copy it."; }
    render();
    return;
  }
  if (action === "library-sync-merge") {
    await mergeLibrarySync();
    return;
  }
  if (action === "share-recipe") {
    await shareRecipeShort(btn);
    return;
  }
  if (action === "recipe-share-copy") {
    try {
      await navigator.clipboard.writeText(state.recipeShareFallback || "");
      state.flash = "Share message copied. Paste it into your chat.";
    } catch {
      state.flash = "Could not copy. Press and hold the message to copy it.";
    }
    render();
    return;
  }
  if (action === "toggle-select") {
    state.selectMode = true;
    state.selectedIds = new Set();
    render();
    return;
  }
  if (action === "cancel-select") {
    state.selectMode = false;
    state.selectedIds = new Set();
    render();
    return;
  }
  if (action === "toggle-recipe-select") {
    const id = btn.getAttribute("data-id");
    if (!state.selectedIds) state.selectedIds = new Set();
    if (state.selectedIds.has(id)) state.selectedIds.delete(id);
    else state.selectedIds.add(id);
    render();
    return;
  }
  if (action === "print-recipe") {
    const recipe = state.recipes.find((r) => r.id === currentRoute().id);
    if (!recipe) return;
    rememberExportNotes();
    openPrintView([recipe], { servings: state.servings || recipe.servings });
    return;
  }
  if (action === "export-recipe-docx") {
    const recipe = state.recipes.find((r) => r.id === currentRoute().id);
    if (!recipe) return;
    rememberExportNotes();
    await exportRecipesDocx([recipe], recipeFilename(recipe.title), recipe.title, { servings: state.servings || recipe.servings });
    return;
  }
  if (action === "export-selected-docx") {
    const ids = state.selectedIds || new Set();
    const picked = state.recipes.filter((r) => ids.has(r.id));
    if (!picked.length) {
      state.flash = "Select at least one recipe to export.";
      render();
      return;
    }
    rememberExportNotes();
    const name = picked.length === 1 ? recipeFilename(picked[0].title) : "recipes.docx";
    const title = picked.length === 1 ? picked[0].title : "Recipes";
    await exportRecipesDocx(picked, name, title);
    return;
  }
  if (action === "add-comment") {
    const recipe = state.recipes.find((r) => r.id === currentRoute().id);
    if (!recipe) return;
    const text = (document.getElementById("note-text")?.value || "").trim();
    if (!text) { state.flash = "Write a comment first."; render(); return; }
    const author = (document.getElementById("note-author")?.value || "").trim();
    const comments = storage.normaliseComments(recipe.comments);
    comments.push({ id: storage.newId(), text, author, createdAt: storage.nowIso(), updatedAt: null });
    await storage.saveRecipe({ ...recipe, comments });
    await refresh();
    state.flash = "Comment added.";
    render();
    return;
  }
  if (action === "edit-comment") {
    state.editingCommentId = btn.getAttribute("data-id");
    render();
    document.getElementById("edit-note-text")?.focus();
    return;
  }
  if (action === "cancel-edit-comment") {
    state.editingCommentId = null;
    render();
    return;
  }
  if (action === "save-comment") {
    const recipe = state.recipes.find((r) => r.id === currentRoute().id);
    if (!recipe) return;
    const id = btn.getAttribute("data-id");
    const text = (document.getElementById("edit-note-text")?.value || "").trim();
    if (!text) { state.flash = "Write a comment first."; render(); return; }
    const author = (document.getElementById("edit-note-author")?.value || "").trim();
    const comments = storage.normaliseComments(recipe.comments).map((c) => (
      c.id === id ? { ...c, text, author, updatedAt: storage.nowIso() } : c
    ));
    await storage.saveRecipe({ ...recipe, comments });
    state.editingCommentId = null;
    await refresh();
    state.flash = "Comment updated.";
    render();
    return;
  }
  if (action === "delete-comment") {
    const recipe = state.recipes.find((r) => r.id === currentRoute().id);
    if (!recipe) return;
    const id = btn.getAttribute("data-id");
    if (!window.confirm("Delete this comment?")) return;
    const comments = storage.normaliseComments(recipe.comments);
    const removed = comments.filter((c) => c.id === id);
    await storage.saveRecipe({ ...recipe, comments: comments.filter((c) => c.id !== id) });
    showUndoToast("Comment deleted.", removed, { kind: "comment", recipeId: recipe.id });
    await refresh();
    render();
    return;
  }
    if (action === "import-url" || action === "import-shared-url") {
    const pending = action === "import-shared-url" ? await storage.getPendingShare() : null;
    const raw = action === "import-shared-url"
      ? (pending?.url || pending?.text || "")
      : (document.getElementById("recipe-url")?.value || "");
    const url = extractRecipeUrl(raw);
    if (!url) { state.flash = "Paste a website address first."; render(); return; }
    await importFromUrl(url);
    return;
  }
  if (action === "scan-photo" || action === "scan-shared-image") {
    if (action === "scan-shared-image") {
      const pending = await storage.getPendingShare();
      if (pending?.imageBlob) await scanAndReview(pending.imageBlob);
      else state.flash = "No photo was attached.";
      if (!pending?.imageBlob) render();
      return;
    }
    document.getElementById("scan-file")?.click();
    return;
  }
  if (action === "import-paste" || action === "import-shared-text") {
    const text = action === "import-shared-text"
      ? (await storage.getPendingShare())?.text
      : document.getElementById("paste-text")?.value;
    await importFromText(text);
    return;
  }
  if (action === "clear-shared") {
    await storage.clearPendingShare();
    go("/add");
    return;
  }
  if (action === "add-ing") {
    collectDraft();
    state.draft.ingredients.push(blankIng());
    render();
    return;
  }
  if (action === "toggle-tag") {
    collectDraft();
    const tag = btn.getAttribute("data-tag");
    const tags = new Set(state.draft.tags || []);
    if (tags.has(tag)) tags.delete(tag); else tags.add(tag);
    state.draft.tags = Array.from(tags);
    render();
    return;
  }
  if (action === "add-tag") {
    collectDraft();
    const name = document.getElementById("ed-new-tag")?.value.trim();
    if (!name) return;
    await storage.ensureTag(name);
    state.draft.tags = Array.from(new Set([...(state.draft.tags || []), name]));
    render();
    return;
  }

  if (action === "toggle-batch-onthego") {
    syncBatchTitles();
    state.batchAsOnTheGo = Boolean(btn.checked);
    render();
    return;
  }
  if (action === "batch-keep" || action === "batch-skip" || action === "batch-keep-all" || action === "batch-skip-all") {
    syncBatchTitles();
    const drafts = state.batchDrafts || [];
    const keep = action === "batch-keep" || action === "batch-keep-all";
    const all = action.endsWith("-all");
    const i = Number(btn.getAttribute("data-i"));
    drafts.forEach((d, k) => {
      if (!all && k !== i) return;
      d.decision = keep ? "keep" : "skip";
      d.include = keep;
    });
    render();
    return;
  }
  if (action === "toggle-batch-include") {
    syncBatchTitles();
    const i = Number(btn.getAttribute("data-i"));
    const drafts = state.batchDrafts || [];
    if (drafts[i]) drafts[i].include = drafts[i].include === false;
    render();
    return;
  }
  if (action === "save-batch") {
    syncBatchTitles();
    const otgBox = document.getElementById("batch-onthego");
    const asOnTheGo = otgBox ? otgBox.checked : Boolean(state.batchAsOnTheGo);
    const drafts = (state.batchDrafts || []).filter((d) => d.include !== false && !isWashing(d));
    if (!drafts.length) {
      state.flash = state.batchFromBundle ? "Tap Keep on at least one recipe to save." : "Tick at least one recipe to save.";
      render();
      return;
    }
    const picksInfo = state.batchPicks;
    const key = (t) => String(t || "").trim().toLowerCase();
    const existingByTitle = new Map();
    for (const r of withoutWashing(state.recipes)) if (!existingByTitle.has(key(r.title))) existingByTitle.set(key(r.title), r);
    const pickedIds = [];
    let reused = 0;
    let added = 0;
    let replacedCount = 0;
    for (const draft of drafts) {
      let existing = picksInfo ? existingByTitle.get(key(draft.title)) : null;
      let id;
      if (!picksInfo && draft.replaceId && state.recipes.some((r) => r.id === draft.replaceId)) {
        // v20: Compare -> Replace mine with this, keeping the id.
        const replaced = await storage.replaceRecipeKeepingId(draft.replaceId, draft);
        id = replaced.id;
        replacedCount += 1;
      } else if (!picksInfo && state.batchFromBundle && !draft.keepBoth && existingByTitle.get(key(draft.title))) {
        // v20: an exact title match that was kept is linked, not duplicated.
        existing = existingByTitle.get(key(draft.title));
        id = existing.id;
        reused += 1;
      } else if (existing) {
        // v17: a recipe that is already saved is linked, not duplicated.
        id = existing.id;
        reused += 1;
      } else {
        const tags = new Set(draft.tags || []);
        if (asOnTheGo) storage.ON_THE_GO_TAGS.forEach((t) => tags.add(t));
        const savedRecipe = await storage.saveRecipe({
          ...draft,
          tags: Array.from(tags),
          // v27: a pasted batch keeps each recipe's type (e.g. Stocks when pasted from the Stocks Add screen).
          kind: asOnTheGo ? "onthego" : (draft.kind || "meal"),
          potSize: asOnTheGo ? (draft.potSize || storage.DEFAULT_POT_SIZE) : (draft.potSize || ""),
          pressureRelease: draft.pressureRelease || extractPressureRelease(draft.method || ""),
          kitNeeded: draft.kitNeeded || "",
        });
        id = savedRecipe && typeof savedRecipe === "object" ? savedRecipe.id : savedRecipe;
        added += 1;
        existingByTitle.set(key(draft.title), { id, title: draft.title });
      }
      if (picksInfo && draft.picked && id) pickedIds.push(id);
    }
    let picksNote = "";
    if (picksInfo) {
      const weekStart = /^\d{4}-\d{2}-\d{2}$/.test(picksInfo.weekStart) ? picksInfo.weekStart : swipe.mondayIsoLocal();
      const batchId = picksInfo.batchId || (await swipe.encodeBundleZ(drafts.map((d) => [d.title, Boolean(d.picked)])));
      const alreadyImported = ((await storage.listWeeklyPicks()) || []).some((p) => (p.batchIds || []).includes(batchId));
      if (!alreadyImported) {
        await storage.saveWeeklyPick({
          label: picksInfo.label || swipe.weekLabel(weekStart),
          weekStart,
          from: picksInfo.from || "",
          pickedBy: picksInfo.pickedBy || "",
          recipeIds: pickedIds,
          batchIds: [batchId],
          dismissed: false,
        });
      }
      const results = [];
      for (const d of drafts) {
        const r = existingByTitle.get(key(d.title));
        if (r) results.push({ recipeId: r.id, title: d.title, picked: Boolean(d.picked), weekStart, label: picksInfo.label || swipe.weekLabel(weekStart), from: picksInfo.from || "", pickedBy: picksInfo.pickedBy || "" });
      }
      const recorded = await storage.recordSwipeResults(batchId, results);
      if (alreadyImported || !recorded) picksNote += " These picks were already imported, so they were not counted twice.";
      if (alreadyImported && picksInfo.pickedBy) {
        const same = ((await storage.listWeeklyPicks()) || []).find((p) => (p.batchIds || []).includes(batchId));
        if (same && !same.pickedBy) await storage.saveWeeklyPick({ ...same, pickedBy: picksInfo.pickedBy });
      }
      picksNote = ` ${pickedIds.length} marked as this week's picks${reused ? ` (${reused} already saved, not duplicated)` : ""}.`;
    }
    const n = drafts.length;
    state.batchDrafts = null;
    state.batchFromBundle = false;
    state.batchPicks = null;
    await refresh();
    state.weeklyPicks = await storage.listWeeklyPicks();
    if (picksInfo) {
      state.flash = `Saved ${added} new recipe${added === 1 ? "" : "s"}.${picksNote}`;
      go("/plan");
      return;
    }
    state.flash = `Saved ${added} new recipe${added === 1 ? "" : "s"}${asOnTheGo ? " as On the Go" : ""}.${replacedCount ? ` ${replacedCount} replaced.` : ""}${reused ? ` ${reused} already saved, not duplicated.` : ""}`;
    go(asOnTheGo ? "/recipes?kind=onthego" : "/recipes?kind=meal");
    return;
  }
  if (action === "add-van-lunches") {
    const scope = btn.getAttribute("data-scope") || "all";
    const all = state.recipes.filter((r) => storage.normaliseRecipeKind(r).kind === "onthego");
    const picked = scope === "selected"
      ? all.filter((r) => state.selectedIds && state.selectedIds.has(r.id))
      : all;
    if (!picked.length) {
      state.flash = scope === "selected" ? "Select at least one On the Go lunch." : "No On the Go lunches to add.";
      render();
      return;
    }
    const items = picked.flatMap((recipe) => listIngredientsFromRecipe(recipe, {
      servings: recipe.servings || 1,
      recipes: state.recipes,
    }));
    const preparedVan = await forShoppingList(items);
    await storage.addItemsToList(preparedVan.items);
    state.selectMode = false;
    state.selectedIds = new Set();
    await refresh();
    state.flash = `Added ${picked.length} van lunch${picked.length === 1 ? "" : "es"} to the list.` + skippedNote(preparedVan.skipped);
    go("/list");
    return;
  }

  if (action === "save-recipe") {
    collectDraft();
    const draft = state.draft;
    if (!draft.title.trim()) { state.flash = "Please add a title."; render(); return; }
    // v27: a recipe opened from a share link that this phone already has isn't added twice.
    if (!draft.id && draft.source === "share") {
      await refresh();
      const existing = planReply.findExistingRecipe(draft, state.recipes, similar.findSimilar);
      if (existing) {
        state.draft = null;
        const dupMsg = `You already have ${existing.title}, so it wasn't added again.`;
        const dupTarget = "#/recipe/" + existing.id;
        if (location.hash === dupTarget) { state.flash = dupMsg; render(); return; }
        go(dupTarget.slice(1));
        // hashchange clears the flash, so show the message after the navigation.
        setTimeout(() => { state.flash = dupMsg; render(); }, 0);
        return;
      }
      const linked = componentIdsFromUses(draft.sharedUses);
      if (linked.length && storage.normaliseRecipeKind(draft).kind !== "base") draft.componentIds = Array.from(new Set([...(draft.componentIds || []), ...linked]));
    }
    draft.ingredients = (draft.ingredients || []).filter((i) => i.name && i.name.trim());
    const saved = await storage.saveRecipe(draft);
    state.draft = null;
    hfReset();
    await refresh();
    state.flash = "Recipe saved.";
    go("/recipe/" + saved.id);
    return;
  }
  if (action === "delete-pantry") {
    await storage.deletePantryItem(btn.getAttribute("data-id"));
    await refresh();
    render();
    return;
  }
  if (action === "update-refresh") {
    await refreshToUpdate();
    return;
  }
  if (action === "update-dismiss") {
    updateState.dismissed = true;
    render();
    return;
  }
  if (action === "plan-this-week") {
    planFollow.browsing = false;
    planFollow.openedWeek = mondayIso();
    go("/plan");
    return;
  }
  if (action === "plan-location-add") {
    const day = btn.getAttribute("data-day");
    const input = document.querySelector(`.plan-location-new[data-day="${CSS.escape(day)}"]`);
    const value = input ? input.value : (state.planLocAdd?.draft || "");
    if (!planWeek.cleanLocation(value)) { if (input) input.focus(); return; }
    await addLocationFromInput(value, day);
    state.planLocAdd = null;
    render();
    return;
  }
  if (action === "plan-location-cancel") {
    state.planLocAdd = null;
    render();
    return;
  }
  if (action === "plan-location-edit") {
    state.planLocEdit = !state.planLocEdit;
    state.planLocEditDraft = "";
    render();
    return;
  }
  if (action === "plan-location-edit-close") {
    state.planLocEdit = false;
    state.planLocEditDraft = "";
    render();
    return;
  }
  if (action === "plan-location-edit-add") {
    const input = document.querySelector('.plan-location-new[data-edit="1"]');
    const value = input ? input.value : (state.planLocEditDraft || "");
    if (planWeek.cleanLocation(value)) await addLocationFromInput(value);
    state.planLocEditDraft = "";
    render();
    focusLocationInput('.plan-location-new[data-edit="1"]');
    return;
  }
  if (action === "plan-location-remove") {
    await ensureSavedLocations();
    const list = planWeek.removeSavedLocation(savedLocations(), btn.getAttribute("data-loc") || "");
    await storage.saveSettings({ plan_saved_locations: list });
    await refresh();
    render();
    return;
  }
  if (action === "week") {
    planFollow.browsing = true;
    const current = currentRoute().params.get("week") || mondayIso();
    const next = addDays(current, Number(btn.getAttribute("data-delta")));
    go("/plan?week=" + mondayIso(new Date(next + "T00:00:00")));
    return;
  }
  if (action === "plan-slot-open") {
    const openWeek = currentRoute().params.get("week") || mondayIso();
    state.planSlotOpen = { ...(state.planSlotOpen || {}), [`${openWeek}:${btn.getAttribute("data-day")}:${slotOf(btn.getAttribute("data-slot"))}`]: true };
    render();
    return;
  }
  if (action === "plan-slot-remove") {
    const week = currentRoute().params.get("week") || mondayIso();
    const day = btn.getAttribute("data-day");
    const slot = slotOf(btn.getAttribute("data-slot"));
    if (slot === "dinner") return;
    const meal = (await storage.getWeekPlan(week)).find((m) => m.day === day);
    const slots = storage.rowSlots(meal);
    const n = slots[slot].length;
    const label = planWeek.SLOT_LABEL[slot].toLowerCase();
    if (n && !window.confirm(`Remove ${label} from ${day}? ${n === 1 ? "The meal in it" : `All ${n} meals in it`} will be removed.`)) return;
    if (n) {
      await storage.setDaySlots(week, day, { ...slots, [slot]: [] });
      await noteManualPlanEdit(week);
    }
    if (state.planSlotOpen) delete state.planSlotOpen[`${week}:${day}:${slot}`];
    if (state.planPick && state.planPick.day === day && slotOf(state.planPick.slot) === slot) state.planPick = null;
    state._meals = await storage.getWeekPlan(week);
    render();
    return;
  }
  if (action === "plan-typed-edit") {
    state.planPick = { day: btn.getAttribute("data-day"), slot: slotOf(btn.getAttribute("data-slot")), mode: "edit", index: Number(btn.getAttribute("data-index")) };
    render();
    return;
  }
  if (action === "plan-add-another") {
    state.planPick = { day: btn.getAttribute("data-day"), slot: slotOf(btn.getAttribute("data-slot")), mode: "add", index: -1 };
    render();
    return;
  }
  if (action === "plan-swap") {
    state.planPick = { day: btn.getAttribute("data-day"), slot: slotOf(btn.getAttribute("data-slot")), mode: "swap", index: Number(btn.getAttribute("data-index")) };
    render();
    return;
  }
  if (action === "plan-search-recipe") {
    const box = btn.closest("[data-plan-search]");
    const id = btn.getAttribute("data-id");
    if (id) await commitPlanSearch(box, { type: "recipe", id });
    return;
  }
  if (action === "plan-search-typed") {
    const box = btn.closest("[data-plan-search]");
    const input = box && box.querySelector(".plan-search-input");
    if (input) await commitPlanSearch(box, planSearch.resolvePlanEntry(planSearchPool(), input.value, { forceTyped: true }));
    return;
  }
  if (action === "plan-pick-cancel") {
    closeAllPlanSearches();
    state.planPick = null;
    render();
    return;
  }
  if (action === "plan-remove") {
    const week = currentRoute().params.get("week") || mondayIso();
    if (btn.hasAttribute("data-slot")) {
      const rmDay = btn.getAttribute("data-day");
      const rmSlot = slotOf(btn.getAttribute("data-slot"));
      await storage.removeSlotEntry(week, rmDay, rmSlot, Number(btn.getAttribute("data-index")));
      // v35: removing the last breakfast or lunch meal closes that slot again.
      if (rmSlot !== "dinner" && state.planSlotOpen) {
        const after = (await storage.getWeekPlan(week)).find((m) => m.day === rmDay);
        if (!storage.rowSlots(after)[rmSlot].length) delete state.planSlotOpen[`${week}:${rmDay}:${rmSlot}`];
      }
    }
    else await storage.removeMealFromDay(week, btn.getAttribute("data-day"), Number(btn.getAttribute("data-index")));
    state.planPick = null;
    await noteManualPlanEdit(week);
    state._meals = await storage.getWeekPlan(week);
    render();
    return;
  }
  if (action === "clear-meal") {
    const week = currentRoute().params.get("week") || mondayIso();
    await storage.clearMeal(week, btn.getAttribute("data-day"));
    await noteManualPlanEdit(week);
    state._meals = await storage.getWeekPlan(week);
    render();
    return;
  }
  if (action === "plan-to-list") {
    const week = currentRoute().params.get("week") || mondayIso();
    const meals = await storage.getWeekPlan(week);
    let added = 0;
    for (const meal of meals) {
      for (const recipe of dayRecipes(meal)) {
        const items = planner.scaleIngredientsForPortions(recipe, recipe._planPortions);
        const preparedPlan = await forShoppingList(items);
        await storage.addItemsToList(preparedPlan.items, recipe.title);
        added += preparedPlan.items.length;
      }
    }
    await refresh();
    state.flash = added ? "This week's ingredients are on the list." : "Add some recipes to the week first.";
    go("/list");
    return;
  }
  if (action === "aisle-up" || action === "aisle-down") {
    const i = Number(btn.getAttribute("data-i"));
    const result = moveAisle(state._aisles || DEFAULT_AISLES, i, action === "aisle-up" ? -1 : 1);
    if (!result.ok) return;
    await persistAisles(result.list);
    render();
    return;
  }
  if (action === "reset-aisles") {
    const ok = window.confirm("Reset aisle sections to the default list? Custom sections will be removed, and items in those sections will move to Other.");
    if (!ok) return;
    const current = state._aisles || DEFAULT_AISLES;
    const defaults = DEFAULT_AISLES.slice();
    for (const name of current) {
      if (!defaults.some((d) => d.toLowerCase() === String(name).toLowerCase())) {
        await storage.reassignAisle(name, OTHER_AISLE);
      }
    }
    await persistAisles(defaults);
    await refresh();
    render();
    return;
  }
  if (action === "add-aisle") {
    const input = document.getElementById("new-aisle");
    const result = addAisle(state._aisles || DEFAULT_AISLES, input?.value || "");
    if (!result.ok) {
      state.flash = result.reason === "duplicate" ? "That section is already on the list."
        : result.reason === "other" ? "Other is already on the list and cannot be added again."
        : "Type a name for the new section.";
      render();
      return;
    }
    await persistAisles(result.list);
    render();
    return;
  }
  if (action === "rename-aisle") {
    const from = btn.getAttribute("data-aisle") || "";
    if (isOtherAisle(from)) return;
    const to = window.prompt("Rename section", displayAisleName(from));
    if (to == null) return;
    const result = renameAisle(state._aisles || DEFAULT_AISLES, from, to);
    if (!result.ok) {
      state.flash = result.reason === "duplicate" ? "That name is already used."
        : result.reason === "other" ? "Other cannot be renamed."
        : "Enter a new name for the section.";
      render();
      return;
    }
    await storage.rememberHouseholdAisleRename(state.settings?.preferred_shop || "tesco", result.from, result.to);
    await storage.reassignAisle(result.from, result.to);
    await persistAisles(result.list);
    await refresh();
    render();
    return;
  }
  if (action === "remove-aisle") {
    const name = btn.getAttribute("data-aisle") || "";
    if (isOtherAisle(name)) return;
    const ok = window.confirm("Remove “" + displayAisleName(name) + "”? Items in this section will move to Other.");
    if (!ok) return;
    const result = removeAisle(state._aisles || DEFAULT_AISLES, name);
    if (!result.ok) return;
    await storage.reassignAisle(name, OTHER_AISLE);
    await persistAisles(result.list);
    await refresh();
    render();
    return;
  }
  if (action === "set-item-aisle") {
    return;
  }
  if (action === "export") {
    const data = await storage.exportAll({ includeMealPhotos: Boolean(document.getElementById("backup-include-photos")?.checked) });
    const blob = new Blob([JSON.stringify(data, null, 2)], { type: "application/json" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = "recipes-backup-" + new Date().toISOString().slice(0, 10) + ".json";
    a.click();
    return;
  }
  if (action === "import-backup") {
    document.getElementById("backup-file")?.click();
    return;
  }
}

function collectDraft() {
  const id = currentRoute().id;
  const existing = state.draft && (id === "new" || state.draft.id === id) ? state.draft : (state.recipes.find((r) => r.id === id) || { tags: [], ingredients: [] });
  const title = document.getElementById("ed-title")?.value ?? existing.title;
  const info = storage.normaliseRecipeKind(existing);
  const servings = Number(document.getElementById("ed-servings")?.value || existing.servings || (info.kind === "base" ? 1 : 4));
  const method = document.getElementById("ed-method")?.value ?? existing.method;
  const subtype = document.getElementById("ed-subtype")?.value || info.subtype;
  const stageId = document.getElementById("ed-stage")?.value ?? info.stageId;
  const ageLabel = info.kind === "baby"
    ? (info.ageLabel && (stageId === info.stageId) ? info.ageLabel : (storage.babyStageLabel(stageId) || info.ageLabel || ""))
    : info.ageLabel;
  const yieldText = document.getElementById("ed-yield")?.value ?? info.yieldText;
  const storageNote = document.getElementById("ed-storage")?.value ?? info.storageNote;
  const potSize = document.getElementById("ed-pot-size")?.value ?? info.potSize;
  const pressureRelease = document.getElementById("ed-pressure")?.value ?? info.pressureRelease;
  const kitNeeded = document.getElementById("ed-kit")?.value ?? info.kitNeeded;
  const cookTime = document.getElementById("ed-cooktime")?.value ?? info.cookTime;
  const componentBoxes = document.querySelectorAll("[data-component-id]");
  const componentIds = componentBoxes.length
    ? [...componentBoxes].filter((el) => el.checked).map((el) => el.getAttribute("data-component-id"))
    : info.componentIds;
  const ingredients = [];
  document.querySelectorAll(".ing-edit").forEach((row) => {
    const quantity = row.querySelector('[data-ing-field="quantity"]')?.value;
    const choice = row.querySelector('[data-ing-field="unit-choice"]')?.value;
    const custom = row.querySelector('[data-ing-field="unit-other"]')?.value;
    const unit = choiceToUnit(choice, custom);
    const name = row.querySelector('[data-ing-field="name"]')?.value;
    const note = row.querySelector('[data-ing-field="note"]')?.value || "";
    const aisleField = row.querySelector('[data-ing-field="aisle"]')?.value;
    const qty = String(quantity ?? "").trim();
    const previous = (existing.ingredients || [])[ingredients.length];
    ingredients.push({
      quantity: qty === "" ? null : (Number.isFinite(Number(qty)) ? Number(qty) : parseFloat(qty) || qty),
      unit: unit || "",
      name: name || "",
      note,
      aisle: aisleField || guessAisle(name || ""),
      ...(previous && previous.cols ? { cols: previous.cols } : {}),
    });
  });
  state.draft = {
    ...existing,
    id: id === "new" ? existing.id : (existing.id || id),
    title,
    servings,
    method,
    ...(info.kind === "washing" && document.getElementById("ed-description") ? { description: document.getElementById("ed-description").value } : {}),
    ingredients: ingredients.length ? ingredients : existing.ingredients,
    tags: existing.tags || [],
    source: existing.source || (id === "new" ? "typed" : existing.source),
    kind: info.kind,
    subtype,
    yieldText,
    storageNote,
    componentIds: info.kind === "base" ? [] : componentIds,
    stageId,
    ageLabel,
    checkedDate: existing.checkedDate || info.checkedDate || "",
    potSize: String(potSize || "").trim(),
    pressureRelease: String(pressureRelease || "").trim(),
    kitNeeded: String(kitNeeded || "").trim(),
    cookTime: String(cookTime || "").trim(),
  };
}

async function importFromUrl(url) {
  state.flash = "Looking up that page…";
  state.scanStatus = "";
  render();
  const result = await fetchRecipeFromUrl(url);
  if (!result.ok) {
    state.flash = result.message || "I could not open that page automatically. Paste the page text below instead, or scan a screenshot.";
    const hash = location.hash || "";
    if (!hash.includes("/import") && !hash.includes("/add")) go("/import");
    else render();
    return;
  }
  await openDraftFromParsed(result.recipe, "link");
}

async function scanAndReview(image) {
  state.scanStatus = "Loading the scanner…";
  state.flash = "";
  render();
  const progressEl = () => document.getElementById("scan-progress");
  try {
    const text = await ocrImage(image, (msg) => {
      state.scanStatus = msg;
      const el = progressEl();
      if (el) el.textContent = msg;
    });
    const parsed = parseOcrText(text);
    if (!parsed) {
      state.scanStatus = "";
      state.flash = "I could not find a recipe in that photo. Try a clearer picture, or type it in.";
      render();
      return;
    }
    state.scanStatus = "";
    await openDraftFromParsed(parsed, "scan");
    state.flash = "Check the details, then save. A line or two may need a tidy-up.";
    render();
  } catch (err) {
    state.scanStatus = "";
    state.flash = String(err.message || err);
    render();
  }
}

export function decodeBundle(bundle) {
  const b64 = swipe.tidyBundleParam(bundle).replace(/-/g, "+").replace(/_/g, "/").replace(/\s+/g, "+");
  const bare = b64.replace(/=+$/, "");
  const padded = bare + "=".repeat((4 - (bare.length % 4)) % 4);
  const binary = atob(padded);
  try {
    return decodeURIComponent(escape(binary));
  } catch {
    const bytes = Uint8Array.from(binary, (c) => c.charCodeAt(0));
    return new TextDecoder().decode(bytes);
  }
}

/** Decode a bundlez= value: base64url of raw-deflate compressed JSON. */
export async function decodeBundleZ(bundlez) {
  const b64 = swipe.tidyBundleParam(bundlez).replace(/-/g, "+").replace(/_/g, "/").replace(/\s+/g, "+");
  const padded = b64 + "=".repeat((4 - (b64.length % 4)) % 4);
  const bytes = Uint8Array.from(atob(padded), (c) => c.charCodeAt(0));
  const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream("deflate-raw"));
  return new Response(stream).text();
}

/** Recipes in a decoded bundle: an array, {recipes:[...]}, or null for a single recipe. */
export function bundleRecipeList(parsed) {
  if (Array.isArray(parsed)) return parsed;
  if (parsed && typeof parsed === "object" && Array.isArray(parsed.recipes)) return parsed.recipes;
  return null;
}

/** v21: bundle parameters read from the raw address, keeping "+", and tidied. */
function linkBundleParams() {
  const bundle = swipe.tidyBundleParam(swipe.rawLinkParam("bundle", location.hash, location.search));
  const bundlez = swipe.tidyBundleParam(swipe.rawLinkParam("bundlez", location.hash, location.search));
  return { bundle, bundlez };
}

function isChooseLink() {
  return swipe.rawLinkParam("c", location.hash, location.search) === "1";
}

const SWIPE_KEEP_KEY = "djk-swipe-link";

/** v21: remember the choose link for this tab, so an update reload or a rewritten # part can retry it. */
function rememberSwipeLink() {
  try {
    const { bundle, bundlez } = linkBundleParams();
    const sid = swipe.shortIdFromLocation(location.hash, location.search);
    if (bundle || bundlez || sid) sessionStorage.setItem(SWIPE_KEEP_KEY, JSON.stringify({ href: location.href, at: Date.now() }));
  } catch { /* storage blocked */ }
}

function keptSwipeLink() {
  try {
    const v = JSON.parse(sessionStorage.getItem(SWIPE_KEEP_KEY) || "null");
    if (v && v.href && Date.now() - v.at < 6 * 3600 * 1000) return v;
  } catch { /* ignore */ }
  return null;
}

/**
 * v21: older apps (v15 and earlier) don't know the swipe page. They read the bundlez as an import
 * and move to #/import/batch, losing the # part. v21 choose links also carry ?c=1&bundlez=… in the
 * query string, which those apps leave alone, so after the update v21 can open the swipe page.
 */
function recoverChooseLink() {
  const view = routeFromHash().view;
  if (view === "swipe" || view === "s") return false;
  if (isChooseLink()) {
    const { bundle, bundlez } = linkBundleParams();
    if (bundle || bundlez) {
      const q = bundlez ? "bundlez=" + encodeURIComponent(bundlez) : "bundle=" + encodeURIComponent(bundle);
      history.replaceState(null, "", location.pathname + location.search + "#/swipe?" + q);
      return true;
    }
  }
  return false;
}

/** v22: find an app link (bundle, bundlez or short link) inside shared or pasted text. */
function appLinkInText(text) {
  const t = String(text || "");
  // v22: a short link in the message is preferred, because it can't arrive cut off.
  const m = t.match(/#\/s\/[A-Za-z0-9_-]{6,8}/)
    || t.match(/#\/[^\s]*\b(?:bundlez|bundle)=[^\s]+/i)
    || t.match(/\?[^\s#]*\b(?:bundlez|bundle)=[^\s]+/i);
  if (!m) return "";
  const link = m[0].replace(/[)\].,;:!?'"\u2019\u201d>]+$/, "");
  return link.startsWith("#") ? link : "#" + link;
}

/** v22: the picks/return details of a decoded payload, or null if it isn't a picks link. */
function picksInfoFrom(parsed) {
  if (!parsed || Array.isArray(parsed) || typeof parsed !== "object") return null;
  const flagged = Array.isArray(parsed.recipes) && parsed.recipes.some((r) => r && typeof r === "object" && "picked" in r);
  // v16 sent picks back as {keep:true, recipes:[...]} with only the recipes marked Yes.
  const v16 = parsed.keep === true && parsed.picks !== true && parsed.suggestions !== true;
  if (parsed.picks !== true && !flagged && !v16) return null;
  return {
    label: String(parsed.picksLabel || ""),
    weekStart: String(parsed.weekStart || ""),
    from: String(parsed.from || ""),
    batchId: String(parsed.batchId || ""),
    pickedBy: String(parsed.pickedBy || "").trim().slice(0, 40),
    v16OnlyYes: v16,
  };
}

/**
 * v22: open a decoded bundle payload (picks, suggestions, keep-all or plain bundle).
 * Returns true when it navigated.
 */
/** Meal import batches leave out cleaning recipes, including title-only picks for saved cleaning recipes. */
function withoutWashingImports(list) {
  const known = withoutWashing(state.recipes);
  const washTitles = new Set(state.recipes.filter(isWashing).map((r) => titleKey(r.title)));
  return (list || []).filter((r) => {
    if (isWashing(r)) return false;
    if (!r || typeof r !== "object") return true;
    const k = titleKey(r.title || "");
    if ((!r.kind || r.kind === "meal" || r.kind === "") && washTitles.has(k) && !known.some((x) => titleKey(x.title) === k)) {
      // Only treat a bare title (as returned in picks) as the saved cleaning recipe.
      const bare = !(r.ingredients && r.ingredients.length) && !r.method;
      if (bare) return false;
    }
    return true;
  });
}

async function openBundlePayload(parsed, extra = {}) {
  if (parsed && typeof parsed === "object" && !Array.isArray(parsed) && parsed.planReply === true) {
    return openPlanReply(parsed);
  }
  if (parsed && typeof parsed === "object" && !Array.isArray(parsed) && parsed.planShare === true) {
    await openSharedPlan(parsed);
    return true;
  }
  if (librarySync.isLibrarySync(parsed)) {
    return openLibrarySync(parsed);
  }
  const list = bundleRecipeList(parsed);
  if (list) {
    const keepAll = !Array.isArray(parsed) && (parsed.keep === true || parsed.keepAll === true);
    const picks = picksInfoFrom(parsed);
    if (picks && picks.v16OnlyYes) for (const r of list) if (r && typeof r === "object" && !("picked" in r)) r.picked = true;
    // v20: a suggestions batch ({suggestions:true, batchId, label, recipes}) goes to Suggested for you.
    if (!picks && !Array.isArray(parsed) && parsed.suggestions === true) {
      const batchId = String(parsed.batchId || `link-${await swipe.encodeBundleZ(list.map((r) => r.title))}`).slice(0, 80);
      const foodList = withoutWashingImports(list);
      await storage.addSuggestionBatch({ batchId, label: String(parsed.label || "Suggestions from a link"), recipes: foodList });
      await loadSuggestionBatches();
      await storage.clearPendingShare();
      state.flash = `${foodList.length} suggestion${foodList.length === 1 ? "" : "s"} added to Suggested for you.`;
      state.suggestionsOpen = true;
      go("/choose");
      return true;
    }
    await openBundleBatch(list, { keepAll, picks, ...extra });
    return true;
  }
  if (parsed && typeof parsed === "object" && !Array.isArray(parsed) && parsed.title) {
    await openDraftFromParsed(parsed, "share");
    if (Array.isArray(parsed.uses) && state.draft) state.draft.sharedUses = parsed.uses;
    return true;
  }
  return false;
}

/** v22: recipes known on this phone (saved recipes, suggestions, Choose list) by title. */
async function knownRecipesByTitle() {
  const map = new Map();
  const add = (r) => { if (r && r.title && !map.has(titleKey(r.title))) map.set(titleKey(r.title), r); };
  try { (await storage.listRecipes()).forEach(add); } catch { /* ignore */ }
  try { for (const b of await storage.getSuggestionBatches()) (b.recipes || []).forEach(add); } catch { /* ignore */ }
  return map;
}

/**
 * v22: a link that was cut off. Use the recipes that arrived complete, and if the
 * plain-text picks list is known (shared or pasted message), fill in the rest by title.
 */
async function recoverCutOffLink(bundlez, bundle, messageText) {
  let partial = { parsed: null, recipesCut: 0 };
  if (bundlez) {
    const inf = await inflatePartial(bundlez);
    if (inf.text) partial = parsePartialBundle(inf.text);
  } else if (bundle) {
    try {
      const b64 = swipe.tidyBundleParam(bundle).replace(/-/g, "+").replace(/_/g, "/");
      const bin = atob(b64 + "=".repeat((4 - (b64.length % 4)) % 4));
      partial = parsePartialBundle(decodeURIComponent(escape(bin)));
    } catch { /* nothing readable */ }
  }
  const parsed = partial.parsed;
  const textPicks = parsePicksText(messageText || "");
  const list = parsed ? bundleRecipeList(parsed) : null;
  const picks = parsed ? picksInfoFrom(parsed) : null;
  if (textPicks && (picks || !parsed)) {
    const recipes = (list || []).filter((r) => r && typeof r === "object").map((r) => ({ ...r }));
    const have = new Set(recipes.map((r) => titleKey(r.title)));
    const known = await knownRecipesByTitle();
    const missing = [];
    for (const [titles, picked] of [[textPicks.yes, true], [textPicks.no, false]]) {
      for (const t of titles) {
        const k = titleKey(t);
        const inList = recipes.find((r) => titleKey(r.title) === k);
        if (inList) { inList.picked = picked; continue; }
        if (have.has(k)) continue;
        const src = known.get(k);
        if (src) recipes.push({ ...src, id: undefined, picked });
        else { recipes.push({ title: t, picked, ingredients: [], method: "" }); missing.push(t); }
        have.add(k);
      }
    }
    // Recipes in the link but not named in the text keep their flag.
    const base = picks || { label: "", weekStart: "", from: textPicks.from || "", batchId: "", pickedBy: "" };
    const info = { ...base, pickedBy: base.pickedBy || textPicks.pickedBy || "", fromText: true };
    delete info.v16OnlyYes;
    return { ok: recipes.length > 0, list: recipes, picks: info, complete: true, missing };
  }
  if (!parsed || !list || !list.length) return { ok: false };
  return { ok: true, parsed, list, picks, complete: false, recipesCut: partial.recipesCut };
}

async function openBundleFromUrl() {
  recoverChooseLink();
  rememberSwipeLink();
  const { bundle, bundlez } = linkBundleParams();
  const shortId = swipe.shortIdFromLocation(location.hash, location.search);
  if (routeFromHash().view === "s" || (shortId && routeFromHash().view === "swipe")) {
    if (routeFromHash().view === "s") document.body.classList.add("swipe-mode");
    await loadShortSwipe(shortId);
    return false;
  }
  if (routeFromHash().view === "swipe") {
    // v16: swipe links are read by the swipe screen and never open the import editor.
    await loadSwipeFromUrl(bundle, bundlez);
    return false;
  }
  if (!bundle && !bundlez) return false;
  const messageText = state.sharedLinkText || "";
  state.sharedLinkText = "";
  try {
    const json = bundlez ? await decodeBundleZ(bundlez) : decodeBundle(bundle);
    const parsed = JSON.parse(json);
    if (await openBundlePayload(parsed)) return true;
    state.flash = "That share link had no recipes.";
    return false;
  } catch {
    // v22: maybe the link was cut off. Recover what arrived, plus the picks list if known.
    try {
      const rec = await recoverCutOffLink(bundlez, bundle, messageText);
      if (rec.ok && rec.complete) {
        await openBundleBatch(rec.list, { keepAll: true, picks: rec.picks, cutOff: { complete: true, missing: rec.missing } });
        return true;
      }
      if (rec.ok) {
        if (await openBundlePayload(rec.parsed, { cutOff: { complete: false, recipesCut: rec.recipesCut } })) return true;
      }
    } catch { /* fall through to the message below */ }
    state.linkCutOff = { picks: true };
    state.flash = "";
    if (routeFromHash().view !== "add" && routeFromHash().view !== "import") go("/add");
    else render();
    return true;
  }
}

/**
 * v23: apply picks returned by Mariska. Every recipe in the batch is kept in Recipes (added if
 * missing, matched by the sent batch, then by title and ingredient similarity). Each Yes gets a
 * "Recently picked" tick. Weekly picks and swipe results are recorded as the review screen did.
 */
async function applyReturnedPicks(drafts, picksInfo, cutOff) {
  await refresh();
  const key = (t) => String(t || "").trim().toLowerCase().replace(/\s+/g, " ");
  const sentBatches = await storage.listSentBatches();
  const sentIds = new Set(sentBatches.flatMap((b) => (b.recipes || []).map((r) => r.id)));
  const byId = new Map(state.recipes.map((r) => [r.id, r]));
  const findMatch = (draft) => {
    const k = key(draft.title);
    // Prefer a recipe that was sent from Choose.
    const sentSame = state.recipes.find((r) => !isWashing(r) && sentIds.has(r.id) && key(r.title) === k);
    if (sentSame) return sentSame;
    const same = state.recipes.find((r) => !isWashing(r) && key(r.title) === k);
    if (same) return same;
    if (!(draft.ingredients || []).length) return null; // name only (cut-off link): title match only
    const dup = similar.findSimilar(draft, state.recipes);
    // Only treat a very close match as the same recipe, so a different dish is never ticked by mistake.
    if (dup.kind === "exact") return dup.match;
    if (dup.kind === "similar" && dup.ingredientScore >= 0.8 && dup.titleScore >= 0.5) return dup.match;
    return null;
  };
  const pickedIds = [];
  const touched = [];
  let added = 0;
  const by = String(picksInfo.pickedBy || "").trim().slice(0, 40);
  for (const draft of drafts) {
    if (draft.include === false || isWashing(draft)) continue;
    let match = findMatch(draft);
    let id;
    if (match) {
      id = match.id;
    } else {
      const tags = new Set(draft.tags || []);
      const saved = await storage.saveRecipe({
        ...draft,
        tags: Array.from(tags),
        kind: draft.kind || "meal",
        potSize: draft.potSize || "",
        pressureRelease: draft.pressureRelease || extractPressureRelease(draft.method || ""),
        kitNeeded: draft.kitNeeded || "",
      });
      id = saved && typeof saved === "object" ? saved.id : saved;
      added += 1;
      await refresh();
    }
    if (!id) continue;
    touched.push({ id, title: draft.title, picked: Boolean(draft.picked) });
    if (draft.picked) pickedIds.push(id);
  }
  // Ticks
  const now = new Date().toISOString();
  const recent = await storage.getRecentPicks();
  const batchKey = picksInfo.batchId || picksInfo.weekStart || "";
  for (const t of touched) {
    if (!t.picked) continue;
    const prev = recent[t.id];
    // Opening the same picks again must not bring back a tick already cleared by adding to Plan.
    if (prev && prev.planned && prev.batchId === batchKey) continue;
    recent[t.id] = { at: now, by, title: t.title || "", batchId: batchKey };
  }
  await storage.setRecentPicks(recent);
  // Weekly picks record (same rules as the old review screen)
  const weekStart = /^\d{4}-\d{2}-\d{2}$/.test(picksInfo.weekStart) ? picksInfo.weekStart : swipe.mondayIsoLocal();
  const batchId = picksInfo.batchId || (await swipe.encodeBundleZ(drafts.map((d) => [d.title, Boolean(d.picked)])));
  const alreadyImported = ((await storage.listWeeklyPicks()) || []).some((p) => (p.batchIds || []).includes(batchId));
  if (!alreadyImported) {
    await storage.saveWeeklyPick({
      label: picksInfo.label || swipe.weekLabel(weekStart),
      weekStart,
      from: picksInfo.from || "",
      pickedBy: by,
      recipeIds: pickedIds,
      batchIds: [batchId],
      dismissed: false,
    });
  } else if (by) {
    const same = ((await storage.listWeeklyPicks()) || []).find((p) => (p.batchIds || []).includes(batchId));
    if (same && !same.pickedBy) await storage.saveWeeklyPick({ ...same, pickedBy: by });
  }
  await storage.recordSwipeResults(batchId, touched.map((t) => ({ recipeId: t.id, title: t.title, picked: t.picked, weekStart, label: picksInfo.label || swipe.weekLabel(weekStart), from: picksInfo.from || "", pickedBy: by })));
  state.batchDrafts = null;
  state.batchFromBundle = false;
  state.batchPicks = null;
  state.batchCutOff = null;
  await refresh();
  const who = by || "your partner";
  let msg = `${pickedIds.length} recipe${pickedIds.length === 1 ? "" : "s"} picked by ${who}. They have a green tick in Recipes.`;
  if (added) msg += ` ${added} new recipe${added === 1 ? "" : "s"} added.`;
  if (cutOff && !cutOff.complete) msg += " The link was cut off on the way, so some recipes or picks may be missing. Share or paste the whole picks message into the app to get them all.";
  if (cutOff && cutOff.complete) msg += " The link was cut off, but the Yes and No lists in the message were read.";
  state.flash = msg;
  // v23: keep the message across the navigation to Recipes (hashchange clears flash).
  state.recentNotice = { text: msg, incomplete: Boolean(cutOff && !cutOff.complete) };
  const target = "/recipes?kind=meal&recent=1";
  if (location.hash === "#" + target) render();
  else go(target);
}

/** v23: clear a recipe's "Recently picked" tick once it is added to Plan. */
async function clearRecentPickForPlan(recipeId) {
  if (!recipeId) return;
  try {
    const all = await storage.getRecentPicks();
    if (all[recipeId] && !all[recipeId].planned) {
      all[recipeId] = { ...all[recipeId], planned: true };
      await storage.setRecentPicks(all);
    }
  } catch { /* ignore */ }
}

/** v13: a bundle with several recipes opens the batch review, all unticked (undecided). */
async function openBundleBatch(list, opts = {}) {
  const keepAll = Boolean(opts.keepAll);
  state.batchPicks = opts.picks || null;
  state.batchCutOff = opts.cutOff || null;
  state.linkCutOff = null;
  const present = list.filter((r) => r && typeof r === "object");
  const recipes = withoutWashingImports(present);
  if (!recipes.length) {
    state.flash = present.length ? "Washing Up recipes aren't included in meal imports. To save one, send it with Share recipe or Sync recipes." : "That share link had no recipes.";
    go("/import");
    return;
  }
  state.batchDrafts = recipes.map((parsed) => {
    const draft = draftFromParsed(parsed, "share");
    const already = state.recipes.some((r) => (r.title || "").trim().toLowerCase() === (draft.title || "").trim().toLowerCase());
    // v16: picks sent back from a swipe link arrive already marked Keep.
    const picked = Boolean(opts.picks) && parsed.picked === true;
    return keepAll
      ? { ...draft, include: true, decision: "keep", already, fromBundle: true, picked }
      : { ...draft, include: false, decision: "", already, fromBundle: true, picked };
  });
  state.batchFromBundle = true;
  state.batchAsOnTheGo = state.batchDrafts.every((d) => d.kind === "onthego");
  state.flash = recipes.length < present.length ? "Washing Up recipes were left out of this meal import." : "";
  await storage.clearPendingShare();
  // v23: picks sent back go straight into Recipes, with a tick on each Yes.
  if (opts.picks) {
    await applyReturnedPicks(state.batchDrafts, opts.picks, state.batchCutOff);
    return;
  }
  // v22: already on the review screen (e.g. after pasting the whole message): redraw it.
  if (location.hash === "#/import/batch") render();
  else go("/import/batch");
}

/** v20: duplicate / similar status for an imported bundle recipe, with Compare. */
function batchDupHtml(d, i) {
  const dup = similar.findSimilar(d, state.recipes);
  const choice = d.replaceId ? " · will replace yours" : d.keepBoth ? " · keeping both" : d.decision === "skip" ? " · skipped" : "";
  if (dup.kind === "exact") {
    return `<p class="dup-status is-exact">Already in your recipes${escapeHtml(choice)}</p>
      <a class="btn btn-small" href="#/choose/compare/import/${i}">Compare</a>`;
  }
  if (dup.kind === "similar") {
    return `<p class="dup-status is-similar">Similar to ${escapeHtml(dup.match.title)}${escapeHtml(choice)}</p>
      <a class="btn btn-small" href="#/choose/compare/import/${i}">Compare</a>`;
  }
  return "";
}

function draftFromParsed(parsed, source) {
  const ingredients = (parsed.ingredients || []).map((ing) => {
    if (ing.name && ("quantity" in ing || ing.originalText)) {
      return ing.quantity != null || ing.unit ? ing : parseIngredientLine(ing.originalText || ing.name);
    }
    return parseIngredientLine(ing.originalText || ing.name || ing);
  });
  return {
    title: parsed.title,
    servings: parsed.servings || 4,
    method: tempsToCelsius(parsed.method || ""),
    ingredients,
    tags: parsed.tags || [],
    comments: storage.normaliseComments(parsed.comments),
    source,
    sourceUrl: parsed.sourceUrl || parsed.source_url || "",
    description: parsed.description || "",
    ...storage.normaliseRecipeKind(parsed),
    kitNeeded: parsed.kitNeeded || parsed.kit_needed || parsed.kit || "",
    pressureRelease: parsed.pressureRelease || parsed.pressure_release || extractPressureRelease(parsed.method || ""),
  };
}

function looksLikeVanLunchBatch(text, drafts) {
  if (/van lunch/i.test(String(text || ""))) return true;
  return (drafts || []).some((d) => /pressure cook/i.test(d.method || "") && Number(d.servings) === 1);
}

async function importFromText(text) {
  const parsedBatch = parsePastedRecipes(text);
  const batch = parsedBatch.length > 1 ? parsedBatch.filter((r) => !isWashing(r)) : parsedBatch;
  if (parsedBatch.length > 1 && !batch.length) {
    state.flash = "Washing Up recipes aren't included in meal imports. Add one from the Washing Up section or use Share recipe.";
    render();
    return;
  }
  if (batch.length > 1 || parsedBatch.length > 1) {
    const ctx = currentAddSection();
    state.batchDrafts = batch.map((parsed) => {
      const draft = addSection.applySectionToImported(draftFromParsed(parsed, "typed"), ctx.section, ctx.stage, { source: "typed", onTheGoTags: storage.ON_THE_GO_TAGS, defaultPotSize: storage.DEFAULT_POT_SIZE, hfTag: HF_TAG });
      const already = state.recipes.some((r) => (r.title || "").trim().toLowerCase() === (draft.title || "").trim().toLowerCase());
      return { ...draft, include: !already };
    });
    state.batchAsOnTheGo = looksLikeVanLunchBatch(text, state.batchDrafts);
    state.batchFromBundle = false;
    state.flash = "";
    await storage.clearPendingShare();
    go("/import/batch");
    return;
  }
  const parsed = batch[0] || parsePastedText(text) || parseJsonLdFromHtml(text || "");
  if (!parsed) {
    state.flash = "I could not find a recipe in that text. Try pasting the ingredients and method, or the JSON-LD block.";
    render();
    return;
  }
  await openDraftFromParsed(parsed, parsed.sourceUrl ? "link" : "typed");
}

async function openDraftFromParsed(parsed, source) {
  const ctx = currentAddSection();
  state.draft = addSection.applySectionToImported(draftFromParsed(parsed, source), ctx.section, ctx.stage, { source, onTheGoTags: storage.ON_THE_GO_TAGS, defaultPotSize: storage.DEFAULT_POT_SIZE, hfTag: HF_TAG });
  await storage.clearPendingShare();
  go("/edit/new");
}

async function onChange(e) {
  const cid = e.target && e.target.id;
  if (cid === "setup-no-time-limit") {
    const d = planSetupDraft();
    d.maxMinutes = e.target.checked ? 0 : (Number(document.getElementById("setup-max-minutes")?.value) || 45);
    render();
    return;
  }
  if (cid === "setup-include-baby") {
    const d = planSetupDraft();
    d.includeBabyMeals = Boolean(e.target.checked);
    render();
    return;
  }
  if (e.target && state.freezePanel && e.target.closest && e.target.closest(".freeze-panel")) {
    const map = { portions: "portions", note: "note", category: "category", frozen: "date" };
    const key = map[e.target.name];
    if (key) state.freezePanel[key] = e.target.value;
    return;
  }
  if (e.target && e.target.matches && e.target.matches("input[data-cook-ing]")) {
    const i = Number(e.target.getAttribute("data-cook-ing"));
    cookEnsure(state.id);
    if (e.target.checked) cook.ings.add(i);
    else cook.ings.delete(i);
    e.target.closest(".cook-ing")?.classList.toggle("is-done", e.target.checked);
    return;
  }
  if (e.target && e.target.matches("input[data-regular-key]")) {
    if (!state.regularsPrompt) return;
    const key = e.target.getAttribute("data-regular-key");
    if (e.target.checked) state.regularsPrompt.selected.add(key);
    else state.regularsPrompt.selected.delete(key);
    const addBtn = document.querySelector('[data-action="regulars-add"]');
    if (addBtn) {
      const n = state.regularsPrompt.selected.size;
      addBtn.textContent = n ? `Add selected (${n})` : "Add selected";
      addBtn.disabled = n === 0;
    }
    const allBtn = document.getElementById("regulars-select-all");
    if (allBtn) allBtn.textContent = savedItems.selectAllLabel(state.regularsPrompt.selected, regularsSelectableKeys());
    return;
  }
  if (e.target && e.target.matches("input[data-saved-key]")) {
    const pick = savedPickState();
    const key = e.target.getAttribute("data-saved-key");
    if (e.target.checked) pick.selected.add(key);
    else pick.selected.delete(key);
    e.target.closest(".saved-row")?.classList.toggle("is-selected", e.target.checked);
    refreshSavedListDom();
    return;
  }
  if (e.target && e.target.matches("select.item-aisle")) {
    const ids = (e.target.getAttribute("data-ids") || "").split(",").filter(Boolean);
    const aisle = e.target.value;
    const list = await storage.getActiveList();
    for (const id of ids) {
      const item = list.items.find((i) => i.id === id);
      if (item) {
        const next = { ...item, aisle };
        delete next.manual; // v31: choosing an aisle moves an added item into that aisle section
        await storage.saveListItem(next);
      }
    }
    await refresh();
    render();
    return;
  }
  if (e.target && e.target.matches('[data-ing-field="name"]')) {
    const row = e.target.closest(".ing-edit");
    const aisleSel = row?.querySelector('[data-ing-field="aisle"]');
    if (aisleSel && aisleSel.getAttribute("data-manual") !== "1") {
      aisleSel.value = guessAisle(e.target.value || "");
    }
  }
  if (e.target && e.target.matches('[data-ing-field="aisle"]')) {
    e.target.setAttribute("data-manual", "1");
  }
  if (e.target && e.target.matches && e.target.matches('[data-ing-field="unit-choice"]')) {
    const row = e.target.closest(".ing-edit");
    const extra = row?.querySelector(".ing-extra");
    const other = row?.querySelector('[data-ing-field="unit-other"]');
    const isOther = e.target.value === "__other__";
    if (other) other.hidden = !isOther;
    if (extra) {
      const note = row.querySelector('[data-ing-field="note"]');
      extra.hidden = !isOther && !(note && note.value);
    }
    if (isOther) other?.focus();
    return;
  }
  if (e.target && (e.target.id === "hf-camera" || e.target.id === "hf-gallery")) {
    const files = [...(e.target.files || [])];
    e.target.value = "";
    hfAddPhotos(files);
    return;
  }
  if (e.target && e.target.id === "scan-file") {
    const file = e.target.files && e.target.files[0];
    e.target.value = "";
    if (file) await scanAndReview(file);
    return;
  }
  if (e.target && e.target.id === "export-notes") {
    state.includeNotesInExport = e.target.checked;
    return;
  }
  if (e.target && e.target.id === "choose-intro") {
    state.chooseIntro = e.target.value;
    return;
  }
  if (e.target && e.target.id === "choose-from") {
    state.chooseFromDraft = e.target.value;
    return;
  }
  if (e.target && e.target.matches && e.target.matches('[data-action="choose-pick-toggle"]')) {
    // v19: tick recipes to add to the Choose list.
    if (!state.choosePickIds) state.choosePickIds = new Set();
    const id = e.target.dataset.id;
    if (e.target.checked) state.choosePickIds.add(id);
    else state.choosePickIds.delete(id);
    render();
    return;
  }
  if (e.target && e.target.matches && e.target.matches('[data-action="toggle-recipe-select"]')) {
    const id = e.target.getAttribute("data-id");
    if (!state.selectedIds) state.selectedIds = new Set();
    if (e.target.checked) state.selectedIds.add(id);
    else state.selectedIds.delete(id);
    render();
    return;
  }
  if (e.target.id === "units") {
    await storage.saveSettings({ units: e.target.value });
    await refresh();
    render();
  }
  if (e.target.id === "shop") {
    await storage.saveSettings({ preferred_shop: e.target.value });
    state._aisles = null;
    await refresh();
    state._aisles = await aisleOrder();
    render();
    return;
  }
  if (e.target.id === "skip-water-ice") {
    await storage.saveSettings({ skip_water_ice: e.target.checked });
    await refresh();
    return;
  }
  if (e.target.id === "receipt-reminder") {
    await storage.saveSettings({ receipt_reminder: e.target.checked });
    await refresh();
  }
  if (e.target && /^meal-photo-(camera|gallery)$/.test(e.target.id || "") && e.target.files?.[0]) {
    const recipeId = e.target.getAttribute("data-recipe") || currentRoute().id;
    const file = e.target.files[0];
    e.target.value = "";
    await saveMealPhotoFile(recipeId, file);
    return;
  }
  if (e.target && /^cook-photo-(camera|gallery)$/.test(e.target.id || "") && e.target.files?.[0]) {
    const pr = state.cookPhotoPrompt;
    const recipeId = e.target.getAttribute("data-recipe") || (pr && pr.recipeId);
    const file = e.target.files[0];
    e.target.value = "";
    const leave = Boolean(state.cookPhotoPrompt && state.cookPhotoPrompt.exit);
    state.cookPhotoPrompt = null;
    if (leave) {
      cookReleaseWakeLock();
      go("/recipe/" + (recipeId || ""));
    }
    await saveMealPhotoFile(recipeId, file);
    return;
  }
  if (e.target.id === "backup-file" && e.target.files?.[0]) {
    const text = await e.target.files[0].text();
    await storage.importAll(JSON.parse(text));
    try { await storage.seedWashingRecipes(); } catch (err) { console.warn("Washing Up recipes were not added.", err); }
    await refresh();
    state.mealPhotos = {};
    state.mealThumbs = null;
    try { await ensureSavedLocations(); } catch (err) { console.warn("Saved locations were not updated.", err); }
    state.flash = "Backup imported.";
    render();
  }
  if (e.target.id === "plan-show-location") {
    await storage.saveSettings({ plan_show_location: e.target.checked });
    if (!e.target.checked) { state.planLocEdit = false; state.planLocAdd = null; }
    await refresh();
    render();
    return;
  }
  if (e.target.classList && e.target.classList.contains("plan-location-select")) {
    const day = e.target.getAttribute("data-day");
    if (e.target.value === planWeek.ADD_LOCATION_VALUE) {
      state.planLocAdd = { day, draft: "" };
      render();
      focusLocationInput(`.plan-location-new[data-day="${CSS.escape(day)}"]`);
      return;
    }
    state.planLocAdd = null;
    await saveDayLocation(day, e.target.value);
    render();
    return;
  }
  if (e.target.id === "plan-share-shopping") {
    state.planShareShopping = e.target.checked;
    return;
  }
  if (e.target.getAttribute("data-action") === "reply-swap" && state.sharedPlan) {
    const day = e.target.getAttribute("data-day");
    const sp = state.sharedPlan;
    const prev = sp.edits[day] || {};
    if (e.target.value) sp.edits[day] = { ...prev, action: "swap", recipeId: e.target.value };
    else sp.edits[day] = { ...prev, action: "", recipeId: "" };
    render();
    return;
  }
  if (e.target.id === "plan-meal-slots") {
    await storage.saveSettings({ plan_meal_slots: e.target.checked });
    state.planPick = null;
    await refresh();
    render();
    return;
  }
  if (e.target.getAttribute("data-action") === "plan-slot-pick") {
    const week = currentRoute().params.get("week") || mondayIso();
    const day = e.target.getAttribute("data-day");
    const slot = slotOf(e.target.getAttribute("data-slot"));
    const recipeId = e.target.value;
    const pick = state.planPick;
    if (recipeId) {
      if (e.target.hasAttribute("data-index") && pick && pick.mode === "swap") await storage.setSlotEntry(week, day, slot, Number(e.target.getAttribute("data-index")), { id: recipeId });
      else await storage.addSlotEntry(week, day, slot, { id: recipeId });
      await noteManualPlanEdit(week);
      await clearRecentPickForPlan(recipeId);
      await refresh();
    }
    state.planPick = null;
    state._meals = await storage.getWeekPlan(week);
    render();
    return;
  }
  if (e.target.getAttribute("data-action") === "plan-pick") {
    const week = currentRoute().params.get("week") || mondayIso();
    const day = e.target.getAttribute("data-day");
    const recipeId = e.target.value;
    const pick = state.planPick;
    if (recipeId && pick && pick.day === day) {
      if (pick.mode === "swap") await storage.swapMealOnDay(week, day, pick.index, recipeId);
      else await storage.addMealToDay(week, day, recipeId);
      await noteManualPlanEdit(week);
      await clearRecentPickForPlan(recipeId);
      await refresh();
    }
    state.planPick = null;
    state._meals = await storage.getWeekPlan(week);
    render();
    return;
  }
  if (e.target.getAttribute("data-action") === "set-meal") {
    const week = currentRoute().params.get("week") || mondayIso();
    const day = e.target.getAttribute("data-day");
    const recipeId = e.target.value;
    if (recipeId) await storage.setMeal(week, day, recipeId);
    else await storage.clearMeal(week, day);
    await noteManualPlanEdit(week);
    if (recipeId) { await clearRecentPickForPlan(recipeId); await refresh(); }
    state._meals = await storage.getWeekPlan(week);
    render();
  }
}

function onSubmit(e) {
  e.preventDefault();
  const form = e.target.closest("form");
  if (!form) return;
  if (form.hasAttribute("data-swipe-paste")) { void openPastedSwipeLink(); return; } // v21
  if (form.hasAttribute("data-cutoff-paste")) { void openPastedCutOffMessage(); return; } // v22
  const kind = form.getAttribute("data-form");
  if (kind === "setup-add-allergy") {
    e.preventDefault();
    const val = (form.elements.allergy?.value || "").trim();
    if (val) {
      const d = planSetupDraft();
      state.planSetupDraft = planner.normalisePlannerSettings({ ...d, allergies: [...d.allergies, val] });
      render();
    }
    return;
  }
  if (kind === "setup-add-dislike") {
    e.preventDefault();
    const val = (form.elements.dislike?.value || "").trim();
    if (val) {
      const d = planSetupDraft();
      state.planSetupDraft = planner.normalisePlannerSettings({ ...d, dislikes: [...d.dislikes, val] });
      render();
    }
    return;
  }
  if (kind === "kcal-target") {
    // v41: calorie target
    const recipe = state.recipes.find((r) => r.id === form.getAttribute("data-id"));
    if (recipe && state.kcalTable) {
      kcalRunTarget(recipe, form.elements.target ? form.elements.target.value : "");
      render();
      const box = document.getElementById("kcal-result") || document.querySelector(".kcal-warning");
      if (box) box.scrollIntoView({ block: "nearest" });
    }
    return;
  }
  if (kind === "plan-search") {
    const box = form.closest("[data-plan-search]");
    void commitPlanSearch(box, planSearch.resolvePlanEntry(planSearchPool(), form.meal.value)).catch((err) => { state.flash = String(err.message || err); render(); });
    return;
  }
  if (kind === "plan-typed" || kind === "plan-typed-edit") {
    const week = currentRoute().params.get("week") || mondayIso();
    const day = form.getAttribute("data-day");
    const slot = slotOf(form.getAttribute("data-slot"));
    const text = planWeek.cleanMealText(form.meal.value);
    const pick = state.planPick;
    void (async () => {
      if (text) {
        if (kind === "plan-typed-edit") await storage.setSlotEntry(week, day, slot, Number(form.getAttribute("data-index")), { text });
        else if (form.hasAttribute("data-index") && pick && pick.mode === "swap") await storage.setSlotEntry(week, day, slot, Number(form.getAttribute("data-index")), { text });
        else await storage.addSlotEntry(week, day, slot, { text });
        await noteManualPlanEdit(week);
      }
      state.planPick = null;
      state._meals = await storage.getWeekPlan(week);
      render();
    })();
    return;
  }
  if (kind === "freezer-add") {
    const name = form.name.value.trim();
    if (!name) return;
    void (async () => {
      const res = await storage.addFreezerItem({ name, count: form.count.value, note: form.note.value, category: form.category.value, frozen_date: form.frozen.value });
      state.freezer = res.state;
      if (res.item) state.flash = `${res.item.name} added to the freezer.`;
      render();
    })();
    return;
  }
  if (kind === "freeze-portions") {
    const id = form.getAttribute("data-id");
    const recipe = state.recipes.find((r) => r.id === id);
    if (!recipe) return;
    const portions = freezer.cleanCount(form.portions.value);
    void (async () => {
      const res = await storage.addFreezerItem({
        name: recipe.title,
        count: portions,
        note: form.note.value,
        category: form.category.value,
        frozen_date: form.frozen.value,
        recipe_id: recipe.id,
      });
      state.freezer = res.state;
      state.freezePanel = null;
      if (res.item) state.flash = `Added ${portions} portion${portions === 1 ? "" : "s"} of ${recipe.title} to the freezer.`;
      render();
      window.scrollTo(0, 0);
    })();
    return;
  }
  if (kind === "edit-list-item") {
    const ids = (form.getAttribute("data-ids") || "").split(",").filter(Boolean);
    const edit = state.editingListItem;
    const newName = form.name.value.trim();
    const qtyRaw = form.qty.value.trim();
    const unitVal = form.unit.value.trim();
    const aisleVal = form.aisle.value || "other";
    void (async () => {
      const list = await storage.getActiveList();
      const first = list.items.find((i) => ids.includes(i.id));
      if (!first) { state.editingListItem = null; render(); return; }
      const currentName = (edit && edit.currentName) || first.name;
      const renamedNow = Boolean(newName) && newName !== currentName;
      const parsedQty = qtyRaw === "" ? null : (Number.isFinite(Number(qtyRaw)) ? Number(qtyRaw) : first.quantity);
      const aisleChanged = String(first.aisle || "").toLowerCase() !== String(aisleVal).toLowerCase() || (Boolean(first.manual) && aisleVal !== (edit && edit.aisle));
      for (const id of ids) {
        const it = list.items.find((i) => i.id === id);
        if (it) {
          const next = {
            ...it,
            name: newName || it.name,
            quantity: parsedQty,
            unit: unitVal,
            aisle: aisleVal,
            ...(it.shop_v === 12 && renamedNow ? { renamed: true } : {}),
          };
          // v40: choosing an aisle moves an Added item into that aisle section.
          if (aisleChanged) delete next.manual;
          await storage.saveListItem(next);
        }
      }
      // v40: remember the chosen aisle for this item in the current shop.
      if (aisleChanged) {
        await storage.rememberAisle([currentName, newName, first.name, first.shop_key].filter(Boolean), aisleVal);
      }
      if (first.shop_v === 12 && renamedNow) {
        const key = first.shop_key || aliasKey(first.name);
        if (aliasKey(newName) === key) await storage.deleteShopAlias(key);
        else await storage.setShopAlias(key, sentenceCase(newName));
        state.flash = `Saved. Next time, "${currentName}" will be added as "${sentenceCase(newName)}".`;
      }
      state.editingListItem = null;
      await refresh();
      render();
    })();
    return;
  }
  if (kind === "quick-add") {
    const value = form.extra.value.trim();
    if (!value) return;
    const parsed = parseIngredientLine(value);
    storage.addItemsToList([parsed], "", { manual: true }).then(async () => {
      form.extra.value = "";
      await refresh();
      render();
    });
  }
  if (kind === "saved-save") {
    const value = form.item.value.trim();
    if (!value) return;
    storage.saveSavedItem(value).then(async (res) => {
      const pick = savedPickState();
      if (!res.item) pick.note = "That item isn't saved (water and ice are left off the list).";
      else if (!res.added) pick.note = `${res.item.name} is already in Saved items.`;
      else pick.note = `Saved ${res.item.name}.`;
      state.savedItems = res.saved;
      form.item.value = "";
      render();
    });
    return;
  }
  if (kind === "add-pantry") {
    const name = form.name.value.trim();
    if (!name) return;
    const parsed = parseIngredientLine(name);
    storage.savePantryItem({ name: parsed.name, quantity: parsed.quantity, unit: parsed.unit }).then(async () => {
      form.reset();
      await refresh();
      render();
    });
  }
}

/* v29: keep the typed draft so a re-render doesn't lose it; Enter adds, Escape cancels. */
function onLocationKeydown(e) {
  const t = e.target;
  if (!t || !t.classList || !t.classList.contains("plan-location-new")) return;
  if (e.key === "Enter") {
    e.preventDefault();
    const sel = t.hasAttribute("data-edit") ? '[data-action="plan-location-edit-add"]' : `[data-action="plan-location-add"][data-day="${CSS.escape(t.getAttribute("data-day"))}"]`;
    document.querySelector(sel)?.click();
  } else if (e.key === "Escape") {
    e.preventDefault();
    if (t.hasAttribute("data-edit")) document.querySelector('[data-action="plan-location-edit-close"]')?.click();
    else { state.planLocAdd = null; render(); }
  }
}

function onInput(e) {
  const tid = e.target && e.target.id;
  if (tid === "setup-max-minutes") {
    const d = planSetupDraft();
    d.maxMinutes = Number(e.target.value) || 45;
    const lbl = document.getElementById("setup-time-val");
    if (lbl) lbl.textContent = d.maxMinutes >= 120 ? `${Math.round(d.maxMinutes / 60 * 10) / 10} hr` : `${d.maxMinutes} min`;
    const cb = document.getElementById("setup-no-time-limit");
    if (cb) cb.checked = false;
    return;
  }
  if (tid === "setup-kcal-target") {
    const d = planSetupDraft();
    d.kcalTarget = Number(e.target.value) || 2000;
    const lbl = document.getElementById("setup-kcal-val");
    if (lbl) lbl.textContent = `${d.kcalTarget.toLocaleString("en-GB")} kcal`;
    return;
  }
  if (tid === "setup-protein-target") {
    const d = planSetupDraft();
    d.proteinTarget = Number(e.target.value) || 90;
    const lbl = document.getElementById("setup-protein-val");
    if (lbl) lbl.textContent = `${d.proteinTarget} g`;
    return;
  }
  if (e.target && e.target.id === "kcal-fix-search" && state.kcalFix && state.kcalTable) {
    // v43: filter the food picker in place so the search box keeps focus.
    state.kcalFix.query = e.target.value;
    const list = document.getElementById("kcal-fix-results");
    if (list) {
      const results = calories.searchFoods(state.kcalFix.query, state.kcalTable, 25);
      list.innerHTML = results.map((f) => `<li><button type="button" class="kcal-fix-option${state.kcalFix.food === f.key ? " is-chosen" : ""}" data-action="kcal-fix-pick" data-food="${escapeHtml(f.key)}">${escapeHtml(f.name)} <span class="muted">${escapeHtml(f.kcal)} kcal/100 g</span></button></li>`).join("") || `<li class="muted">No foods match.</li>`;
    }
    return;
  }
  if (e.target && e.target.id === "freezer-search") {
    // v36: filter in place so the search box keeps focus and the typed text.
    freezerFilter().query = e.target.value;
    const list = document.getElementById("freezer-list");
    if (list) list.innerHTML = freezerListHtml();
    return;
  }
  if (e.target && state.freezePanel && e.target.closest && e.target.closest(".freeze-panel")) {
    // v40: keep what's typed in the Freeze portions panel across re-renders.
    const map = { portions: "portions", note: "note", category: "category", frozen: "date" };
    const key = map[e.target.name];
    if (key) state.freezePanel[key] = e.target.value;
    return;
  }
  if (e.target && e.target.id === "saved-search") {
    // v33: filter in place so the search box keeps focus and the typed text.
    savedPickState().query = e.target.value;
    refreshSavedListDom();
    return;
  }
  if (e.target && e.target.classList && e.target.classList.contains("plan-location-new")) {
    if (e.target.hasAttribute("data-edit")) state.planLocEditDraft = e.target.value;
    else if (state.planLocAdd) state.planLocAdd.draft = e.target.value;
    return;
  }
  if (e.target && e.target.id === "swipe-picked-by") {
    if (state.swipe) state.swipe.pickedBy = e.target.value;
    try { localStorage.setItem("djk-swiper-name", e.target.value.trim()); } catch { /* storage blocked */ }
    return;
  }
  if (e.target && e.target.id === "choose-intro") { state.chooseIntro = e.target.value; return; }
  if (e.target && e.target.id === "choose-from") { state.chooseFromDraft = e.target.value; return; }
  if (e.target && e.target.id === "choose-pick-search") {
    state.choosePickQuery = e.target.value;
    render();
    const box = document.getElementById("choose-pick-search");
    if (box) {
      box.focus();
      try { box.setSelectionRange(box.value.length, box.value.length); } catch { /* ignore */ }
    }
    return;
  }
  if (e.target.id === "plan-reply-name") {
    try { localStorage.setItem("djk-swiper-name", e.target.value.trim()); } catch { /* storage blocked */ }
    return;
  }
  if (e.target.classList && e.target.classList.contains("reply-note") && state.sharedPlan) {
    const day = e.target.getAttribute("data-day");
    const sp = state.sharedPlan;
    sp.edits[day] = { ...(sp.edits[day] || {}), note: e.target.value };
    const box = e.target.closest(".plan-day");
    const changed = replyEditChanged(sp.edits[day]);
    if (box) {
      box.classList.toggle("is-changed", changed);
      const strong = box.querySelector("strong");
      const tag = strong && strong.querySelector(".changed-tag");
      if (changed && strong && !tag) strong.insertAdjacentHTML("beforeend", ' <span class="changed-tag">Changed</span>');
      if (!changed && tag) tag.remove();
      if (!changed && !box.querySelector(".was-line")) box.classList.toggle("is-planned", Boolean((sp.days.find((d) => d.day === day) || {}).title));
    }
    const send = document.querySelector('[data-action="plan-reply-send"]');
    if (send) {
      const count = Object.values(sp.edits).filter(replyEditChanged).length;
      send.disabled = !count;
      send.textContent = "Send changes" + (count ? ` (${count})` : "");
    }
    return;
  }

  if (e.target.id === "recipe-search") {
    clearTimeout(onInput._t);
    onInput._t = setTimeout(() => {
      const usp = new URLSearchParams(currentRoute().params);
      if (e.target.value) usp.set("q", e.target.value);
      else usp.delete("q");
      const q = usp.toString();
      history.replaceState(null, "", "#/recipes" + (q ? "?" + q : ""));
      render();
      const box = document.getElementById("recipe-search");
      if (box) { box.focus(); box.selectionStart = box.selectionEnd = box.value.length; }
    }, 200);
  }
  if (e.target.id === "weaning-guide-search") {
    // v15: typing on the Guide opens the Foods list with the same text and keeps typing there.
    const q = e.target.value;
    if (!q.trim()) return;
    guideSearchToFoods(q);
    return;
  }
  if (e.target.id === "weaning-food-search") {
    // v13: filter instantly and keep the query in the URL (replacing, so Back leaves the search).
    const usp = new URLSearchParams(currentRoute().params);
    if (e.target.value) usp.set("q", e.target.value);
    else usp.delete("q");
    const qs = usp.toString();
    history.replaceState(null, "", "#/weaning/foods" + (qs ? "?" + qs : ""));
    const results = document.getElementById("weaning-food-results");
    if (results && state.weaning) {
      results.innerHTML = foodResultsHtml(state.weaning, { q: e.target.value, stage: usp.get("stage") || "", group: usp.get("group") || "" });
    }
    return;
  }
  if (e.target.id === "weaning-recipe-search") {
    clearTimeout(onInput._t);
    onInput._t = setTimeout(() => {
      const usp = new URLSearchParams(currentRoute().params);
      if (e.target.value) usp.set("q", e.target.value);
      else usp.delete("q");
      const q = usp.toString();
      history.replaceState(null, "", "#/weaning/recipes" + (q ? "?" + q : ""));
      render();
      const box = document.getElementById("weaning-recipe-search");
      if (box) { box.focus(); box.selectionStart = box.selectionEnd = box.value.length; }
    }, 200);
  }
}


function currentIncludeNotes() {
  const box = document.getElementById("export-notes");
  if (box) state.includeNotesInExport = box.checked;
  return state.includeNotesInExport !== false;
}

function rememberExportNotes() {
  currentIncludeNotes();
}

function exportOptions(extra = {}) {
  return {
    system: unitsSystem(),
    includeNotes: currentIncludeNotes(),
    ...extra,
  };
}

function enrichForExport(recipe) {
  const info = storage.normaliseRecipeKind(recipe);
  return {
    ...recipe,
    ...info,
    kindLabel: storage.kindLabel(recipe),
    uses: storage.linkedBases(recipe, state.recipes).map((b) => ({ title: b.title, subtype: b.subtype, id: b.id })),
  };
}

function openPrintView(recipes, extra = {}) {
  const root = document.getElementById("print-root");
  if (!root) return;
  root.innerHTML = renderPrintHtml(recipes.map(enrichForExport), exportOptions(extra));
  root.hidden = false;
  const hide = () => { root.hidden = true; };
  window.addEventListener("afterprint", hide, { once: true });
  window.print();
}

async function exportRecipesDocx(recipes, filename, title, extra = {}) {
  try {
    const bytes = await buildDocx(recipes.map(enrichForExport), exportOptions(extra));
    const result = await offerDocxFile(bytes, filename, title);
    if (result === "downloaded") {
      state.flash = "Word file saved. You can also share it from your downloads.";
      render();
    }
  } catch (err) {
    state.flash = "I could not build that Word file. " + String(err.message || err);
    render();
  }
}

/* v14: keep the app up to date. The worker is fetched fresh, checked on load and
   whenever the app comes back to the foreground, and the page reloads once when a
   new worker takes over. None of this touches saved recipes or lists. */
export const APP_VERSION = Number(window.APP_VERSION) || 20;
let swRegistration = null;
let hadController = false;
let reloadedForUpdate = false;

/* ---- v28: "Update ready" banner ---- */
const updateState = { ready: false, dismissed: false, lastCheck: 0, waiting: null, reloading: false };

function updateBannerHtml() {
  if (!updateState.ready || updateState.dismissed) return "";
  return `<div class="update-banner" role="status">
      <span class="update-banner-text">Update ready — tap Refresh for the latest version</span>
      <button type="button" class="btn btn-small btn-primary" data-action="update-refresh">Refresh</button>
      <button type="button" class="update-banner-close" data-action="update-dismiss" aria-label="Dismiss update message">×</button>
    </div>`;
}

function markUpdateReady(worker = null) {
  if (worker) updateState.waiting = worker;
  if (updateState.ready) return;
  updateState.ready = true;
  render();
}

function watchInstallingWorker(reg) {
  const worker = reg.installing;
  if (!worker) return;
  worker.addEventListener("statechange", () => {
    if (worker.state === "installed" && navigator.serviceWorker.controller) markUpdateReady(reg.waiting || worker);
  });
}

async function checkLiveVersion() {
  if (navigator.onLine === false) return null;
  try {
    const res = await fetch(`./js/version.js?t=${Date.now()}`, { cache: "no-store" });
    if (!res.ok) return null;
    return planWeek.parseAppVersion(await res.text());
  } catch {
    return null;
  }
}

/** Look for a newer version: a waiting worker, or a newer js/version.js on the server. */
async function checkUpdateReady({ force = false } = {}) {
  const online = navigator.onLine !== false;
  if (!online) {
    if (updateState.ready) { updateState.ready = false; render(); }
    return;
  }
  if (!force && !planWeek.shouldCheckForUpdate(updateState.lastCheck)) return;
  updateState.lastCheck = Date.now();
  let reg = null;
  try {
    if ("serviceWorker" in navigator) {
      reg = swRegistration || await navigator.serviceWorker.getRegistration();
      if (reg) await reg.update().catch(() => {});
    }
  } catch { /* ignore */ }
  const waiting = reg && reg.waiting && navigator.serviceWorker.controller ? reg.waiting : null;
  const liveVersion = await checkLiveVersion();
  const current = Number(self.APP_VERSION) || 0;
  if (planWeek.updateAvailable({ online: navigator.onLine !== false, hasWaiting: Boolean(waiting), liveVersion, currentVersion: current })) markUpdateReady(waiting);
  else if (updateState.ready && !waiting && liveVersion !== null && liveVersion <= current) { updateState.ready = false; render(); }
}

async function refreshToUpdate() {
  updateState.reloading = true;
  try {
    const reg = swRegistration || (("serviceWorker" in navigator) ? await navigator.serviceWorker.getRegistration() : null);
    const waiting = (reg && reg.waiting) || updateState.waiting;
    if (waiting) {
      await new Promise((resolve) => {
        const done = () => resolve();
        navigator.serviceWorker.addEventListener("controllerchange", done, { once: true });
        try { waiting.postMessage({ type: "SKIP_WAITING" }); } catch { done(); }
        setTimeout(done, 4000);
      });
    }
  } catch { /* reload anyway */ }
  window.location.reload();
}

/* ---- v28: keep Plan on the current week ---- */
const planFollow = { openedWeek: "", browsing: false };

function resetPlanToCurrentWeekOnLoad() {
  const fixed = planWeek.planLoadHash(location.hash);
  if (fixed !== location.hash) history.replaceState(null, "", location.pathname + location.search + fixed);
  planFollow.openedWeek = mondayIso();
}

function checkPlanWeekRollover() {
  const nowWeek = mondayIso();
  const route = currentRoute();
  const onPlan = route.view === "plan" && route.id !== "shared";
  const viewingWeek = onPlan ? (route.params.get("week") || planFollow.openedWeek || nowWeek) : "";
  if (!planFollow.openedWeek) planFollow.openedWeek = nowWeek;
  if (planWeek.shouldAdvanceWeek({ openedWeek: planFollow.openedWeek, nowWeek, viewingWeek, onPlan })) {
    planFollow.openedWeek = nowWeek;
    planFollow.browsing = false;
    state._meals = null;
    if (route.params.get("week")) {
      history.replaceState(null, "", "#/plan");
    }
    render();
    return;
  }
  if (nowWeek !== planFollow.openedWeek && (!onPlan || viewingWeek !== planFollow.openedWeek)) {
    // Week rolled over while the user was elsewhere or browsing another week: remember the new current week.
    if (!onPlan) planFollow.openedWeek = nowWeek;
  }
}

function setupForegroundChecks() {
  const onFront = () => {
    if (document.visibilityState && document.visibilityState !== "visible") return;
    checkPlanWeekRollover();
    void checkUpdateReady();
  };
  document.addEventListener("visibilitychange", onFront);
  window.addEventListener("focus", onFront);
  window.addEventListener("pageshow", onFront);
  window.addEventListener("offline", () => { if (updateState.ready) { updateState.ready = false; render(); } });
}

function setupServiceWorker() {
  if (!("serviceWorker" in navigator)) return;
  const sw = navigator.serviceWorker;
  hadController = Boolean(sw.controller);
  sw.addEventListener("controllerchange", () => {
    // First install (no previous controller) does not need a reload.
    if (!hadController) { hadController = true; return; }
    if (reloadedForUpdate) return;
    reloadedForUpdate = true;
    // Loop guard: at most one automatic reload per 30 seconds.
    try {
      const last = Number(sessionStorage.getItem("djk-sw-reloaded-at") || 0);
      if (Date.now() - last < 30000) return;
      sessionStorage.setItem("djk-sw-reloaded-at", String(Date.now()));
    } catch { /* storage blocked: the in-memory flag still guards this page */ }
    window.location.reload();
  });
  window.addEventListener("load", async () => {
    try {
      swRegistration = await sw.register("./sw.js", { updateViaCache: "none" });
      // v28: a new version waits until the user taps Refresh, and the banner says so.
      if (swRegistration.waiting && sw.controller) markUpdateReady(swRegistration.waiting);
      swRegistration.addEventListener("updatefound", () => watchInstallingWorker(swRegistration));
      swRegistration.update().catch(() => {});
      updateState.lastCheck = Date.now();
      setTimeout(() => { void checkUpdateReady({ force: true }); }, 3000);
    } catch { /* offline or unsupported */ }
  });
}

async function checkForUpdates() {
  if (!("serviceWorker" in navigator)) {
    window.location.reload();
    return;
  }
  try {
    const reg = swRegistration || await navigator.serviceWorker.getRegistration();
    if (reg) {
      await reg.update();
      // Give a newly found worker a moment to install and activate.
      await new Promise((r) => setTimeout(r, 2500));
    }
  } catch { /* offline */ }
  window.location.reload();
}


/* ---- v16: swipe yes/no links ------------------------------------------ */

function canShareText() {
  return typeof navigator !== "undefined" && typeof navigator.share === "function";
}

const SWIPE_ERRORS = {
  none: "This link has no recipes.",
  short: "This link looks cut short, so the recipes couldn't be read. Please ask for it to be sent again. Copying the whole message and pasting it below can also work.",
  damaged: "This link could not be read. It may have been changed on the way, for example by an app adding characters. Please ask for it to be sent again, or paste the link below.",
  empty: "This link opened, but it has no recipes in it. Please ask for a new link.",
  notfound: "This short link has expired or doesn't exist. Short links last about 60 days. Please ask for a new link.",
  offline: "This short link needs an internet connection to open. Connect and tap Try again, or ask for the long link instead.",
  server: "This short link couldn't be opened just now. Tap Try again in a moment, or ask for the long link instead.",
};

function b64ToBytes(b64) {
  const std = String(b64).replace(/-/g, "+").replace(/_/g, "/");
  const bare = std.replace(/=+$/, "");
  const padded = bare + "=".repeat((4 - (bare.length % 4)) % 4);
  return Uint8Array.from(atob(padded), (c) => c.charCodeAt(0));
}

/** v21: decode, and if it fails, work out why so the error screen can say. */
async function decodeSwipePayload(bundle, bundlez) {
  let json;
  if (bundlez) {
    let bytes;
    try { bytes = b64ToBytes(bundlez); } catch { return { reason: "damaged" }; }
    try {
      const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream("deflate-raw"));
      json = await new Response(stream).text();
    } catch {
      // Valid start but broken end: typical of a link that was cut off.
      try {
        const ds = new DecompressionStream("deflate-raw");
        const reader = new Blob([bytes]).stream().pipeThrough(ds).getReader();
        let got = 0;
        try { for (;;) { const { done, value } = await reader.read(); if (done) break; got += value.length; } } catch { /* stop */ }
        return { reason: got > 0 || bytes.length > 0 ? "short" : "damaged" };
      } catch { return { reason: "damaged" }; }
    }
  } else {
    try { json = decodeBundle(bundle); } catch { return { reason: "damaged" }; }
  }
  let parsed;
  try { parsed = JSON.parse(json); } catch { return { reason: bundlez ? "short" : "damaged" }; }
  const payload = swipe.normaliseSwipePayload(parsed);
  if (!payload.recipes.length) return { reason: "empty" };
  return { payload };
}

function swipeErrorState(reason, key, extra = {}) {
  return { error: SWIPE_ERRORS[reason] || SWIPE_ERRORS.damaged, reason, key, ...extra };
}

async function loadSwipeFromUrl(bundle, bundlez) {
  const key = (bundlez ? "z:" + bundlez : "b:" + (bundle || ""));
  if (state.swipe && state.swipe.key === key && !state.swipe.retry) return;
  if (!bundle && !bundlez) {
    if (!state.swipe || state.swipe.key !== key) state.swipe = swipeErrorState("none", key);
    // v21: the # part may have been lost in an update; retry the link kept for this tab.
    const kept = keptSwipeLink();
    if (kept && kept.href !== location.href) {
      const u = new URL(kept.href);
      const kb = swipe.tidyBundleParam(swipe.rawLinkParam("bundlez", u.hash, u.search));
      const kbb = swipe.tidyBundleParam(swipe.rawLinkParam("bundle", u.hash, u.search));
      const ks = swipe.shortIdFromLocation(u.hash, u.search);
      if (kb || kbb) { await loadSwipeFromUrl(kb, kbb); state.swipe.key = key; return; }
      if (ks) { await loadShortSwipe(ks); return; }
    }
    return;
  }
  const res = await decodeSwipePayload(bundle, bundlez);
  if (res.payload) {
    state.swipe = swipe.newSwipeState(res.payload);
    try { state.swipe.pickedBy = localStorage.getItem("djk-swiper-name") || ""; } catch { state.swipe.pickedBy = ""; }
    state.swipe.key = key;
  } else {
    state.swipe = swipeErrorState(res.reason, key);
  }
  document.body.classList.add("swipe-mode");
}

/** v21: open a short link by fetching the stored code from the free helper. */
async function loadShortSwipe(id) {
  const key = "s:" + id;
  if (state.swipe && state.swipe.key === key && !state.swipe.retry && !state.swipe.loading) return;
  document.body.classList.add("swipe-mode");
  if (!id) { state.swipe = swipeErrorState("notfound", key); return; }
  const helper = String(importHelperUrl() || "").replace(/\/+$/, "");
  state.swipe = { loading: true, key };
  render();
  if (!helper) { state.swipe = swipeErrorState("server", key, { shortId: id }); return; }
  if (typeof navigator !== "undefined" && navigator.onLine === false) { state.swipe = swipeErrorState("offline", key, { shortId: id }); return; }
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 12000);
  try {
    const res = await fetch(`${helper}/s/${encodeURIComponent(id)}`, { signal: ctrl.signal, headers: { Accept: "application/json" } });
    if (res.status === 404) { state.swipe = swipeErrorState("notfound", key); return; }
    if (!res.ok) { state.swipe = swipeErrorState("server", key, { shortId: id }); return; }
    const data = await res.json();
    const z = swipe.tidyBundleParam(data && (data.z || data.payload));
    if (!z) { state.swipe = swipeErrorState("server", key, { shortId: id }); return; }
    // v22: a short link can also carry picks sent back, suggestions or another bundle.
    try {
      const parsedShort = JSON.parse(await decodeBundleZ(z));
      const isSwipe = parsedShort && !Array.isArray(parsedShort) && typeof parsedShort === "object"
        && parsedShort.keep !== true && parsedShort.picks !== true && parsedShort.suggestions !== true && parsedShort.keepAll !== true
        && !(Array.isArray(parsedShort.recipes) && parsedShort.recipes.some((r) => r && typeof r === "object" && "picked" in r));
      if (!isSwipe && (bundleRecipeList(parsedShort) || (parsedShort && parsedShort.title))) {
        state.swipe = null;
        document.body.classList.remove("swipe-mode");
        history.replaceState(null, "", location.pathname + "#/add?bundlez=" + encodeURIComponent(z));
        if (await openBundlePayload(parsedShort)) return;
      }
    } catch { /* not readable here: let the swipe screen explain */ }
    const out = await decodeSwipePayload("", z);
    if (out.payload) {
      state.swipe = swipe.newSwipeState(out.payload);
      try { state.swipe.pickedBy = localStorage.getItem("djk-swiper-name") || ""; } catch { state.swipe.pickedBy = ""; }
      state.swipe.key = key;
    } else {
      state.swipe = swipeErrorState(out.reason, key);
    }
  } catch {
    state.swipe = swipeErrorState(typeof navigator !== "undefined" && navigator.onLine === false ? "offline" : "server", key, { shortId: id });
  } finally {
    clearTimeout(timer);
  }
}

/** v22: fetch the code stored behind a short link, or "" if it can't be read. */
async function fetchShortLinkCode(id) {
  const helper = String(importHelperUrl() || "").replace(/\/+$/, "");
  if (!helper || !id) return "";
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 12000);
  try {
    const res = await fetch(`${helper}/s/${encodeURIComponent(id)}`, { signal: ctrl.signal, headers: { Accept: "application/json" } });
    if (!res.ok) return "";
    const data = await res.json();
    return swipe.tidyBundleParam(data && (data.z || data.payload));
  } catch { return ""; } finally { clearTimeout(timer); }
}

/** v22: read a pasted picks message: its link if complete, otherwise the Yes/No lists plus any readable part of the link. */
async function openPastedCutOffMessage() {
  const input = document.getElementById("cutoff-paste-input");
  const text = input ? input.value : "";
  if (!String(text).trim()) {
    if (state.linkCutOff) state.linkCutOff.note = "Paste the whole message first.";
    render();
    return;
  }
  const link = appLinkInText(text);
  let target = null;
  try { target = link ? new URL(link, location.href) : null; } catch { target = null; }
  const bz = target ? swipe.tidyBundleParam(swipe.rawLinkParam("bundlez", target.hash, target.search)) : "";
  const bb = target ? swipe.tidyBundleParam(swipe.rawLinkParam("bundle", target.hash, target.search)) : "";
  if (bz || bb) {
    try {
      const parsed = JSON.parse(bz ? await decodeBundleZ(bz) : decodeBundle(bb));
      state.batchCutOff = null;
      state.linkCutOff = null;
      if (await openBundlePayload(parsed)) return;
    } catch { /* cut off: use the lists */ }
  }
  const sid = target ? swipe.shortIdFromLocation(target.hash, target.search) : "";
  if (sid) {
    const z = await fetchShortLinkCode(sid);
    if (z) {
      try {
        const parsed = JSON.parse(await decodeBundleZ(z));
        state.batchCutOff = null;
        state.linkCutOff = null;
        if (await openBundlePayload(parsed)) return;
      } catch { /* fall through */ }
    }
  }
  const rec = await recoverCutOffLink(bz, bb, text);
  if (rec.ok && rec.complete) {
    state.linkCutOff = null;
    await openBundleBatch(rec.list, { keepAll: true, picks: rec.picks, cutOff: { complete: true, missing: rec.missing } });
    return;
  }
  if (!bz && !bb && !sid && rec.ok) {
    state.linkCutOff = null;
    await openBundleBatch(rec.list, { keepAll: true, picks: rec.picks });
    return;
  }
  const note = "No picks list was found in that text. Copy the whole message, including the \"Yes, please cook\" and \"No, not for me\" lists.";
  if (state.batchCutOff) state.flash = note;
  else state.linkCutOff = { picks: true, note };
  render();
}

async function openPastedSwipeLink() {
  const input = document.getElementById("swipe-paste-input");
  const text = input ? input.value : "";
  const link = swipe.extractLinkFromText(text);
  if (!link) {
    if (state.swipe) state.swipe.pasteNote = "Paste the link first.";
    render();
    return;
  }
  let target;
  try { target = new URL(link, location.href); } catch { target = null; }
  if (!target) {
    if (state.swipe) state.swipe.pasteNote = "That doesn't look like a recipe link.";
    render();
    return;
  }
  const sid = swipe.shortIdFromLocation(target.hash, target.search);
  const bz = swipe.tidyBundleParam(swipe.rawLinkParam("bundlez", target.hash, target.search));
  const bb = swipe.tidyBundleParam(swipe.rawLinkParam("bundle", target.hash, target.search));
  state.swipe = null;
  if (sid) {
    history.replaceState(null, "", location.pathname + "#/s/" + sid);
  } else if (bz || bb) {
    history.replaceState(null, "", location.pathname + "#/swipe?" + (bz ? "bundlez=" + encodeURIComponent(bz) : "bundle=" + encodeURIComponent(bb)));
  } else {
    state.swipe = swipeErrorState("damaged", "paste");
    state.swipe.pasteNote = "No recipe link was found in that text.";
    render();
    return;
  }
  lastHash = location.hash;
  await openBundleFromUrl();
  if (state.swipe && state.swipe.error && !state.swipe.pasteNote) state.swipe.pasteNote = "That pasted link couldn't be read either.";
  render();
}

function swipeUnsent() {
  const sw = state.swipe;
  return Boolean(sw && sw.payload && sw.payload.recipes.length && sw.index >= sw.payload.recipes.length && !sw.sent);
}

function markSwipeSent() {
  if (state.swipe) state.swipe.sent = true;
  render();
}

/** v22: make a short link for the picks being sent back, or "" to use the long link. */
async function shortPicksLink(sw) {
  try {
    const { z } = await swipe.addPicksLink(sw);
    if (!z) return "";
    const id = await createShortLink(z);
    return id ? swipe.shortLinkFor(swipe.APP_BASE_URL, id) : "";
  } catch { return ""; }
}

async function picksMessageToSend(sw) {
  const shortUrl = await shortPicksLink(sw);
  return swipe.buildPicksMessageWith(sw, shortUrl);
}

async function sendSwipePicks() {
  const sw = state.swipe;
  if (!sw || !sw.payload) return;
  const text = await picksMessageToSend(sw);
  if (canShareText()) {
    try {
      await navigator.share({ text });
      markSwipeSent();
    } catch (err) {
      if (err && err.name === "AbortError") return; // closed the share sheet without sending
      markSwipeSent();
    }
    return;
  }
  // No share sheet: WhatsApp and Copy are shown under the button.
  const bar = document.querySelector(".swipe-fallback");
  if (bar) { bar.classList.add("is-highlight"); bar.scrollIntoView({ block: "nearest" }); }
}

async function saveSwipeRecipes() {
  const sw = state.swipe;
  if (!sw || !sw.payload || sw.saved) return;
  // v19: skip recipes already saved on this phone (same title), e.g. the ten seeded into Choose.
  const savedTitles = new Set((await storage.listRecipes()).map((x) => String(x.title || "").trim().toLowerCase().replace(/\s+/g, " ")));
  for (const r of sw.payload.recipes) {
    const k = String(r.title || "").trim().toLowerCase().replace(/\s+/g, " ");
    if (savedTitles.has(k)) continue;
    savedTitles.add(k);
    await storage.saveRecipe({
      title: r.title,
      servings: r.servings || 4,
      method: r.method || "",
      ingredients: (r.ingredients || []).map((ing) => (typeof ing === "string" ? parseIngredientLine(ing) : { ...ing })),
      tags: [],
      source: "swipe",
      kind: r.kind || "meal",
      kitNeeded: r.kit || "",
      description: r.healthyNote || "",
    });
  }
  sw.saved = true;
  await refresh();
  render();
}

function bindSwipeGestures() {
  const card = document.querySelector("[data-swipe-card]");
  if (!card) return;
  let startX = 0, startY = 0, dx = 0, dragging = false, decided = false, pointerId = null;
  const reset = () => {
    card.style.transition = "transform 0.2s ease";
    card.style.transform = "";
    card.classList.remove("is-yes", "is-no");
  };
  card.addEventListener("pointerdown", (e) => {
    if (e.target.closest("details, summary, a, button")) return;
    dragging = true; decided = false; dx = 0; pointerId = e.pointerId;
    startX = e.clientX; startY = e.clientY;
    card.style.transition = "none";
  });
  card.addEventListener("pointermove", (e) => {
    if (!dragging || e.pointerId !== pointerId) return;
    dx = e.clientX - startX;
    const dy = e.clientY - startY;
    if (!decided) {
      if (Math.abs(dx) < 8 && Math.abs(dy) < 8) return;
      if (Math.abs(dy) > Math.abs(dx)) { dragging = false; reset(); return; } // vertical scroll
      decided = true;
      try { card.setPointerCapture(pointerId); } catch { /* ignore */ }
    }
    card.style.transform = `translateX(${dx}px) rotate(${dx / 14}deg)`;
    card.classList.toggle("is-yes", dx > 30);
    card.classList.toggle("is-no", dx < -30);
    e.preventDefault();
  });
  const end = (e) => {
    if (!dragging) return;
    dragging = false;
    const threshold = Math.min(90, card.offsetWidth * 0.28);
    if (decided && Math.abs(dx) >= threshold) {
      const yes = dx > 0;
      card.style.transition = "transform 0.22s ease, opacity 0.22s ease";
      card.style.transform = `translateX(${yes ? "" : "-"}${Math.round(card.offsetWidth * 1.3)}px) rotate(${yes ? 18 : -18}deg)`;
      card.style.opacity = "0";
      setTimeout(() => chooseSwipe(yes ? "yes" : "no"), 180);
    } else {
      reset();
    }
  };
  card.addEventListener("pointerup", end);
  card.addEventListener("pointercancel", () => { dragging = false; reset(); });
}

function chooseSwipe(choice) {
  const sw = state.swipe;
  if (!sw || !sw.payload) return;
  swipe.recordChoice(sw, choice);
  render();
}

window.addEventListener("beforeunload", (e) => {
  if (!swipeUnsent()) return;
  e.preventDefault();
  e.returnValue = "";
});


/** v21: ask the free helper for a short link. Returns "" if it isn't available (not deployed yet, offline, slow). */
async function createShortLink(z) {
  const helper = String(importHelperUrl() || "").replace(/\/+$/, "");
  if (!helper || !z) return "";
  if (typeof navigator !== "undefined" && navigator.onLine === false) return "";
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 6000);
  try {
    const res = await fetch(helper + "/s", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ z }),
      signal: ctrl.signal,
    });
    if (!res.ok) return "";
    const data = await res.json().catch(() => null);
    const id = data && typeof data.id === "string" ? data.id : "";
    return /^[A-Za-z0-9_-]{6,8}$/.test(id) ? id : "";
  } catch {
    return "";
  } finally {
    clearTimeout(timer);
  }
}

async function sendChooseLink() {
  const recipes = chooseShortlistRecipes();
  if (!recipes.length) return;
  const fromInput = document.getElementById("choose-from");
  const introInput = document.getElementById("choose-intro");
  const from = (fromInput ? fromInput.value : "").trim() || "Danny";
  state.chooseFromDraft = undefined;
  const intro = (introInput ? introInput.value : "").trim();
  state.chooseIntro = intro;
  if (from !== (state.settings?.choose_from || "Danny")) {
    await storage.saveSettings({ choose_from: from });
    state.settings = await storage.getSettings();
  }
  const { url: longUrl, trimmed, z } = await swipe.buildChooseLink(recipes, { from, intro });
  // v21: prefer a short link; fall back to the long link if the helper can't make one.
  state.chooseNote = "Making the link…";
  const shortId = await createShortLink(z);
  const url = shortId ? swipe.shortLinkFor(swipe.APP_BASE_URL, shortId) : longUrl;
  const text = `${swipe.SWIPE_TITLE}: ${intro || swipe.SWIPE_TITLE}\n${url}`;
  state.chooseFallback = "";
  state.chooseNote = shortId
    ? `Short link, ${url.length.toLocaleString("en-GB")} characters.`
    : `${url.length.toLocaleString("en-GB")} characters${trimmed ? ". To keep the link short, the methods were left out; they stay saved here." : ""}.`;
  let shareCancelled = false;
  if (canShareText()) {
    try {
      await navigator.share({ title: swipe.SWIPE_TITLE, text });
      state.chooseNote = "Shared. " + state.chooseNote;
    } catch (err) {
      if (err && err.name === "AbortError") shareCancelled = true; // closed the share sheet without sending
      else state.chooseFallback = text;
    }
  } else {
    state.chooseFallback = text;
  }
  // v23: Choose works as an outbox. Once the link is made (and the share sheet wasn't cancelled),
  // the batch moves into Recipes and Choose is cleared for the next batch.
  if (!shareCancelled) await moveSentChooseBatch(recipes);
  render();
}

/**
 * v23: remember the sent batch (batchId + recipe ids), make sure each recipe is in Recipes
 * (reusing an existing one with the same title or a very similar one), then clear Choose.
 */
async function moveSentChooseBatch(recipes) {
  try {
    const bank = await storage.listRecipes();
    const byId = new Map(bank.map((r) => [r.id, r]));
    const sent = [];
    let added = 0;
    for (const r of recipes) {
      let id = byId.has(r.id) ? r.id : "";
      if (!id) {
        const dup = similar.findSimilar(r, bank);
        if (dup.kind !== "none" && dup.match) id = dup.match.id;
        else {
          const saved = await storage.saveRecipe({ ...r, kind: storage.normaliseRecipeKind(r).kind || "meal" });
          id = saved && saved.id ? saved.id : saved;
          added += 1;
        }
      }
      if (id) sent.push({ id, title: r.title || "" });
    }
    const batchId = swipe.newBatchId();
    await storage.addSentBatch({ batchId, sentAt: new Date().toISOString(), recipes: sent });
    const list = await storage.getChooseShortlist();
    await storage.saveChooseShortlist({ ...list, seeded: true, ids: [] });
    await refresh();
    state.chooseFallback = state.chooseFallback || "";
    state.lastSentBatch = { batchId, count: sent.length, added };
    state.chooseNote = `${state.chooseNote || ""} Sent. ${sent.length} recipe${sent.length === 1 ? "" : "s"} moved to Recipes, and Choose is clear for the next batch.`.trim();
  } catch (err) {
    state.chooseNote = `${state.chooseNote || ""} Choose was not cleared: ${String(err && err.message || err)}`.trim();
  }
}

setupServiceWorker();

function guideSearchToFoods(q) {
  const query = String(q || "").trim();
  state._focusFoodSearch = true;
  const target = "#/weaning/foods" + (query ? "?q=" + encodeURIComponent(query) : "");
  if (location.hash === target) { render(); focusFoodSearch(); }
  else location.hash = target;
}

function focusFoodSearch() {
  if (!state._focusFoodSearch) return;
  state._focusFoodSearch = false;
  const box = document.getElementById("weaning-food-search");
  if (box) {
    box.focus();
    try { box.selectionStart = box.selectionEnd = box.value.length; } catch { /* search inputs */ }
  }
}

document.addEventListener("focusin", (e) => {
  // v15: tapping the Guide search opens the Foods list with the keyboard ready.
  if (e.target && e.target.id === "weaning-guide-search") guideSearchToFoods(e.target.value);
});

document.addEventListener("submit", (e) => {
  if (e.target && e.target.matches && e.target.matches("form[data-guide-search]")) {
    e.preventDefault();
    const input = document.getElementById("weaning-guide-search");
    guideSearchToFoods(input ? input.value : "");
  }
});

boot();

window.__recipesTest = {
  parseJsonLdFromHtml,
  parsePastedText,
  parseOcrText,
  extractRecipeUrl,
  importFromText,
  importFromUrl,
  openDraftFromParsed,
  decodeBundle,
  fetchRecipeFromUrl,
  scanAndReview,
  storage,
  buildDocx,
  renderPrintHtml,
  tempsToCelsius,
  loadWeaning,
  persistAisles,
  refresh: async () => { await refresh(); render(); },
  setOcr: (fn) => { ocrFn = fn || ocrImageWords; },
  hfAddPhotos,
  runHelloFreshScan,
  parseHelloFreshCard,
  state,
};

// v19: remember whether the compact van lunches card and Choose message settings are open.
document.addEventListener("toggle", (e) => {
  const el = e.target;
  if (!el || !el.classList) return;
  if (el.classList.contains("van-week-compact")) state.vanWeekOpen = el.open;
  if (el.classList.contains("choose-message")) state.chooseMessageOpen = el.open;
  if (el.classList.contains("suggestions-section")) state.suggestionsOpen = el.open;
  if (el.classList.contains("freezer-history")) state.freezerHistoryOpen = el.open;
  if (el.classList.contains("trolley-section")) state.trolleyOpen = el.open;
}, true);

// v39: drag-and-drop reorder in Edit aisles
let draggedAisleIndex = -1;
document.addEventListener("dragstart", (e) => {
  const row = e.target && e.target.closest ? e.target.closest(".aisle-row[draggable='true']") : null;
  if (!row) return;
  draggedAisleIndex = Number(row.getAttribute("data-aisle-index"));
  row.classList.add("is-dragging");
  if (e.dataTransfer) { e.dataTransfer.effectAllowed = "move"; e.dataTransfer.setData("text/plain", String(draggedAisleIndex)); }
});
document.addEventListener("dragover", (e) => {
  const row = e.target && e.target.closest ? e.target.closest(".aisle-row[draggable='true']") : null;
  if (!row || draggedAisleIndex < 0) return;
  e.preventDefault();
  if (e.dataTransfer) e.dataTransfer.dropEffect = "move";
});
document.addEventListener("drop", async (e) => {
  const row = e.target && e.target.closest ? e.target.closest(".aisle-row[draggable='true']") : null;
  if (!row || draggedAisleIndex < 0) return;
  e.preventDefault();
  const from = draggedAisleIndex;
  const to = Number(row.getAttribute("data-aisle-index"));
  draggedAisleIndex = -1;
  if (Number.isNaN(from) || Number.isNaN(to) || from === to) return;
  const list = (state._aisles || DEFAULT_AISLES).slice();
  if (from < 0 || from >= list.length || to < 0 || to >= list.length) return;
  const [moved] = list.splice(from, 1);
  list.splice(to, 0, moved);
  await persistAisles(list);
  render();
});
document.addEventListener("dragend", () => {
  draggedAisleIndex = -1;
  document.querySelectorAll(".aisle-row.is-dragging").forEach((el) => el.classList.remove("is-dragging"));
});

/* ---- v40: drag list items between aisles (grip handle, pointer events) ---- */

const listDrag = { active: null };

function listDragTargetAt(x, y) {
  const ghost = listDrag.active?.ghost;
  if (ghost) ghost.style.visibility = "hidden";
  const el = document.elementFromPoint(x, y);
  if (ghost) ghost.style.visibility = "";
  const block = el && el.closest ? el.closest("[data-drop-aisle]") : null;
  return block || null;
}

function listDragHighlight(block) {
  document.querySelectorAll(".aisle-block.drop-over").forEach((b) => { if (b !== block) b.classList.remove("drop-over"); });
  if (block) block.classList.add("drop-over");
}

function listDragAutoScroll() {
  const d = listDrag.active;
  if (!d || !d.dragging) return;
  const h = window.innerHeight;
  const tabbar = document.querySelector(".tabbar");
  const bottomEdge = tabbar ? tabbar.getBoundingClientRect().top : h;
  const zone = 80;
  let dy = 0;
  if (d.y < zone) dy = -Math.ceil((zone - d.y) / 5);
  else if (d.y > bottomEdge - zone) dy = Math.ceil((d.y - (bottomEdge - zone)) / 5);
  if (dy) {
    window.scrollBy(0, dy);
    listDragHighlight(listDragTargetAt(d.x, d.y));
  }
  d.raf = requestAnimationFrame(listDragAutoScroll);
}

function listDragBegin(d) {
  d.dragging = true;
  document.body.classList.add("list-dragging");
  const rect = d.row.getBoundingClientRect();
  const ghost = d.row.cloneNode(true);
  ghost.classList.add("drag-ghost");
  ghost.style.width = rect.width + "px";
  ghost.style.left = rect.left + "px";
  ghost.setAttribute("aria-hidden", "true");
  document.body.appendChild(ghost);
  d.ghost = ghost;
  d.offsetY = Math.min(Math.max(d.startY - rect.top, 10), rect.height - 10);
  ghost.style.top = (d.y - d.offsetY) + "px";
  d.wrap.classList.add("is-drag-source");
  d.raf = requestAnimationFrame(listDragAutoScroll);
}

function listDragEnd(commit) {
  const d = listDrag.active;
  if (!d) return;
  listDrag.active = null;
  if (d.raf) cancelAnimationFrame(d.raf);
  const target = commit && d.dragging ? listDragTargetAt(d.x, d.y) : null;
  if (d.ghost) d.ghost.remove();
  d.wrap.classList.remove("is-drag-source");
  document.body.classList.remove("list-dragging");
  listDragHighlight(null);
  try { d.grip.releasePointerCapture(d.pointerId); } catch { /* ignore */ }
  if (!target) return;
  const aisle = target.getAttribute("data-drop-aisle");
  if (!aisle) return;
  const sameAisle = d.manual !== "1" && String(d.aisle || "").toLowerCase() === aisle.toLowerCase();
  if (sameAisle) return;
  void (async () => {
    await storage.moveListItemsToAisle(d.ids, aisle, [d.name]);
    await refresh();
    state.flash = `${d.name} moved to ${displayAisleName(aisle)}. Next time it will go there in ${currentShopLabel()}.`;
    render();
  })();
}

document.addEventListener("pointerdown", (e) => {
  const grip = e.target && e.target.closest ? e.target.closest(".item-grip") : null;
  if (!grip || (e.button != null && e.button !== 0)) return;
  const wrap = grip.closest(".item-wrap");
  const row = wrap && wrap.querySelector(".item");
  if (!row) return;
  e.preventDefault();
  listDrag.active = {
    grip,
    wrap,
    row,
    pointerId: e.pointerId,
    ids: (grip.getAttribute("data-ids") || "").split(",").filter(Boolean),
    aisle: grip.getAttribute("data-aisle") || "",
    manual: grip.getAttribute("data-manual") || "0",
    name: grip.getAttribute("data-name") || "Item",
    startX: e.clientX,
    startY: e.clientY,
    x: e.clientX,
    y: e.clientY,
    dragging: false,
  };
  try { grip.setPointerCapture(e.pointerId); } catch { /* ignore */ }
});

document.addEventListener("pointermove", (e) => {
  const d = listDrag.active;
  if (!d || e.pointerId !== d.pointerId) return;
  d.x = e.clientX;
  d.y = e.clientY;
  if (!d.dragging) {
    if (Math.hypot(d.x - d.startX, d.y - d.startY) < 6) return;
    listDragBegin(d);
  }
  e.preventDefault();
  if (d.ghost) d.ghost.style.top = (d.y - d.offsetY) + "px";
  listDragHighlight(listDragTargetAt(d.x, d.y));
}, { passive: false });

document.addEventListener("pointerup", (e) => {
  const d = listDrag.active;
  if (!d || e.pointerId !== d.pointerId) return;
  d.x = e.clientX;
  d.y = e.clientY;
  listDragEnd(true);
});

document.addEventListener("pointercancel", (e) => {
  const d = listDrag.active;
  if (!d || e.pointerId !== d.pointerId) return;
  listDragEnd(false);
});

document.addEventListener("keydown", (e) => {
  if (e.key === "Escape" && listDrag.active) listDragEnd(false);
});

/* ---- v40: Cook mode and Freeze portions --------------------------------- */

const cook = {
  recipeId: null,
  ings: new Set(),
  steps: new Set(),
  timers: [],
  wakeLock: null,
  wakeSupported: typeof navigator !== "undefined" && "wakeLock" in navigator,
  photoOffered: false,
  tickHandle: null,
  audio: null,
};
let cookSeq = 0;

function cookModeOpen(id) {
  const route = currentRoute();
  return route.view === "recipe" && route.extra === "cook" && (!id || route.id === id);
}

function cookEnsure(id) {
  if (cook.recipeId !== id) {
    cook.recipeId = id;
    cook.ings = new Set();
    cook.steps = new Set();
    cook.photoOffered = false;
  }
}

async function cookAcquireWakeLock() {
  if (!cook.wakeSupported) return;
  if (cook.wakeLock && !cook.wakeLock.released) return;
  try {
    cook.wakeLock = await navigator.wakeLock.request("screen");
    cook.wakeLock.addEventListener?.("release", () => { cook.wakeLock = null; });
  } catch {
    cook.wakeLock = null;
  }
}

function cookReleaseWakeLock() {
  try { cook.wakeLock?.release?.(); } catch { /* ignore */ }
  cook.wakeLock = null;
}

function cookBeep() {
  try {
    const Ctx = window.AudioContext || window.webkitAudioContext;
    if (!Ctx) return;
    if (!cook.audio) cook.audio = new Ctx();
    const ctx = cook.audio;
    if (ctx.state === "suspended") ctx.resume?.();
    [0, 0.35, 0.7].forEach((offset) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = "sine";
      osc.frequency.value = 880;
      const t = ctx.currentTime + offset;
      gain.gain.setValueAtTime(0.0001, t);
      gain.gain.exponentialRampToValueAtTime(0.4, t + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.28);
      osc.connect(gain).connect(ctx.destination);
      osc.start(t);
      osc.stop(t + 0.3);
    });
  } catch { /* sound is optional */ }
}

function cookTimerFinished() {
  try { navigator.vibrate?.([300, 150, 300, 150, 500]); } catch { /* ignore */ }
  cookBeep();
}

function cookSettle() {
  const res = cookTimers.settleTimers(cook.timers);
  cook.timers = res.timers;
  if (res.finished.length) cookTimerFinished();
  return res.finished.length > 0;
}

function cookTimerText(t, now = Date.now()) {
  return t.done ? "Done!" : cookTimers.formatCountdown(cookTimers.timerRemaining(t, now));
}

/** Update countdowns in place (no re-render), and finish timers whose end time has passed. */
function cookTickDom() {
  const finished = cookSettle();
  if (finished) { render(); return; }
  const now = Date.now();
  document.querySelectorAll("[data-timer-remaining]").forEach((el) => {
    const t = cook.timers.find((x) => x.id === el.getAttribute("data-timer-remaining"));
    if (t) el.textContent = cookTimerText(t, now);
  });
}

function cookStartTicker() {
  if (cook.tickHandle) return;
  cook.tickHandle = setInterval(cookTickDom, 500);
}

function cookStopTickerIfIdle() {
  if (cook.timers.length || cookModeOpen()) return;
  if (cook.tickHandle) { clearInterval(cook.tickHandle); cook.tickHandle = null; }
}

function cookTimerControlsHtml(t) {
  const id = escapeHtml(t.id);
  if (t.done) return `<button type="button" class="btn btn-small btn-primary" data-action="cook-timer-dismiss" data-id="${id}">Dismiss</button>`;
  return `<button type="button" class="btn btn-small" data-action="cook-timer-pause" data-id="${id}">${t.paused ? "Resume" : "Pause"}</button>
    <button type="button" class="btn btn-small" data-action="cook-timer-cancel" data-id="${id}" aria-label="Cancel ${escapeHtml(t.label)} timer">Cancel</button>`;
}

function cookTimerBarHtml(recipeId) {
  const timers = cook.timers.filter((t) => t.recipeId === recipeId);
  if (!timers.length) return "";
  return `<div class="cook-timer-bar" role="status" aria-live="polite">
    ${timers.map((t) => `<div class="cook-timer-chip${t.done ? " is-done" : ""}${t.paused ? " is-paused" : ""}">
      <span class="cook-timer-label">⏱ ${escapeHtml(t.label)} · step ${t.stepIndex + 1}</span>
      <strong class="cook-timer-time" data-timer-remaining="${escapeHtml(t.id)}">${cookTimerText(t)}</strong>
      ${cookTimerControlsHtml(t)}
    </div>`).join("")}
  </div>`;
}

function cookStepTimersHtml(recipeId, stepIndex, durations) {
  const running = cook.timers.filter((t) => t.recipeId === recipeId && t.stepIndex === stepIndex);
  const chips = running.map((t) => `<div class="cook-step-timer${t.done ? " is-done" : ""}">
      <span>⏱ ${escapeHtml(t.label)}</span>
      <strong data-timer-remaining="${escapeHtml(t.id)}">${cookTimerText(t)}</strong>
      ${cookTimerControlsHtml(t)}
    </div>`).join("");
  const buttons = durations.map((d, i) => {
    const already = running.some((t) => t.seconds === d.seconds);
    return already ? "" : `<button type="button" class="btn btn-small cook-timer-start" data-action="cook-timer-start" data-step="${stepIndex}" data-seconds="${d.seconds}" data-label="${escapeHtml(d.label)}">⏱ ${escapeHtml(d.label)}</button>`;
  }).join("");
  return chips || buttons ? `<div class="cook-step-timers">${chips}${buttons}</div>` : "";
}

// v43: an ingredient with no amount shows just its name (not "0 Black pepper").
function cookAmountHtml(ing) {
  const blank = ing.quantity == null || (typeof ing.quantity === "string" && ing.quantity.trim() === "");
  const text = blank ? String(ing.unit || "").trim() : String(ing.display || "");
  return text ? `<strong>${escapeHtml(text)}</strong>` : "";
}

function cookModeView(id) {
  const recipe = state.recipes.find((r) => r.id === id);
  if (!recipe) return recipeNotFoundHtml();
  cookEnsure(id);
  const info = storage.normaliseRecipeKind(recipe);
  const servings = state.servings || recipe.servings || (info.kind === "base" ? 1 : 4);
  if (info.kind === "washing") {
    const simpleSteps = cookTimers.splitMethodSteps(String(recipe.method || ""));
    const items = (recipe.ingredients || []).map((ing) => `<li>${escapeHtml(washingQuantity(ing.quantity, ing.unit, formatQuantity(ing.quantity, ing.unit)))} ${escapeHtml(ing.name)}${ing.note ? `<span class="item-source"> ${escapeHtml(ing.note)}</span>` : ""}</li>`).join("");
    return `
    <div class="cook-mode washing-steps">
      <header class="cook-top">
        <div class="cook-top-text">
          <h1>${escapeHtml(recipe.title)}</h1>
          <div class="sub">${escapeHtml(washingYield(recipe))}</div>
        </div>
        <button type="button" class="btn cook-exit" data-action="cook-exit">Exit</button>
      </header>
      ${flashHtml()}
      <section>
        <h2 class="cook-heading">Ingredients</h2>
        <ul class="card washing-step-ings">${items || "<li>No ingredients.</li>"}</ul>
      </section>
      <section>
        <h2 class="cook-heading">Method</h2>
        ${simpleSteps.map((step, i) => {
          const done = cook.steps.has(i);
          return `<div class="cook-step${done ? " is-done" : ""}" data-step="${i}">
            <button type="button" class="cook-step-body" data-action="cook-step-toggle" data-step="${i}" aria-pressed="${done ? "true" : "false"}">
              <span class="cook-step-num">${done ? "✓" : i + 1}</span>
              <span class="cook-step-text">${escapeHtml(step)}</span>
            </button>
          </div>`;
        }).join("") || `<p class="muted">No method written for this recipe.</p>`}
      </section>
      <div class="cook-bottom-exit"><button type="button" class="btn btn-primary" data-action="cook-exit">Done</button></div>
    </div>`;
  }
  const cookTrim = state.kcalTrim[recipe.id];
  const scaled = kcalShownIngredients(recipe, servings).map(convertIng);
  const steps = cookTimers.splitMethodSteps(convertMethodText(recipe.method || "", unitsSystem()));
  const ingHtml = scaled.map((ing, i) => `
      <label class="cook-ing${cook.ings.has(i) ? " is-done" : ""}">
        <input type="checkbox" data-cook-ing="${i}" ${cook.ings.has(i) ? "checked" : ""}>
        <span>${cookAmountHtml(ing)} ${escapeHtml(ing.name)}${ing.note ? `<span class="item-source"> ${escapeHtml(ing.note)}</span>` : ""}</span>
      </label>`).join("") || `<p class="muted">No ingredients.</p>`;
  const stepsHtml = steps.map((step, i) => {
    const durations = cookTimers.findDurations(step);
    const done = cook.steps.has(i);
    return `<div class="cook-step${done ? " is-done" : ""}" data-step="${i}">
        <button type="button" class="cook-step-body" data-action="cook-step-toggle" data-step="${i}" aria-pressed="${done ? "true" : "false"}">
          <span class="cook-step-num">${done ? "✓" : i + 1}</span>
          <span class="cook-step-text">${escapeHtml(step)}</span>
        </button>
        ${cookStepTimersHtml(id, i, durations)}
      </div>`;
  }).join("") || `<p class="muted">No method written for this recipe.</p>`;
  const wakeNote = cook.wakeSupported ? "" : `<p class="hint cook-wake-note">Screen may still turn off on this phone.</p>`;
  return `
    <div class="cook-mode">
      <header class="cook-top">
        <div class="cook-top-text">
          <h1>${escapeHtml(recipe.title)}</h1>
          <div class="sub">Cook mode${info.kind === "base" ? "" : ` · Serves ${escapeHtml(servings)}`}</div>
        </div>
        <button type="button" class="btn cook-exit" data-action="cook-exit">Exit</button>
      </header>
      ${wakeNote}
      ${flashHtml()}
      ${cookTrim ? `<p class="kcal-trim-note cook-trim-note">Showing lighter amounts for a target of ${escapeHtml(cookTrim.target)} kcal per person (estimate). <button type="button" class="link-btn" data-action="kcal-back-original" data-id="${escapeHtml(recipe.id)}">Back to original</button></p>` : ""}
      <section>
        <h2 class="cook-heading">Ingredients</h2>
        <div class="card cook-ings">${ingHtml}</div>
      </section>
      <section>
        <h2 class="cook-heading">Method</h2>
        ${stepsHtml}
      </section>
      <section class="card cook-freeze">
        <h2 class="cook-heading">Freeze leftovers</h2>
        <p class="muted">Put leftover portions in the freezer and note them in Stock.</p>
        <button type="button" class="btn" data-action="freeze-portions-open" data-id="${escapeHtml(id)}">❄ Freeze leftovers</button>
        ${freezePanelHtml(id)}
      </section>
      <div class="cook-bottom-exit"><button type="button" class="btn btn-primary" data-action="cook-exit">Exit cook mode</button></div>
      ${cookTimerBarHtml(id)}
    </div>`;
}

function freezePanelHtml(recipeId) {
  if (isWashing(state.recipes.find((r) => r.id === recipeId))) return "";
  const fp = state.freezePanel;
  if (!fp || fp.recipeId !== recipeId) return "";
  const recipe = state.recipes.find((r) => r.id === recipeId);
  if (!recipe) return "";
  return `
    <form class="card freeze-panel" data-form="freeze-portions" data-id="${escapeHtml(recipeId)}">
      <h2>Freeze portions</h2>
      <p class="muted">${escapeHtml(recipe.title)}</p>
      <div class="freezer-form-row">
        <div class="freezer-form-count">
          <label for="freeze-portions">Portions</label>
          <input type="number" id="freeze-portions" name="portions" min="1" max="99" step="1" inputmode="numeric" value="${escapeHtml(fp.portions)}">
        </div>
        <div class="freezer-form-note">
          <label for="freeze-note">Note (optional)</label>
          <input type="text" id="freeze-note" name="note" maxlength="40" value="${escapeHtml(fp.note)}" autocomplete="off">
        </div>
      </div>
      <div class="freezer-form-row">
        <div>
          <label for="freeze-category">Category</label>
          <select id="freeze-category" name="category">
            ${freezer.CATEGORIES.map((c) => `<option value="${c.value}" ${c.value === fp.category ? "selected" : ""}>${escapeHtml(c.label)}</option>`).join("")}
          </select>
        </div>
        <div>
          <label for="freeze-date">Date frozen</label>
          <input type="date" id="freeze-date" name="frozen" value="${escapeHtml(fp.date)}">
        </div>
      </div>
      <div class="toolbar">
        <button type="submit" class="btn btn-primary">Add to freezer</button>
        <button type="button" class="btn" data-action="freeze-portions-cancel">Cancel</button>
      </div>
    </form>`;
}

document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "visible") {
    if (cookModeOpen()) void cookAcquireWakeLock();
    if (cook.timers.length) cookTickDom();
  }
});

// v42: swipe between meal photos in the full-screen viewer.
let mealSwipeStart = null;
document.addEventListener("touchstart", (e) => {
  if (!state.mealViewer || !e.target.closest || !e.target.closest("#meal-viewer-stage")) return;
  const t = e.changedTouches[0];
  mealSwipeStart = { x: t.clientX, y: t.clientY };
}, { passive: true });
document.addEventListener("touchend", (e) => {
  if (!mealSwipeStart || !state.mealViewer) { mealSwipeStart = null; return; }
  const t = e.changedTouches[0];
  const dx = t.clientX - mealSwipeStart.x;
  const dy = t.clientY - mealSwipeStart.y;
  mealSwipeStart = null;
  if (Math.abs(dx) < 40 || Math.abs(dx) < Math.abs(dy)) return;
  const photos = state.mealPhotos[state.mealViewer.recipeId] || [];
  const next = state.mealViewer.index + (dx < 0 ? 1 : -1);
  if (next < 0 || next >= photos.length) return;
  state.mealViewer.index = next;
  render();
}, { passive: true });
document.addEventListener("keydown", (e) => {
  if (e.key === "Escape" && state.mealViewer) {
    state.mealViewer = null;
    render();
  }
});
