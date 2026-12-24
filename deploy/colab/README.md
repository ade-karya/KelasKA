# Colab app node (manual start)

Colab runs the **full Next.js app** and publishes it at
`api.kelaska.riau.ai` through a named Cloudflare Tunnel. This notebook is the
app node, not the GPU job runtime. GPU runtime requests and bounded media jobs
go through the Cloudflare Worker and the official Colab API bridge documented
in [`../vercel/README.md`](../vercel/README.md).

## The Gmail account

Colab Secrets are stored **per Google account**. Start the notebook while
signed into the Gmail account that owns them; another account opening the same
link sees an empty secret list and the startup script stops with a clear
message. If two operators need to start the app, either share that one Google
account deliberately or provision the same secrets in each operator's account.
The app notebook may use a CPU runtime. GPU eligibility and provisioning are
handled separately by the Colab API account.

## One-time setup

1. In Colab → Secrets (key icon), add:
   - `KELASKA_ENV_B64` — base64 of the production `.env.local` (the same values
     Vercel uses). Generate with `base64 -w0 .env.local`.
   - `KELASKA_COLAB_TUNNEL_TOKEN` — token of the named tunnel whose public
     hostname `api.kelaska.riau.ai` routes to `localhost:3000`.
   - Optional: `KELASKA_LLMRIAU_API_KEY` — the `llm.riau.ai` gateway key
     (`LLMRIAU_API_KEY` works too). It may also ride in `KELASKA_ENV_B64`.
     Without it the notebook writes `openmaic.colab.google.yml`, the keyless
     Gemini fallback, instead of the gateway manifest.
   - Optional: `KELASKA_OPENMAIC_YML_B64` — base64 of a full `openmaic.yml`.
      Without it, the compatibility `openmaic.colab.yml` template is used. Its
      GPU base URLs point at `http://127.0.0.1:8787/...`; those legacy local
      providers are not the Colab API job bridge and are not started by this
      notebook.
2. Select a CPU runtime for the app notebook. Do not use this notebook as the
   GPU start mechanism; the Vercel admin control asks Cloudflare to provision
   or reuse a Colab API GPU runtime.
3. Make sure `AUTH_PUBLIC_URL=https://kelaska.riau.ai` is in the encoded env:
   the notebook adds it if absent, because the app otherwise builds sign-in
   redirects from PM2's internal `0.0.0.0:3000`.

## Starting

Paste `kelaska-colab.py` into a Colab notebook (its `# %%` markers make it a
valid notebook when imported with `--to notebook` too, but the file itself is
plain Python and is committed — notebooks with secrets never are). Run all
cells. The script:

1. clones/checks out the `deploy/vercel` branch into `/content/KelasKA`,
2. writes `.env.local` and `openmaic.yml` from Secrets,
3. runs `install.sh --colab --no-gpu` once per runtime (a fresh build is
   10–15 min on Colab's 2 vCPU),
4. starts the local compatibility proxy, app tunnel and PM2 (the proxy does
   not start model services),
5. checks the local `/api/health` and prints where the logs are.

Keep the tab open. Closing it, or the Colab idle timeout, stops the app; the
Worker then marks Colab offline and queues generation starts. The next run of
the notebook replays them with the submitting user's session cookie.

## Files

- `kelaska-colab.py` — cell-marked startup script (the "notebook").
- `start.sh` — idempotent proxy/tunnel/PM2 launcher.
- `gpu-proxy.mjs` — legacy loopback compatibility proxy. It is not used by the
  Colab API job bridge and does not provision a runtime.
- `openmaic.colab.yml` — sanitized model config using the loopback URLs.

## Troubleshooting

```bash
tail -f /tmp/kelaska-cloudflared.log     # tunnel connect / ingress errors
pm2 logs kelaska                         # app / generation engine
curl -fsS http://127.0.0.1:3000/api/health
```

The former `/api/host/gpu/start` endpoint has been removed. It could only start
services inside an already-running notebook and could not provision Colab
compute. The API bridge is server-only; it is not a public runtime proxy.

A fresh runtime rebuilds the app. `KELASKA_REINSTALL=1` forces a rebuild on a
warm one. Do not run `bun run build` manually while PM2 serves
`.next/standalone`; `install.sh` stops PM2 around the build and re-syncs static
assets for you.
