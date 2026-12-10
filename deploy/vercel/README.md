# Vercel (Hobby) — static UI, SPA shell and offline fallback

This app has ~126 API routes, but Vercel's **Hobby** plan allows at most 12
Serverless Functions per deployment. Building the full Next.js app with its
server routes on Hobby fails at deploy time. Vercel therefore only serves
static output:

- **Live static UI** — `https://kelaska-ui.vercel.app`, built from the
  `deploy/vercel` branch. That branch's root `vercel.json` parks the pieces a
  static export cannot contain (`deploy/scripts/build-vercel-static.sh`), runs
  `next build` into `out/`, and routes `/api/*` (plus `/api/wake`) to the
  Kaggle app through the `KAGGLE_ORIGIN`/`KAGGLE_PROXY_TOKEN` route config.
  Project `kelaska-ui` (`prj_78npe7nu1GZiR8M56DqbCnBnO4VU`), production branch
  `deploy/vercel`, root directory repo root, framework none, zero functions.
  Preview deployments are disabled: a Colab push would build the repo root
  with Bun/pnpm and fail with `This project is configured to use bun`. Commit
  to `deploy/vercel` (not `Colab`) to update the live static UI.
- `deploy/vercel-status` — the plain HTML page the Worker proxies to when the
  Colab app is offline (zero functions, separate project).
- `deploy/spa` — a separate client-only Next static-export shell, **not** the
  live `kelaska-ui` app (it has `/classes`; the live app has `/workspace` and
  no `/classes`). It is deployed only if a future project points at that
  directory; its `vercel.json` pins `framework: nextjs` and resets
  `outputDirectory` to `null`.

`https://kelaska.vercel.app` (the old status-page project) answers 404.

## Static UI branch

`deploy/vercel` is a deployment branch, not a feature branch: it carries the
root `vercel.json` that builds `out/` from the full app with
`deploy/scripts/build-vercel-static.sh`. With `STATIC_UI_ENABLED=1` in the
Worker, pages go to `VERCEL_ORIGIN` and `/api/*` to the live session; the
Worker also owns `POST /api/session/start` and the security headers, so Vercel
stays at zero functions. See `deploy/README.md` §7.

## SPA shell

`deploy/spa` is the standalone client-only shell (see its README). Its
`/onboarding/api-key` offers `llm.riau.ai` and `onboarding-omniroute`, but
those entries affect only the shell. The live full app's BYOK onboarding uses
the main app's provider catalogue (`lib/ai/providers.ts`,
`lib/server/provider-config.ts`, locale keys); adding a gateway there is a
separate change.

Never set `outputDirectory: out` on a project that uses the Next.js framework
preset: Vercel's Next builder looks for `out/routes-manifest.json` and fails
with `[NEXT_NO_ROUTES_MANIFEST]`. The file exists only at
`.next/routes-manifest.json`. For the SPA shell the correct setting is
`framework: nextjs` + `outputDirectory: null`; the full static UI uses
`framework: null` + the branch's own `build-vercel-static.sh`, so its
`outputDirectory: out` is correct (no Next framework preset is applied).

## CLI notes

```bash
# offline status page (project root deploy/vercel-status, framework "other")
cd deploy/vercel-status && vercel deploy --prod --yes

# standalone SPA shell (its own project, project root deploy/spa)
cd deploy/spa && npm ci && npm run build && vercel deploy --prod --yes
```

## deploy/spa single function (deploy/kaggle branch)

This branch also keeps `deploy/spa/api/[...path].ts`, its one Vercel function:
`POST /api/kaggle/wake` starts the `deploy/kaggle` worker kernel through the
Kaggle API, and every other `/api/*` streams to `SPLIT_BACKEND_ORIGIN` with
`Domain=` stripped from `Set-Cookie` so the session cookie stays host-only on
`kelas.riau.ai`. Required env: `KAGGLE_USERNAME`, `KAGGLE_KEY`,
`KAGGLE_KERNEL_REF=akjdev/kelaska-worker`. Keep it to that one file — extra
route handlers would add functions and break the Hobby cap. Note
`deploy/spa/vercel.json` follows the framework-`nextjs` /
`outputDirectory: null` pin above (see `tests/deploy/spa-vercel-config.test.ts`).
