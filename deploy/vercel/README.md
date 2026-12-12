# Vercel (Hobby) — the static UI

The `deploy/vercel` branch builds the **whole workbench UI as a static export**
and proxies every `/api/*` call to the Kaggle compute node. Vercel has zero
Serverless Functions, which is what makes this fit the Hobby plan: the app has
~128 API routes, far past Hobby's 12-function cap.

```
 browser ──▶ Vercel (static HTML/JS, 0 functions)
                 │  pages: /, /workspace, /login, /classroom, …
                 │  /api/* ── CDN rewrite ──▶ KAGGLE_ORIGIN/api/*
                 │                              + x-kelaska-proxy-token
                 ▼
              Kaggle 2× T4  ── full Next.js app on :3000
                            ── ComfyUI / VoxCPM / FunASR on loopback
```

The browser only ever talks to the Vercel domain. The session cookie
(`kelaska_session`) is host-only, so it is set on the Vercel domain by the
proxied response and sent back on every later API call. Supabase PKCE likewise
starts and ends on the Vercel domain; only the callback route runs on Kaggle.

## One-time project setup

1. Import the repo into Vercel and select the **`deploy/vercel`** branch.
2. Leave **Root Directory** at the repository root. `vercel.json` overrides the
   framework preset (`null`), install command (`bun install`) and build command
   (`bash deploy/scripts/build-vercel-static.sh`), with `out/` as output.
3. Add the environment variables below (Production and Preview). A template is
   in [`vercel.env.example`](./vercel.env.example).
4. Add `https://<project>.vercel.app/api/auth/supabase/callback` to Supabase →
   Authentication → URL Configuration → Redirect URLs. The exact URL matters:
   the browser's `redirectTo` has no query string, and the deep link rides in a
   short-lived cookie.
5. Deploy. `vercel deploy --prod --yes` from a clean checkout of the branch.

### Environment variables

| Variable | Baked | Purpose |
| --- | --- | --- |
| `NEXT_PUBLIC_SUPABASE_URL` | build | browser Supabase client (PKCE) |
| `NEXT_PUBLIC_SUPABASE_ANON_KEY` | build | browser Supabase client (anon/publishable key) |
| `NEXT_PUBLIC_WORKBENCH_ENABLED` | build | `true` keeps the workbench as the home; `false` selects the classic home |
| `NEXT_PUBLIC_SITE_URL` | build | canonical URL in metadata; defaults to `VERCEL_PROJECT_PRODUCTION_URL` |
| `KAGGLE_ORIGIN` | request | tunnel base URL, e.g. `https://compute.kelaska.riau.ai` (no trailing `/api`) |
| `KAGGLE_PROXY_TOKEN` | request | shared secret injected as `x-kelaska-proxy-token`; must equal the Kaggle app's `KELASKA_PROXY_TOKEN` |

`NEXT_PUBLIC_*` values are compiled into the browser bundle, so only public
values belong there. `KAGGLE_*` are read by `vercel.json` routes at request
time; after changing them, redeploy to be safe.

### What the build does

