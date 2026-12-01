# Vercel (Hobby) — static offline/status page only

This app has ~126 API routes, but Vercel's **Hobby** plan allows at most 12
Serverless Functions per deployment. Building the full Next.js app on Hobby
therefore fails at deploy time. The deployment uses Vercel for one thing only:
a static page served when the Colab app is offline.

- Project: `adekarya-projects/kelaska`
- Production URL: `https://kelaska.vercel.app`
- Root Directory: `deploy/vercel-status`
- Framework: none (plain static HTML), install/build commands: auto
- Functions in deployment: 0

`index.html` fetches `/__kelaska/status` from the Cloudflare Worker and shows
Colab/GPU/queue state. The Worker's own endpoint is intercepted before any
origin, so the static page can read it same-origin.

## Routing implication

`deploy/cloudflare-worker/src/routing.ts` sends **every** non-`__kelaska`
request to the full app on `api.kelaska.riau.ai` (Colab). When Colab is
offline:

- browser page requests (`Accept: text/html`) are proxied to this static page;
- generation starts are parked in the Worker's KV queue and replayed with the
  browser's session cookie when Colab returns;
- API calls get a small JSON `BACKEND_OFFLINE` response.

If the site ever moves to Vercel Pro, the full Next.js build can be restored;
until then do not remove `deploy/vercel-status` or set a root `vercel.json`
build command.

A static SPA is an alternative that stays on Hobby: build the client-only UI as
static files under this root directory, and let the Worker's `STATIC_UI_ENABLED`
flag route pages here and `/api/*` to the live session. In that mode the Worker
also owns `POST /api/session/start` and the security headers, so Vercel can stay
at zero functions. See `deploy/README.md` §7. The client-only shell itself
lives in `deploy/spa/` (build instructions there); switching the project's root
directory from `deploy/vercel-status` to `deploy/spa` is the cutover step.

The SPA's `/onboarding/api-key` page already offers the `llm.riau.ai` gateway
as a provider (`deploy/spa/lib/api-key.ts` → `onboarding-riau`,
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

## CLI notes

```bash
vercel project update kelaska --root-directory deploy/vercel-status \
  --auto-detect build-command --auto-detect install-command \
  --framework other -y
vercel deploy --prod --yes
```
