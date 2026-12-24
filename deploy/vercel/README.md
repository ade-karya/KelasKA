# Vercel (Hobby) — the static UI

The `deploy/vercel` branch builds the **whole workbench UI as a static export**
and proxies app APIs to the compute backend. Five small Vercel Serverless
Functions handle sign-in/session/account and the manually triggered compute
controls; the app's ~128 other API routes stay on the backend, within Hobby's
12-function cap.

```
 browser ──▶ Vercel (static HTML/JS + 5 small functions)
                 │  pages: /, /workspace, /login, /classroom, …
                 │  auth ── Vercel functions (works while compute is stopped)
                 │  app API ── CDN rewrite ──▶ KAGGLE_ORIGIN/api/*
                 │                               + x-kelaska-proxy-token
                  │  GPU start ── Vercel function ──▶ Cloudflare Worker
                  ▼
               Kaggle 2× T4  ── full Next.js app on :3000
               Colab API      ── bounded GPU media jobs (no public listener)
```

The browser only ever talks to the Vercel domain. Vercel's auth functions set
the host-only `kelaska_session` cookie and complete Supabase PKCE, so login,
logout, account settings and `/api/auth/me` keep working while compute is
stopped. The app APIs are still proxied to the configured backend.

## One-time project setup

1. Import the repo into Vercel and select the **`deploy/vercel`** branch.
2. Leave **Root Directory** at the repository root. `vercel.json` overrides the
   framework preset (`null`), install command
   (`bash deploy/scripts/install-vercel-deps.sh`, which downloads Bun from the
   npm registry and runs the frozen install) and build command
   (`bash deploy/scripts/build-vercel-static.sh`), with `out/` as output.
3. Add the environment variables below (Production and Preview). A template is
   in [`vercel.env.example`](./vercel.env.example).
4. Add `https://<project>.vercel.app/api/auth/supabase/callback` to Supabase →
   Authentication → URL Configuration → Redirect URLs, and set the **Site URL** to the same Vercel origin (the default
    `http://localhost:3000` is a dead end: a sign-in whose `redirect_to` is not
    allowlisted — for example one started on a per-commit deployment URL, which
    the login form now pins to the production alias — falls back to the Site URL
    with the one-time code attached, and no Vercel function ever receives it).
    The exact URL matters:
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
| `KAGGLE_ORIGIN` | request | app API backend base URL, e.g. `https://api.kelaska.riau.ai` (no trailing `/api`) |
| `KAGGLE_PROXY_TOKEN` | request | shared secret injected as `x-kelaska-proxy-token`; must equal the backend app's `KELASKA_PROXY_TOKEN` |
| `KELASKA_ENV_B64` or `KELASKA_ENV_B64_1` … `_8` | request | private app env payload used by Vercel auth and injected into the app runtime |
| `KELASKA_AUTH_PUBLIC_URL` | request | Vercel public origin used for Google callback redirects |
| `KELASKA_EDGE_ORIGIN` | request | Cloudflare Worker origin for manual Colab runtime start; defaults to `https://kelaska.riau.ai` |
| `KELASKA_EDGE_ADMIN_TOKEN` | request | Bearer secret matching the Worker `EDGE_ADMIN_TOKEN`; used only by the Vercel wake function |

`NEXT_PUBLIC_*` values are compiled into the browser bundle, so only public
values belong there. The request-time variables are read by Vercel
functions/routes; after changing them, redeploy to be safe.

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
Those gates are cosmetic — authorization for app APIs is still made by the
backend behind the rewrite. Auth/session and the wake-admin check are handled
by Vercel functions and Postgres.

## Manual compute controls

There is no wake or polling on page load and no wake when `/api/auth/me` fails.
`/api/auth/me`, logout, account updates and the Supabase callback run directly
on Vercel. The admin page shows the compute controls only to
`ade781@dinas.belajar.id`; `POST /api/wake` independently verifies the signed,
active admin session against the shared Postgres account tables.

The page has two explicit actions:

- **Start Kaggle app** pushes/schedules the CPU app session through the Kaggle
  API. It retains the existing `KAGGLE_WAKE_SCHEME` behavior and five-minute
  duplicate cooldown.
- **Start Colab GPU** sends an authenticated request from the Vercel function
  to the Cloudflare Worker. The Worker uses the official Colab API beta to
  reuse an eligible GPU runtime or request one; no Colab browser tab, notebook
  tunnel, or Kaggle GPU kernel is required. The Colab API is allowlisted,
  quota/capacity limited, and runtime creation can take several minutes.

The Cloudflare Worker also exposes a server-only Colab media-job bridge at
`/__kelaska/colab/jobs`. The app server calls
`lib/server/colab-media-jobs.ts` with a bounded `image`, `asr`, or `tts` job;
the Worker uploads optional input bytes to the Colab Jupyter runtime, invokes
the Colab MCP `execute_code` tool, and returns text or an output file. The
request is protected by `COLAB_JOB_TOKEN`, which must never be shipped to the
browser. Runtime-specific model bootstrapping and provider adapters still need
to be supplied before ordinary KelasKA image/ASR/TTS requests are routed
through this bridge; the current change establishes and mock-tests the
control/job transport, not live generation.

