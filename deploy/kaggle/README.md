# Kaggle — worker penuh + GPU (on-demand)

Ada dua peran Kaggle. **Peran yang dipakai sekarang** adalah worker penuh untuk
Vercel: halaman Vercel hanya SPA statis, dan function `/api/kaggle/wake`-nya
menjalankan kernel ini lewat Kaggle API. Kernel
[`worker-kernel.py`](./worker-kernel.py) meng-clone branch `deploy/kaggle`,
menjalankan `install.sh --kaggle` (aplikasi penuh + generation runner + GPU),
lalu mengklaim generation run dari `DATABASE_URL` yang sama dengan Vercel.

## Menyiapkan worker penuh

1. Buat Kaggle Secret `KELASKA_ENV_B64` — base64 dari `.env.local` produksi.
   Nilainya harus memuat `DATABASE_URL`, `OPENMAIC_SECRET_KEY`, `GOOGLE_API_KEY`,
   `HF_S3_*`, dan `WORKER_STATUS_TOKEN` yang sama dengan yang dipakai aplikasi.
   Base64 ini dibuat operator dari `.env.local` produksi dan **jangan**
   di-commit ke repo. Nilai `DATABASE_URL` port 6543 akan diganti kernel ke
   5432 untuk koneksi panjang.
2. Vercel menyimpan `KAGGLE_USERNAME`, `KAGGLE_KEY`, dan
   `KAGGLE_KERNEL_REF=akjdev/kelaska-worker`. Saat ada kelas dibuat, Vercel
   memanggil `SaveKernel` dengan `kernelExecutionType: SAVE_AND_RUN_ALL` dan
   source `worker-kernel.py` dari branch `deploy/kaggle`.
3. Kernel memilih `openmaic.yml` dari `deploy/kaggle/openmaic.yml` bila GPU
   terlihat, atau `openmaic.cpu.yml` bila tidak. Slot media tidak pernah
   diarahkan ke endpoint yang tidak lolos health check.
4. Setelah `install.sh` selesai, kernel menunggu `/api/health`, lalu polling
   `/api/worker/status` dengan `WORKER_STATUS_TOKEN`. Bila tidak ada run
   `claimable`/`active` selama 10 menit, kernel keluar dan kuota GPU berhenti.

Verifikasi: `POST https://kelas.riau.ai/api/kaggle/wake` →
`{ "success": true, "started": true }`, lalu log kernel menampilkan
`[GenerationRunner] claimed`.

### Menjalankan manual dari notebook

Tanpa pemicu Vercel, worker yang sama bisa dijalankan langsung:

```python
!git clone --depth 1 --branch deploy/kaggle https://github.com/ade-karya/KelasKA.git /kaggle/temp/KelasKA
%cd /kaggle/temp/KelasKA
!bash deploy/kaggle/run.sh
```

Isi `.env.local` lebih dulu dari
[`../shared/env.worker.example`](../shared/env.worker.example) — terutama
`DATABASE_URL`, `OPENMAIC_SECRET_KEY`, `HF_S3_*`, `GOOGLE_API_KEY`, dan
`OPENMAIC_AGENT_RUNTIME_ENABLED=true`. Nilai `DATABASE_URL` dan
`OPENMAIC_SECRET_KEY` **harus sama persis** dengan Vercel.

## Vercel-node mode (this branch: `deploy/kaggle`)

The split deployment starts this kernel from the Vercel function
(`POST /api/wake`, see [`../vercel/README.md`](../vercel/README.md)): the function
pushes `kelaska-vercel-kernel.py` from this branch with `SAVE_AND_RUN_ALL`. **CPU
is the default** — no GPU quota is spent unless the call carries `{"gpu": true}`,
which starts the separate `gpu-worker` kernel. A manual run is also possible:
`KelasKA-Kaggle-Deploy.ipynb` is generated from the committed plain-Python source
with

```bash
node deploy/kaggle/make-notebook.mjs     # writes ./KelasKA-Kaggle-Deploy.ipynb
```

Upload that notebook to Kaggle, add the secrets below, and run all cells. The
kernel restores the staged app/source when a dataset is attached (otherwise it
clones `deploy/kaggle` and builds), writes `.env.local` from `KELASKA_ENV_B64`
(and merges it into the server process environment), starts the standalone
Next.js app on `:3000`, and publishes it on one Cloudflare Tunnel. On a GPU
session it also starts ComfyUI / FunASR / VoxCPM2 through
`scripts/gpu-services.sh`:

