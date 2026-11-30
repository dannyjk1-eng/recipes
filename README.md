# Recipes

A personal recipe catalogue and weekly shopping list. It runs as a simple website you can use on a laptop and install on an Android phone. The shopping list keeps working in the shop without a signal.

This is Version 9. It is plain HTML, CSS and JavaScript, with no framework and no build step. A muted “Built by DJK” line sits in the footer.

Planned public address, once the repository is on GitHub Pages: https://dannyjk1-eng.github.io/recipes/

Nothing in this folder should be pushed until you are ready. User data never belongs in the public repository.

## What works now

- Add, edit and delete recipes, with tags, a servings scaler, and a compact unit dropdown
- Import from a website address (via a public page-fetch helper, or the Supabase function once it is set up), pasted page text, or schema.org Recipe JSON-LD
- Scan a screenshot or photo on the phone (free, on-device text reading)
- Add ingredients to a shopping list, grouped by aisle, with merged amounts
- Tick off items, edit them, quick-add extras, remove a single item (with Undo), clear ticked items, or clear the whole list (your saved weekly template is kept)
- Switch between Metric and Imperial on the recipe and shopping list pages (display only; your saved amounts stay as they are). Oven temperatures always show in °C. In Metric, cups show as grams (or ml for liquids)
- Print / Save as PDF from a recipe, or export one or more recipes to a Word (.docx) file
- Notes and comments on each recipe, included in backups and, if you tick the box, in the PDF and Word file
- Stocks, sauces and spice mixes as a recipe subsection, which you can link from a meal
- Pantry (cupboard) list, under More, used to pre-untick ingredients you already have
- Weekly meal planner, and add that week to the list
- Share a single recipe (system share sheet, or a copied link)
- Custom aisle sections per shop (Tesco, Morrisons, Lidl): add, rename, reorder or remove sections (Other stays). Removing a section moves its items to Other
- Baby and weaning guide, from NHS guidance only (checked 30 November 2026), available offline
- Weaning recipes tab, with starter NHS Start for Life recipes you can add to the list, plus your own baby recipes
- Reminder to photograph a receipt after you clear ticked items
- Backup export and import
- Installable as a PWA, with a versioned service worker cache
- Android Web Share Target, so a link, photo or document scan can be shared into the app from a Pixel

## What is waiting on your accounts

These are written, but switched off or stubbed until you create the services:

- **Supabase sign-in and phone-to-laptop sync.** The SQL migration and the sync module are in this repo. Sync stays off until you fill in `config.js`.
- **A more reliable link importer.** The live app uses the free Cloudflare Worker at `https://recipe-import.djk-recipes.workers.dev` (`importHelperUrl` in `config.js`; source in `cloudflare/worker.js`). The app tries that first, then the Supabase function if it is set, then a public proxy, and finally asks you to paste the page text or scan a screenshot. If a page has no schema.org Recipe data, the helper and the app fall back to a heading- and list-aware HTML heuristic and open the result on the review screen.
- **In-app AI photo scanning.** Free on-device scanning is already in the app. The `scan-recipe` function remains a stub for Gemini 3.5 Flash-Lite, for later.
- **Live supermarket prices, receipt AI, and voice commands** belong to later versions, as in the design spec.

## Try it on your computer

If Python is available:

```bash
cd recipe-app
python3 -m http.server 4173
```

Then open http://localhost:4173/ in Chrome.

Run the tests (including a live fetch of a BBC Good Food recipe):

```bash
node tests.js
```

## Setup you will need to do

Do these in your own accounts. The app still works on one device without them.

### 1. Create the GitHub repository

1. Sign in to GitHub as `dannyjk1-eng`.
2. Create a new public repository named `recipes`. Do not add a README if you are uploading this folder as the first commit.
3. Upload or push these files to the repository root (not inside an extra `recipe-app` folder, unless you set Pages to that folder).
4. In the repository, open Settings → Pages. Set the source to GitHub Pages from the `main` branch, `/ (root)`.
5. After a minute, the app should be at https://dannyjk1-eng.github.io/recipes/
6. On your Pixel, open that address in Chrome, then the menu → **Add to Home screen** or **Install app**. After it is installed, Share from Chrome or Google Photos can offer Recipes as a target.

### 2. Create a Supabase project (for sign-in and sync)

1. Sign up or sign in at https://supabase.com/ and create a free project.
2. In SQL Editor, paste and run `supabase/migrations/001_init.sql`.
3. In Authentication, enable email sign-in. Create one login and share it with the family member who uses the list.
4. In Project Settings → API, copy the project URL and the anonymous (`anon`) public key.
5. Open `config.js` in the repo and set:

```js
window.APP_CONFIG = {
  supabaseUrl: "https://YOUR-PROJECT.supabase.co",
  supabaseAnonKey: "YOUR-ANON-KEY",
  syncEnabled: true,
  importFunctionUrl: "https://YOUR-PROJECT.supabase.co/functions/v1/import-recipe",
};
```

6. Deploy the import function, from a machine with the Supabase CLI:

```bash
supabase login
supabase link --project-ref YOUR-PROJECT-REF
supabase functions deploy import-recipe
```

The `scan-recipe` function can wait until in-app scanning is switched on.

Free Supabase projects can pause after a week of no use. If that happens, unpause the project in the dashboard. Keep an export from the More screen as a backup.

### 3. Add a Gemini key (only when you want in-app photo scans)

1. Open Google AI Studio and create an API key on a paid plan if you can, so recipe and receipt photos are not used to improve Google’s products.
2. In the Supabase project, set the secret `GEMINI_API_KEY` and deploy `scan-recipe` when Version 2 starts.
3. Never put the key in `config.js` or any other public file.

Until then, the quickest way to add a photo or a document scan is to share it into the installed app from your Pixel, or to send it to Recipe Bot in this chat.

## Project layout

- `index.html`, `styles.css`, `js/` — the app
- `sw.js`, `manifest.json`, `icons/` — install and offline cache
- `config.js` — Supabase settings (no secrets)
- `supabase/migrations/001_init.sql` — database and row-level security
- `cloudflare/worker.js` — Cloudflare Worker that fetches a recipe page for the app
- `supabase/functions/import-recipe` — fetch a recipe page (avoids CORS)
- `supabase/functions/scan-recipe` — Gemini stub for later
- `tests.js` — headless tests
- `screenshots/` — 360px-wide views of the main screens

## Design

The agreed design is the Recipe app design spec Page in this chat.
