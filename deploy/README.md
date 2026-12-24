# Deployment — Vercel, Cloudflare, Kaggle, Colab

Satu codebase Next.js dengan profil deployment berbeda. Kode aplikasi **tidak**
dipecah menjadi `apps/*`; yang berbeda adalah konfigurasi, env, skrip, dan
dokumentasi tiap target.

> **Current split topology:** Cloudflare routes the public hostname, Vercel
> serves the static UI/status fallback, and the existing app backend keeps the
> application, database, LLM, and generation queue. An explicit admin action
> asks the Worker to provision/reuse a Colab GPU runtime through the official
> Colab API. This does not start compute on page load or authentication failure.
> The bounded Colab media-job transport is in place, but ordinary image/ASR/TTS
> provider adapters are **not connected yet**; do not treat it as live media
> generation. See [`split-deployment.md`](split-deployment.md) and
> [`vercel/README.md`](vercel/README.md).

## Matriks kemampuan

| Profil | Peran | Catatan |
| --- | --- | --- |
| `self-hosted` | aplikasi penuh | Docker Compose / `bun run start` / PM2 |
| `kaggle` | backend penuh atau worker GPU lama | Hanya jika diaktifkan eksplisit; bukan jalur GPU aktif untuk deployment split |
| `colab` | app node atau runtime GPU API | App node manual dan runtime media API adalah runtime terpisah |
| `vercel` (Hobby) | UI statis / fallback | Tidak menjalankan aplikasi Next.js penuh pada batas 12 function |
| `cloudflare` | Worker routing/orchestration | Worker mengatur rute/queue dan Colab API; bukan runner model lokal |

Vercel Hobby tidak dapat menjalankan app Next.js penuh (~126 route) karena
batas Serverless Function. Pada split deployment, halaman statis dan API
routing dipisahkan: Cloudflare Worker meneruskan trafik ke backend yang sudah
ada dan hanya memulai Colab setelah permintaan eksplisit yang terautentikasi.
Kaggle GPU worker yang lama masih terdokumentasi untuk kompatibilitas, tetapi
bukan lagi jalur start media pada Worker ini.

Untuk detail alur aktif dan batas integrasi, lihat
[`split-deployment.md`](split-deployment.md) dan
[`vercel/README.md`](vercel/README.md). Dokumentasi `kaggle/` yang lama
menjelaskan profil kompatibilitas/legacy dan tidak berarti Worker aktif akan
memulai GPU Kaggle.

## Legacy two-branch deployment: Vercel UI + Kaggle compute

The `deploy/vercel` and `deploy/kaggle` branches retain an older topology.
Vercel Hobby serves the **static UI with zero functions**; API traffic can be
rewritten to a Kaggle tunnel where the full app and GPU services share one
session. This is not the current Cloudflare/Colab API GPU-start path. See
[`deploy/vercel/README.md`](./vercel/README.md) for the Vercel project setup and
environment variables, and [`deploy/kaggle/README.md`](./kaggle/README.md) for
the Kaggle notebook (`KelasKA-Kaggle-Deploy.ipynb`, generated from
`deploy/kaggle/kelaska-vercel-kernel.py`).

```
 browser ──▶ Vercel (static UI, 0 functions)
                 │  /api/* → CDN rewrite → KAGGLE_ORIGIN + proxy token
                 ▼
               Legacy Kaggle: Next.js app :3000 + GPU services
```

Use [`split-deployment.md`](split-deployment.md) for the current Worker-routed
topology. Do not infer that a page/API request starts the legacy Kaggle GPU
worker.

---

## Mengapa worker eksternal

Generation run disimpan di tabel `generation_runs` dan diklaim oleh proses
manapun yang menjalankan runner (`lib/server/generation/run/runner.ts`). Event
run juga dibaca dari database, sehingga SSE (`/api/generation-runs/:id/events`)
dan polling snapshot bekerja lintas proses. Artinya:

1. Vercel/Cloudflare hanya **mengantre** run lewat `POST /api/generation-runs`
   atau `POST /api/generate-classroom`.
2. Worker host (Kaggle, Colab, atau VPS) menjalankan build penuh dengan
   `OPENMAIC_AGENT_RUNTIME_ENABLED=true` dan mengklaim run itu.
3. Browser yang menunggu di Vercel/Cloudflare tetap menerima progres lewat SSE
   yang membaca event dari database yang sama.

