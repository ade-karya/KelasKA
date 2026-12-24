# Split deployment: Vercel UI, Kaggle CPU app, Colab API GPU

This is the current topology for the Vercel deployment. Kaggle runs the CPU
application/backend only. GPU work belongs to the Colab API runtime; it is not
started on a Kaggle kernel or exposed through a public GPU tunnel.

```text
 Browser
   │
   ├── static UI, auth, explicit admin controls ──▶ Vercel
   │                                                  │
   │                         app APIs ────────────────┴──▶ Kaggle CPU app
   │                                                       :3000 via api. tunnel
   │
   └── admin "Start Colab GPU" ──▶ Vercel /api/wake
                                      │ authenticated admin request
                                      ▼
                                Cloudflare Worker
                                      │ official Colab API
                                      ▼
                                Colab GPU runtime
                                (no public listener)

 Kaggle app server ── server-only job transport ──▶ Worker ── MCP ──▶ Colab
                  (transport exists; ordinary generation adapters are not wired)
 ```

The static UI, login, and account controls stay available while compute is
stopped. Vercel sends application API traffic to the configured Kaggle CPU
backend (`KAGGLE_ORIGIN`, commonly `https://api.kelaska.riau.ai`) and injects
the backend proxy token. The Colab GPU runtime is separate from that app
backend and does not need a public hostname or tunnel.

## Runtime responsibilities

| Component | Current role |
| --- | --- |
| Vercel | Static UI, auth/session functions, and explicit compute controls |
| Kaggle | CPU app/backend and its application APIs; no GPU services |
| Cloudflare Worker | Authenticated Colab runtime control and server-only job transport |
| Colab API runtime | GPU execution target, reached through the Colab API/MCP bridge |

The Vercel admin action is the control that requests or reuses a Colab GPU
runtime. `POST /api/wake` with `{ "gpu": true }` calls the Worker endpoint
`POST /__kelaska/admin/colab/start`; the Worker uses the official Colab API and
can resume a slow runtime creation from its scheduled task. The CPU app control
is a separate explicit action that starts the Kaggle CPU session.

There is no implicit wake on page load, failed authentication, `/api/auth/me`,
or an ordinary API request. `GET /api/wake` is only a credential-free readiness
probe. On Worker-backed paths, a small generation-start request may be queued
while the app backend is offline; queueing and polling do not start a Kaggle
GPU worker. The Worker has disabled the old Kaggle GPU warmup path.

## Media transport status

The Worker has a server-only `POST /__kelaska/colab/jobs` transport for bounded
`image`, `asr`, and `tts` jobs. It is authenticated with `COLAB_JOB_TOKEN`,
invokes the Colab MCP `execute_code` tool, and can return text or an output
file. This is transport infrastructure, not a claim that live media generation
is available: the ordinary KelasKA generation adapters are not yet wired to
this bridge, and runtime model bootstrapping/provider integration remains to be
completed.

Do not put the job token or Colab OAuth credentials in the browser bundle.
Vercel's private app environment payload supplies the job URL/token to the app
server; the Worker keeps the Colab OAuth credentials and job token as secrets.
See [Vercel setup](./vercel/README.md) for the exact variable names and
provisioning steps.

## Hostnames and deployment

- `api.kelaska.riau.ai` is the Kaggle CPU app tunnel used by `KAGGLE_ORIGIN`.
- The Colab GPU runtime is managed by the Worker API and has no public tunnel.
- `gpu.kelaska.riau.ai` is from the retired Kaggle GPU topology; do not use it
  for the current GPU path.

Deploy the Vercel UI/functions from the `deploy/vercel` branch. The Kaggle
session is started from the Vercel admin control and uses the Kaggle credentials
and runtime artifacts described in [the Kaggle runbook](./kaggle/README.md).
Deploy Worker changes separately with `wrangler`; `install.sh` does not deploy
the Worker.

## Retired compatibility topology

Older documentation described the Worker starting a Kaggle 2× T4 kernel,
mounting `kelaska-gpu-models`, and exposing ComfyUI, FunASR, VoxCPM, and Ollama
through `gpu.kelaska.riau.ai`. That is retired and is not the current media
execution path. Files such as `deploy/kaggle/kelaska-gpu.py`,
`deploy/kaggle/prepare-dataset.md`, the old GPU lease/coordinator state, and
the `gpu.*` tunnel remain only for compatibility or cleanup of older
deployments. Do not configure new workloads around them.

The former `deploy/spa` plus Worker-proxy topology is also a compatibility
deployment, not the Vercel project described here. `STATIC_UI_ENABLED` in that
Worker topology is distinct from the static build used by the current Vercel
branch.
