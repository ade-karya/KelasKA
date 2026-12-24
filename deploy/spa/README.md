# Static SPA shell (Vercel Hobby)

> This directory is a standalone client-only shell, **not** the live
> `https://kelaska-ui.vercel.app` static UI. That hostname serves the full app
> built from the `deploy/vercel` branch (see `deploy/vercel/README.md`). The
> shell has `/classes`; the live app has `/workspace` and no `/classes`.

This is the **foundation** of the static UI, not the full app yet. It is a
client-only Next.js static export (`output: 'export'`) that demonstrates the
whole session seam end to end:

- Google sign-in via Supabase PKCE in the browser;
- `GET /__kelaska/status` polling (public Worker endpoint);
- **Mulai sesi** → `POST /api/session/start` (answered by the Worker, so it
  works while the app is asleep);
- **Aktifkan sesi aplikasi** → `POST /api/auth/spa/session` (answered by the
  live session app, sets an HttpOnly `kelaska_session` cookie);
- a probe button for `GET /api/stages` to verify `/api/*` really reaches the
  session;
- `/classes` — the first ported feature page: course list + create form backed
  by `GET/POST /api/stages`;
- `/classroom?id=<stageId>` — lightweight read-only player: scene list,
  prev/next, slide text and quiz questions from `GET /api/stages/:id`. Full
  narration/interactions still live in the main app.
- `/onboarding/api-key` — the BYOK gate: CAS provider save → verify → assign
  `llm`/`agent` slots, matching the main wizard's sequence. The provider list
  includes the `llm.riau.ai` gateway (`openai-compatible`,
  `https://llm.riau.ai/v1`): the first save carries the base URL and the whole
  40-model catalogue, and the model field becomes a picker. It also offers
  `onboarding-omniroute` (`https://omniroute.riau.ai/v1`, default `auto` and
  the stable `auto/*` ids) for the self-hosted gateway on the Kaggle node.
- `/settings` — read-only model settings view (providers, key masks, slots).
- `/login` and `/account` — Supabase Google sign-in and the app-cookie account
  view (`GET /api/auth/me`, `POST /api/auth/logout`), with pending-account and
  Google-failure messages.
- `/admin` — approve pending accounts, change roles, deactivate users and add
  accounts via `GET/POST /api/admin/users` and `PATCH /api/admin/users/:id`.
- `/generation-preview` — start a run (`POST /api/generation-runs`) and poll
  its snapshot until a `stageId` appears, then link to `/classroom`.
- `/workspace`, `/workbench/new`, `/pbl-v3`, `/sandbox-lab`, `/eval/whiteboard`,
  `/project-workspace` — thin shells/compat bridges. The full workbench,
  sandbox and renderer-eval surfaces still run only in the main app.

All 13 former page routes now export as static HTML. The remaining work is
depth, not coverage: richer workbench/player UIs would have to be rebuilt on
top of the same `/api/*` seam.

## Build

```bash
cd deploy/spa
npm ci                                                  # package-lock.json
NODE_OPTIONS=--max-old-space-size=2048 npm run build   # → out/
```

Set `NEXT_PUBLIC_SUPABASE_URL` and `NEXT_PUBLIC_SUPABASE_ANON_KEY` at build
time — Next bakes `NEXT_PUBLIC_*` into the static bundle. Register
`https://kelaska.riau.ai/` (the SPA root) as a Supabase Redirect URL.

If this shell gets its own Vercel project: root directory `deploy/spa`,
framework Next.js, output `out/`.
`deploy/spa/vercel.json` pins `framework: nextjs` and resets
`outputDirectory` to `null` (auto-detect). Do **not** set it to `out`: the
Next.js builder then treats `out` as its distDir, looks for
`out/routes-manifest.json` and fails every deploy with
`[NEXT_NO_ROUTES_MANIFEST]` (the file only exists at
`.next/routes-manifest.json`). A static export is deployed correctly when
Vercel auto-detects `output: 'export'` itself. There is no repo-root
`vercel.json` build command; the Worker provides all security headers, so none
are configured here (`headers()` is unsupported by static export anyway).

## Worker prerequisites

- `STATIC_UI_ENABLED=1`
- `SESSION_APP_ORIGIN=https://app.kelaska.riau.ai`
- secrets `SUPABASE_URL` and `SUPABASE_ANON_KEY`

See `deploy/README.md` §7 and `deploy/kaggle/README.md` (APP_MODE).

## Security note

Unlike the full app, a static SPA must hold the short-lived Supabase token in
the browser until it is exchanged for the app cookie. The app cookie itself is
HttpOnly + SameSite=Lax and never readable by JavaScript. Do not put the
Supabase service-role key or `EDGE_ADMIN_TOKEN` in this bundle.