| Kaggle Secret | Purpose |
| --- | --- |
| `KELASKA_ENV_B64` | `base64 -w0 .env.local` (Supabase, DB, Gemini, `AUTH_ENABLED`, …) |
| `KELASKA_AUTH_PUBLIC_URL` | Vercel origin — the Google callback must land here |
| `KELASKA_PROXY_TOKEN` | matches Vercel's `KAGGLE_PROXY_TOKEN`; closes the tunnel to direct traffic |
| `KELASKA_APP_TUNNEL_TOKEN` | named tunnel token (optional; otherwise a quick `trycloudflare.com` URL is printed) |
| `KELASKA_GENERAL_TUNNEL_TOKEN` | tunnel that owns `omniroute.riau.ai`/`webmin.riau.ai`; started beside the app tunnel so a Vercel-woken session publishes them |
| `KELASKA_OMNIROUTE_API_KEY` | dashboard key the app sends to the loopback gateway; also enables the OmniRoute manifest |
| `KELASKA_OMNIROUTE_API_KEY_SECRET` | verifies the gateway keys stored in the packaged data dir |
| `KELASKA_OMNIROUTE_JWT_SECRET` | optional gateway session signing key (>= 32 chars) |
| `KELASKA_OMNIROUTE_INITIAL_PASSWORD` | optional one-time `/login` bootstrap password |
| `KELASKA_GITHUB_TOKEN` | only if `ade-karya/KelasKA` is private; it rides a one-shot git config, never a clone URL or log line |
| `KELASKA_OPENMAIC_YML_B64` | optional override of the shipped manifest |

Set `KAGGLE_ORIGIN` (tunnel URL) and `KAGGLE_PROXY_TOKEN` in Vercel to finish the
link. The fast path is a prebuilt app mounted as `<dataset>/app` (plus
`<dataset>/repo`, both made by `deploy/scripts/package-kaggle-app.sh`); without
it the kernel builds in-kernel (~5 min on 2 vCPU) and serves that build in
place. Logs are in `/kaggle/temp/kelaska-logs/`.

### OmniRoute at `https://omniroute.riau.ai`

The app session also starts **OmniRoute** (`npm` package `omniroute`, pinned in
[`../omniroute.version`](../omniroute.version)) on `127.0.0.1:20128` when the
prebuilt artifact (`omniroute/` or `omniroute.bin`) is mounted anywhere under
`/kaggle/input` — in the weights model, the runtime dataset, or a small dataset
of its own. It is the chat gateway in the manifest: `llm`/`agent`/`classroom`
use `omniroute:auto` with Gemini as the fallback, so a gateway outage degrades
to Gemini instead of failing the class.

`https://omniroute.riau.ai/` opens the dashboard's login page; the root path
redirects through `/dashboard`, so the dashboard is **not** started with
`--headless` (headless answers `/dashboard` with 404 and the public root would
look broken). `KELASKA_OMNIROUTE_HEADLESS=1` opts into the smaller proxy-only
surface — the API still works, but the public root 404s and management is
`/login` plus the API.

The public URL is an ingress rule on the Cloudflare tunnel that already owns the
operator hostnames (`omniroute.riau.ai`, `webmin.riau.ai`, …). On the live
deployment that is the **general** tunnel, not the `api.` tunnel: the `api.`
connector serves the Next.js app on :3000, while the gateway hostname only
answers while a connector for the general tunnel is running. The immediate
symptom is a `502` from Cloudflare with a healthy `127.0.0.1:20128` in the
kernel log.

1. Set `KELASKA_GENERAL_TUNNEL_TOKEN` (Vercel secret; `/api/wake` forwards it)
   and the app kernel starts that connector beside the `api.` tunnel. Without
   it, the hostname only works while another host keeps the general tunnel
   alive. Alternatively add `omniroute.riau.ai` → `http://127.0.0.1:20128` to
   the tunnel whose token is `KELASKA_APP_TUNNEL_TOKEN` and drop the extra
   connector.
2. Do **not** put a Cloudflare Access policy on it. The app sends the
   gateway's own API key from the server side, and a browser cannot carry an
   Access service token; OmniRoute runs with `REQUIRE_API_KEY=true`.
