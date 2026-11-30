// importHelperUrl is the free Cloudflare Worker that fetches recipe pages for the live app.
// Leave syncEnabled false until a Supabase project is set up.
window.APP_CONFIG = {
  supabaseUrl: "",
  supabaseAnonKey: "",
  syncEnabled: false,
  importHelperUrl: "https://recipe-import.djk-recipes.workers.dev",
  importFunctionUrl: "", // e.g. https://YOUR-PROJECT.supabase.co/functions/v1/import-recipe
};
