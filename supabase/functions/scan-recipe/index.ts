// Stub for Version 2. Holds the Gemini key as a Supabase secret (GEMINI_API_KEY)
// and will accept a photo of a cookbook page or receipt.
// Deploy later with: supabase functions deploy scan-recipe
// secrets: supabase secrets set GEMINI_API_KEY=...

const corsHeaders: Record<string, string> = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

const MODEL = "gemini-3.5-flash-lite";

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }
  const key = Deno.env.get("GEMINI_API_KEY");
  if (!key) {
    return new Response(
      JSON.stringify({
        ok: false,
        message: "Gemini is not configured yet. Send the photo to Recipe Bot in chat, or set GEMINI_API_KEY.",
      }),
      { status: 501, headers: { ...corsHeaders, "Content-Type": "application/json" } },
    );
  }

  // Placeholder: Version 2 will read the image, call Gemini, and return
  // a recipe or receipt lines. The key must never ship in the public app.
  return new Response(
    JSON.stringify({
      ok: false,
      message: "In-app scanning will use " + MODEL + " once Version 2 is switched on. Until then, share the photo into the app or send it to Recipe Bot.",
      model: MODEL,
    }),
    { status: 501, headers: { ...corsHeaders, "Content-Type": "application/json" } },
  );
});
