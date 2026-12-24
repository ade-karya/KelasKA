# Kaggle CPU app/backend

Kaggle's current role is to host the CPU application/backend. It does not own
GPU workloads. The Vercel UI and app APIs use the Kaggle session; GPU runtime
provisioning is handled separately by the Colab API through Cloudflare.

See [the Vercel runbook](../vercel/README.md) for the project environment and
the [deployment overview](../split-deployment.md) for the full topology.

## Starting the CPU app

Use the explicit **Start Kaggle app** control on the Vercel admin page. The
Vercel function checks the signed active admin session before contacting Kaggle.
The default `KAGGLE_WAKE_SCHEME` uses Kaggle's Benchmarks scheduler: it creates
or reuses a task version and schedules a bounded CPU run. The default run cap is
5,400 seconds; another explicit wake schedules a fresh run after one completes.

`KAGGLE_WAKE_SCHEME=kernel` selects the older `SaveKernel` path for CPU app
sessions. It is a compatibility fallback, not the GPU path. The admin page's
separate **Start Colab GPU** action sends `{ "gpu": true }` to the Vercel wake
function, which asks the Cloudflare Worker to create or reuse a Colab API GPU
runtime.

Nothing starts compute from a page load, auth check/failure, or ordinary API
request. `GET /api/wake` only reports readiness/configuration; it does not start
either runtime. The browser remains usable for sign-in and account controls
while the Kaggle app is stopped.

## Kaggle configuration

The Vercel CPU wake path needs these request-time settings:

- `KAGGLE_USERNAME`, `KAGGLE_KEY`, and `KAGGLE_KERNEL_REF` for the Kaggle API;
- `KAGGLE_ORIGIN` for the CPU app tunnel (commonly
  `https://api.kelaska.riau.ai`);
- `KAGGLE_PROXY_TOKEN`, matching the backend's `KELASKA_PROXY_TOKEN`;
- the private app environment payload (`KELASKA_ENV_B64`, or numbered chunks)
  and the app tunnel settings listed in
  [`vercel.env.example`](../vercel/vercel.env.example);
- `KAGGLE_DATASETS` for any private prebuilt runtime/app artifacts the session
  needs.

The wake function injects the private app environment into the Kaggle session;
the Vercel-triggered path does not require Kaggle Secrets. Keep the payload,
Kaggle API key, and proxy token out of git and the client bundle. When rotating
the payload or kernel source, follow the repush guidance in the Vercel runbook.

The session serves the app on port `3000` behind the `api.` tunnel. Configure
the Vercel rewrite to send `x-kelaska-proxy-token`; the backend rejects direct
requests without that header (except its health probe). The Kaggle session is
CPU-only: do not attach a T4 model dataset, configure a GPU tunnel, or point
application media slots at local Kaggle GPU endpoints.

## GPU and media boundary

GPU work is requested through the Vercel admin **Start Colab GPU** control and
the Cloudflare Worker. The Worker uses the official Colab API to provision or
reuse the Colab GPU runtime; it does not wake the Kaggle GPU coordinator for
media requests. The Colab runtime is not the Kaggle app server and has no
public listener.

A server-only Worker transport exists for bounded Colab MCP jobs (`image`,
`asr`, and `tts`), protected by `COLAB_JOB_TOKEN`. Ordinary KelasKA generation
adapters are not wired to it yet, so this transport does not mean live media
generation is currently available.

## Verification and troubleshooting

1. Check `GET /api/wake` for the Vercel function's readiness response. This
   probe must not start a session.
2. Start the CPU app explicitly from the admin page and inspect the Kaggle
   task/session logs.
3. Confirm the configured `KAGGLE_ORIGIN/api/health` responds and that requests
   from Vercel include the matching proxy token.
4. Start Colab GPU separately from the admin page when GPU work needs to be
   provisioned. Check the Worker's Colab runtime status; Kaggle GPU status is
   not the readiness signal for this runtime.

If the CPU app is offline, a page load or failed auth check will not wake it.
Use the admin control and inspect the reported Kaggle task status, credentials,
dataset attachments, tunnel, and proxy-token match.

## Retired Kaggle GPU files

The older Worker-started Kaggle GPU design is retired. `kelaska-gpu.py`,
`prepare-dataset.md`, GPU model datasets, `KELASKA_GPU_TUNNEL_TOKEN`,
`KELASKA_GPU_LEASE_KEY`, `gpu.kelaska.riau.ai`, and the old
`openmaic.kaggle*.yml` GPU manifests are retained only for compatibility or
historical deployments. They are not part of the current CPU app/GPU runtime
split. Do not use the retired GPU kernel as a fallback for Colab API failures.

`worker-kernel.py` is likewise from the earlier combined app + generation
worker topology; it is not the current CPU-only app startup path.