3. Package the gateway once on a Linux x64 host and upload it into the private
   model dataset (see [`prepare-dataset.md`](./prepare-dataset.md#omniroute-gateway)).
   A cold kernel only copies it; it never runs `npm install`.
   `akjdev/kelaska-omniroute` already carries `omniroute.bin` 3.8.54 — add it to
   Vercel's `KAGGLE_DATASETS` (a dataset is only attached when that variable
   names it) or upload the artifact into `kelaska-runtime`.
4. Create the gateway key in the OmniRoute dashboard/management API, store it as
   `KELASKA_OMNIROUTE_API_KEY` (Vercel secret or Kaggle Secret), and set the same
   `API_KEY_SECRET` used when the data dir was packaged as
   `KELASKA_OMNIROUTE_API_KEY_SECRET`. Without that secret the stored keys are
   rejected and the kernel logs a warning.

Verify after a start:

```bash
curl -s https://omniroute.riau.ai/api/monitoring/health
curl -s -o /dev/null -w '%{http_code}\n' https://omniroute.riau.ai/v1/models   # 401 without a key
```

A `502` here means neither tunnel has a connector for the hostname on the app
node (the Kaggle session is stopped, or the general connector was never
started), or nothing listens on `:20128` (no artifact mounted). The kernel log
prints `OmniRoute is healthy on :20128` and `general tunnel started ...` when
it worked.

Everything below describes the **Worker-driven** kernel (`kelaska-gpu.py`) used
by the older topology on the `Colab` branch; it also remains in this branch for
reference.

## Worker-driven mode (legacy)

This half of the deployment owns every GPU workload (ComfyUI/SDXL, VoxCPM2
TTS, FunASR ASR, Ollama). It is started **only by the Cloudflare Worker**, via
the Kaggle API, when a generation asks for a GPU. There is no always-on Kaggle
server.

## The Gmail sign-in and the API token

Kaggle may be signed in with Gmail ("Continue with Google"), but the Worker
cannot use that session: it calls the Kaggle API with a **Kaggle API key**.
Generate it once in Kaggle → Settings → API → Create New Token. The downloaded
`kaggle.json` has two fields:

- `username` → the Worker secret `KAGGLE_USERNAME` (this is the Kaggle username,
  **not** the Gmail address);
- `key` → the Worker secret `KAGGLE_KEY`.

Everything below must use the same Kaggle account: the kernel slug
`KAGGLE_KERNEL_REF=<username>/kelaska-gpu`, the dataset
`KAGGLE_DATASET=<username>/kelaska-gpu-models`, the Kaggle Secrets
(`KELASKA_GPU_TUNNEL_TOKEN`, `KELASKA_GPU_LEASE_KEY`) and the weekly GPU quota.
If the weights dataset was created by a different Gmail/Kaggle account, share
it with this account or move it before going live. Delete `kaggle.json` after
copying its key into Worker secrets; do not commit it.

## One-time setup

1. Create a private Kaggle dataset named `kelaska-gpu-models` with the layout in
   [prepare-dataset.md](./prepare-dataset.md). The Worker mounts it into every
   kernel run so a cold start never re-downloads ~10 GB of weights.
2. Create a private **script** kernel `akjdev/kelaska-gpu` (or let the
   Worker's `SaveKernel` call create it on first start). `machine_shape` must be
   `NvidiaTeslaT4` — Kaggle's 2× T4 shape.
3. Create a **named Cloudflare Tunnel** for `gpu.kelaska.riau.ai`. Its public
   hostname must route to `http://127.0.0.1:8790` on the Kaggle container. The
   tunnel token goes into Kaggle Secrets as `KELASKA_GPU_TUNNEL_TOKEN`.
4. Put the same value as the Worker's `GPU_LEASE_KEY` into Kaggle Secrets as
   `KELASKA_GPU_LEASE_KEY`.
5. Protect the tunnel with a Cloudflare Access application that accepts only
   the Worker's (and Colab proxy's) service token.

Kaggle Secrets are set in **Kaggle → Account → Secrets** (or via the notebook
`UserSecretsClient.set_secret`); they are never placed in the kernel source.

## Runtime flow

`deploy/kaggle/kelaska-gpu.py` is the file the Worker pushes on every start.
It clones the repo, links the dataset into `/kaggle/temp/gpu-models`, calls
`scripts/gpu-services.sh`, starts an aiohttp reverse proxy (path routing to the
four service ports), starts `cloudflared`, then polls
`GET /__kelaska/gpu/lease` every 60 seconds. When the Worker sets
`gpu:stopRequested` or detects 30 minutes without a GPU request, the lease
answers `keepAlive: false` and the kernel exits, ending the session and
stopping the GPU quota clock. A hard 11h40m backstop prevents an orphan.

The proxy exposes:

- `/health` — `{ok, ready, services}`; the Worker's cron reads this.
- `/comfyui/*` → `127.0.0.1:8188/*`
- `/asr/*` → `127.0.0.1:8000/*`
- `/tts/*` → `127.0.0.1:8001/*`
- `/ollama/*` → `127.0.0.1:11434/*`

The Colab app reaches these through its own loopback proxy
(`deploy/colab/gpu-proxy.mjs`), which adds the Cloudflare Access service-token
headers, so `openmaic.yml` keeps plain `http://127.0.0.1:8787/...` base URLs.

## App mode (SPA backend on the same kernel)

Set `KELASKA_APP_MODE=1` on the kernel to also run the **standalone Next.js app**
on `:3000` behind a second tunnel (`app.kelaska.riau.ai` → `127.0.0.1:3000`).
That is the backend the static SPA calls through `SESSION_APP_ORIGIN`; GPU
services remain on the same 2× T4 box and are reached over loopback
(`deploy/kaggle/openmaic.kaggle.yml`).

Extra Kaggle Secrets:

- `KELASKA_APP_TUNNEL_TOKEN` — named tunnel for `app.kelaska.riau.ai`;
- `KELASKA_ENV_B64` — `base64 -w0 .env.local` from the production checkout;
- `KELASKA_OPENMAIC_YML_B64` — optional; without it the shipped
  `openmaic.kaggle.yml` is used.

The app is **not built in the kernel** (10–15 min on 2 vCPU). Build once with
the PM2 app stopped, package, and upload the folder as `app/` inside the
private model dataset:

```bash
bash install.sh --colab --no-start          # from /kaggle/temp/KelasKA
bash deploy/scripts/package-kaggle-app.sh --out /kaggle/temp/kelaska-app-artifact
# then upload /kaggle/temp/kelaska-app-artifact as <dataset>/app
kaggle datasets version -p /kaggle/temp/kelaska-app-artifact -m 'app artifact v1'
```

`KELASKA_APP_ARTIFACT_DIR` can point at a different mounted location. The
kernel copies it to `/kaggle/temp/kelaska-app`, writes `.env.local` from the
secret (adding `AUTH_PUBLIC_URL` if absent) and starts it with the bundled
`bun` (falls back to `node`). `logs/app.log` and `logs/cloudflared-app.log`
hold its output. `/health` on `gpu.` stays 503 until **both** the app and every
configured GPU service answer, so the Worker never sends the first API call to
a half-started session.

Only flip `STATIC_UI_ENABLED=1` on the Worker after this mode is verified.

## Manual smoke test

With the secrets set, run the kernel once from Kaggle's editor and watch the
log. Expected order: repo clone, service install (~10 min on a fresh kernel),
`gpu-services.env` printing `up` for each service, proxy on 8790, cloudflared
connected. Then from a machine with the Access token:

```bash
curl -H "CF-Access-Client-Id: ..." -H "CF-Access-Client-Secret: ..." \
  https://gpu.kelaska.riau.ai/health
curl -H "CF-Access-Client-Id: ..." -H "CF-Access-Client-Secret: ..." \
  https://gpu.kelaska.riau.ai/comfyui/system_stats
```

Verify `machine_shape` on the first real run: Kaggle must report two T4s in
`nvidia-smi`. `NvidiaTeslaT4` is the documented shape, but a Kaggle API change
would show up here immediately.

## GPU placement

`scripts/gpu-services.sh` pins ComfyUI to GPU 0 and Ollama + FunASR + VoxCPM to
GPU 1 (SDXL peaks ~10.4 GiB, so it must not share a card with a resident Ollama
model). Ollama and VoxCPM together can approach the 15 GiB limit of GPU 1;
they are rarely active at the same time (titles vs. narration). If OOM shows
up in `logs/voxcpm.log`, remove `ollama` from `KELASKA_GPU_SERVICES` and let
`agent.title` fall back to Gemini.
