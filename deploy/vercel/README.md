# Vercel (Hobby) — static SPA + offline fallback

This app has ~126 API routes, but Vercel's **Hobby** plan allows at most 12
Serverless Functions per deployment. Building the full Next.js app on Hobby
therefore fails at deploy time. Vercel hosts static output only:

- `deploy/vercel-status` — the plain HTML page the Worker proxies to when the
  Colab app is offline (zero functions);
- `deploy/spa` — the client-only SPA shell, built with `output: 'export'`
  (zero functions). It is the project behind `https://kelaska-ui.vercel.app`.

`deploy/vercel-status/index.html` fetches `/__kelaska/status` from the
Cloudflare Worker and shows Colab/GPU/queue state. The Worker intercepts that
path before any origin, so the static page can read it same-origin.

`https://kelaska.vercel.app` (the old status-page project) answers 404; the
live SPA is `https://kelaska-ui.vercel.app`. The Vercel CLI on this host is
logged out and no `VERCEL_TOKEN` is set, so deploying either project needs an
operator `vercel login` first.

## Routing implication

`deploy/cloudflare-worker/src/routing.ts` sends **every** non-`__kelaska`
request to the full app on `api.kelaska.riau.ai` (Colab). When Colab is
offline:

- browser page requests (`Accept: text/html`) are proxied to the static status
  page;
- generation starts are parked in the Worker's KV queue and replayed with the
  browser's session cookie when Colab returns;
- API calls get a small JSON `BACKEND_OFFLINE` response.

If the site ever moves to Vercel Pro, the full Next.js build can be restored;
until then do not remove `deploy/vercel-status` or set a root `vercel.json`
build command.

With the static-UI mode on, the Worker's `STATIC_UI_ENABLED` flag routes pages
to the SPA and `/api/*` to the live session. The Worker also owns
`POST /api/session/start` and the security headers, so Vercel stays at zero
functions. See `deploy/README.md` §7 and `deploy/spa/README.md`.

## Providers in the SPA

The SPA's `/onboarding/api-key` page offers the `llm.riau.ai` gateway as a
provider (`deploy/spa/lib/api-key.ts` → `onboarding-riau`,
`baseUrl: https://llm.riau.ai/v1`). Selecting it saves the gateway's full chat
catalogue and switches `llm`/`agent` to the chosen model. Because the SPA is
static, the key and the catalogue live in the session app's
`/api/model-config`, not in a Vercel environment variable.

The same picker offers **OmniRoute**, the self-hosted router that runs next to
the session app on the Kaggle node (`npm i omniroute`, packaged once with
`deploy/scripts/package-omniroute.sh` and shipped in the model dataset). Its
entry is `onboarding-omniroute`, `baseUrl: https://omniroute.riau.ai/v1`,
default model `auto`. `auto` routes across the providers the operator connected
in OmniRoute's dashboard (and is the `llm`/`agent` slot in
`deploy/kaggle/openmaic.kaggle.omniroute.yml`); the other stable `auto/*` ids
are offered too. A provider-specific model id from that dashboard is not in the
shipped list — add it to `deploy/spa/lib/api-key.ts` and the manifest when it
should be selectable. `omniroute.riau.ai` is a second public hostname on the
`api.` tunnel, so the static page needs no Vercel function and no new secret.

The deployed `kelaska-ui.vercel.app` bundle still predates
`onboarding-omniroute` (its `llm.riau.ai` entry is present, the OmniRoute entry
is not), so it must be redeployed after `vercel login`.

## CLI notes

```bash
# status page (project root deploy/vercel-status, framework "other")
cd deploy/vercel-status && vercel deploy --prod --yes

# SPA (project root deploy/spa, framework Next.js, output auto-detected)
cd deploy/spa && vercel deploy --prod --yes
```

For the SPA, `deploy/spa/vercel.json` pins `framework: nextjs` and
`outputDirectory: null`. Setting the output directory to `out` breaks the
build: Vercel's Next.js builder expects a routes manifest in that directory and
fails with `[NEXT_NO_ROUTES_MANIFEST]` (Next writes it to
`.next/routes-manifest.json`).