`deploy/scripts/build-vercel-static.sh` temporarily parks what a static export
cannot contain (`app/api`, `app/docs`, the two dynamic `[id]` pages, `proxy.ts`,
instrumentation, and the generation-preview layout's `force-dynamic`), then
runs the same asset sync as `bun run build` and `next build`. It restores the
tree on exit, including on failure. The parked routes have query-string
equivalents (`/classroom?id=…`, `/project-workspace?id=…`), rewritten by
`vercel.json`. Nothing is deleted from the branch.

`STATIC_UI=1` switches the app code itself: the root layout no longer calls
`cookies()`/`headers()` at render time, and the server-gated pages delegate to
client components in `components/static-ui/` that route by `/api/auth/me`.
Those gates are cosmetic — every authorization decision is still made by the
Kaggle API behind the rewrite.

## On-demand Kaggle wake

The static UI normally has **zero functions**: `/api/*` is a direct CDN rewrite
to the tunnel. When the Kaggle session is stopped, that rewrite has no backend,
so `AuthSessionProvider`'s `/api/auth/me` probe fails. The provider then calls
`POST /api/wake` and keeps polling `/api/auth/me` (up to 12 minutes) while the
new session boots. A cold start on Kaggle takes 10–15 minutes, so the browser
stays on the loading screen during that window; every authorization decision is
still made by the Kaggle API once it is up.

`api/wake.ts` is the project's **only** Serverless Function (Hobby allows 12).
It checks state first, so concurrent browsers never start two sessions, and
applies a 5-minute cooldown to duplicate starts. `GET /api/wake`
is a credential-free readiness probe returning whether the function is
configured, which wake scheme is active, and the benchmark model slug;
`POST /api/wake` starts the compute node.

**CPU app sessions** (`KAGGLE_WAKE_SCHEME` unset or `benchmarks`) start
through the Kaggle Benchmarks scheduler — the kaggle-benchmarks invocation
scheme — because a committed batch session (`SaveKernel` +
`SAVE_AND_RUN_ALL`) can sit in `QUEUED` for hours (observed live on
`akjdev/kelaska-compute`), while a scheduled benchmark run executes
immediately. The function converts `deploy/kaggle/kelaska-vercel-kernel.py`
from `deploy/kaggle` (`# %%` → notebook, env injected first, plus
`KELASKA_BENCHMARK_RUN=1` and a `KELASKA_MAX_RUNTIME` cap, default 5400 s —
a benchmark run is bounded, so the next wake schedules a fresh one) and, on
the first wake for a version, pushes it with `CreateBenchmarkTask`
(datasets in `options.datasetDataSources`); creation executes the notebook
once as validation. Later wakes only call
`BatchScheduleBenchmarkTaskRuns` against `KAGGLE_BENCHMARK_MODEL_SLUG`
(default `gemini-3.8-flash`; the kernel ignores the model chat). Set
`KAGGLE_BENCHMARK_REPUSH=1` to force a new task version after rotating the
injected secrets, and `KAGGLE_WAKE_SCHEME=kernel` to fall back to the old
`SaveKernel` path. **GPU worker sessions always use `SaveKernel`**: a
benchmarks run has no GPU/machine-shape option, and an interactive
`CreateKernelSession` GPU/TPU session — instant, not queued — dies seconds
later without a Jupyter websocket client whose signed proxy URL only a
browser notebook session receives, so it cannot be provisioned from a
Vercel function either (verified live on the `akjdev` account for CPU, GPU
T4 and TPU). Send
`POST /api/wake` with `{"gpu": true}` starts a **separate GPU worker kernel**
alongside the running app: `KAGGLE_GPU_KERNEL_REF` (default `akjdev/kelaska-gpu-worker`),
`KELASKA_MODE=gpu-worker`, GPU services only on `gpu.kelaska.riau.ai → :8790`
(`KELASKA_GPU_TUNNEL_TOKEN`), and no second Next app/DB pool. The CPU app keeps
serving `api.kelaska.riau.ai → :3000`; both sessions can run concurrently
(Kaggle allows up to 10 CPU sessions and 1 interactive + 2 batch GPU sessions).

Set
`KAGGLE_DATASETS=akjdev/kelaska-runtime,akjdev/kelaska-gpu-models,akjdev/kelaska-omniroute`
so every woken kernel attaches the prebuilt standalone app + source tree (no
clone or `next build`), the cached GPU weights, and the OmniRoute gateway
artifact. A dataset is only mounted when this variable names it;
`akjdev/kelaska-omniroute` already carries `omniroute.bin` 3.8.54. The kernel
picks `<dataset>/app/server.js` and `<dataset>/repo` automatically and finds
`omniroute/`, `omniroute.bin` and `omniroute-data/` under every mount, so the
gateway may also live inside `kelaska-runtime` or `kelaska-gpu-models` instead.

Configure `KAGGLE_USERNAME`, `KAGGLE_KEY`, `KAGGLE_KERNEL_REF` and (optionally)
`KAGGLE_KERNEL_SOURCE_URL`/`KAGGLE_MACHINE_SHAPE` in Vercel. The woken kernel
needs **no Kaggle Secrets**: `POST /api/wake` prepends the app environment to
the kernel source before its first `secret()` call, so these are Vercel
environment variables too:

| Vercel variable | Purpose |
| --- | --- |
| `KELASKA_ENV_B64` | `base64 -w0 .env.local` of the production app (`DATABASE_URL`, `OPENMAIC_SECRET_KEY`, `GOOGLE_API_KEY`, `HF_S3_*`, `AUTH_ENABLED`, …) |
| `KELASKA_ENV_B64_1` … `_8` | the same value split into chunks when it exceeds Vercel's per-variable limit (the chunks win over the single value) |
| `KELASKA_AUTH_PUBLIC_URL` | the Vercel origin, so the Google callback lands on the static UI |
| `KELASKA_APP_TUNNEL_TOKEN` | named tunnel token for `api.` (`KAGGLE_ORIGIN` stays stable across sessions) |
| `KELASKA_GENERAL_TUNNEL_TOKEN` | general tunnel that owns `omniroute.riau.ai`/`webmin.riau.ai`; the kernel starts it beside the `api.` tunnel |
| `KELASKA_APP_PUBLIC_URL` | optional public URL printed in the kernel log |
| `KELASKA_PROXY_TOKEN` | must equal `KAGGLE_PROXY_TOKEN`; the woken app rejects requests without the proxy header |
| `KELASKA_GITHUB_TOKEN` | only when the repo is private; the kernel passes it as a one-shot git config, never in a clone URL |
| `KELASKA_GPU_TUNNEL_TOKEN` / `KELASKA_GPU_PUBLIC_URL` | the `gpu.` tunnel used by `{"gpu": true}` |
| `KELASKA_GPU_SERVICES` | optional comma list (`comfyui,funasr,voxcpm` by default) |
| `KELASKA_OPENMAIC_YML_B64` | optional override of the kernel's shipped `openmaic.yml` |
| `KELASKA_OMNIROUTE_ENABLED` | `0` disables the gateway (it starts by default in app mode) |
| `KELASKA_OMNIROUTE_HEADLESS` | `1` serves the proxy only; the dashboard is on by default so the public root reaches its login page |
| `KELASKA_OMNIROUTE_API_KEY` | client key the app sends to the gateway (create it in OmniRoute's dashboard with the same `API_KEY_SECRET`); also enables the OmniRoute manifest |
| `KELASKA_OMNIROUTE_API_KEY_SECRET` | verifies the gateway keys stored in the packaged data dir |
| `KELASKA_OMNIROUTE_JWT_SECRET` | optional gateway session signing key (>= 32 chars) |
| `KELASKA_OMNIROUTE_INITIAL_PASSWORD` | optional one-time `/login` bootstrap password |

Those values live inside the **private Kaggle kernel version** the function
pushes, never in git. Kaggle Secrets are only needed when the notebook is run
by hand instead of through `/api/wake`.

### OmniRoute at `https://omniroute.riau.ai`

The app session also runs **OmniRoute** (the `omniroute` npm package, pinned in
[`../omniroute.version`](../omniroute.version)) on `127.0.0.1:20128` when the
private model dataset carries the prebuilt artifact (`<dataset>/omniroute` or
`<dataset>/omniroute.bin`, built once with
[`../scripts/package-omniroute.sh`](../scripts/package-omniroute.sh)). The
woken app then selects `deploy/kaggle/openmaic.*.omniroute.yml`, so
`llm`/`agent`/`classroom` use `omniroute:auto` with Gemini as the fallback; a
gateway outage degrades to Gemini instead of failing a class.

`https://omniroute.riau.ai/` opens the dashboard's login page. The dashboard
stays enabled because the root path redirects through `/dashboard`; set
`KELASKA_OMNIROUTE_HEADLESS=1` for a proxy-only gateway (smaller surface, but
the public root then answers 404).

The public URL is an ingress rule on the Cloudflare tunnel that already owns the
operator hostnames. On the live deployment that is the **general** tunnel, not
the `api.` tunnel that serves the Next.js app:

1. Set `KELASKA_GENERAL_TUNNEL_TOKEN` here in Vercel; `/api/wake` forwards it
   and the kernel starts that connector beside `api.`. Without it the hostname
   only answers while another host keeps the general tunnel alive, which is why
   a freshly woken session could return `502` with a healthy gateway on
   `127.0.0.1:20128`.
   Alternatively add the public hostname `omniroute.riau.ai` →
   `http://127.0.0.1:20128` to the tunnel whose token is
   `KELASKA_APP_TUNNEL_TOKEN` and skip the extra connector.
2. Do **not** put a Cloudflare Access policy on it. The app sends the gateway's
   own API key from the server side, and a browser cannot carry an Access
   service token; OmniRoute runs with `REQUIRE_API_KEY=true`.
3. Set `KELASKA_OMNIROUTE_API_KEY` (and the matching
   `KELASKA_OMNIROUTE_API_KEY_SECRET`) here in Vercel; the wake function
   forwards them into the kernel. Without the key the kernel keeps the Gemini
   manifest, so a missing secret never boots a dead provider.
4. Redeploy after changing these values (they are read by the function, not
   baked into the static bundle).

Verify once the session is up:

```bash
curl -s https://omniroute.riau.ai/api/monitoring/health
curl -s -o /dev/null -w '%{http_code}\n' https://omniroute.riau.ai/v1/models   # 401 without a key
```

A `502` means no connector is listening on the app node (the Kaggle session is
stopped) or the dataset has no OmniRoute artifact; the kernel log prints
`OmniRoute is healthy on :20128` when it started.

Without the Kaggle credentials/secret setup the wake endpoint answers 502 with
a clear message, and the browser falls back to the old signed-out behaviour.

### When `/api/*` answers 530

A 530 from `/api/*` is Cloudflare's "tunnel has no connector" page, not a Vercel
error: the static UI is fine, but the Kaggle session behind `KAGGLE_ORIGIN` is
not running (or died during boot). `GET /api/wake` still answers because it is
the one function. `POST /api/wake` starts a new session; follow it in Kaggle →
*Code* → the kernel's log, or from a host that has the Kaggle token with
`curl -u "$KAGGLE_USERNAME:$KAGGLE_KEY" \
  https://www.kaggle.com/api/v1/kernels/status/<owner>/<kernel>`. The kernel
writes its own log to `/kaggle/temp/kelaska-logs/` inside the session. Once
`https://api.kelaska.riau.ai/api/health` answers 200, the next `/api/*` request
is served by the app.

## API proxy notes

- `vercel.json` uses `routes` (not `rewrites`) because only `routes` can expand
  `$KAGGLE_ORIGIN` from an environment variable at request time. That means the
  tunnel hostname can change without editing the repository.
- A `request.headers` transform **sets** `x-kelaska-proxy-token`, so a visitor
  cannot supply their own. The Kaggle app's `proxy.ts` refuses any request
  without it (except `/api/health`), which keeps the tunnel closed to direct
  traffic.
- Vercel caches external rewrite responses by default on projects created after
  2026-04-06. The `/api/*` header rule disables that (`x-vercel-enable-rewrite-caching: 0`,
  `CDN-Cache-Control: no-store`) so session and generation responses are never
  served from the CDN.
- CDN-level rewrites do not go through a Serverless Function, so the 4.5 MB
  Function body limit does not apply. Still verify a large PDF upload and an
  SSE generation stream on the first real deployment; if either is clipped,
  the upload has to move to a direct-to-Kaggle path.

## Phased go-live

1. Deploy the static UI first, with `KAGGLE_ORIGIN` pointing at a placeholder or
   an old tunnel. Confirm `/`, `/login`, `/workspace` and the client assets load
   with **zero functions** in the Vercel deployment view.
2. Start the Kaggle node from [`deploy/kaggle`](../kaggle/README.md) (the
   notebook `KelasKA-Kaggle-Deploy.ipynb` generated by
   `node deploy/kaggle/make-notebook.mjs`). Confirm
   `curl -H 'x-kelaska-proxy-token: …' https://<tunnel>/api/health` answers 200.
3. Set `KAGGLE_ORIGIN` and `KAGGLE_PROXY_TOKEN`, redeploy, then sign in with
   Google and check `/api/auth/me`, a course list, one generation start, one
   PDF upload, and classroom playback.

## Legacy SPA + single-function setup

The branch also carries the earlier `deploy/spa` + one-function setup: a thin
static SPA whose catch-all function proxies `/api/*` to the Cloudflare Worker
and wakes an on-demand Kaggle worker through `POST /api/kaggle/wake`. See
`deploy/split-deployment.md` and `deploy/worker/README.md`. That setup targets
the `kelas.riau.ai` domain and uses `deploy/spa` as the Vercel root directory. It is kept as a fallback and for the
Worker-driven topology in `deploy/README.md`; **this branch's Vercel project uses
the repository root and the full static UI described above**. Do not switch the
project to `deploy/spa` unless you also switch `KAGGLE_ORIGIN` to the Worker
origin and give up the workbench UI.

## Local verification

```bash
bun install                       # postinstall builds the workspace packages
bash deploy/scripts/build-vercel-static.sh
node_modules/.bin/tsc -p tsconfig.build.json --noEmit
bun x vitest run tests/workbench/workspace-actions.test.ts
```

The static build needs a real `node_modules` directory, not a symlink pointing
outside the checkout: Turbopack panics on such a symlink. Vercel installs a
real one.

## Legacy status page

`deploy/vercel-status/` (the old "backend offline" page) and `deploy/spa/`
(the thin 13-route SPA) are kept for the Worker-driven topology in
`deploy/README.md`. This branch does not use them; do not switch the Vercel
project's root directory to those folders.
