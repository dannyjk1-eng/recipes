# Recipe import helper (Cloudflare Worker)

This Worker fetches a recipe web page on the server and returns the ingredients and method as JSON, so the app can import a link from GitHub Pages. The live script is named `recipe-import`.

The only file you need is `worker.js`. It has no dependencies and no build step.

## Dashboard (paste and Deploy)

If the helper is not already live:

1. Sign in at [dash.cloudflare.com](https://dash.cloudflare.com/).
2. Open **Workers & Pages** and choose **Create**.
3. Start from the **Hello World** template (the "Worker only" option is fine).
4. Name it `recipe-import` if you can, then open **Edit code**.
5. Replace all of the starter code with the contents of `worker.js` from this folder. Do not add other files.
6. Press **Deploy**.
7. After it is deployed, open **Settings** and make sure it is available on a `workers.dev` address, such as `https://recipe-import.<your-subdomain>.workers.dev`.
8. Send that address to Recipe Bot so it can be put in `config.js` as `importHelperUrl`.

You do not need a card. The free plan allows 100,000 requests a day, which this app will not get near.

To add AI photo scanning later, create a Worker secret named `GEMINI_API_KEY` in the dashboard. Never paste the key into `worker.js`.

## Wrangler (optional)

If you prefer the command line, from this folder:

```bash
npx wrangler login
npx wrangler deploy worker.js --name recipe-import --compatibility-date 2026-11-30
```

Then note the `workers.dev` address it prints and set `importHelperUrl` in `config.js`.

## What it accepts

- `GET /?url=<encoded recipe URL>`
- `POST /` with JSON `{ "url": "https://…" }`

It only answers the Recipes app at `https://dannyjk1-eng.github.io` and local testing on `localhost` or `127.0.0.1`. Private or local addresses are blocked.