Tanpa worker yang hidup, antrean tidak pernah diproses — itu sebabnya mode
terbatas **wajib** dipasangkan dengan [`deploy/worker`](worker/README.md).

Cloudflare **Workers** via OpenNext sengaja tidak dipakai sebagai target utama:
`lib/persistence/server-provider.ts` menyimpan satu `pg.Pool` global per proses,
sedangkan Workers melarang I/O lintas request (`Cannot perform I/O on behalf of
a different request`). Migrate ke pool per-request/`maxUses: 1` diperlukan
sebelum Workers bisa dipakai. [`deploy/cloudflare`](cloudflare/README.md)
memakai **Cloudflare Containers**, yang menjalankan Dockerfile penuh sehingga
batasan itu tidak ada.

## Memilih profil

`OPENMAIC_DEPLOY_TARGET` menang atas deteksi otomatis. Nilai yang diterima:
`self-hosted`, `vercel`, `cloudflare`, `kaggle`, `colab`.

| Variabel host | Profil terdeteksi |
| --- | --- |
| `VERCEL=1` | `vercel` |
| `CF_PAGES=1` atau `WORKERS_CI=1` | `cloudflare` |
| `KAGGLE_KERNEL_RUN_TYPE` / `KAGGLE_URL_BASE` | `kaggle` |
| `COLAB_RELEASE_TAG` / `COLAB_BACKEND_VERSION` | `colab` |
| tidak ada | `self-hosted` |

Perilaku yang diubah profil:

- `next.config.ts`: `output: 'standalone'` hanya untuk profil non-serverless.
  Vercel/OpenNext memakai output bawaan Next.
- `lib/server/instrumentation-node.ts`: validasi boot yang **fatal** dan peringatan
  konfigurasi tetap jalan, lalu proses berhenti sebelum memulai runner,
  schedule, dan koneksi `LISTEN`/`NOTIFY`. Route API tidak berubah.
- Pengaturan media lokal (ComfyUI/Ollama/FunASR/VoxCPM) tidak boleh diarahkan
  ke host serverless; pakai provider cloud atau endpoint GPU worker.

## Isi direktori


```
deploy/
  README.md                       ← ini
  shared/
    env.serverless.example        ← env minimal untuk Vercel / Cloudflare
    env.worker.example            ← env minimal untuk host worker
  vercel/
    vercel.json                   ← build, region, batas durasi fungsi
    README.md
  cloudflare/
    README.md
    containers/
      wrangler.jsonc              ← Container + Durable Object binding
      worker.ts                   ← proxy request + pewarisan env
      package.json                ← @cloudflare/containers + wrangler
      tsconfig.json
      deploy.sh
  kaggle/
    README.md                     ← copy-paste cell + proxy port
    run.sh                        ← pembungkus install.sh --kaggle
  colab/
    README.md                     ← copy-paste cell + keep-alive
    run.sh                        ← pembungkus install.sh --colab
  worker/
    README.md                     ← menjalankan host penuh sebagai worker DB
```

`*.ipynb` sengaja tidak disimpan di repo (lihat `.gitignore`: notebook
menyangkut kredensial). Notebook Kaggle/Colab dibuat dari cell yang ada di
README masing-masing.

## Langkah umum

1. Siapkan satu PostgreSQL yang bisa diakses semua host (Neon/Supabase untuk
   Vercel, atau instance sendiri). Pakai connection pooler untuk serverless.
2. Siapkan penyimpanan byte: `HF_S3_*` (disarankan) atau asset store PostgreSQL.
   Jangan mengandalkan `data/` di host serverless.
3. Isi env serverless dari `shared/env.serverless.example` dan env worker dari
   `shared/env.worker.example`. **Nilai `DATABASE_URL` dan `OPENMAIC_SECRET_KEY`
   harus identik** di kedua host.
4. Nyalakan worker lebih dulu, baru arahkan traffic ke Vercel/Cloudflare.
5. Verifikasi: `GET /api/health` harus `200` di kedua host, dan
   `GET /api/generation-runs` harus bisa membaca antrean yang sama.

## Verifikasi perubahan kode

```bash
bun run test tests/config/deploy-target.test.ts
bunx tsc --noEmit -p tsconfig.build.json
```

Tes `tests/server/health-access-code.test.ts` membandingkan payload health
secara eksak; jangan menambah field `deployTarget` ke respons publik.