`create_runtime` can take longer than one Worker invocation. The Worker stores
one UUIDv4 request id in KV and retries the identical Colab API call from the
2-minute cron after a deadline, as required by Colab's idempotency contract.
Only the explicit admin request (or an authenticated internal media-job call)
sets the pending state; page loads and failed auth do not start compute.

Set `KELASKA_EDGE_ADMIN_TOKEN` in Vercel to the Worker's `EDGE_ADMIN_TOKEN`.
Set `KELASKA_COLAB_JOB_URL` (normally
`https://kelaska.riau.ai/__kelaska/colab/jobs`) and
`KELASKA_COLAB_JOB_TOKEN` in the app server's private `.env.local`; the job
token must match the Worker's `COLAB_JOB_TOKEN`. The app's production env is
already delivered to the runtime through the private `KELASKA_ENV_B64`
payload, so do not expose either token as a `NEXT_PUBLIC_*` variable.

For the Worker, provision an OAuth refresh token belonging to the Google
account allowlisted for the Colab API beta, with the
`https://www.googleapis.com/auth/colaboratory` scope. Store it with
`wrangler secret put COLAB_API_REFRESH_TOKEN`; also set
`COLAB_API_CLIENT_ID`, `COLAB_API_CLIENT_SECRET`, and `COLAB_JOB_TOKEN` as
Worker secrets. `COLAB_GPU_ACCELERATOR`/`COLAB_GPU_SHAPE` select a spec the
account reports as eligible. If the account is not allowlisted, the Worker
reports a configuration/API error and cannot start a runtime.

`GET /api/wake` remains a credential-free readiness probe. It does not start
either backend.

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
`SaveKernel` path.

Set
`KAGGLE_DATASETS=akjdev/kelaska-runtime,akjdev/kelaska-omniroute`
so every woken kernel attaches the prebuilt standalone app + source tree (no
clone or `next build`) and the OmniRoute gateway artifact. A dataset is only
mounted when this variable names it;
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
| `KELASKA_OPENMAIC_YML_B64` | optional override of the kernel's shipped `openmaic.yml` |
| `KELASKA_OMNIROUTE_ENABLED` | `0` disables the gateway (it starts by default in app mode) |
| `KELASKA_OMNIROUTE_HEADLESS` | `1` serves the proxy only; the dashboard is on by default so the public root reaches its login page |
| `KELASKA_OMNIROUTE_API_KEY` | client key the app sends to the gateway (create it in OmniRoute's dashboard with the same `API_KEY_SECRET`); also enables the OmniRoute manifest |
| `KELASKA_OMNIROUTE_API_KEY_SECRET` | verifies the gateway keys stored in the packaged data dir |
| `KELASKA_OMNIROUTE_JWT_SECRET` | optional gateway session signing key (>= 32 chars) |
| `KELASKA_OMNIROUTE_INITIAL_PASSWORD` | optional one-time `/login` bootstrap password |

Those values live inside the **private Kaggle kernel version** the function
pushes, never in git. Kaggle Secrets are only needed when the notebook is run
by hand instead of through `/api/wake`. Colab API OAuth and job tokens are
Cloudflare/app-server secrets, not Kaggle kernel settings.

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

A `502` means no connector is listening on the app node (the Kaggle app session
is stopped) or the dataset has no OmniRoute artifact; the kernel log prints
`OmniRoute is healthy on :20128` when it started.

Without the Kaggle credentials/secret setup the Kaggle app button answers 502
with a clear message. Login remains available because it runs on Vercel.

### When `/api/*` answers 530

A 530 from app `/api/*` routes is Cloudflare's "tunnel has no connector" page,
not a Vercel error: the static UI and Vercel auth functions are fine, but the
backend behind `KAGGLE_ORIGIN` is not running (or died during boot).
`GET /api/wake` still answers because it is a Vercel function. The admin can
manually request a new Kaggle CPU session; follow it in Kaggle → *Code* → the
kernel's log, or from a host that has the Kaggle token with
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
   with five functions in the Vercel deployment view (auth routes + wake).
2. Start the Kaggle node from [`deploy/kaggle`](../kaggle/README.md) (the
   notebook `KelasKA-Kaggle-Deploy.ipynb` generated by
   `node deploy/kaggle/make-notebook.mjs`). Confirm
   `curl -H 'x-kelaska-proxy-token: …' https://<tunnel>/api/health` answers 200.
3. Set `KAGGLE_ORIGIN`, `KAGGLE_PROXY_TOKEN`, the shared env payload, and
   `KELASKA_EDGE_ADMIN_TOKEN`; redeploy. Verify Google login while compute is
   stopped, the Kaggle CPU app button, and that the Colab GPU button reaches
   the Worker without requiring an active notebook tab. Live media execution
   remains blocked until the provider adapters are connected to the tested
   Colab job transport.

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
