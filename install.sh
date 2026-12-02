#!/usr/bin/env bash
#
# install.sh — Installer server fresh Kelas Kecerdasan Artifisial dengan runtime Bun (Ubuntu/Debian).
#
# Versi ini menggantikan installer Node/pnpm lama. Salinan installer lama
# tersedia sebagai install-node.sh bila masih dibutuhkan.
#
# Yang disiapkan:
#   1. Paket sistem (apt): git, curl, unzip, build tools, header cairo/pango
#      untuk modul native, dan ffmpeg (bisa dilewati).
#   2. Bun di /usr/local/bin/bun (versi minimum 1.3.14; bisa dipin via
#      --bun-version=X). Diunduh dari registry npm dengan cadangan installer
#      resmi bun.sh, karena GitHub Releases sesekali membalas 5xx/504. Node.js
#      dan pnpm TIDAK diinstal.
#   3. PostgreSQL (default: otomatis) dari repo resmi PGDG: bila DATABASE_URL
#      belum ada di .env.local/environment, installer memasang PostgreSQL,
#      membuat database + user `openmaic`, dan menulis DATABASE_URL. Aplikasi
#      versi ini menolak start tanpa database. Lewati dengan --no-postgres bila
#      Anda memakai database eksternal (Supabase/Neon/dll.).
#   4. `.env.local` dasar: dibuat dari `.env.example` bila belum ada, lalu
#      dilengkapi ACCESS_CODE, OPENMAIC_SECRET_KEY, flag TTS browser-native,
#      ALLOW_LOCAL_NETWORKS, dan setelan persistence bila DATABASE_URL ada.
#      Nilai yang sudah diisi user tidak ditimpa (kecuali flag installer).
#      Pada --colab, preset produksi memaksa feature flag aplikasi ON, kecuali
#      workbench: upstream default-nya classic home, jadi hanya
#      --with-workbench yang menulis NEXT_PUBLIC_WORKBENCH_ENABLED=true. Endpoint
#      model lokal/Docker dikosongkan HANYA bila host tidak punya GPU NVIDIA;
#      dengan GPU, langkah 4g menyalakan layanan media lokal dan endpoint yang
#      hidup. Pada --kaggle, preset produksi TIDAK memaksa feature flag: nilai
#      aplikasi mengikuti default upstream, dan installer hanya mengisi endpoint
#      media lokal yang benar-benar lolos health check.
#   4g. Layanan model lokal GPU (--with-gpu, atau --colab/--kaggle di host NVIDIA):
#      scripts/gpu-services.sh memasang + menjalankan ComfyUI (gambar), FunASR
#      (ASR, CUDA) dan VoxCPM2 (TTS), lalu installer hanya mengaktifkan layanan
#      yang lolos health check. LLM lokal (Ollama) TIDAK ikut: chat memakai
#      Gemini dan VRAM GPU dipakai model media; hanya --with-gpu eksplisit yang
#      memasukkannya. Model disimpan di --gpu-dir (default /opt/gpu-models),
#      bukan di repo. Endpoint mati tidak pernah masuk .env.local/openmaic.yml.
#   4h. Kredensial GitHub: `scripts/github-credentials.sh` mengisi
#      GITHUB_TOKEN/GH_TOKEN di .env.local dan memasang helper kredensial git,
#      jadi `git push/pull` tidak meminta password. Sumber token: flag
#      --github-token=, environment, file seed ~/.config/kelaska/github.env,
#      atau `gh auth token`. Host baru cukup membawa file seed (mode 600) atau
#      memakai --github-token=; tidak ada token yang ditulis ke dalam repo.
#      Langkah ini non-fatal: tanpa token installer tetap berjalan.
#   4b. `openmaic.yml` (model/provider/slot) dibuat dari DEFAULT_MODEL bila
#      providernya jelas; secret tetap di .env.local dan dirujuk ${VAR}.
#      File yang sudah ada tidak pernah ditimpa (lewati: --no-openmaic-yml);
#      provider/slot GPU yang belum ada ditambahkan tanpa mengubah isi user.
#      Default: provider Gemini native `google` (--google-key/GOOGLE_API_KEY),
#      slot llm/agent = gemini-3.6-flash + fallback 3.5-flash-lite, classroom
#      = 3.5-flash-lite. Transport CLI (opencode/codex/antigravity) OFF.
#   5. Dependensi JS via `bun install`. Installer menambahkan `workspaces`
#      (dari pnpm-workspace.yaml) dan `trustedDependencies` ke package.json
#      agar monorepo + modul native bekerja di Bun, lalu menulis bun.lock.
#   6. Verifikasi vendor PPTX + kontrak engine, opsional build produksi,
#      opsional browser Playwright, dan opsional PM2. Situs dokumentasi statis
#      `/docs` (packages/docs) dibangun paralel dengan build aplikasi lalu
#      disalin ke public/docs-site; lewati dengan --no-docs.
#   7. PM2 (--with-pm2) dijalankan dengan Bun (tanpa Node). Aplikasi memakai
#      ecosystem.bun.config.cjs -> server standalone Next.js di Bun.
#
# Cara pakai:
#   sudo ./install.sh [opsi]
#
# Opsi:
#   --yes                 Non-interaktif (tanpa konfirmasi).
#   --with-postgres       Paksa instal & setup PostgreSQL lokal dari PGDG.
#   --no-postgres         Lewati PostgreSQL (pakai database eksternal).
#                         Default: otomatis — pasang lokal bila DATABASE_URL
#                         belum ada di .env.local / environment.
#   --pg-major=N          Mayor PostgreSQL (default: 18).
#   --pg-password=PASS    Paksa password Postgres (default: acak/idempoten).
#   --no-install          Lewati `bun install` (hanya sistem + env).
#   --no-openmaic-yml     Jangan buat openmaic.yml; konfigurasi model tetap
#                         legacy (DEFAULT_MODEL/MODEL_ROUTES + Settings).
#   --with-openmaic-yml   Paksa pembuatan openmaic.yml (default: otomatis bila
#                         DEFAULT_MODEL berbentuk provider:model dan providernya
#                         punya key/transport yang jelas).
#   --build               Jalankan `bun --bun run build` di akhir.
#   --rebuild             Sama seperti --build, tetapi paksa build ulang walau
#                         sumber + NEXT_PUBLIC tidak berubah (default: build
#                         yang tidak berubah dilewati; hanya PM2/aset disegarkan).
#   --with-pm2            Instal PM2 (via Bun) + build + jalankan aplikasi.
#   --with-omniroute      Jalankan OmniRoute (dashboard non-headless) di
#                         127.0.0.1:20128 dari artifact dataset, lalu diteruskan
#                         tunnel sebagai https://omniroute.riau.ai. Default:
#                         otomatis ON di Kaggle (host ingress omniroute.*).
#   --no-omniroute        Jangan jalankan OmniRoute.
#   --with-webmin         Pasang + jalankan Webmin (https://webmin.riau.ai) di
#                         127.0.0.1:10000. Default: otomatis ON di Kaggle.
#                         Snapshot OmniRoute + Webmin disimpan di Supabase
#                         Storage (bucket KELASKA_PERSIST_BUCKET) setiap
#                         KELASKA_PERSIST_INTERVAL detik (default 300) dan
#                         dipulihkan saat sesi baru dimulai.
#   --no-webmin           Jangan pasang/jalankan Webmin.
#   --no-watchdog         Jangan jalankan watchdog sesi (OmniRoute, Webmin,
#                         cloudflared, loop snapshot). Default: ON; watchdog
#                         menyalakan ulang layanan yang mati selama sesi.
#   --no-docs             Jangan bangun situs dokumentasi /docs (packages/docs);
#                         /docs lalu menjawab "belum dibangun". Default: bangun
#                         paralel dengan build produksi.
#   --with-docs           Paksa build dokumentasi (default).
#   --with-playwright     Instal browser Chromium untuk e2e Playwright.
#   --full                Setara --build --with-playwright.
#   --fast                Build cepat untuk demo: lewati typecheck Next.js dan
#                         minifikasi artefak importer yang tidak dipakai browser.
#                         Build rilis normal tetap memeriksa tipe.
#   --no-fast             Paksa build penuh (default; berguna setelah --fast).
#   --colab               Preset Colab produksi: --yes --with-pm2 (build
#                         standalone + PM2) dengan semua feature flag aplikasi
#                         ON — kecuali workbench (opt-in, lihat
#                         --with-workbench). PostgreSQL mengikuti mode otomatis (bisa
#                         dioverride flag lain). Bila host punya NVIDIA GPU,
#                         layanan model media lokal (ComfyUI/FunASR/VoxCPM2)
#                         otomatis disiapkan dan diaktifkan; Ollama/LLM lokal
#                         tidak dipasang (chat memakai Gemini). Host tanpa GPU
#                         tetap mengosongkan endpoint lokal seperti sebelumnya
#                         (Docker/SearXNG/Lemonade tidak dipakai).
#                         Playwright tidak dipasang (tambahkan sendiri untuk
#                         e2e); --no-start hanya menyiapkan build tanpa
#                         menjalankan PM2 maupun layanan GPU.
#   --kaggle              Preset produksi untuk notebook Kaggle: --yes --with-pm2
#                         (build standalone + PM2) TANPA memaksa feature flag —
#                         flag aplikasi mengikuti default upstream (semua OFF,
#                         workbench = classic home). PostgreSQL mengikuti mode
#                         otomatis. Di host NVIDIA layanan media lokal
#                         (ComfyUI/FunASR/VoxCPM2) ikut disiapkan seperti
#                         --colab; Ollama/LLM lokal tetap tidak dipasang.
#                         Kaggle juga dikenali otomatis (/kaggle atau
#                         KAGGLE_KERNEL_RUN_TYPE): ringkasan memakai instruksi
#                         port Kaggle (bukan output.serve_kernel_port_as_window
#                         milik Colab), unit systemd dilewati, dan default
#                         --gpu-dir menjadi /kaggle/working/gpu-models —
#                         tambahkan --gpu-dir=/kaggle/temp/gpu-models agar bobot
#                         ~GB tidak ikut tersimpan saat "Save Version" (kuota
#                         output 20 GB). Playwright tidak dipasang; --no-start
#                         tetap membuat build tanpa PM2/layanan GPU.
#   --with-gpu            Paksa langkah layanan model lokal GPU walau tanpa
#                         --colab/--kaggle. Butuh NVIDIA GPU (nvidia-smi). Flag eksplisit
#                         ini juga memasang Ollama + model LLM lokal (opt-in).
#   --no-gpu              Jangan sentuh layanan GPU lokal (menang atas --colab/--kaggle).
#   --gpu-dir=DIR         Direktori model/layanan GPU (default: /opt/gpu-models).
#   --gpu-ollama-model=M  Model Ollama untuk --with-gpu (default: llama3.2:3b).
#   --gpu-image-model=M   Checkpoint ComfyUI (default: sd_xl_base_1.0.safetensors;
#                         "none" melewati unduhan ~6.9 GB).
#   --with-workbench      Pakai workbench sebagai beranda (`/`): tulis
#                         NEXT_PUBLIC_WORKBENCH_ENABLED=true (nama upstream;
#                         setara instruksi README upstream). Default OFF, jadi
#                         beranda adalah classic home seperti default upstream.
#   --no-workbench        Pastikan beranda = classic home: kosongkan nama baru
#                         DAN nama lama NEXT_PUBLIC_PRO_WORKBENCH_ENABLED yang
#                         dipaksa ON oleh preset versi sebelumnya.
#   --with-auth           Aktifkan lapisan akun (AUTH_ENABLED=true): masuk hanya
#                         dengan Google lewat Supabase Auth, siswa ke beranda
#                         belajar, guru ke ruang kerja, admin ke /admin.
#                         Default: ON untuk --colab/--kaggle BILA DATABASE_URL
#                         terisi, project Supabase terkonfigurasi (URL + kunci
#                         anon/publishable, termasuk NEXT_PUBLIC_*) DAN provider
#                         Google di Supabase aktif (dicek lewat /auth/v1/settings).
#                         Tanpa itu semua pengunjung akan terkunci di /login yang
#                         belum bisa membuka pintu, jadi preset tersebut membuatnya
#                         tetap OFF dengan catatan. OFF untuk mode lain.
#   --no-auth             Matikan lapisan akun (AUTH_ENABLED dikosongkan);
#                         deployment kembali memakai ACCESS_CODE/anonymous owner.
#   --auth-admin-email=EMAIL
#                         Email Google admin pertama (boleh daftar dipisah koma).
#                         Alamat ini dibuat sebagai admin aktif saat pertama kali
#                         masuk lewat Google; dialah yang menyetujui akun lain.
#   --auth-public-url=URL Origin publik aplikasi (mis. https://kelaska.riau.ai).
#                         OPSIONAL; wajib bila aplikasi di belakang proxy (Colab/
#                         tunnel) agar redirect alur login (/login, beranda per
#                         peran, callback) mengarah ke domain publik, bukan ke
#                         alamat internal listener.
#   --dev                 Preset pengembangan: --yes, tanpa build produksi dan
#                         tanpa PM2, lalu menjalankan `bun --bun run dev` di
#                         latar belakang (log: data/dev-server.log, PID:
#                         data/dev-server.pid). Port dari PORT di .env.local
#                         (default 3000). Butuh Chromium e2e? Tambahkan
#                         --with-playwright.
#   --no-start            Jangan jalankan server otomatis: pada --dev dev server
#                         tidak diluncurkan, pada --colab/--kaggle/--with-pm2 build tetap
#                         dibuat tetapi proses PM2 tidak dijalankan.
#   --with-ffmpeg         Instal ffmpeg (default ON; no-op).
#   --no-ffmpeg           Lewati ffmpeg (ekstraksi media lokal mati).
#   --with-browser-tts    TTS browser-native ON (default ON; no-op).
#   --no-browser-tts      TTS browser-native OFF (butuh provider TTS ber-key).
#   --bun-version=X       Pin versi Bun, mis. --bun-version=1.4.4.
#   --min-bun-version=X   Ubah versi minimum Bun (default: 1.3.14).
#   --with-google         Aktifkan provider Gemini native `google` (default ON).
#   --no-google           Lewati provider Gemini sepenuhnya.
#   --google-key=KEY      Tulis GOOGLE_API_KEY ke .env.local. Tanpa flag ini
#                         installer memakai GOOGLE_API_KEY/GEMINI_API_KEY dari
#                         environment atau nilai yang sudah ada di .env.local.
#   --github-token=KEY    Tulis GITHUB_TOKEN + GH_TOKEN ke .env.local, pasang
#                         helper kredensial git, dan simpan token ke file seed
#                         ~/.config/kelaska/github.env (mode 600) agar bisa
#                         dibawa ke host lain. Tanpa flag ini installer memakai
#                         GITHUB_TOKEN/GH_TOKEN dari environment, file seed,
#                         atau `gh auth token`. Tidak ada token di repo.
#   --no-model-refresh    Jangan segarkan katalog model dari CLI lokal.
#   --with-opencode       Aktifkan transport OpenCode CLI (default OFF).
#   --no-opencode         Matikan transport OpenCode CLI (default).
#   --with-codex          Aktifkan transport Codex SDK (default OFF).
#   --no-codex            Matikan transport Codex SDK (default).
#   --with-antigravity    Pasang + aktifkan Google Antigravity CLI (default OFF).
#   --no-antigravity      Lewati Google Antigravity CLI (agy) (default).
#   -h, --help            Tampilkan bantuan ini.
#
# Catatan:
#   - Idempoten: aman dijalankan ulang. Password Postgres dipakai ulang dari
#     .env.local; .env.local yang ada hanya dilengkapi, bukan ditimpa.
#   - `bun install` memang menulis `workspaces` ke package.json dan membuat
#     bun.lock. Itu bagian dari migrasi workspace pnpm -> Bun dan aman
#     di-commit.
#   - Installer ini memisahkan konfigurasi: secret + runtime di .env.local,
#     provider/model/slot di openmaic.yml. Bila DEFAULT_MODEL sudah ada dan
#     providernya jelas (CLI tanpa key, atau key <PREFIX>_API_KEY tersedia),
#     installer membuat openmaic.yml lalu mengomentari DEFAULT_MODEL agar
#     tidak ada dua sumber kebenaran. File openmaic.yml milik user tidak
#     pernah ditimpa; blok models: milik installer disegarkan. Pakai
#     --no-openmaic-yml untuk tetap legacy.
#   - Default deployment memakai Gemini lewat preset native `google`
#     (bukan endpoint OpenAI-compatible: Pi classroom menolaknya). Installer
#     menulis GOOGLE_API_KEY + GOOGLE_MODELS dan slot llm/agent ke
#     google:gemini-3.6-flash dengan fallback gemini-3.5-flash-lite; slot
#     classroom memakai gemini-3.5-flash-lite (kuota harian besar).
#     gemini-3.8-flash (kualitas #1) tetap ada di allowlist untuk dipilih
#     manual saat kapasitasnya tersedia. Kuota free tier: 3.8/3.6 = 20 RPD,
#     *-flash-lite = 500 RPD.
#   - Transport CLI lokal (OpenCode, Codex, Antigravity) NONAKTIF secara
#     default: tidak ada discovery `opencode models`/`codex app-server`/
#     `agy models`, tidak ada blok provider-nya di openmaic.yml, dan agy tidak
#     dipasang. Aktifkan satu per satu dengan --with-opencode, --with-codex,
#     atau --with-antigravity. Konfigurasi lama tidak dihapus, hanya tidak
#     disegarkan/diperbarui.
#   - Setiap run (bila satu transport CLI diaktifkan) menyegarkan katalognya:
#     `opencode models` mengisi OPENCODE_MODELS/OPENCODE_GO_MODELS,
#     `codex app-server` mengisi CODEX_MODELS, `agy models` mengisi
#     ANTIGRAVITY_MODELS, lalu blok models: di openmaic.yml (milik installer)
#     diperbarui. Discovery gagal/offline -> daftar lama dipertahankan.
#   - Sinkron katalog model menulis .env.local/openmaic.yml dan tidak dibaca
#     oleh build, jadi pada --build/--with-pm2 discovery berjalan paralel dengan
#     build produksi; log-nya diputar setelah build selesai.
#   - Langkah berat tidak dijalankan serial: 4g melepas gpu-services.sh ke latar
#     (unduhan SDXL ~6.9 GB + pip) lalu `bun install` jalan bersamaan, bootstrap
#     skema database berjalan selama build, dua verifikasi dependensi paralel,
#     dan scripts/build-packages.mjs memakai 3 build paralel di host >= 4 vCPU /
#     12 GB. Fase 2 (terapkan_layanan_gpu) tetap menunggu health check sebelum
#     4a/4b menulis endpoint, karena NEXT_PUBLIC_* dipanggang saat build.
#   - Bila --colab/--kaggle/--with-pm2 dijalankan saat dev server hasil --dev masih
#     hidup, installer menghentikannya (grup proses di data/dev-server.pid)
#     sebelum PM2 memakai PORT yang sama.
#   - pgAdmin4 tidak termasuk di installer Bun ini; gunakan install-node.sh
#     bila membutuhkannya. OpenCode CLI juga tidak termasuk (install-node.sh).
#   - Codex CLI (@openai/codex) tetap ikut `bun install` bila transport codex
#     diaktifkan; autentikasinya (API key / device code) dilakukan dari UI Pro
#     Workbench (ikon kunci di header chat pane), bukan dari terminal.
#   - Google Antigravity CLI (agy) adalah transport antigravity: turn berjalan
#     lewat `agy` dengan mode tool-call yang diurai harness. Login Google lewat
#     `agy` secara interaktif di terminal; kredensial disimpan oleh CLI di
#     server. Hanya dipasang dengan --with-antigravity.
#   - Layanan GPU dijalankan detached dengan PID di <gpu-dir>/pids dan log di
#     <gpu-dir>/logs; skripnya bisa dipakai ulang tanpa installer:
#       ./scripts/gpu-services.sh --status
#       ./scripts/gpu-services.sh --only comfyui
#     Ollama/LLM lokal hanya ikut pada --with-gpu eksplisit; --colab/--kaggle tidak
#     memasang maupun mengaktifkannya (chat tetap di Gemini).
#     Status terakhir ada di <gpu-dir>/gpu-services.env. Setelah reboot host,
#     jalankan ulang installer (idempoten) atau skrip itu untuk start ulang.

set -euo pipefail

# Debian-family installer (postgresql-common, tzdata, Playwright --with-deps)
# memicu debconf yang menggantung di server tanpa TTY.
export DEBIAN_FRONTEND=noninteractive
export NEXT_TELEMETRY_DISABLED=1

# ---------------------------------------------------------------- warna & log
if [[ -t 1 ]]; then
  HIJAU='\033[0;32m'; KUNING='\033[0;33m'; MERAH='\033[0;31m'; RESET='\033[0m'
else
  HIJAU=''; KUNING=''; MERAH=''; RESET=''
fi
info()  { echo -e "${HIJAU}[install]${RESET} $*"; }
warn()  { echo -e "${KUNING}[install] peringatan:${RESET} $*" >&2; }
fail()  { FAILED_BY_FAIL=1; echo -e "${MERAH}[install] GAGAL:${RESET} $*" >&2; exit 1; }

LANGKAH="startup"
FAILED_BY_FAIL=0
on_exit() {
  local rc=$?
  if [[ -n "${MODEL_SYNC_PID:-}" ]]; then
    kill "$MODEL_SYNC_PID" 2>/dev/null || true
  fi
  if [[ -n "${GPU_SYNC_PID:-}" ]]; then
    kill "$GPU_SYNC_PID" 2>/dev/null || true
  fi
  if [[ -n "${BOOTSTRAP_PID:-}" ]]; then
    kill "$BOOTSTRAP_PID" 2>/dev/null || true
  fi
  if [[ -n "${DOCS_BUILD_PID:-}" ]]; then
    kill "$DOCS_BUILD_PID" 2>/dev/null || true
  fi
  [[ "$rc" -eq 0 || "$rc" -eq 141 ]] && return 0
  if [[ "$FAILED_BY_FAIL" -eq 0 ]]; then
    echo -e "${MERAH}[install] GAGAL:${RESET} berhenti di langkah '${LANGKAH}' (exit ${rc})." >&2
    echo "  Perbaiki pesan di atas lalu jalankan ulang: sudo ./install.sh --yes" >&2
  fi
}
trap on_exit EXIT

# ------------------------------------------------- direktori repo (root proyek)
ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "$ROOT_DIR"
[[ -f package.json ]] \
  || fail "install.sh harus dijalankan dari root repo Kelas Kecerdasan Artifisial (package.json tidak ada di $ROOT_DIR)."

# ------------------------------------------------------------------ opsi CLI
ASSUME_YES=0
WITH_POSTGRES=auto
WITH_INSTALL=1
WITH_OPENMAIC_YML=1
WITH_MODEL_REFRESH=1
# Transport CLI lokal nonaktif secara default (opt-in lewat --with-*).
WITH_OPENCODE=0
WITH_CODEX=0
WITH_ANTIGRAVITY=0
WITH_ANTIGRAVITY_EXPLICIT=0
# Gemini native adalah provider default.
WITH_GOOGLE=1
GOOGLE_KEY_ARG=""
# Kredensial GitHub: flag eksplisit menang; tanpa flag, skrip membaca env/seed/gh.
GITHUB_TOKEN_ARG=""
WITH_BUILD=0
WITH_PLAYWRIGHT=0
# Situs dokumentasi /docs (packages/docs) dibangun paralel dengan build utama.
WITH_DOCS=1
WITH_PM2=0
WITH_COLAB=0
WITH_KAGGLE=0
# OmniRoute (dashboard non-headless di 127.0.0.1:20128): "auto" = ON di
# Kaggle, karena omniroute.riau.ai adalah hostname pada tunnel host ini.
# Host lain tetap opt-in lewat --with-omniroute.
WITH_OMNIROUTE="auto"
# Webmin (panel admin di 127.0.0.1:10000, webmin.riau.ai): "auto" = ON di
# Kaggle. Konfigurasi + snapshot data OmniRoute/Webmin disimpan di Supabase
# Storage agar sesi notebook berikutnya memulihkan keadaan terakhir.
WITH_WEBMIN="auto"
# KAGGLE_ENV = sedang berjalan di notebook Kaggle (dideteksi atau --kaggle).
KAGGLE_ENV=0
# Layanan model lokal GPU: "auto" = aktif hanya pada --colab/--kaggle + NVIDIA GPU.
WITH_GPU="auto"
WITH_GPU_EXPLICIT=0
GPU_DIR="${GPU_MODELS_DIR:-/opt/gpu-models}"
GPU_DIR_DIMINTA=0
if [[ -n "${GPU_MODELS_DIR:-}" ]]; then GPU_DIR_DIMINTA=1; fi
GPU_OLLAMA_MODEL="${GPU_OLLAMA_MODEL:-llama3.2:3b}"
GPU_OLLAMA_MODEL_DIMINTA=0
GPU_IMAGE_MODEL="${GPU_IMAGE_MODEL:-sd_xl_base_1.0.safetensors}"
GPU_AKTIF=""
# LLM lokal (Ollama) bukan bagian preset --colab/--kaggle: chat memakai Gemini dan VRAM
# GPU dipakai model media. "auto" = hanya ikut bila --with-gpu diminta eksplisit.
WITH_GPU_LLM="auto"
# Workbench sebagai beranda: opt-in mengikuti upstream (default OFF -> classic
# home di `/`). Preset lama memaksa NEXT_PUBLIC_PRO_WORKBENCH_ENABLED=true;
# nama itu kini deprecated upstream (dibaca hanya bila nama baru kosong).
WITH_WORKBENCH=0
WITH_WORKBENCH_EXPLICIT=0
# Lapisan akun: "auto" = ON hanya untuk --colab/--kaggle dengan DATABASE_URL.
WITH_AUTH="auto"
WITH_AUTH_EXPLICIT=0
AUTH_ADMIN_EMAIL_ARG="${AUTH_ADMIN_EMAILS:-${AUTH_ADMIN_EMAIL:-}}"
AUTH_PUBLIC_URL_ARG="${AUTH_PUBLIC_URL:-}"
WITH_DEV=0
WITH_SERVER_START=1
FAST_BUILD="auto"
# --rebuild memaksa `next build` walau sidik jari sumber + NEXT_PUBLIC sama
# dengan build terakhir (default: build yang tidak berubah dilewati).
FORCE_BUILD=0
SYNC_MODEL_PARALLEL=0
SYNC_MODEL_DONE=0
MODEL_SYNC_PID=""
MODEL_SYNC_LOG=""
MODEL_SYNC_RC_FILE=""
# Layanan GPU dan bootstrap skema database berjalan di latar agar tumpang
# tindih dengan `bun install`/build (host dengan beberapa vCPU + RAM besar).
GPU_SYNC_PID=""
GPU_SYNC_LOG=""
GPU_SYNC_RC_FILE=""
BOOTSTRAP_PID=""
BOOTSTRAP_LOG=""
BOOTSTRAP_RC_FILE=""
BOOTSTRAP_DONE=0
WITH_FFMPEG=1
WITH_BROWSER_TTS=1
PG_MAJOR="${PG_MAJOR:-18}"
PG_PASSWORD="${PG_PASSWORD:-}"
BUN_VERSION="${BUN_VERSION:-}"
BUN_MIN_VERSION="${BUN_MIN_VERSION:-1.3.14}"
BUN_INSTALL_PREFIX="/usr/local"
BUN_BIN="$BUN_INSTALL_PREFIX/bin/bun"
# Registry npm dipakai untuk mengunduh binary Bun (cadangan: bun.sh/GitHub).
BUN_NPM_REGISTRY="${BUN_NPM_REGISTRY:-https://registry.npmjs.org}"

tampilkan_help() {
  awk 'NR>1 { if ($0 ~ /^[[:space:]]*$/) exit; sub(/^# ?/, ""); print }' "$0"
  cat <<'EOF'
Contoh:
  sudo ./install.sh --yes
  sudo ./install.sh --yes --with-postgres
  sudo ./install.sh --yes --build
  sudo ./install.sh --yes --with-pm2
  sudo ./install.sh --with-postgres --with-pm2 --yes
  sudo ./install.sh --colab
  sudo ./install.sh --colab --no-start
  sudo ./install.sh --colab --with-playwright
  sudo ./install.sh --colab --gpu-image-model=none
  sudo ./install.sh --colab --no-gpu
  sudo ./install.sh --kaggle
  sudo ./install.sh --kaggle --gpu-dir=/kaggle/temp/gpu-models
  sudo ./install.sh --kaggle --no-start
  sudo ./install.sh --dev
  sudo ./install.sh --dev --no-start
  sudo ./install.sh --yes --full
  sudo ./install.sh --yes --no-ffmpeg
  sudo ./install.sh --yes --no-browser-tts
  sudo ./install.sh --yes --bun-version=1.4.4
EOF
}

for arg in "$@"; do
  case "$arg" in
    --yes)               ASSUME_YES=1 ;;
    --with-postgres)     WITH_POSTGRES=1 ;;
    --no-postgres)       WITH_POSTGRES=0 ;;
    --no-install)        WITH_INSTALL=0 ;;
    --no-openmaic-yml)   WITH_OPENMAIC_YML=0 ;;
    --with-openmaic-yml) WITH_OPENMAIC_YML=1 ;;
    --no-model-refresh)  WITH_MODEL_REFRESH=0 ;;
    --no-antigravity)    WITH_ANTIGRAVITY=0; WITH_ANTIGRAVITY_EXPLICIT=1 ;;
    --with-antigravity)  WITH_ANTIGRAVITY=1; WITH_ANTIGRAVITY_EXPLICIT=1 ;;
    --with-opencode)     WITH_OPENCODE=1 ;;
    --no-opencode)       WITH_OPENCODE=0 ;;
    --with-codex)        WITH_CODEX=1 ;;
    --no-codex)          WITH_CODEX=0 ;;
    --with-google)       WITH_GOOGLE=1 ;;
    --no-google)         WITH_GOOGLE=0 ;;
    --google-key=*)      GOOGLE_KEY_ARG="${arg#*=}" ;;
    --github-token=*)    GITHUB_TOKEN_ARG="${arg#*=}" ;;
    --build)             WITH_BUILD=1 ;;
    --rebuild)           WITH_BUILD=1; FORCE_BUILD=1 ;;
    --with-docs)         WITH_DOCS=1 ;;
    --no-docs)           WITH_DOCS=0 ;;
    --with-pm2)          WITH_PM2=1 ;;
    --with-omniroute)    WITH_OMNIROUTE=1 ;;
    --no-omniroute)      WITH_OMNIROUTE=0 ;;
    --with-webmin)       WITH_WEBMIN=1 ;;
    --no-webmin)         WITH_WEBMIN=0 ;;
    --no-watchdog)       KELASKA_WATCHDOG=0 ;;
    --with-playwright)   WITH_PLAYWRIGHT=1 ;;
    --full|--with-dev-tools) WITH_BUILD=1; WITH_PLAYWRIGHT=1 ;;
    --fast)              FAST_BUILD=1 ;;
    --no-fast)           FAST_BUILD=0 ;;
    --colab)             WITH_COLAB=1; ASSUME_YES=1; WITH_BUILD=1; WITH_PM2=1; WITH_DEV=0 ;;
    --kaggle)            WITH_KAGGLE=1; ASSUME_YES=1; WITH_BUILD=1; WITH_PM2=1; WITH_DEV=0 ;;
    --with-gpu)          WITH_GPU=1; WITH_GPU_EXPLICIT=1 ;;
    --no-gpu)            WITH_GPU=0; WITH_GPU_EXPLICIT=1 ;;
    --gpu-dir=*)         GPU_DIR="${arg#*=}"; GPU_DIR_DIMINTA=1 ;;
    --gpu-ollama-model=*) GPU_OLLAMA_MODEL="${arg#*=}"; GPU_OLLAMA_MODEL_DIMINTA=1 ;;
    --gpu-image-model=*) GPU_IMAGE_MODEL="${arg#*=}" ;;
    --with-workbench)    WITH_WORKBENCH=1; WITH_WORKBENCH_EXPLICIT=1 ;;
    --no-workbench)      WITH_WORKBENCH=0; WITH_WORKBENCH_EXPLICIT=1 ;;
    --with-auth)         WITH_AUTH="true"; WITH_AUTH_EXPLICIT=1 ;;
    --no-auth)           WITH_AUTH="false"; WITH_AUTH_EXPLICIT=1 ;;
    --auth-admin-email=*) AUTH_ADMIN_EMAIL_ARG="${arg#*=}" ;;
    --auth-public-url=*) AUTH_PUBLIC_URL_ARG="${arg#*=}" ;;
    --auth-google-client-id=*|--auth-google-client-secret=*)
      fail "Opsi --auth-google-client-id/--auth-google-client-secret sudah dihapus: masuk kini lewat Supabase Auth (client secret Google tersimpan di dashboard Supabase). Isi NEXT_PUBLIC_SUPABASE_URL + kunci anon/publishable di .env.local, aktifkan provider Google di Supabase, daftarkan https://<domain>/api/auth/supabase/callback, lalu jalankan ulang installer." ;;
    --dev)               WITH_DEV=1; ASSUME_YES=1 ;;
    --no-start)          WITH_SERVER_START=0 ;;
    --with-ffmpeg)       WITH_FFMPEG=1 ;;
    --no-ffmpeg)         WITH_FFMPEG=0 ;;
    --with-browser-tts)  WITH_BROWSER_TTS=1 ;;
    --no-browser-tts)    WITH_BROWSER_TTS=0 ;;
    --bun-version=*)     BUN_VERSION="${arg#*=}" ;;
    --min-bun-version=*) BUN_MIN_VERSION="${arg#*=}" ;;
    --pg-major=*)        PG_MAJOR="${arg#*=}" ;;
    --pg-password=*)     PG_PASSWORD="${arg#*=}" ;;
    --with-pgadmin)
      fail "pgAdmin4 tidak didukung installer Bun ini. Gunakan ./install-node.sh --with-pgadmin." ;;
    --no-pgadmin)
      info "pgAdmin4 tidak termasuk installer Bun ini — dilewati." ;;
    --no-upstream|--with-upstream|--upstream-url=*)
      info "Remote git upstream tidak diatur installer Bun ini — dilewati." ;;
    --with-ollama)
      fail "Opsi --with-ollama sudah dihapus. Hapus flag tersebut dan ulangi." ;;
    -h|--help)           tampilkan_help; exit 0 ;;
    *) fail "Opsi tidak dikenal: $arg (lihat --help)." ;;
  esac
done
[[ "$PG_MAJOR" =~ ^[0-9]+$ ]] || fail "--pg-major harus angka (contoh: --pg-major=18)."
[[ -z "$BUN_VERSION" || "$BUN_VERSION" =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]] \
  || fail "--bun-version harus semver 3 angka (contoh: --bun-version=1.4.4)."
[[ "$BUN_MIN_VERSION" =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]] \
  || fail "--min-bun-version harus semver 3 angka (contoh: --min-bun-version=1.3.14)."

# ------------------------------------------------------------- deteksi Kaggle
# --kaggle adalah preset produksi untuk notebook Kaggle. Environment Kaggle
# juga dikenali otomatis (/kaggle atau KAGGLE_KERNEL_RUN_TYPE), supaya --colab
# atau instalasi biasa di Kaggle mendapat perilaku yang sama (instruksi port
# Kaggle, tanpa unit systemd, default --gpu-dir) tanpa flag tambahan.
if [[ "$WITH_KAGGLE" -eq 1 || -d /kaggle || -n "${KAGGLE_KERNEL_RUN_TYPE:-}" ]]; then
  KAGGLE_ENV=1
fi
if [[ "$WITH_COLAB" -eq 1 && "$WITH_KAGGLE" -eq 1 ]]; then
  warn "--colab + --kaggle: feature flag fork ikut ON karena --colab; --kaggle hanya menambah perilaku Kaggle (port, systemd, --gpu-dir)."
fi
# OmniRoute default ON di Kaggle: ingress omniroute.riau.ai berada di tunnel
# yang dimiliki host notebook ini, dan sesi baru harus langsung bisa membuka
# dashboard-nya. Host lain tetap opt-in (--with-omniroute).
if [[ "$WITH_OMNIROUTE" == "auto" ]]; then
  if [[ "$KAGGLE_ENV" -eq 1 ]]; then WITH_OMNIROUTE=1; else WITH_OMNIROUTE=0; fi
fi
if [[ "$WITH_WEBMIN" == "auto" ]]; then
  if [[ "$KAGGLE_ENV" -eq 1 ]]; then WITH_WEBMIN=1; else WITH_WEBMIN=0; fi
fi
# Bobot model di Kaggle: /kaggle/working adalah output notebook (kuota 20 GB),
# jadi nilai itu hanya default — user bisa memilih /kaggle/temp lewat --gpu-dir.
if [[ "$KAGGLE_ENV" -eq 1 && "$GPU_DIR_DIMINTA" -eq 0 && -d /kaggle/working ]]; then
  GPU_DIR="/kaggle/working/gpu-models"
fi

# --colab/--kaggle adalah preset produksi; build cepat hanya dipakai bila
# --fast diminta eksplisit. --fast/--no-fast menang terlepas dari urutan argumen.
if [[ "$FAST_BUILD" == "auto" ]]; then
  FAST_BUILD=0
fi
# Env build yang dipakai `bun install` (postinstall membangun packages) dan
# `bun run build`; selalu diteruskan eksplisit lewat `env` karena langkah berat
# dijalankan sebagai OWNER_USER (sudo/runuser tidak menjamin env ikut).
BUILD_ENV=()
if [[ "$FAST_BUILD" -eq 1 ]]; then
  BUILD_ENV+=(OPENMAIC_FAST_MINIFY=1 OPENMAIC_SKIP_TYPECHECK=1)
  info "Mode build cepat: typecheck Next.js dilewati; minifikasi UMD/CJS importer dilewati."
fi

# --dev dan PM2 sama-sama menjalankan server di PORT yang sama; jalankan salah
# satu agar tidak ada dua proses berebut port. --colab/--kaggle sekarang preset
# produksi (PM2), jadi menggabungkannya dengan --dev adalah kesalahan konfigurasi.
if [[ "$WITH_DEV" -eq 1 && "$WITH_PM2" -eq 1 ]]; then
  fail "--dev tidak bisa digabung dengan --colab/--kaggle/--with-pm2 (dua server di port yang sama). Pilih --colab/--kaggle (produksi) atau --dev."
fi
if [[ "$WITH_DEV" -eq 1 && "$WITH_BUILD" -eq 1 ]]; then
  info "Mode dev: --build tetap dijalankan, tetapi dev server memakai next dev (build tidak wajib)."
fi

# Penanda waktu antar-langkah khusus preset produksi notebook (--colab/--kaggle,
# best-effort agar bottleneck terlihat di log; no-op di mode lain).
if [[ "$WITH_COLAB" -eq 1 || "$WITH_KAGGLE" -eq 1 ]]; then
  PRESET_T0="$(date +%s)"
  preset_mark() { local _now; _now="$(date +%s)"; info "waktu +$((_now - PRESET_T0))s: $*"; }
else
  preset_mark() { :; }
fi
# Default Postgres: otomatis. Aplikasi menolak start tanpa DATABASE_URL, jadi
# pasang lokal hanya bila belum ada URL (file atau environment).
if [[ "$WITH_POSTGRES" == "auto" ]]; then
  if [[ -n "${DATABASE_URL:-}" ]] \
    || { [[ -f .env.local ]] && grep -qE '^[[:space:]]*DATABASE_URL=[^[:space:]#]+' .env.local; }; then
    WITH_POSTGRES=0
    info "DATABASE_URL sudah ada — lewati PostgreSQL lokal (paksa dengan --with-postgres)."
  else
    WITH_POSTGRES=1
    info "DATABASE_URL belum ada — PostgreSQL lokal akan disiapkan (lewati dengan --no-postgres)."
  fi
fi

# ---------------------------------------------------------------- sudo / root
if [[ "$(id -u)" -eq 0 ]]; then
  SUDO=""
else
  command -v sudo >/dev/null 2>&1 || fail "Jalankan sebagai root atau instal sudo dulu."
  SUDO="sudo"
fi

run_as_root() {
  if [[ -n "${SUDO:-}" ]]; then
    $SUDO "$@"
    return
  fi
  # Sudah root: kupas flag gaya sudo di depan agar `-E`/`-H`/`-u` tidak
  # dieksekusi sebagai perintah.
  local want_home=0 target=""
  while [[ $# -gt 0 ]]; do
    case "${1:-}" in
      -E) shift ;;
      -H) want_home=1; shift ;;
      -u) target="${2:-}"; shift 2 ;;
      *) break ;;
    esac
  done
  if [[ -z "$target" || "$(id -un)" == "$target" ]]; then
    "$@"
    return
  fi
  if command -v sudo >/dev/null 2>&1; then
    if [[ "$want_home" -eq 1 ]]; then sudo -H -u "$target" "$@"; else sudo -u "$target" "$@"; fi
    return
  fi
  local thome=""
  if [[ "$want_home" -eq 1 ]]; then
    thome="$(getent passwd "$target" 2>/dev/null | cut -d: -f6 || true)"
    [[ -n "$thome" ]] || thome="/home/$target"
  fi
  if command -v runuser >/dev/null 2>&1; then
    if [[ -n "$thome" ]]; then runuser -u "$target" -- env "HOME=$thome" "$@"; else runuser -u "$target" -- "$@"; fi
    return
  fi
  local q="" a
  if [[ -n "$thome" ]]; then q="export HOME=$(printf '%q' "$thome");"; fi
  for a in "$@"; do q="$q $(printf '%q' "$a")"; done
  su "$target" -c "$q"
}

OWNER_USER="${SUDO_USER:-$(id -un)}"
if ! id -u "$OWNER_USER" >/dev/null 2>&1; then OWNER_USER="$(id -un)"; fi
OWNER_HOME="$(getent passwd "$OWNER_USER" 2>/dev/null | cut -d: -f6 || true)"
[[ -n "$OWNER_HOME" ]] || OWNER_HOME="${HOME:-/root}"

as_owner() {
  if [[ "$(id -un)" == "$OWNER_USER" ]]; then
    "$@"
  else
    run_as_root -H -u "$OWNER_USER" "$@"
  fi
}

pg_as_postgres() {
  if [[ -n "${SUDO:-}" ]]; then
    $SUDO -u postgres "$@"
  elif command -v runuser >/dev/null 2>&1; then
    runuser -u postgres -- "$@"
  else
    local q="" a
    for a in "$@"; do q="$q $(printf '%q' "$a")"; done
    su postgres -c "$q"
  fi
}

# ---------------------------------------------------------------- util kecil
env_get() {
  local file="$1" key="$2" line=""
  [[ -f "$file" ]] || return 0
  line="$(grep -E "^[[:space:]]*${key}=" "$file" 2>/dev/null | tail -1 || true)"
  line="${line#*=}"
  line="${line#"${line%%[![:space:]]*}"}"
  line="${line%"${line##*[![:space:]]}"}"
  if [[ "$line" == \"*\" || "$line" == \'*\' ]]; then line="${line:1:${#line}-2}"; fi
  printf '%s' "$line"
}

sed_escape_replacement() {
  local s="$1"
  s="${s//\\/\\\\}"
  s="${s//&/\\&}"
  s="${s//|/\\|}"
  s="${s//\//\\/}"
  printf '%s' "$s"
}

# Isi variabel hanya bila belum ada. Baris aktif kosong ikut diisi; nilai
# non-kosong milik user tidak pernah ditimpa.
pastikan_var_env() {
  local file="$1" key="$2" value="$3" escaped current
  [[ -f "$file" ]] || touch "$file"
  if grep -qE "^[[:space:]]*${key}=" "$file"; then
    if [[ -n "$value" ]]; then
      current="$(env_get "$file" "$key")"
      if [[ -z "$current" ]]; then
        escaped="$(sed_escape_replacement "$value")"
        sed -i -E "s|^[[:space:]]*${key}=.*|${key}=${escaped}|" "$file"
      fi
    fi
    return 0
  fi
  if [[ -n "$value" ]] && grep -qE "^[[:space:]]*#[[:space:]]*${key}=" "$file"; then
    escaped="$(sed_escape_replacement "$value")"
    # Hanya placeholder komentar PERTAMA yang diaktifkan; .env.example bisa
    # memuat beberapa contoh DATABASE_URL dan semuanya tidak boleh aktif.
    sed -i -E "0,/^[[:space:]]*#[[:space:]]*${key}=/s|^[[:space:]]*#[[:space:]]*${key}=.*|${key}=${escaped}|" "$file"
  else
    printf '%s=%s\n' "$key" "$value" >> "$file"
  fi
}

# Paksa nilai (dipakai untuk flag installer seperti TTS browser-native).
set_env_value() {
  local file="$1" key="$2" value="$3" escaped
  [[ -f "$file" ]] || touch "$file"
  escaped="$(sed_escape_replacement "$value")"
  if grep -qE "^[[:space:]]*${key}=" "$file"; then
    sed -i -E "s|^[[:space:]]*${key}=.*|${key}=${escaped}|" "$file"
  elif grep -qE "^[[:space:]]*#[[:space:]]*${key}=" "$file"; then
    # Aktifkan hanya placeholder pertama (mis. dua contoh DATABASE_URL).
    sed -i -E "0,/^[[:space:]]*#[[:space:]]*${key}=/s|^[[:space:]]*#[[:space:]]*${key}=.*|${key}=${escaped}|" "$file"
  else
    printf '%s=%s\n' "$key" "$value" >> "$file"
  fi
}

# Kosongkan variabel hanya bila baris aktifnya ada. Placeholder komentar dari
# .env.example dibiarkan agar dokumentasi tetap terbaca.
kosongkan_var_env() {
  local file="$1" key="$2"
  [[ -f "$file" ]] || return 0
  grep -qE "^[[:space:]]*${key}=" "$file" || return 0
  sed -i -E "s|^[[:space:]]*${key}=.*|${key}=|" "$file"
}

# Workbench sebagai beranda (`/`) — opt-in mengikuti upstream: default OFF, dan
# README upstream menyalakannya dengan NEXT_PUBLIC_WORKBENCH_ENABLED=true.
# Preset versi lama memaksa NEXT_PUBLIC_PRO_WORKBENCH_ENABLED=true (nama yang
# kini deprecated upstream), jadi --no-workbench mengosongkan KEDUA nama:
# nama baru menang bila terisi, nama lama hanya dibaca bila nama baru kosong.
# Lapisan akun (students/teachers/admins). Diputuskan setelah preset fitur,
# sebelum build: AUTH_ENABLED dibaca server saat boot (bukan NEXT_PUBLIC), tetapi
# halaman /login, /account dan /admin ikut ter-build. Default "auto": ON untuk
# --colab/--kaggle (preset produksi dengan database), OFF untuk mode lain agar
# perilaku upstream/anonymous owner tidak berubah. AUTH_SECRET tidak ditulis:
# lib/server/auth/config.ts memakai OPENMAIC_SECRET_KEY yang sudah dijamin
# pastikan_instance_secret di atas.
# Cek publik (dengan kunci anon/publishable) apakah provider Google aktif di
# project Supabase. Echoes "enabled" | "disabled" | "unknown". Kunci hanya
# dipakai untuk header apikey; tidak pernah dicetak.
supabase_google_provider_probe() {
  local url="$1" key="$2" settings
  if ! command -v curl >/dev/null 2>&1; then
    echo "unknown"
    return 0
  fi
  if ! settings="$(curl -fsS -m 10 -H "apikey: $key" "${url%/}/auth/v1/settings" 2>/dev/null)"; then
    echo "unknown"
    return 0
  fi
  if [[ "$settings" =~ \"google\"[[:space:]]*:[[:space:]]*true ]]; then
    echo "enabled"
  else
    echo "disabled"
  fi
}

# --colab/--kaggle (preset produksi dengan database), OFF untuk mode lain agar
# perilaku upstream/anonymous owner tidak berubah. AUTH_SECRET tidak ditulis:
# lib/server/auth/config.ts memakai OPENMAIC_SECRET_KEY yang sudah dijamin
# pastikan_instance_secret di atas.
terapkan_akun() {
  local file=".env.local" aktif=0 email existing_auth sb_url sb_key probe public_url
  case "$WITH_AUTH" in
    true) aktif=1 ;;
    false) aktif=0 ;;
    *)
      if [[ "$WITH_COLAB" -eq 1 || "$WITH_KAGGLE" -eq 1 ]]; then aktif=1; fi
      ;;
  esac
  if [[ "$aktif" -eq 1 && -z "$(env_get "$file" DATABASE_URL)" ]]; then
    warn "Akun diminta tetapi DATABASE_URL kosong — akun tetap OFF (sesi butuh database)."
    aktif=0
  fi

  # Supabase adalah penyedia identitas: browser membuka consent Google lewat
  # project Supabase, jadi deployment BUTUH project Supabase (URL + kunci
  # anon/publishable, termasuk nilai NEXT_PUBLIC_* yang di-bake ke bundle
  # browser) dan provider Google yang aktif di dashboard Supabase.
  sb_url="$(env_get "$file" NEXT_PUBLIC_SUPABASE_URL)"
  [[ -z "$sb_url" ]] && sb_url="$(env_get "$file" SUPABASE_URL)"
  [[ -z "$sb_url" ]] && sb_url="${NEXT_PUBLIC_SUPABASE_URL:-${SUPABASE_URL:-}}"
  sb_key="$(env_get "$file" NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY)"
  [[ -z "$sb_key" ]] && sb_key="$(env_get "$file" NEXT_PUBLIC_SUPABASE_ANON_KEY)"
  [[ -z "$sb_key" ]] && sb_key="$(env_get "$file" SUPABASE_PUBLISHABLE_KEY)"
  [[ -z "$sb_key" ]] && sb_key="$(env_get "$file" SUPABASE_ANON_KEY)"
  [[ -z "$sb_key" ]] && sb_key="${NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY:-${NEXT_PUBLIC_SUPABASE_ANON_KEY:-${SUPABASE_PUBLISHABLE_KEY:-${SUPABASE_ANON_KEY:-}}}}"

  existing_auth="$(env_get "$file" AUTH_ENABLED)"
  if [[ "$aktif" -eq 1 && ( -z "$sb_url" || -z "$sb_key" ) && "$WITH_AUTH_EXPLICIT" -eq 0 ]]; then
    if [[ "$existing_auth" == "true" || "$existing_auth" == "1" ]]; then
      warn "AUTH_ENABLED tetap ON tetapi konfigurasi Supabase KOSONG — /login belum bisa masuk!"
      warn "  Isi NEXT_PUBLIC_SUPABASE_URL (atau SUPABASE_URL) dan kunci anon/publishable di .env.local, lalu restart."
    else
      aktif=0
      warn "Akun tetap OFF: konfigurasi Supabase belum lengkap (URL + kunci anon/publishable)."
      warn "  Isi project Supabase di .env.local (lihat komentar SUPABASE_* di .env.example), lalu jalankan installer lagi."
    fi
  fi

  # Gerbang masuk baru dibuka bila provider Google benar-benar aktif di project
  # Supabase — dicek lewat endpoint publik /auth/v1/settings dengan kunci yang
  # dipakai aplikasi. Bila tidak bisa dicek (jaringan/curl tidak ada), anggap
  # belum siap: gerbang yang tertutup lebih baik daripada semua pengunjung
  # terkunci di /login. --with-auth memaksa ON dengan peringatan.
  if [[ "$aktif" -eq 1 && -n "$sb_url" && -n "$sb_key" ]]; then
    probe="$(supabase_google_provider_probe "$sb_url" "$sb_key")"
    if [[ "$WITH_AUTH_EXPLICIT" -eq 0 ]]; then
      if [[ "$probe" != "enabled" ]]; then
        if [[ "$existing_auth" == "true" || "$existing_auth" == "1" ]]; then
          warn "AUTH_ENABLED tetap ON tetapi provider Google di Supabase ${probe} — /login belum bisa masuk!"
          warn "  Aktifkan di Supabase Dashboard: Authentication -> Providers -> Google, lalu restart."
        else
          aktif=0
          warn "Akun tetap OFF: provider Google belum aktif di Supabase (hasil cek: ${probe})."
          warn "  Aktifkan di Supabase Dashboard: Authentication -> Providers -> Google"
          warn "  (client ID/secret Google disimpan di sana), daftarkan redirect URL"
          warn "  https://<domain>/api/auth/supabase/callback, lalu jalankan installer lagi."
        fi
      fi
    else
      if [[ "$probe" != "enabled" ]]; then
        warn "--with-auth: provider Google di Supabase ${probe} — /login berhenti di halaman error Supabase sampai diaktifkan."
        warn "  Aktifkan di Supabase Dashboard: Authentication -> Providers -> Google."
      fi
    fi
  fi

  if [[ "$aktif" -ne 1 ]]; then
    if [[ "$WITH_AUTH_EXPLICIT" -eq 1 ]]; then
      kosongkan_var_env "$file" AUTH_ENABLED
      info "Akun OFF: AUTH_ENABLED dikosongkan (deployment memakai ACCESS_CODE/anonymous owner)."
    fi
    return 0
  fi

  set_env_value "$file" AUTH_ENABLED "true"

  # Alamat Google admin pertama. AUTH_ADMIN_EMAILS (daftar dipisah koma) adalah
  # bootstrap persetujuan: alamat ini dibuat admin aktif saat pertama masuk,
  # sehingga dialah yang bisa menyetujui akun Google lain di /admin.
  email="$(env_get "$file" AUTH_ADMIN_EMAILS)"
  [[ -n "$email" ]] || email="$(env_get "$file" AUTH_ADMIN_EMAIL)"
  [[ -n "$email" ]] || email="$AUTH_ADMIN_EMAIL_ARG"
  set_env_value "$file" AUTH_ADMIN_EMAILS "$email"

  # Draf sebelumnya menanam kredensial Google dan kata sandi admin di .env.local.
  # Masuk kini lewat Supabase Auth, jadi nilai itu tidak dibaca lagi; kosongkan
  # agar tidak terlihat seperti kredensial yang masih berlaku.
  kosongkan_var_env "$file" AUTH_ADMIN_PASSWORD
  kosongkan_var_env "$file" AUTH_ADMIN_NAME
  kosongkan_var_env "$file" AUTH_SEED_ADMIN
  kosongkan_var_env "$file" AUTH_GOOGLE_CLIENT_ID
  kosongkan_var_env "$file" AUTH_GOOGLE_CLIENT_SECRET

  # Origin publik (opsional): dipakai untuk redirect alur login ketika
  # aplikasi di belakang proxy. Nilai argumen/env menang atas .env.local yang
  # sudah ada; nilai lama dibiarkan bila tidak ada yang baru.
  public_url="$AUTH_PUBLIC_URL_ARG"
  if [[ -n "$public_url" ]]; then
    set_env_value "$file" AUTH_PUBLIC_URL "${public_url%/}"
  else
    public_url="$(env_get "$file" AUTH_PUBLIC_URL)"
  fi

  info "Akun ON: AUTH_ENABLED=true — masuk hanya dengan Google lewat Supabase Auth (siswa=/ , guru=/workspace , admin=/admin)."
  if [[ -z "$public_url" ]]; then
    warn "AUTH_PUBLIC_URL kosong: di belakang proxy (Colab/tunnel) redirect alur login bisa menunjuk ke alamat internal."
    warn "  Setel --auth-public-url=https://<domain>-anda, lalu jalankan installer lagi."
  fi
  if [[ -z "$email" ]]; then
    warn "AUTH_ADMIN_EMAILS kosong: akun Google baru berstatus menunggu dan belum ada admin yang bisa menyetujuinya."
    warn "  Setel --auth-admin-email=EMAIL (alamat Google admin), lalu jalankan installer lagi."
  else
    info "  Admin pertama: ${email} (jadi admin aktif saat pertama masuk dengan Google)."
  fi
  info "  Callback Supabase: https://<domain>/api/auth/supabase/callback"
  info "  Daftarkan URL itu di Supabase Dashboard (Authentication -> URL Configuration) dan pastikan provider Google aktif."
}

terapkan_flag_workbench() {
  local file=".env.local" baru lama
  if [[ "$WITH_WORKBENCH" -eq 1 ]]; then
    set_env_value "$file" NEXT_PUBLIC_WORKBENCH_ENABLED "true"
    kosongkan_var_env "$file" NEXT_PUBLIC_PRO_WORKBENCH_ENABLED
    info "Workbench ON: NEXT_PUBLIC_WORKBENCH_ENABLED=true (beranda = workspace)."
    return 0
  fi
  if [[ "$WITH_WORKBENCH_EXPLICIT" -eq 1 ]]; then
    kosongkan_var_env "$file" NEXT_PUBLIC_WORKBENCH_ENABLED
    kosongkan_var_env "$file" NEXT_PUBLIC_PRO_WORKBENCH_ENABLED
    info "Workbench OFF: beranda = classic home (kedua nama flag dikosongkan)."
    return 0
  fi
  [[ -f "$file" ]] || return 0
  baru="$(env_get "$file" NEXT_PUBLIC_WORKBENCH_ENABLED)"
  lama="$(env_get "$file" NEXT_PUBLIC_PRO_WORKBENCH_ENABLED)"
  if [[ -z "$baru" && ( "$lama" == "true" || "$lama" == "1" ) ]]; then
    warn "NEXT_PUBLIC_PRO_WORKBENCH_ENABLED=$lama (nama lama) masih aktif — beranda tetap workbench."
    warn "  Upstream default = classic home: jalankan --no-workbench untuk kembali ke classic,"
    warn "  atau --with-workbench untuk mempertahankannya dengan nama baru."
  fi
  return 0
}

version_gte() {
  local have="$1" want="$2" h1 h2 h3 w1 w2 w3
  IFS=. read -r h1 h2 h3 <<<"${have%%[^0-9.]*}"
  IFS=. read -r w1 w2 w3 <<<"$want"
  h1="${h1//[^0-9]/}"; h2="${h2//[^0-9]/}"; h3="${h3//[^0-9]/}"
  w1="${w1//[^0-9]/}"; w2="${w2//[^0-9]/}"; w3="${w3//[^0-9]/}"
  h1=${h1:-0}; h2=${h2:-0}; h3=${h3:-0}
  w1=${w1:-0}; w2=${w2:-0}; w3=${w3:-0}
  if [[ "$h1" -gt "$w1" ]]; then return 0; fi
  if [[ "$h1" -lt "$w1" ]]; then return 1; fi
  if [[ "$h2" -gt "$w2" ]]; then return 0; fi
  if [[ "$h2" -lt "$w2" ]]; then return 1; fi
  [[ "$h3" -ge "$w3" ]]
}

# Unduh dengan retry berjenjang. Colab kadang menerima 504/5xx dari GitHub
# saat installer Bun mengunduh rilis; satu kegagalan tidak boleh menghentikan
# seluruh instalasi. `--retry` curl saja tidak cukup karena installer resmi
# menjalankan unduhannya sendiri.
unduh_retry() {
  local url="$1" out="$2" percobaan jeda
  for percobaan in 1 2 3 4 5; do
    if curl -fsSL --connect-timeout 15 --max-time 600 \
      --retry 2 --retry-delay 3 "$url" -o "$out"; then
      return 0
    fi
    jeda=$((percobaan * 3))
    warn "Unduhan gagal (percobaan ${percobaan}/5): ${url} — coba lagi dalam ${jeda}s."
    sleep "$jeda"
  done
  return 1
}

# ------------------------------------------------------- Bun: unduhan & pasang
# Bun diambil lebih dulu dari registry npm (@oven/bun-linux-<arch>): registry
# npm terpisah dari GitHub Releases, jadi tetap jalan saat GitHub 5xx/504.
# Installer resmi bun.sh tetap dipakai sebagai cadangan.
bun_arch_npm() {
  case "$(uname -m)" in
    x86_64|amd64) printf 'x64' ;;
    aarch64|arm64) printf 'aarch64' ;;
    *) return 1 ;;
  esac
}

bun_libc_suffix() {
  local f
  for f in /lib/ld-musl-*.so.1 /usr/lib/ld-musl-*.so.1; do
    [[ -e "$f" ]] && { printf '%s' '-musl'; return 0; }
  done
  printf '%s' ''
}

# Versi Bun terbaru dari registry npm (bukan GitHub API).
bun_versi_terbaru_npm() {
  curl -fsSL --connect-timeout 15 --max-time 60 --retry 2 --retry-delay 3 \
    "${BUN_NPM_REGISTRY%/}/bun/latest" 2>/dev/null \
    | python3 -c 'import json,sys; print(json.load(sys.stdin)["version"])' 2>/dev/null
}

pasang_bun_npm() {
  local versi="$1" arch="$2" libc="$3"
  local paket="bun-linux-${arch}${libc}"
  local url="${BUN_NPM_REGISTRY%/}/@oven/${paket}/-/${paket}-${versi}.tgz"
  local tmpdir src
  tmpdir="$(mktemp -d)"
  info "Mengunduh Bun ${versi} dari registry npm (${paket})..."
  if ! unduh_retry "$url" "$tmpdir/bun.tgz"; then
    rm -rf "$tmpdir"
    return 1
  fi
  if ! tar -xzf "$tmpdir/bun.tgz" -C "$tmpdir" 2>/dev/null; then
    rm -rf "$tmpdir"
    return 1
  fi
  src="$(find "$tmpdir/package" -maxdepth 3 -type f -name bun 2>/dev/null | head -1 || true)"
  if [[ -z "$src" ]]; then
    rm -rf "$tmpdir"
    return 1
  fi
  run_as_root install -d -m 0755 "$(dirname "$BUN_BIN")"
  if ! run_as_root install -m 0755 "$src" "$BUN_BIN"; then
    rm -rf "$tmpdir"
    return 1
  fi
  rm -rf "$tmpdir"
  # Binary npm bisa tidak jalan di CPU tanpa AVX2; biarkan pemanggil jatuh ke
  # installer resmi yang memilih varian baseline sendiri.
  "$BUN_BIN" --version >/dev/null 2>&1
}

pasang_bun_resmi() {
  local installer rc=0
  installer="$(mktemp)"
  if ! unduh_retry https://bun.sh/install "$installer"; then
    rm -f "$installer"
    return 1
  fi
  if [[ -n "$BUN_VERSION" ]]; then
    run_as_root env BUN_INSTALL="$BUN_INSTALL_PREFIX" bash "$installer" "bun-v${BUN_VERSION}" || rc=$?
  else
    run_as_root env BUN_INSTALL="$BUN_INSTALL_PREFIX" bash "$installer" || rc=$?
  fi
  rm -f "$installer"
  return "$rc"
}

rand_hex() {
  "$BUN_BIN" -e 'process.stdout.write(require("node:crypto").randomBytes(Number(process.argv[1])).toString("hex"))' "$1"
}
url_encode() {
  "$BUN_BIN" -e 'process.stdout.write(encodeURIComponent(process.argv[1]).replace(/[!'"'"'()*]/g, (c) => "%" + c.charCodeAt(0).toString(16).toUpperCase()))' "$1"
}
url_decode() {
  "$BUN_BIN" -e 'process.stdout.write(decodeURIComponent(process.argv[1]))' "$1"
}
# True bila ada proses yang mendengarkan di 127.0.0.1:<port>. Dipakai sebelum
# PM2 start agar bentrok port (mis. dev server sisa --dev) terlihat di log.
port_sibuk() {
  local port="${1:-}"
  [[ "$port" =~ ^[0-9]+$ ]] || return 1
  (exec 3<>"/dev/tcp/127.0.0.1/${port}") 2>/dev/null && return 0
  return 1
}

# True bila host punya GPU NVIDIA yang bisa dipakai (driver + nvidia-smi).
gpu_nvidia_ada() {
  command -v nvidia-smi >/dev/null 2>&1 || return 1
  nvidia-smi --query-gpu=index --format=csv,noheader 2>/dev/null | grep -qE '^[0-9]+'
}

# --with-gpu/--no-gpu eksplisit menang; "auto" menyalakan layanan GPU hanya
# untuk preset notebook (--colab/--kaggle) di host NVIDIA. Host tanpa GPU
# mempertahankan perilaku lama (endpoint lokal dikosongkan), jadi preset tetap
# aman di runtime CPU.
if [[ "$WITH_GPU" == "auto" ]]; then
  if [[ "$WITH_COLAB" -eq 1 || "$WITH_KAGGLE" -eq 1 ]] && gpu_nvidia_ada; then
    WITH_GPU=1
  else
    WITH_GPU=0
  fi
fi
if [[ "$WITH_GPU" -eq 1 ]]; then
  if ! gpu_nvidia_ada; then
    if [[ "$WITH_GPU_EXPLICIT" -eq 1 ]]; then
      fail "--with-gpu diminta tetapi nvidia-smi tidak menemukan GPU NVIDIA."
    fi
    warn "Host tanpa GPU NVIDIA: langkah layanan model lokal GPU dilewati."
    WITH_GPU=0
  elif [[ "$GPU_DIR" != /* ]]; then
    GPU_DIR="${ROOT_DIR}/${GPU_DIR}"
  fi
fi
# --with-gpu eksplisit mengikutkan LLM lokal (Ollama); jalur "auto" (--colab/--kaggle di
# host NVIDIA) dan --no-gpu tidak pernah memasang maupun mengaktifkannya.
if [[ "$WITH_GPU_LLM" == "auto" ]]; then
  if [[ "$WITH_GPU" -eq 1 && "$WITH_GPU_EXPLICIT" -eq 1 ]]; then
    WITH_GPU_LLM=1
  else
    WITH_GPU_LLM=0
  fi
fi
if [[ "$WITH_GPU_LLM" -ne 1 && "$GPU_OLLAMA_MODEL_DIMINTA" -eq 1 ]]; then
  info "--gpu-ollama-model diabaikan: LLM lokal hanya dipasang dengan --with-gpu."
fi

# ------------------------------------------------------- deteksi distro (apt)
if ! command -v apt-get >/dev/null 2>&1; then
  fail "Script ini untuk Ubuntu/Debian (butuh apt-get). Di distro lain, samakan manual: Bun >= ${BUN_MIN_VERSION} + paket build di Dockerfile."
fi

# ---------------------------------------------------------------- konfirmasi
if [[ "$ASSUME_YES" -ne 1 ]]; then
  echo "Installer Kelas Kecerdasan Artifisial (runtime Bun) akan:"
  if [[ "$WITH_FFMPEG" -eq 1 ]]; then
    echo "  - apt install: build tools + cairo/pango, git, curl, unzip, ffmpeg"
  else
    echo "  - apt install: build tools + cairo/pango, git, curl, unzip"
  fi
  echo "  - instal Bun >= ${BUN_MIN_VERSION} ke ${BUN_INSTALL_PREFIX} (tanpa Node/pnpm)"
  if [[ "$WITH_POSTGRES" -eq 1 ]]; then
    echo "  - instal PostgreSQL ${PG_MAJOR} (PGDG) + database/user openmaic"
  else
    echo "  - tanpa PostgreSQL lokal (DATABASE_URL sudah ada / --no-postgres)"
  fi
  echo "  - siapkan .env.local + data/ + bun install (workspaces dimigrasikan)"
  if [[ "$WITH_GOOGLE" -eq 1 ]]; then
    echo "  - LLM Gemini (preset google): gemini-3.6-flash -> gemini-3.5-flash-lite"
  else
    echo "  - tanpa provider Gemini (--no-google)"
  fi
  _transport_cli=""
  [[ "$WITH_OPENCODE" -eq 1 ]] && _transport_cli+=" opencode"
  [[ "$WITH_CODEX" -eq 1 ]] && _transport_cli+=" codex"
  [[ "$WITH_ANTIGRAVITY" -eq 1 ]] && _transport_cli+=" antigravity"
  if [[ -n "$_transport_cli" ]]; then
    echo "  - transport CLI lokal ON:${_transport_cli}"
  else
    echo "  - transport CLI lokal (opencode/codex/antigravity) OFF"
  fi
  unset _transport_cli
  if [[ "$WITH_ANTIGRAVITY" -eq 1 ]]; then
    echo "  - pasang Google Antigravity CLI (agy)"
  fi
  if [[ "$WITH_PLAYWRIGHT" -eq 1 ]]; then echo "  - instal browser Chromium Playwright"; fi
  if [[ "$WITH_BUILD" -eq 1 ]]; then echo "  - jalankan build produksi Bun"; fi
  if [[ "$FAST_BUILD" -eq 1 ]]; then echo "  - mode cepat: typecheck Next.js + minifikasi UMD/CJS dilewati"; fi
  if [[ "$WITH_PM2" -eq 1 ]]; then echo "  - instal PM2 via Bun + jalankan aplikasi standalone"; fi
  if [[ "$WITH_OMNIROUTE" -eq 1 ]]; then
    echo "  - jalankan OmniRoute non-headless di 127.0.0.1:20128 (dashboard + login)"
  fi
  if [[ "$WITH_COLAB" -eq 1 ]]; then
    if [[ "$WITH_GPU" -eq 1 ]]; then
      echo "  - preset Colab: produksi (build + PM2) + semua feature flag ON (workbench opt-in) + layanan GPU media lokal"
    else
      echo "  - preset Colab: produksi (build + PM2) + semua feature flag ON (workbench opt-in) (Docker/Ollama/model lokal OFF)"
    fi
  fi
  if [[ "$WITH_KAGGLE" -eq 1 ]]; then
    if [[ "$WITH_GPU" -eq 1 ]]; then
      echo "  - preset Kaggle: produksi (build + PM2), feature flag default upstream (workbench opt-in) + layanan GPU media lokal"
    else
      echo "  - preset Kaggle: produksi (build + PM2), feature flag default upstream (workbench opt-in) (Ollama/model lokal OFF)"
    fi
  fi
  if [[ "$WITH_GPU" -eq 1 ]]; then
    if [[ "$WITH_GPU_LLM" -eq 1 ]]; then
      echo "  - layanan GPU lokal: Ollama (LLM), ComfyUI (SDXL), FunASR, VoxCPM2 di ${GPU_DIR}"
    else
      echo "  - layanan GPU lokal: ComfyUI (SDXL), FunASR, VoxCPM2 di ${GPU_DIR}"
      echo "    (Ollama/LLM lokal dilewati; pakai --with-gpu untuk memasangnya)"
    fi
    echo "    (unduhan model beberapa GB; layanan yang gagal health check tidak diaktifkan)"
  fi
  if [[ "$WITH_DEV" -eq 1 ]]; then
    if [[ "$WITH_SERVER_START" -eq 1 ]]; then
      echo "  - preset dev: non-interaktif, tanpa build/PM2, dev server di latar belakang"
    else
      echo "  - preset dev: non-interaktif, tanpa build/PM2 (server tidak dijalankan)"
    fi
  fi
  [[ -t 0 ]] || fail "Tidak ada TTY untuk konfirmasi. Jalankan ulang dengan --yes."
  read -rp "Lanjut? [y/N] " jawab
  [[ "$jawab" =~ ^[yY]$ ]] || { info "Dibatalkan."; exit 0; }
fi

# ============================================================ 1. Paket sistem
LANGKAH="apt: paket sistem"
APT_PKGS=(
  ca-certificates curl git unzip
  python3 build-essential pkg-config
  libcairo2-dev libpango1.0-dev libjpeg-dev libgif-dev
)
if [[ "$WITH_POSTGRES" -eq 1 ]]; then APT_PKGS+=(gnupg); fi
# The Antigravity transport runs the Antigravity CLI (agy).
# agy dibagikan sebagai skrip shell; tidak butuh paket apt tambahan.
# Colab/containers often ship an ffmpeg binary from a non-apt image; installing
# the distro package would only add a large download.
if [[ "$WITH_FFMPEG" -eq 1 ]] && ! command -v ffmpeg >/dev/null 2>&1; then
  APT_PKGS+=(ffmpeg)
fi

apt_update() {
  info "Memperbarui daftar paket (apt-get update)..."
  run_as_root apt-get update -o Acquire::Retries=3
}

apt_install() {
  run_as_root env DEBIAN_FRONTEND=noninteractive \
    apt-get install -y --no-install-recommends -o Acquire::Retries=3 "$@"
}

# Hanya paket yang belum terpasang yang diminta ke apt: image notebook (Colab/
# Kaggle) sudah membawa sebagian besar paket, dan `apt-get install` tetap
# melewati yang sudah ada — tetapi daftar pendek membuat log dan waktu install
# jujur, terutama di Kaggle yang tidak punya paket dev cairo/pango.
APT_HILANG=()
for _pkg in "${APT_PKGS[@]}"; do
  dpkg -s "$_pkg" >/dev/null 2>&1 || APT_HILANG+=("$_pkg")
done
unset _pkg
if [[ "${#APT_HILANG[@]}" -eq 0 ]]; then
  info "Paket sistem sudah lengkap — lewati apt-get update/install."
  APT_PERLU_UPDATE=0
else
  # Lewati apt-get update bila cache lists masih segar (<24 jam) — penghemat
  # terbesar di run ulang Colab/Kaggle (install-node.sh pola yang sama).
  APT_PERLU_UPDATE=1
  if [[ -d /var/lib/apt/lists ]] \
    && [[ -n "$(find /var/lib/apt/lists -maxdepth 1 -name '*InRelease' -mmin -1440 2>/dev/null)" ]]; then
    info "Cache apt masih segar (<24 jam) — lewati apt-get update."
    APT_PERLU_UPDATE=0
  fi
  if [[ "$APT_PERLU_UPDATE" -eq 1 ]]; then
    apt_update
  fi
  info "Menginstal paket sistem yang belum ada: ${APT_HILANG[*]}"
  if ! apt_install "${APT_HILANG[@]}"; then
    warn "Daftar paket lama/tidak lengkap — memperbarui apt lalu mencoba lagi."
    apt_update
    apt_install "${APT_HILANG[@]}" || fail "Instalasi paket sistem gagal."
  fi
fi
preset_mark "paket sistem selesai"

# PGDG hanya bila Postgres diminta.
if [[ "$WITH_POSTGRES" -eq 1 ]]; then
  LANGKAH="apt: repo PGDG"
  PGDG_LIST=/etc/apt/sources.list.d/pgdg.list
  PGDG_KEYRING=/usr/share/keyrings/postgresql.gpg
  pgdg_sudah_terdaftar=1
  for f in /etc/apt/sources.list /etc/apt/sources.list.d/*; do
    [[ -f "$f" ]] || continue
    if grep -qs "apt.postgresql.org" "$f"; then pgdg_sudah_terdaftar=0; break; fi
  done
  if [[ "$pgdg_sudah_terdaftar" -eq 0 ]]; then
    info "Repo PGDG sudah terdaftar — lewati penambahan."
  else
    info "Menambahkan repo PGDG (apt.postgresql.org)..."
    run_as_root install -d -m 0755 /usr/share/keyrings
    KEY_TMP="$(mktemp)"
    curl -fsSL https://www.postgresql.org/media/keys/ACCC4CF8.asc -o "$KEY_TMP"
    run_as_root gpg --batch --yes --dearmor -o "$PGDG_KEYRING" "$KEY_TMP"
    rm -f "$KEY_TMP"
    run_as_root chmod 0644 "$PGDG_KEYRING"
    # shellcheck disable=SC1091
    CODENAME="$(. /etc/os-release 2>/dev/null && printf '%s' "${VERSION_CODENAME:-${UBUNTU_CODENAME:-}}")"
    [[ -n "$CODENAME" ]] || fail "Tidak bisa membaca VERSION_CODENAME dari /etc/os-release."
    echo "deb [signed-by=$PGDG_KEYRING] https://apt.postgresql.org/pub/repos/apt ${CODENAME}-pgdg main" \
      | run_as_root tee "$PGDG_LIST" >/dev/null
    apt_update
  fi
fi

# ============================================================ 2. Bun
LANGKAH="bun: instalasi"
export PATH="$BUN_INSTALL_PREFIX/bin:$PATH"

bun_siap=0
if [[ -x "$BUN_BIN" ]]; then
  BUN_TERPASANG="$("$BUN_BIN" --version 2>/dev/null || echo '?')"
  if [[ -n "$BUN_VERSION" ]]; then
    if [[ "$BUN_TERPASANG" == "$BUN_VERSION" ]]; then
      info "Bun ${BUN_TERPASANG} sudah terpasang (sesuai pin)."
      bun_siap=1
    else
      info "Bun ${BUN_TERPASANG} terpasang; pin meminta ${BUN_VERSION} — memasang ulang."
    fi
  elif version_gte "$BUN_TERPASANG" "$BUN_MIN_VERSION"; then
    info "Bun ${BUN_TERPASANG} sudah memenuhi syarat (>= ${BUN_MIN_VERSION})."
    bun_siap=1
  else
    info "Bun ${BUN_TERPASANG} terlalu tua (butuh >= ${BUN_MIN_VERSION}) — memperbarui."
  fi
fi

if [[ "$bun_siap" -ne 1 ]]; then
  info "Menginstal Bun ke ${BUN_INSTALL_PREFIX}..."
  bun_dari_npm=0
  if BUN_ARCH="$(bun_arch_npm)"; then
    BUN_TARGET_VERSION="$BUN_VERSION"
    if [[ -z "$BUN_TARGET_VERSION" ]]; then
      BUN_TARGET_VERSION="$(bun_versi_terbaru_npm || true)"
      [[ -n "$BUN_TARGET_VERSION" ]] \
        || warn "Versi Bun terbaru tidak terbaca dari registry npm."
    fi
    if [[ -n "$BUN_TARGET_VERSION" ]] \
      && pasang_bun_npm "$BUN_TARGET_VERSION" "$BUN_ARCH" "$(bun_libc_suffix)"; then
      bun_dari_npm=1
    fi
  else
    warn "Arsitektur $(uname -m) tidak punya paket Bun di npm."
  fi
  if [[ "$bun_dari_npm" -ne 1 ]]; then
    warn "Mengunduh Bun dari registry npm gagal — mencoba installer resmi bun.sh (butuh GitHub)."
    pasang_bun_resmi \
      || fail "Instalasi Bun gagal: registry npm dan installer resmi bun.sh tidak bisa diunduh. Periksa koneksi lalu jalankan ulang: sudo ./install.sh --yes"
  fi
  hash -r 2>/dev/null || true
fi

[[ -x "$BUN_BIN" ]] || fail "Bun tidak ditemukan di ${BUN_BIN} setelah instalasi."
BUN_TERPASANG="$("$BUN_BIN" --version 2>/dev/null || true)"
[[ -n "$BUN_TERPASANG" ]] \
  || fail "Bun di ${BUN_BIN} tidak bisa dijalankan (binary rusak atau arsitektur tidak cocok)."
version_gte "$BUN_TERPASANG" "$BUN_MIN_VERSION" \
  || fail "Bun ${BUN_TERPASANG} masih di bawah minimum ${BUN_MIN_VERSION}."
info "Bun ${BUN_TERPASANG} siap di ${BUN_BIN}."

# ============================================================ 3. PostgreSQL
LANGKAH="postgresql: layanan"
DATABASE_URL_VALUE=""
PGPORT=""
PG_PASSWORD_FORCED=0
PG_PASSWORD_GENERATED=0

if [[ "$WITH_POSTGRES" -eq 1 ]]; then
  info "Menginstal PostgreSQL ${PG_MAJOR} dari PGDG..."
  if ! apt_install "postgresql-${PG_MAJOR}"; then
    apt_update
    apt_install "postgresql-${PG_MAJOR}" || fail "Instalasi PostgreSQL ${PG_MAJOR} gagal."
  fi

  PG_ONLINE="$(pg_lsclusters 2>/dev/null \
    | awk -v v="${PG_MAJOR}" '$1==v && $2=="main" && $4=="online" {print 1; exit}' || true)"
  if [[ "$PG_ONLINE" == "1" ]]; then
    info "Cluster PostgreSQL ${PG_MAJOR}/main sudah berjalan."
    if command -v systemctl >/dev/null 2>&1 && [[ -d /run/systemd/system ]]; then
      run_as_root systemctl enable postgresql >/dev/null 2>&1 || true
    fi
  elif command -v systemctl >/dev/null 2>&1 && [[ -d /run/systemd/system ]]; then
    run_as_root systemctl enable --now postgresql || warn "systemctl postgresql gagal; lanjutkan, cek manual."
  elif command -v service >/dev/null 2>&1; then
    run_as_root service postgresql start || warn "'service postgresql start' gagal; lanjutkan, cek manual."
  else
    run_as_root pg_ctlcluster "${PG_MAJOR}" main start || warn "pg_ctlcluster ${PG_MAJOR} main start gagal."
  fi

  if ! pg_lsclusters 2>/dev/null | awk -v v="${PG_MAJOR}" '$1==v && $2=="main" {found=1} END {exit !found}'; then
    info "Cluster ${PG_MAJOR}/main belum ada — membuat..."
    if run_as_root pg_createcluster "${PG_MAJOR}" main; then
      run_as_root pg_ctlcluster "${PG_MAJOR}" main start \
        || warn "pg_ctlcluster ${PG_MAJOR} main start gagal setelah createcluster."
    else
      warn "pg_createcluster ${PG_MAJOR} gagal; setup role/DB dilewati."
    fi
  fi

  PGPORT="$(pg_lsclusters 2>/dev/null | awk -v v="${PG_MAJOR}" '$1==v && $2=="main" {print $3}' | head -1 || true)"
  if [[ "$PGPORT" =~ ^[0-9]+$ ]]; then
    info "Cluster PostgreSQL ${PG_MAJOR}/main di port ${PGPORT}."
    PG_SIAP=0
    for _ in {1..30}; do
      if pg_isready -h localhost -p "$PGPORT" >/dev/null 2>&1; then PG_SIAP=1; break; fi
      sleep 1
    done
    if [[ "$PG_SIAP" -ne 1 ]]; then
      warn "Postgres belum merespons di localhost:${PGPORT} setelah 30 detik; role/DB mungkin perlu dibuat manual."
    fi
  else
    warn "Cluster ${PG_MAJOR}/main tidak ditemukan — lewati setup role/DB."
    PGPORT=""
  fi

  if [[ -n "$PGPORT" ]]; then
    if [[ -n "$PG_PASSWORD" ]]; then PG_PASSWORD_FORCED=1; fi
    if [[ "$PG_PASSWORD_FORCED" -eq 0 && -f .env.local ]]; then
      EXISTING_PG_PASS_RAW="$(env_get .env.local DATABASE_URL \
        | sed -E -n 's|^postgres(ql)?://openmaic:(.*)@.*|\2|p')"
      EXISTING_PG_PASS=""
      if [[ -n "$EXISTING_PG_PASS_RAW" ]]; then
        EXISTING_PG_PASS="$(url_decode "$EXISTING_PG_PASS_RAW" 2>/dev/null || printf '%s' "$EXISTING_PG_PASS_RAW")"
      fi
      if [[ -n "$EXISTING_PG_PASS" ]]; then
        PG_PASSWORD="$EXISTING_PG_PASS"
        info "Memakai ulang password Postgres dari .env.local (idempoten)."
      fi
    fi
    if [[ -z "$PG_PASSWORD" ]]; then
      PG_PASSWORD="$(rand_hex 16)"
      PG_PASSWORD_GENERATED=1
    fi
    PG_SQL_ESCAPED="${PG_PASSWORD//\'/\'\'}"
    PG_URL_ENCODED="$(url_encode "$PG_PASSWORD")"

    if pg_as_postgres psql -p "$PGPORT" -tAc "SELECT 1 FROM pg_roles WHERE rolname='openmaic'" | grep -qx 1; then
      info "Role Postgres 'openmaic' sudah ada."
    else
      pg_as_postgres psql -p "$PGPORT" -c "CREATE ROLE openmaic LOGIN PASSWORD '${PG_SQL_ESCAPED}'"
      info "Role Postgres 'openmaic' dibuat."
    fi
    if [[ "$PG_PASSWORD_FORCED" -eq 1 || "$PG_PASSWORD_GENERATED" -eq 1 ]]; then
      pg_as_postgres psql -p "$PGPORT" -c "ALTER ROLE openmaic LOGIN PASSWORD '${PG_SQL_ESCAPED}'"
    fi
    if pg_as_postgres psql -p "$PGPORT" -tAc "SELECT 1 FROM pg_database WHERE datname='openmaic'" | grep -qx 1; then
      info "Database 'openmaic' sudah ada."
    else
      pg_as_postgres createdb -p "$PGPORT" -O openmaic openmaic
      info "Database 'openmaic' dibuat."
    fi
    pg_as_postgres psql -p "$PGPORT" -d openmaic -c "GRANT ALL PRIVILEGES ON SCHEMA public TO openmaic;" >/dev/null \
      || warn "GRANT ON SCHEMA public gagal; cek manual sebagai postgres."

    DATABASE_URL_VALUE="postgres://openmaic:${PG_URL_ENCODED}@localhost:${PGPORT}/openmaic"
    info "DATABASE_URL lokal disiapkan (password ${PG_PASSWORD_GENERATED:+acak }tersimpan di .env.local)."
  fi
else
  info "Lewati PostgreSQL lokal (DATABASE_URL sudah ada atau --no-postgres)."
fi

# ============================================================ 4. .env.local
LANGKAH=".env.local"
if [[ -f .env.local && ! -s .env.local ]]; then
  warn ".env.local kosong (0 byte) — dibuat ulang dari template."
  rm -f .env.local
fi
rm -f .env.local.tmp.*
if [[ ! -f .env.local ]]; then
  if [[ -f .env.example ]]; then
    info "Membuat .env.local dari .env.example..."
    cp .env.example .env.local
  else
    info "Membuat .env.local baru..."
    {
      echo "# Kelas Kecerdasan Artifisial local environment — dibuat oleh install.sh"
      echo "ACCESS_CODE="
      echo "OPENMAIC_SECRET_KEY="
    } > .env.local
  fi
fi

ACCESS_CODE_NEW="$(rand_hex 24)"
DEV_TOKEN_NEW="$(rand_hex 16)"

pastikan_instance_secret() {
  local file="${1:-.env.local}" cur="" adopsi="" kandidat=""
  cur="$(env_get "$file" OPENMAIC_SECRET_KEY)"
  if [[ -n "$cur" ]]; then return 0; fi
  if [[ -n "${OPENMAIC_SECRET_KEY:-}" ]]; then
    pastikan_var_env "$file" OPENMAIC_SECRET_KEY "$OPENMAIC_SECRET_KEY"
    info "OPENMAIC_SECRET_KEY diisi dari environment."
    return 0
  fi
  for kandidat in .next/standalone/data/instance-secret.key data/instance-secret.key; do
    if [[ -f "$kandidat" ]]; then
      adopsi="$(tr -d '[:space:]' < "$kandidat" 2>/dev/null || true)"
      if [[ "$adopsi" =~ ^[A-Za-z0-9+/]{43}=$ ]]; then
        pastikan_var_env "$file" OPENMAIC_SECRET_KEY "$adopsi"
        info "OPENMAIC_SECRET_KEY diadopsi dari ${kandidat}."
        return 0
      fi
    fi
  done
  adopsi="$(head -c 32 /dev/urandom 2>/dev/null | base64 | tr -d '\n' || true)"
  if [[ "$adopsi" =~ ^[A-Za-z0-9+/]{43}=$ ]]; then
    pastikan_var_env "$file" OPENMAIC_SECRET_KEY "$adopsi"
    info "OPENMAIC_SECRET_KEY dibuat acak (jangan hapus; provider key di DB bergantung padanya)."
  else
    warn "Gagal membuat OPENMAIC_SECRET_KEY acak; isi manual 32 byte base64."
  fi
}
pastikan_instance_secret .env.local

if [[ -n "$DATABASE_URL_VALUE" ]]; then
  if [[ "$PG_PASSWORD_FORCED" -eq 1 ]]; then
    set_env_value .env.local DATABASE_URL "$DATABASE_URL_VALUE"
    info "DATABASE_URL disinkronkan dengan password yang dipaksa."
  else
    pastikan_var_env .env.local DATABASE_URL "$DATABASE_URL_VALUE"
  fi
fi
if [[ -z "$(env_get .env.local DATABASE_URL)" && -n "${DATABASE_URL:-}" ]]; then
  pastikan_var_env .env.local DATABASE_URL "$DATABASE_URL"
fi

pastikan_var_env .env.local ACCESS_CODE "$ACCESS_CODE_NEW"
pastikan_var_env .env.local ALLOW_LOCAL_NETWORKS "true"
pastikan_var_env .env.local PARALLEL_SCENE_CONCURRENCY "5"
if [[ "$WITH_BROWSER_TTS" -eq 1 ]]; then
  set_env_value .env.local TTS_BROWSER_NATIVE_ENABLED "true"
else
  set_env_value .env.local TTS_BROWSER_NATIVE_ENABLED "false"
fi

DB_URL_EFEKTIF="$(env_get .env.local DATABASE_URL)"
if [[ -n "$DB_URL_EFEKTIF" ]]; then
  SERVER_TOKEN="$(env_get .env.local PERSISTENCE_DEV_TOKEN)"
  if [[ -z "$SERVER_TOKEN" ]]; then
    # Bila token publik sudah ada, pakai nilainya juga di server: tidak perlu
    # build ulang dan client/server tetap cocok. Baru buat acak bila keduanya
    # belum ada.
    SERVER_TOKEN="$(env_get .env.local NEXT_PUBLIC_PERSISTENCE_TOKEN)"
    if [[ -n "$SERVER_TOKEN" ]]; then
      pastikan_var_env .env.local PERSISTENCE_DEV_TOKEN "$SERVER_TOKEN"
      info "PERSISTENCE_DEV_TOKEN diisi dari token publik yang sudah ada."
    else
      SERVER_TOKEN="$DEV_TOKEN_NEW"
      pastikan_var_env .env.local PERSISTENCE_DEV_TOKEN "$SERVER_TOKEN"
    fi
  fi
  pastikan_var_env .env.local NEXT_PUBLIC_PERSISTENCE "1"
  # Isi bila belum ada/kosong; nilai non-kosong milik user dipertahankan.
  pastikan_var_env .env.local NEXT_PUBLIC_PERSISTENCE_TOKEN "$SERVER_TOKEN"
  TOKEN_PUBLIK="$(env_get .env.local NEXT_PUBLIC_PERSISTENCE_TOKEN)"
  if [[ -n "$TOKEN_PUBLIK" && "$TOKEN_PUBLIK" != "$SERVER_TOKEN" ]]; then
    warn "NEXT_PUBLIC_PERSISTENCE_TOKEN berbeda dari PERSISTENCE_DEV_TOKEN; request persistence bisa 401. Samakan bila perlu."
  fi
  if [[ "$WITH_POSTGRES" -eq 1 ]]; then
    pastikan_var_env .env.local PERSISTENCE_ALLOW_INSECURE_DEV_AUTH "true"
    pastikan_var_env .env.local COOKIE_SECURE "0"
  fi
  set_env_value .env.local OPENMAIC_AGENT_RUNTIME_ENABLED "true"
  info "Persistence + agent runtime diaktifkan (DATABASE_URL terisi)."
else
  pastikan_var_env .env.local OPENMAIC_AGENT_RUNTIME_ENABLED "false"
  warn "DATABASE_URL kosong: persistence/agent runtime nonaktif. Pasang --with-postgres atau isi DATABASE_URL."
fi

# ====================== 4h. Kredensial GitHub (git push/pull + GITHUB_TOKEN)
# Dijalankan setelah .env.local ada dan sebelum build/PM2, jadi token ikut
# dimuat ecosystem.bun.config.cjs. Non-fatal: host tanpa token tetap bisa
# install — token bisa ditambahkan belakangan tanpa mengulang installer.
# Token tidak pernah dicetak; ringkasan hanya memakai sidik jari sha256.
LANGKAH="kredensial GitHub"
if [[ -f scripts/github-credentials.sh ]]; then
  _gh_args=()
  if [[ -n "$GITHUB_TOKEN_ARG" ]]; then
    # Flag eksplisit juga menyimpan seed agar host berikutnya cukup menyalin
    # satu file (atau memakai flag yang sama).
    _gh_args+=(--token="$GITHUB_TOKEN_ARG" --write-seed)
  fi
  if bash scripts/github-credentials.sh "${_gh_args[@]}"; then
    info "Kredensial GitHub siap (token tidak pernah ditampilkan)."
  else
    warn "Kredensial GitHub tidak tersimpan; ulangi kapan saja: scripts/github-credentials.sh --token=..."
  fi
  unset _gh_args
else
  warn "scripts/github-credentials.sh tidak ada — kredensial GitHub dilewati."
fi

# ========================= 4g. Layanan model lokal GPU (ComfyUI/FunASR/…)
# Dua fase supaya bisa paralel: unduhan model (SDXL ~6.9 GB, pip FunASR/VoxCPM)
# tidak lagi menahan `bun install`. Fase 1 (mulai_layanan_gpu) melepas
# scripts/gpu-services.sh ke latar; fase 2 (terapkan_layanan_gpu) menunggu,
# membaca <gpu-dir>/gpu-services.env, dan baru mengisi 4a/4b — sehingga build
# tetap melihat endpoint yang benar-benar merespons health check.
mulai_layanan_gpu() {
  GPU_SCRIPT="${ROOT_DIR}/scripts/gpu-services.sh"
  if [[ ! -f "$GPU_SCRIPT" ]]; then
    warn "scripts/gpu-services.sh tidak ada — layanan GPU dilewati."
    WITH_GPU=0
    return 0
  fi
  if [[ "$WITH_SERVER_START" -ne 1 ]]; then
    info "--no-start: layanan GPU tidak dijalankan, jadi endpoint lokal tidak diaktifkan."
    WITH_GPU=0
    return 0
  fi
  local -a gpu_args=(--dir "$GPU_DIR" --image-model "$GPU_IMAGE_MODEL")
  if [[ "$WITH_GPU_LLM" -eq 1 ]]; then
    gpu_args+=(--ollama-model "$GPU_OLLAMA_MODEL")
    info "Menyiapkan layanan GPU di ${GPU_DIR} (Ollama, ComfyUI, FunASR, VoxCPM2) di latar..."
  else
    # LLM lokal tidak dipasang: chat memakai Gemini dan VRAM GPU dipakai
    # model media, jadi Ollama dilewati (bukan cuma tidak diaktifkan).
    gpu_args+=(--skip ollama)
    info "Menyiapkan layanan GPU di ${GPU_DIR} (ComfyUI, FunASR, VoxCPM2; Ollama/LLM dilewati) di latar..."
  fi
  preset_mark "mulai layanan GPU (latar, paralel dengan dependensi)"
  GPU_SYNC_LOG="$(mktemp)"
  GPU_SYNC_RC_FILE="${GPU_SYNC_LOG}.rc"
  rm -f "$GPU_SYNC_RC_FILE"
  (
    _gpu_rc=0
    run_as_root env GPU_MODELS_DIR="$GPU_DIR" bash "$GPU_SCRIPT" "${gpu_args[@]}" || _gpu_rc=$?
    printf '%s\n' "$_gpu_rc" > "$GPU_SYNC_RC_FILE"
  ) >"$GPU_SYNC_LOG" 2>&1 &
  GPU_SYNC_PID=$!
  info "Layanan GPU berjalan di latar (PID ${GPU_SYNC_PID}); log dicetak saat fase 2."
}

terapkan_layanan_gpu() {
  local _gpu_rc=0 _gpu_boleh=1
  if [[ -n "$GPU_SYNC_PID" ]]; then
    wait "$GPU_SYNC_PID" 2>/dev/null || true
    GPU_SYNC_PID=""
    [[ -n "$GPU_SYNC_LOG" && -f "$GPU_SYNC_LOG" ]] && cat "$GPU_SYNC_LOG"
    if [[ -f "$GPU_SYNC_RC_FILE" ]]; then
      _gpu_rc="$(cat "$GPU_SYNC_RC_FILE" 2>/dev/null || echo 1)"
    fi
    if [[ -n "$GPU_SYNC_LOG" ]]; then rm -f "$GPU_SYNC_LOG"; fi
    if [[ -n "$GPU_SYNC_RC_FILE" ]]; then rm -f "$GPU_SYNC_RC_FILE"; fi
    GPU_SYNC_LOG=""
    GPU_SYNC_RC_FILE=""
    if [[ "$_gpu_rc" != "0" ]]; then
      _gpu_boleh=0
      warn "Skrip layanan GPU keluar dengan error; endpoint lokal tidak diaktifkan."
    fi
  fi
  [[ "$WITH_GPU" -eq 1 ]] || return 0
  if [[ "$_gpu_boleh" -eq 1 ]]; then
    GPU_STATE_FILE="${GPU_DIR}/gpu-services.env"
    if [[ -f "$GPU_STATE_FILE" ]]; then
      set -a
      # shellcheck disable=SC1090,SC1091
      . "$GPU_STATE_FILE"
      set +a
    fi
  fi
  GPU_LAYANAN_AKTIF=(comfyui funasr voxcpm)
  if [[ "$WITH_GPU_LLM" -eq 1 ]]; then
    GPU_LAYANAN_AKTIF=(ollama "${GPU_LAYANAN_AKTIF[@]}")
  else
    # Status lama dari run sebelumnya tidak boleh menghidupkan kembali Ollama.
    if [[ "${GPU_OLLAMA_STATUS:-down}" == "up" ]]; then
      warn "Ollama dari run sebelumnya masih hidup (${GPU_OLLAMA_URL:-port 11434}); hentikan manual bila VRAM GPU dibutuhkan ComfyUI."
    fi
    unset GPU_OLLAMA_URL GPU_OLLAMA_MODELS GPU_OLLAMA_STATUS
  fi
  for _svc in "${GPU_LAYANAN_AKTIF[@]}"; do
    _key="GPU_$(printf '%s' "$_svc" | tr '[:lower:]' '[:upper:]')_STATUS"
    if [[ "${!_key:-down}" == "up" ]]; then GPU_AKTIF+=" $_svc"; fi
  done
  unset _svc _key GPU_LAYANAN_AKTIF
  if [[ -n "$GPU_AKTIF" ]]; then
    info "Layanan GPU aktif:${GPU_AKTIF}"
  else
    warn "Tidak ada layanan GPU yang siap; fitur model lokal tidak diaktifkan."
  fi
  preset_mark "layanan GPU selesai (fase 2)"
}

if [[ "$WITH_GPU" -eq 1 ]]; then
  LANGKAH="layanan model lokal GPU"
  mulai_layanan_gpu
fi

# ============================================================ 5. Direktori data
# (dijalankan sebelum 4a/4b karena menumpang fase latar layanan GPU: dependensi
# JS tidak bergantung pada feature flag hasil health check GPU.)
# Bootstrap skema database juga berjalan di latar: skrip hanya menulis skema ke
# DATABASE_URL dan `next build` tidak membacanya, jadi cukup ditunggu sebelum
# PM2 menyalakan server.
bootstrap_db_di_latar() {
  BOOTSTRAP_DONE=0
  if [[ -z "${DB_URL_EFEKTIF:-}" || ! -f scripts/bootstrap-db-schema.mts ]]; then
    BOOTSTRAP_DONE=1
    return 0
  fi
  BOOTSTRAP_LOG="$(mktemp)"
  BOOTSTRAP_RC_FILE="${BOOTSTRAP_LOG}.rc"
  rm -f "$BOOTSTRAP_RC_FILE"
  (
    _boot_rc=0
    as_owner env DATABASE_URL="$DB_URL_EFEKTIF" "$BUN_BIN" scripts/bootstrap-db-schema.mts || _boot_rc=$?
    printf '%s\n' "$_boot_rc" > "$BOOTSTRAP_RC_FILE"
  ) >"$BOOTSTRAP_LOG" 2>&1 &
  BOOTSTRAP_PID=$!
  info "Bootstrap skema database berjalan di latar (PID ${BOOTSTRAP_PID})."
}

pastikan_bootstrap_db() {
  [[ "$BOOTSTRAP_DONE" -eq 1 ]] && return 0
  if [[ -n "$BOOTSTRAP_PID" ]]; then
    LANGKAH="bootstrap skema database"
    wait "$BOOTSTRAP_PID" 2>/dev/null || true
    BOOTSTRAP_PID=""
    [[ -n "$BOOTSTRAP_LOG" && -f "$BOOTSTRAP_LOG" ]] && cat "$BOOTSTRAP_LOG"
    local _boot_rc=0
    if [[ -f "$BOOTSTRAP_RC_FILE" ]]; then
      _boot_rc="$(cat "$BOOTSTRAP_RC_FILE" 2>/dev/null || echo 1)"
    fi
    if [[ -n "$BOOTSTRAP_LOG" ]]; then rm -f "$BOOTSTRAP_LOG"; fi
    if [[ -n "$BOOTSTRAP_RC_FILE" ]]; then rm -f "$BOOTSTRAP_RC_FILE"; fi
    BOOTSTRAP_LOG=""
    BOOTSTRAP_RC_FILE=""
    if [[ "$_boot_rc" == "0" ]]; then
      info "Skema database: OK."
    else
      warn "Bootstrap skema database gagal; skema dibuat lazy saat server jalan."
    fi
  fi
  BOOTSTRAP_DONE=1
  preset_mark "bootstrap skema database selesai"
}

LANGKAH="direktori data/"
info "Menyiapkan direktori data/..."
mkdir -p data/classrooms data/classroom-jobs

# ------------------------------------------------ dokumentasi /docs (paralel)
# packages/docs adalah aplikasi Next statis terpisah (di luar workspace Bun).
# Build-nya berjalan di latar selama build utama, lalu public/docs-site
# disalin ke standalone oleh langkah PM2. Non-fatal: tanpa docs, rute /docs
# menjawab halaman "belum dibangun".
DOCS_BUILD_PID=""
DOCS_BUILD_LOG=""
DOCS_BUILD_RC_FILE=""
bangun_docs_di_latar() {
  [[ "$WITH_DOCS" -eq 1 ]] || return 0
  [[ "$WITH_INSTALL" -eq 1 ]] || return 0
  [[ -f packages/docs/package.json ]] || return 0
  [[ -f scripts/build-docs.sh ]] || return 0
  DOCS_BUILD_LOG="$(mktemp)"
  DOCS_BUILD_RC_FILE="${DOCS_BUILD_LOG}.rc"
  rm -f "$DOCS_BUILD_RC_FILE"
  (
    _docs_rc=0
    _docs_args=()
    [[ "$FORCE_BUILD" -eq 1 ]] && _docs_args+=(--force)
    as_owner env NEXT_TELEMETRY_DISABLED=1 BUN_BIN="$BUN_BIN" \
      bash scripts/build-docs.sh "${_docs_args[@]}" || _docs_rc=$?
    printf '%s\n' "$_docs_rc" > "$DOCS_BUILD_RC_FILE"
  ) >"$DOCS_BUILD_LOG" 2>&1 &
  DOCS_BUILD_PID=$!
  info "Build dokumentasi /docs berjalan di latar (PID ${DOCS_BUILD_PID})."
}

pastikan_docs() {
  [[ -n "$DOCS_BUILD_PID" ]] || return 0
  LANGKAH="docs: build situs /docs"
  wait "$DOCS_BUILD_PID" 2>/dev/null || true
  DOCS_BUILD_PID=""
  local _docs_rc=0
  if [[ -f "$DOCS_BUILD_RC_FILE" ]]; then
    _docs_rc="$(cat "$DOCS_BUILD_RC_FILE" 2>/dev/null || echo 1)"
  fi
  if [[ "$_docs_rc" == "0" ]]; then
    info "Situs dokumentasi siap di public/docs-site."
  else
    warn "Build dokumentasi /docs gagal (exit ${_docs_rc}); halaman /docs akan menjawab 'belum dibangun'. Jalankan manual: bash scripts/build-docs.sh"
    if [[ -n "$DOCS_BUILD_LOG" && -f "$DOCS_BUILD_LOG" ]]; then
      tail -n 25 "$DOCS_BUILD_LOG" >&2 || true
    fi
  fi
  if [[ -n "$DOCS_BUILD_LOG" ]]; then rm -f "$DOCS_BUILD_LOG"; fi
  if [[ -n "$DOCS_BUILD_RC_FILE" ]]; then rm -f "$DOCS_BUILD_RC_FILE"; fi
  DOCS_BUILD_LOG=""
  DOCS_BUILD_RC_FILE=""
  preset_mark "build dokumentasi selesai"
}

# Dokumentasi dibangun lebih dulu (paralel dengan bun install + build utama);
# hasilnya ditunggu oleh pastikan_docs sebelum aset standalone disalin.
bangun_docs_di_latar

# ============================================================ 6. Dependensi JS
if [[ "$WITH_INSTALL" -eq 1 ]]; then
  LANGKAH="bun: manifest workspace"
  info "Menyiapkan package.json untuk Bun (workspaces + trustedDependencies)..."
  # Bun membaca workspaces dari package.json, bukan pnpm-workspace.yaml.
  # Blok ini idempoten dan hanya menulis bila ada yang berubah.
  as_owner "$BUN_BIN" -e '
const fs = require("node:fs");
const root = process.cwd();
const pkgPath = `${root}/package.json`;
const pkg = JSON.parse(fs.readFileSync(pkgPath, "utf8"));
let changed = false;

function bacaWorkspacePnpm() {
  const file = `${root}/pnpm-workspace.yaml`;
  if (!fs.existsSync(file)) return null;
  const lines = fs.readFileSync(file, "utf8").split(/\r?\n/);
  const hasil = [];
  let dalamPackages = false;
  for (const line of lines) {
    if (/^\s*packages\s*:/.test(line)) { dalamPackages = true; continue; }
    if (dalamPackages && /^\S/.test(line) && !/^\s*#/.test(line)) dalamPackages = false;
    if (!dalamPackages) continue;
    const m = line.match(/^\s*-\s*["\x27]?([^"\x27#]+?)["\x27]?\s*(?:#.*)?$/);
    if (m) hasil.push(m[1].trim());
  }
  return hasil.length ? hasil : null;
}

if (!Array.isArray(pkg.workspaces) || pkg.workspaces.length === 0) {
  pkg.workspaces = bacaWorkspacePnpm() || [
    "packages/*",
    "packages/@openmaic/*",
    "!packages/docs",
  ];
  changed = true;
}

const perluTrust = [
  "@alicloud/openapi-core",
  "@biomejs/biome",
  "@google/genai",
  "canvas",
  "esbuild",
  "onnxruntime-node",
  "protobufjs",
  "sharp",
  "unrs-resolver",
];
const trust = new Set(pkg.trustedDependencies || []);
for (const nama of perluTrust) trust.add(nama);
const trustBaru = [...trust].sort();
if (JSON.stringify(trustBaru) !== JSON.stringify(pkg.trustedDependencies || [])) {
  pkg.trustedDependencies = trustBaru;
  changed = true;
}

if (changed) {
  fs.writeFileSync(pkgPath, JSON.stringify(pkg, null, 2) + "\n");
  console.log("package.json: workspaces/trustedDependencies disiapkan");
} else {
  console.log("package.json: sudah siap untuk Bun");
}
'
  as_owner "$BUN_BIN" -e 'const p=require("./package.json"); console.log("workspaces:", JSON.stringify(p.workspaces)); console.log("trustedDependencies:", (p.trustedDependencies||[]).length + " paket");'

  LANGKAH="bun install"
  info "Menjalankan bun install (postinstall membangun packages + sync vendor)..."
  BUN_INSTALL_ARGS=(--no-progress)
  if [[ -f bun.lock ]]; then BUN_INSTALL_ARGS+=(--frozen-lockfile); fi
  BUN_CACHE="$(as_owner "$BUN_BIN" pm cache 2>/dev/null || true)"
  if [[ -n "$BUN_CACHE" && -d "$BUN_CACHE" ]] && [[ -n "$(ls -A "$BUN_CACHE" 2>/dev/null)" ]]; then
    BUN_INSTALL_ARGS+=(--prefer-offline)
    info "Cache Bun terisi — memakai --prefer-offline."
  fi

  bun_install() {
    as_owner env "${BUILD_ENV[@]}" "$BUN_BIN" install "$@"
  }

  if ! bun_install "${BUN_INSTALL_ARGS[@]}"; then
    warn "bun install gagal — mencoba ulang tanpa --frozen-lockfile..."
    BUN_INSTALL_ARGS_RETRY=(--no-progress)
    if [[ " ${BUN_INSTALL_ARGS[*]} " == *" --prefer-offline "* ]]; then
      BUN_INSTALL_ARGS_RETRY+=(--prefer-offline)
    fi
    if ! bun_install "${BUN_INSTALL_ARGS_RETRY[@]}"; then
      warn "bun install masih gagal — mengulang tanpa lifecycle script lalu build manual..."
      bun_install --no-progress --ignore-scripts
      as_owner env "${BUILD_ENV[@]}" "$BUN_BIN" run build:packages
    fi
  fi

  LANGKAH="verifikasi dependensi"
  # Dua verifikasi ini independen (vendor bundle vs kontrak engine): jalankan
  # bersamaan supaya tidak saling menunggu.
  info "Verifikasi vendor bundle PPTX + kontrak engine (paralel)..."
  _vendor_rc=0
  _engine_rc=0
  as_owner "$BUN_BIN" scripts/assert-vendor-maic-importer.mjs &
  _vendor_pid=$!
  as_owner "$BUN_BIN" scripts/check-node-engine-contract.mjs &
  _engine_pid=$!
  wait "$_vendor_pid" || _vendor_rc=$?
  wait "$_engine_pid" || _engine_rc=$?
  [[ "$_vendor_rc" -eq 0 ]] || fail "Vendor bundle PPTX tidak valid (lihat pesan di atas)."
  [[ "$_engine_rc" -eq 0 ]] || fail "Kontrak engine Node tidak terpenuhi (lihat pesan di atas)."
  unset _vendor_pid _engine_pid _vendor_rc _engine_rc
  preset_mark "bun install selesai"

  LANGKAH="bootstrap skema database"
  bootstrap_db_di_latar
else
  info "Lewati bun install (--no-install). Jalankan manual nanti: bun install"
fi

# Tunggu layanan GPU (berjalan paralel dengan dependensi di atas) sebelum 4a
# mengisi endpoint lokal dan build memanggang NEXT_PUBLIC_*.
if [[ "$WITH_GPU" -eq 1 ]]; then
  LANGKAH="layanan model lokal GPU"
  terapkan_layanan_gpu
fi

# ================================= 4a. Preset fitur --colab (produksi)
# --colab sengaja memaksa feature flag ON karena .env.example mengomentarinya
# (default OFF). Berbeda dari mode dev, NEXT_PUBLIC_* dibaca saat build
# produksi, jadi blok ini harus berjalan sebelum `bun run build` (bagian 8).
# Docker/render-service dan SearXNG tidak dipakai preset ini. Provider model
# lokal hanya diisi bila layanan GPU-nya hidup (langkah 4g); tanpa GPU semua
# endpoint lokal dikosongkan seperti perilaku lama.
if [[ "$WITH_COLAB" -eq 1 ]]; then
  LANGKAH="preset fitur Colab"
  # Daftar ini mengikuti FORCE_ON di
  # deploy-dev-node-native-full-features.ipynb; gate aktifnya ada di
  # lib/config/feature-flags.ts. Workbench SENGAJA tidak di sini: upstream
  # menjadikan beranda classic home secara default, dan workbench hanya opt-in
  # lewat --with-workbench (lihat terapkan_flag_workbench).
  FITUR_COLAB_ON=(
    NEXT_PUBLIC_MAIC_EDITOR_ENABLED
    NEXT_PUBLIC_MAIC_EDITOR_RENDERER_ENABLED
    NEXT_PUBLIC_MAIC_PLAYBACK_RENDERER_ENABLED
    NEXT_PUBLIC_PI_CHAT_ENABLED
    NEXT_PUBLIC_COURSEWARE_REFERENCE_ENABLED
    NEXT_PUBLIC_SHOW_VOCATIONAL_TEST_UI
    NEXT_PUBLIC_ENABLE_VIDEO_EXPORT
    NEXT_PUBLIC_ENABLE_PPTX_IMPORT
    OPENMAIC_ENABLE_VOCATIONAL
    OPENMAIC_ENABLE_PI_NATIVE_CHILD_RUNTIME
    OPENMAIC_ENABLE_PI_NATIVE_CHILD_SPOTLIGHT
  )
  for _flag in "${FITUR_COLAB_ON[@]}"; do
    set_env_value .env.local "$_flag" "true"
  done
  unset _flag FITUR_COLAB_ON
  # Default CTA video export dari notebook; tujuan milik user dipertahankan.
  pastikan_var_env .env.local NEXT_PUBLIC_VIDEO_EXPORT_CTA_DESTINATION "kelaska.riau.ai"

  # Persistence + agent runtime hanya bisa ON bila ada database. --colab
  # memasang PostgreSQL lokal bila DATABASE_URL belum ada, kecuali --no-postgres.
  if [[ -n "$(env_get .env.local DATABASE_URL)" ]]; then
    set_env_value .env.local NEXT_PUBLIC_PERSISTENCE "1"
    set_env_value .env.local OPENMAIC_AGENT_RUNTIME_ENABLED "true"
  else
    warn "Preset --colab: DATABASE_URL kosong — persistence dan agent runtime tetap OFF."
  fi

  # Pastikan generasi paralel aktif tanpa menimpa concurrency > 1 milik user.
  _paralel="$(env_get .env.local PARALLEL_SCENE_CONCURRENCY)"
  if [[ -z "$_paralel" || "$_paralel" == "0" || "$_paralel" == "1" ]]; then
    set_env_value .env.local PARALLEL_SCENE_CONCURRENCY "5"
  fi
  unset _paralel

  # Docker/Compose, SearXNG dan Lemonade tidak dipakai preset ini. FunASR,
  # VoxCPM2 dan ComfyUI hanya diisi bila layanan GPU-nya merespons health check
  # (4g). Ollama/LLM lokal tidak ikut preset ini (WITH_GPU_LLM=0), jadi
  # OLLAMA_* dikosongkan; hanya --with-gpu eksplisit yang mengisinya.
  set_env_value .env.local SEARXNG_ENABLED "false"
  for _var in \
    LEMONADE_BASE_URL LEMONADE_MODELS \
    TTS_LEMONADE_BASE_URL ASR_LEMONADE_BASE_URL \
    IMAGE_LEMONADE_BASE_URL SEARXNG_BASE_URL; do
    kosongkan_var_env .env.local "$_var"
    unset "$_var" 2>/dev/null || true
  done
  unset _var

  if [[ " $GPU_AKTIF " == *" ollama "* && -n "${GPU_OLLAMA_URL:-}" ]]; then
    set_env_value .env.local OLLAMA_BASE_URL "$GPU_OLLAMA_URL"
    set_env_value .env.local OLLAMA_MODELS "${GPU_OLLAMA_MODELS:-}"
  else
    kosongkan_var_env .env.local OLLAMA_BASE_URL
    kosongkan_var_env .env.local OLLAMA_MODELS
  fi
  if [[ " $GPU_AKTIF " == *" funasr "* && -n "${GPU_FUNASR_URL:-}" ]]; then
    set_env_value .env.local ASR_FUNASR_BASE_URL "$GPU_FUNASR_URL"
  else
    kosongkan_var_env .env.local ASR_FUNASR_BASE_URL
  fi
  # VoxCPM2 butuh openmaic.yml (options.backend: python-api); var legacy ini
  # tidak bisa memilih backend, jadi tidak pernah diisi oleh installer.
  kosongkan_var_env .env.local TTS_VOXCPM_BASE_URL
  if [[ " $GPU_AKTIF " == *" comfyui "* ]]; then
    set_env_value .env.local IMAGE_COMFYUI_ENABLED "true"
  else
    set_env_value .env.local IMAGE_COMFYUI_ENABLED "false"
  fi
  if [[ -n "$GPU_AKTIF" ]]; then
    set_env_value .env.local ALLOW_LOCAL_NETWORKS "true"
  else
    set_env_value .env.local ALLOW_LOCAL_NETWORKS "false"
  fi
  unset ALLOW_LOCAL_NETWORKS IMAGE_COMFYUI_ENABLED SEARXNG_ENABLED 2>/dev/null || true

  # render-service adalah container Docker. Pertahankan URL non-lokal (mis.
  # layanan render terkelola); kosongkan hanya target Docker/localhost.
  _render_url="$(env_get .env.local RENDER_SERVICE_URL)"
  case "$_render_url" in
    ''|*render-service*|*localhost*|*127.0.0.1*|*0.0.0.0*|*::1*|*host.docker.internal*)
      kosongkan_var_env .env.local RENDER_SERVICE_URL
      unset RENDER_SERVICE_URL 2>/dev/null || true
      ;;
  esac
  unset _render_url

  info "Preset Colab produksi: semua feature flag aplikasi ON (build + PM2 di bagian 8-10)."
  info "  ON: MAIC editor/renderer, playback renderer, Pi chat, courseware reference,"
  info "      vocational (server+UI), video export, PPTX import, Pi native child/spotlight,"
  info "      persistence + agent runtime (bila DATABASE_URL terisi)."
  info "  Workbench (beranda) opt-in seperti upstream: --with-workbench menyalakannya."
  if [[ -n "$GPU_AKTIF" ]]; then
    info "  ON (GPU lokal):${GPU_AKTIF}."
    info "  OFF (tidak dipakai preset): Docker render-service, SearXNG, Lemonade, Ollama (LLM lokal)."
    info "  Model gambar/TTS/ASR lokal aktif otomatis; chat memakai Gemini."
    if [[ "$WITH_GPU_LLM" -eq 1 ]]; then
      info "  Ollama (LLM lokal) ikut karena --with-gpu eksplisit."
    fi
  else
    info "  OFF (tidak tersedia di host): Docker render-service, Ollama, Lemonade, FunASR, VoxCPM, ComfyUI, SearXNG."
  fi
fi

# ================================= 4a-bis. Preset fitur --kaggle (produksi)
# --kaggle sengaja TIDAK memaksa feature flag: nilai aplikasi mengikuti default
# upstream (semua OFF, home = classic home) dan .env.local milik user tidak
# disentuh. Yang perlu diisi hanyalah endpoint media lokal yang benar-benar
# hidup (4g), karena openmaic.yml akan mendaftarkan provider/slot GPU dan slot
# tanpa endpoint hidup hanya akan gagal saat dipakai.
if [[ "$WITH_KAGGLE" -eq 1 ]]; then
  LANGKAH="preset fitur Kaggle"
  if [[ -n "$GPU_AKTIF" ]]; then
    set_env_value .env.local ALLOW_LOCAL_NETWORKS "true"
    if [[ " $GPU_AKTIF " == *" funasr "* && -n "${GPU_FUNASR_URL:-}" ]]; then
      set_env_value .env.local ASR_FUNASR_BASE_URL "$GPU_FUNASR_URL"
    fi
    if [[ " $GPU_AKTIF " == *" comfyui "* ]]; then
      set_env_value .env.local IMAGE_COMFYUI_ENABLED "true"
    fi
    # VoxCPM2 butuh openmaic.yml (options.backend: python-api); var legacy ini
    # tidak bisa memilih backend, jadi tidak pernah diisi oleh installer.
    kosongkan_var_env .env.local TTS_VOXCPM_BASE_URL
    unset ALLOW_LOCAL_NETWORKS IMAGE_COMFYUI_ENABLED 2>/dev/null || true
  fi
  info "Preset Kaggle produksi: build standalone + PM2, feature flag mengikuti default upstream."
  info "  Workbench (beranda) opt-in seperti upstream: --with-workbench menyalakannya."
  if [[ -n "$GPU_AKTIF" ]]; then
    info "  ON (GPU lokal):${GPU_AKTIF}; chat tetap di provider yang ada di .env.local/openmaic.yml."
    if [[ "$WITH_GPU_LLM" -eq 1 ]]; then
      info "  Ollama (LLM lokal) ikut karena --with-gpu eksplisit."
    fi
  else
    info "  OFF (tidak tersedia di host): Ollama, FunASR, VoxCPM, ComfyUI."
  fi
fi

# Preset selesai: akun lalu workbench/classic home diputuskan untuk SEMUA mode
# (bukan hanya --colab/--kaggle), sebelum build yang memanggang NEXT_PUBLIC_*.
terapkan_akun
terapkan_flag_workbench

if [[ "$WITH_POSTGRES" -eq 1 && -n "$PGPORT" && -f .env.local ]]; then
  _DB_URL_AKTIF="$(env_get .env.local DATABASE_URL)"
  _DB_PORT_AKTIF="$(printf '%s' "$_DB_URL_AKTIF" | sed -E -n 's#^postgres(ql)?://[^@]*@(localhost|127\.0\.0\.1|\[::1\]):([0-9]+)/.*#\3#p')"
  if [[ -n "$_DB_PORT_AKTIF" && "$_DB_PORT_AKTIF" != "$PGPORT" ]]; then
    warn "DATABASE_URL menunjuk localhost:${_DB_PORT_AKTIF}, tetapi cluster ${PG_MAJOR}/main ada di port ${PGPORT}. Nilai tidak ditimpa — perbaiki manual bila koneksi gagal."
  fi
fi
chmod 600 .env.local 2>/dev/null || true

# ============================================== 4b. Konfigurasi model (openmaic.yml)
# Pembagian tugas: .env.local menyimpan secret + runtime, openmaic.yml menyimpan
# provider/allowlist model/slot. Server MENGABAIKAN DEFAULT_MODEL/MODEL_ROUTES
# begitu openmaic.yml ada, jadi installer memindahkan model default ke file itu
# sekali. File yang sudah ada tidak pernah ditimpa.
komentari_env_model() {
  local key="$1" catatan="$2"
  [[ -f .env.local ]] || return 0
  # Aktif maupun komentar lama dari run sebelumnya disegarkan, supaya tidak
  # menyisakan nilai model yang sudah usang.
  sed -i -E "s|^([[:space:]]*)${key}=(.*)$|# ${key} (${catatan})|" .env.local
  sed -i -E "s|^([[:space:]]*)# ${key} \\([^)]*\\).*$|# ${key} (${catatan})|" .env.local
}

siapkan_openmaic_yml() {
  if [[ "$WITH_OPENMAIC_YML" -ne 1 ]]; then
    info "openmaic.yml dilewati (--no-openmaic-yml); konfigurasi model tetap legacy."
    return 0
  fi
  if [[ -f openmaic.yml ]]; then
    info "openmaic.yml sudah ada — dipertahankan; blok models disegarkan dari katalog."
    return 0
  fi

  local model provider model_id prefix key_var="" models_csv api_line
  model="$(env_get .env.local DEFAULT_MODEL)"
  [[ -n "$model" ]] || model="${DEFAULT_MODEL:-}"
  if [[ -z "$model" ]]; then
    if [[ "$WITH_MODEL_REFRESH" -eq 1 ]]; then
      info "DEFAULT_MODEL kosong — openmaic.yml akan dibuat dari katalog OpenCode setelah dependensi."
    else
      info "DEFAULT_MODEL kosong — openmaic.yml tidak dibuat (model diatur di Settings)."
    fi
    return 0
  fi
  if [[ "$model" != *:* ]]; then
    warn "DEFAULT_MODEL '${model}' bukan bentuk provider:model — openmaic.yml dilewati."
    return 0
  fi
  provider="${model%%:*}"
  model_id="${model#*:}"
  prefix="${provider^^}"
  prefix="${prefix//-/_}"

  # Transport lokal (CLI) tidak butuh key. Provider HTTP butuh <PREFIX>_API_KEY
  # yang sudah ada; tanpa key file tidak dibuat supaya server tidak menolak start.
  case "$provider" in
    opencode|opencode-go) api_line="    api: opencode-cli" ;;
    codex)                api_line="    api: codex-sdk" ;;
    antigravity)          api_line="    api: antigravity-sdk" ;;
    google)
      # Preset native: tanpa baris `api` (endpoint OpenAI-compatible ditolak).
      if [[ -n "$(env_get .env.local GOOGLE_API_KEY)" ]]; then
        api_line=""
        key_var="GOOGLE_API_KEY"
      else
        info "openmaic.yml tidak dibuat: provider 'google' butuh GOOGLE_API_KEY."
        return 0
      fi
      ;;
    *)
      key_var="${prefix}_API_KEY"
      if [[ -n "$(env_get .env.local "$key_var")" || -n "${!key_var:-}" ]]; then
        api_line="    api: openai-completions"
      else
        info "openmaic.yml tidak dibuat: provider '${provider}' butuh ${key_var} (atau pakai Settings)."
        return 0
      fi
      ;;
  esac

  # Allowlist model dari <PREFIX>_MODELS bila ada (mis. OPENCODE_MODELS).
  models_csv="$(env_get .env.local "${prefix}_MODELS")"
  [[ -n "$models_csv" ]] || models_csv="$model_id"
  local IFS=',' m models_yaml=""
  for m in $models_csv; do
    m="${m#"${m%%[![:space:]]*}"}"
    m="${m%"${m##*[![:space:]]}"}"
    [[ -n "$m" ]] && models_yaml+="      - ${m}"$'\n'
  done

  local key_yaml=""
  if [[ -n "$key_var" ]]; then key_yaml="    apiKey: \${${key_var}}"$'\n'; fi

  cat > openmaic.yml <<EOF
# =============================================================================
# openmaic.yml — konfigurasi model/provider deployment (dibuat oleh install.sh).
# Secret tetap di .env.local dan dirujuk \${VAR}; file ini hanya provider/slot.
# Dibaca sekali saat start — setelah mengubah:
#   pm2 startOrReload ecosystem.bun.config.cjs --update-env
# =============================================================================
providers:
  ${provider}:
    preset: ${provider}
${key_yaml}    models:
      # >>> models:${provider} (dikelola install.sh)
${models_yaml}      # <<< models:${provider}
slots:
  llm: ${model}
  agent:
    model: ${model}
${api_line}
EOF
  info "openmaic.yml dibuat: provider '${provider}', slot llm+agent = ${model}."
  komentari_env_model DEFAULT_MODEL "dipindah ke openmaic.yml -> slots.llm"
  komentari_env_model MODEL_ROUTES "tidak dibaca server; pakai slots di openmaic.yml"
  komentari_env_model MODEL_FALLBACK "dipindah ke openmaic.yml -> slots.llm.fallback"
}
# --- Provider/slot GPU lokal di openmaic.yml --------------------------------
# Ditambahkan hanya untuk layanan yang health check-nya lolos. Provider yang
# sudah dideklarasikan user tidak disentuh; slot yang sudah terisi juga tidak
# ditimpa (installer hanya mengisi slot yang belum ada/kosong).
tambah_provider_gpu_yml() {
  local file="$1" provider="$2" preset="$3" base_url="$4" csv="${5:-}" extra="${6:-}"
  local tmp block
  grep -qE "^  ${provider}:" "$file" && return 0
  tmp="$(mktemp)"
  block="$(mktemp)"
  {
    printf '  %s:\n    preset: %s\n    baseUrl: %s\n' "$provider" "$preset" "$base_url"
    if [[ -n "$extra" ]]; then printf '%s\n' "$extra"; fi
    if [[ -n "$csv" ]]; then
      printf '    models:\n      # >>> models:%s (dikelola install.sh)\n' "$provider"
      local IFS=',' id
      for id in $csv; do
        id="${id//[[:space:]]/}"
        [[ -n "$id" ]] && printf '      - %s\n' "$id"
      done
      printf '      # <<< models:%s\n' "$provider"
    fi
    printf '\n'
  } >"$block"
  awk -v block="$block" '
    BEGIN { while ((getline l < block) > 0) b = b l "\n" }
    !done && /^slots:[[:space:]]*$/ { printf "%s", b; done=1 }
    { print }
    END { if (!done) printf "\n%s", b }
  ' "$file" >"$tmp"
  mv "$tmp" "$file"
  rm -f "$block"
}

pastikan_slot_yml() {
  local file="$1" slot="$2" value="$3" tmp
  [[ -f "$file" ]] || return 0
  if grep -qE "^  ${slot}:" "$file"; then
    # Susunan milik user dipertahankan; hanya bentuk kosong/null yang diisi.
    sed -i -E "s|^  ${slot}:[[:space:]]*$|  ${slot}: ${value}|" "$file"
    return 0
  fi
  tmp="$(mktemp)"
  awk -v slot="$slot" -v value="$value" '
    function tambah() { if (in_slots && !done) { print "  " slot ": " value; done=1 } }
    /^slots:[[:space:]]*$/ { in_slots=1; print; next }
    in_slots && /^[^[:space:]#]/ { tambah(); in_slots=0 }
    { print }
    END { tambah() }
  ' "$file" >"$tmp"
  mv "$tmp" "$file"
}

konfigurasi_gpu_openmaic_yml() {
  [[ "$WITH_GPU" -eq 1 && -n "$GPU_AKTIF" ]] || return 0
  if [[ "$WITH_OPENMAIC_YML" -ne 1 ]]; then
    warn "Layanan GPU aktif tetapi --no-openmaic-yml: daftarkan provider lokal manual di Settings."
    return 0
  fi
  if [[ ! -f openmaic.yml ]]; then
    {
      echo "# ============================================================================="
      echo "# openmaic.yml — dibuat install.sh untuk layanan model lokal GPU."
      echo "# Secret tetap di .env.local; file ini hanya provider/slot."
      echo "# ============================================================================="
      echo "providers:"
      echo ""
      echo "slots:"
    } >openmaic.yml
    info "openmaic.yml dibuat untuk provider GPU lokal."
  fi
  local ditambah=""
  # Ollama/LLM lokal hanya ada pada --with-gpu eksplisit; --colab/--kaggle tidak
  # memasangnya, jadi slot agent.title tetap mengikuti agent (Gemini).
  if [[ "$WITH_GPU_LLM" -eq 1 && " $GPU_AKTIF " == *" ollama "* ]]; then
    tambah_provider_gpu_yml openmaic.yml ollama ollama "${GPU_OLLAMA_URL:-}" "${GPU_OLLAMA_MODELS:-}"
    # Judul percakapan: tugas pendek dan berulang, jadi jalankan di GPU lokal
    # (slot configOnly, tidak butuh tool calling) agar GPU terpakai dan kuota
    # provider cloud tidak habis untuk hal sepele. Slot yang sudah diisi user
    # tidak ditimpa.
    pastikan_slot_yml openmaic.yml agent.title "ollama:${GPU_OLLAMA_MODELS%%,*}"
    ditambah+=" ollama"
  fi
  if [[ " $GPU_AKTIF " == *" funasr "* ]]; then
    tambah_provider_gpu_yml openmaic.yml funasr funasr-asr "${GPU_FUNASR_URL:-}"
    pastikan_slot_yml openmaic.yml asr funasr
    ditambah+=" funasr"
  fi
  if [[ " $GPU_AKTIF " == *" voxcpm "* ]]; then
    tambah_provider_gpu_yml openmaic.yml voxcpm voxcpm-tts "${GPU_VOXCPM_URL:-}" "" \
      $'    options:\n      backend: python-api'
    pastikan_slot_yml openmaic.yml tts voxcpm
    ditambah+=" voxcpm"
  fi
  if [[ " $GPU_AKTIF " == *" comfyui "* ]]; then
    tambah_provider_gpu_yml openmaic.yml comfyui comfyui-image "${GPU_COMFYUI_URL:-}"
    pastikan_slot_yml openmaic.yml image comfyui
    ditambah+=" comfyui"
  fi
  if [[ -n "$ditambah" ]]; then
    info "openmaic.yml: provider/slot GPU ditambahkan untuk${ditambah}."
    info "  Slot yang sudah diisi user tidak ditimpa; nilai kosong diisi otomatis."
  fi
}

# --- Provider Gemini native (google) ---------------------------------------
# Gemini dipakai lewat preset native `google`; endpoint OpenAI-compatible
# ditolak Pi classroom (gemini_native_required). Urutan allowlist = kualitas
# tertinggi dulu, lalu model berkuota besar sebagai cadangan:
#   gemini-3.8-flash       5 RPM /  20 RPD  -> kualitas #1 (manual; sering 503)
#   gemini-3.6-flash       5 RPM /  20 RPD  -> model utama (andal)
#   gemini-3.5-flash-lite 15 RPM / 500 RPD  -> workhorse kuota
#   gemini-3.1-flash-lite 15 RPM / 500 RPD  -> cadangan terakhir
GOOGLE_MODELS_DEFAULT="gemini-3.8-flash,gemini-3.6-flash,gemini-3.5-flash-lite,gemini-3.1-flash-lite"
GOOGLE_MODEL_UTAMA="gemini-3.6-flash"
GOOGLE_MODEL_FALLBACK="gemini-3.5-flash-lite"
GOOGLE_MODEL_CLASSROOM="gemini-3.5-flash-lite"

# Blok provider google + apiKey, diletakkan sebelum `slots:`.
tambah_provider_google_yml() {
  local file="$1" csv="$2" tmp block id
  local -a ids
  grep -qE "^  google:" "$file" && return 0
  tmp="$(mktemp)"
  block="$(mktemp)"
  {
    printf '  # Gemini native (Google AI Studio). Urutan allowlist = kualitas:\n'
    printf '  # 3.8 > 3.6 > 3.5-flash-lite > 3.1-flash-lite. Free tier: 3.8/3.6 =\n'
    printf '  # 20 request/hari, *-flash-lite = 500/hari.\n'
    printf '  google:\n    preset: google\n    apiKey: ${GOOGLE_API_KEY}\n    models:\n'
    printf '      # >>> models:google (dikelola install.sh)\n'
    IFS=',' read -r -a ids <<< "$csv"
    for id in "${ids[@]}"; do
      id="${id//[[:space:]]/}"
      [[ -n "$id" ]] && printf '      - %s\n' "$id"
    done
    printf '      # <<< models:google\n\n'
  } >"$block"
  awk -v block="$block" '
    BEGIN { while ((getline l < block) > 0) b = b l "\n" }
    !done && /^slots:[[:space:]]*$/ { printf "%s", b; done=1 }
    { print }
    END { if (!done) printf "\n%s", b }
  ' "$file" >"$tmp"
  mv "$tmp" "$file"
  rm -f "$block"
}

# Baca model yang sedang dipakai sebuah slot (string atau blok model:).
baca_slot_model_yml() {
  local file="$1" slot="$2"
  awk -v slot="$slot" '
    /^slots:[[:space:]]*$/ { in_slots=1; next }
    in_slots && /^[^[:space:]#]/ { exit }
    in_slots && $0 ~ ("^  " slot ":[[:space:]]*$") { inblk=1; next }
    inblk && /^  [A-Za-z0-9_.-]+:/ { exit }
    inblk && /^    model:[[:space:]]*/ {
      line=$0; sub(/^    model:[[:space:]]*/, "", line); sub(/[[:space:]]*#.*/, "", line)
      gsub(/^[[:space:]]+|[[:space:]]+$/, "", line); print line; exit
    }
    in_slots && $0 ~ ("^  " slot ":[[:space:]]*[^[:space:]]") {
      line=$0; sub(/^  [A-Za-z0-9_.-]+:[[:space:]]*/, "", line); sub(/[[:space:]]*#.*/, "", line)
      gsub(/^[[:space:]]+|[[:space:]]+$/, "", line); print line; exit
    }
  ' "$file"
}

# Tulis slot sebagai string (tanpa fallback) atau blok model+fallback.
tulis_slot_model_yml() {
  local file="$1" slot="$2" model="$3" fallback="${4:-}" tmp
  [[ -f "$file" ]] || return 0
  if ! grep -qE "^slots:[[:space:]]*$" "$file"; then printf '\nslots:\n' >>"$file"; fi
  tmp="$(mktemp)"
  if grep -qE "^  ${slot}:" "$file"; then
    awk -v slot="$slot" -v model="$model" -v fb="$fallback" '
      BEGIN { inblock=0; done=0 }
      inblock {
        if ($0 ~ /^  [A-Za-z0-9_.-]+:[[:space:]]*/ || $0 ~ /^[^[:space:]#]/) { inblock=0 }
        else { next }
      }
      !done && $0 ~ ("^  " slot ":[[:space:]]*") {
        if (fb != "") {
          print "  " slot ":"
          print "    model: " model
          print "    fallback: " fb
          inblock=1
        } else {
          print "  " slot ": " model
        }
        done=1
        next
      }
      { print }
    ' "$file" >"$tmp"
  else
    awk -v slot="$slot" -v model="$model" -v fb="$fallback" '
      function cetak() {
        if (done) return
        if (fb != "") {
          print "  " slot ":"
          print "    model: " model
          print "    fallback: " fb
        } else {
          print "  " slot ": " model
        }
        done=1
      }
      /^slots:[[:space:]]*$/ { in_slots=1; print; next }
      in_slots && /^[^[:space:]#]/ { cetak(); in_slots=0 }
      { print }
      END { cetak() }
    ' "$file" >"$tmp"
  fi
  mv "$tmp" "$file"
}

# Isi/timpa slot transport CLI yang nonaktif dengan model Gemini.
siapkan_provider_google() {
  if [[ "$WITH_GOOGLE" -ne 1 ]]; then
    info "Provider Gemini dilewati (--no-google); konfigurasi lain tidak diubah."
    return 0
  fi
  local key models dm saat slot target migrasi=0
  key="$GOOGLE_KEY_ARG"
  [[ -n "$key" ]] || key="${GOOGLE_API_KEY:-${GEMINI_API_KEY:-}}"
  [[ -n "$key" ]] || key="$(env_get .env.local GOOGLE_API_KEY)"
  if [[ -z "$key" ]]; then
    warn "GOOGLE_API_KEY kosong — provider Gemini tidak disiapkan. Isi: --google-key=... atau GOOGLE_API_KEY di environment."
    return 0
  fi
  if [[ -n "$GOOGLE_KEY_ARG" ]]; then
    # Flag eksplisit menang, termasuk menimpa nilai lama.
    set_env_value .env.local GOOGLE_API_KEY "$GOOGLE_KEY_ARG"
  else
    # Nilai aktif yang sudah ada tidak ditimpa; placeholder komentar diisi.
    pastikan_var_env .env.local GOOGLE_API_KEY "$key"
  fi
  models="$(env_get .env.local GOOGLE_MODELS)"
  if [[ -z "$models" ]]; then
    models="$GOOGLE_MODELS_DEFAULT"
    set_env_value .env.local GOOGLE_MODELS "$models"
  fi
  info "Gemini aktif: GOOGLE_API_KEY terisi, GOOGLE_MODELS=${models}"

  # DEFAULT_MODEL legacy yang menunjuk transport CLI nonaktif diabaikan begitu
  # openmaic.yml ada; komentari supaya tidak menyesatkan.
  dm="$(env_get .env.local DEFAULT_MODEL)"
  case "$dm" in
    opencode:*|opencode-go:*|codex:*|antigravity:*)
      komentari_env_model DEFAULT_MODEL "transport CLI nonaktif; model di openmaic.yml -> slots.llm"
      ;;
  esac

  if [[ "$WITH_OPENMAIC_YML" -ne 1 ]]; then
    info "openmaic.yml dilewati (--no-openmaic-yml); daftarkan provider google manual di Settings."
    return 0
  fi
  if [[ ! -f openmaic.yml ]]; then
    {
      echo "# ============================================================================="
      echo "# openmaic.yml — konfigurasi model/provider deployment (dibuat oleh install.sh)."
      echo "# Secret tetap di .env.local dan dirujuk \${VAR}; file ini hanya provider/slot."
      echo "# Dibaca sekali saat start — setelah mengubah:"
      echo "#   pm2 startOrReload ecosystem.bun.config.cjs --update-env"
      echo "# ============================================================================="
      echo "providers:"
      echo ""
      echo "slots:"
    } >openmaic.yml
    tambah_provider_google_yml openmaic.yml "$models"
    info "openmaic.yml dibuat untuk provider google."
  elif ! grep -q "dibuat oleh install.sh" openmaic.yml; then
    info "openmaic.yml ada tetapi bukan milik installer — provider/slot tidak disentuh."
    return 0
  elif grep -qE "^  google:" openmaic.yml; then
    if grep -qE "^[[:space:]]*# >>> models:google([[:space:]]|$)" openmaic.yml; then
      ganti_blok_model openmaic.yml google "$models"
    fi
  else
    tambah_provider_google_yml openmaic.yml "$models"
    info "openmaic.yml: provider google ditambahkan."
  fi

  # Pindahkan slot yang kosong atau masih menunjuk transport CLI nonaktif.
  for slot in llm agent classroom; do
    if [[ "$slot" == "classroom" ]]; then target="$GOOGLE_MODEL_CLASSROOM"; else target="$GOOGLE_MODEL_UTAMA"; fi
    saat="$(baca_slot_model_yml openmaic.yml "$slot")"
    case "$saat" in
      google:*) continue ;;
      ''|opencode:*|opencode-go:*|codex:*|antigravity:*)
        if [[ "$slot" == "llm" || "$slot" == "agent" ]]; then
          tulis_slot_model_yml openmaic.yml "$slot" "google:${target}" "google:${GOOGLE_MODEL_FALLBACK}"
        else
          tulis_slot_model_yml openmaic.yml "$slot" "google:${target}"
        fi
        info "slots.${slot}: ${saat:-<kosong>} -> google:${target}"
        migrasi=1
        ;;
    esac
  done
  if [[ "$migrasi" -eq 1 ]]; then
    info "Gemini menjadi model default (utama ${GOOGLE_MODEL_UTAMA}, fallback ${GOOGLE_MODEL_FALLBACK})."
  fi
}

siapkan_openmaic_yml
konfigurasi_gpu_openmaic_yml
# Preset notebook (--colab/--kaggle) tidak memasang LLM lokal; provider/slot
# ollama yang tertinggal dari run lama dibiarkan (file milik user) tetapi diberi
# peringatan agar tidak menunjuk endpoint mati.
if [[ ( "$WITH_COLAB" -eq 1 || "$WITH_KAGGLE" -eq 1 ) && "$WITH_GPU_LLM" -ne 1 && -f openmaic.yml ]] \
  && grep -qE '^[[:space:]]*(ollama:|preset:[[:space:]]*ollama|model:[[:space:]]*ollama:)' openmaic.yml; then
  warn "openmaic.yml masih memuat provider/slot ollama; preset --colab/--kaggle tidak memasang LLM lokal, jadi endpoint itu tidak hidup. Hapus/nonaktifkan manual bila tidak dipakai."
fi
if [[ ( "$WITH_COLAB" -eq 1 || "$WITH_KAGGLE" -eq 1 ) && -z "$GPU_AKTIF" && -f openmaic.yml ]] \
  && grep -qE '^[[:space:]]*baseUrl:[[:space:]]*https?://(localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1\]|host\.docker\.internal)' openmaic.yml; then
  warn "openmaic.yml memuat provider lokal; preset --colab/--kaggle tidak mengubah file milik user. Nonaktifkan manual bila tidak dipakai."
fi
if [[ "$WITH_COLAB" -eq 1 ]]; then
  _model_lokal="$(env_get .env.local DEFAULT_MODEL)"
  case "$_model_lokal" in
    ollama:*|lemonade:*|local:*)
      komentari_env_model DEFAULT_MODEL "model lokal tidak dipakai preset --colab"
      warn "DEFAULT_MODEL '${_model_lokal}' adalah model lokal; dikomentari. Pilih model cloud di Settings/openmaic.yml."
      ;;
  esac
  unset _model_lokal
fi

# ======================================= 4c. Katalog model dari CLI lokal
# Setiap run installer menyegarkan daftar model agar model baru dari OpenCode
# dan Codex langsung muncul di pemilih Pro Workbench:
#   OPENCODE_MODELS / OPENCODE_GO_MODELS  <- `opencode models`
#   CODEX_MODELS                          <- `codex app-server` (model/list)
# Kegagalan (offline, belum login, binary absen) tidak menghapus daftar lama.
# Selain itu pemilih model di Kelas Kecerdasan Artifisial memfilter ulang terhadap hasil live
# `opencode models` / `model/list` / `agy models` saat menampilkan daftar,
# sehingga model yang akun tidak bisa pakai tidak pernah muncul, walaupun
# masih tercantum di .env.local.
# Blok `models:` di openmaic.yml yang dibuat installer ikut diperbarui; file
# milik user tidak disentuh. Matikan dengan --no-model-refresh.
OPENCODE_DEAD_IDS=(exo-free ling-3.0-flash-fin-free fledge-alpha-free)

cari_opencode_bin() {
  local bin cand
  bin="$(env_get .env.local OPENCODE_BIN)"
  if [[ -n "$bin" && -x "$bin" ]]; then printf '%s' "$bin"; return 0; fi
  if command -v opencode >/dev/null 2>&1; then command -v opencode; return 0; fi
  for cand in "${OWNER_HOME}/.opencode/bin/opencode" "${OWNER_HOME}/bin/opencode" /usr/local/bin/opencode; do
    if [[ -x "$cand" ]]; then printf '%s' "$cand"; return 0; fi
  done
  return 1
}

# Bare id unik satu provider dari output `opencode models`.
# $1=output mentah, $2=provider (opencode|opencode-go).
parse_opencode_models() {
  printf '%s\n' "$1" | awk -v p="$2" '
    {
      line=$0
      sub(/\r$/, "", line)
      gsub(/^[ \t]+|[ \t]+$/, "", line)
      if (line ~ ("^" p "[/:]")) {
        sub(("^" p "[/:]"), "", line)
        split(line, a, /[ \t]/)
        id=a[1]
        if (id != "" && !seen[id]++) out = out (out == "" ? "" : ",") id
      }
    }
    END { printf "%s", out }'
}

# Buang id yang sudah mati meski masih muncul di `opencode models`.
buang_model_mati() {
  local csv="${1:-}" id out="" mati
  local -a ids
  [[ -n "$csv" ]] || { printf ''; return 0; }
  IFS=',' read -r -a ids <<< "$csv"
  for id in "${ids[@]}"; do
    id="${id//[[:space:]]/}"
    [[ -n "$id" ]] || continue
    for mati in "${OPENCODE_DEAD_IDS[@]}"; do
      if [[ "$id" == "$mati" ]]; then continue 2; fi
    done
    out+="${out:+,}$id"
  done
  printf '%s' "$out"
}

# Probe Codex: `codex app-server` + JSON-RPC model/list. Dijalankan lewat Bun
# (installer ini tidak memasang Node); binary Codex tetap dari node_modules.
tulis_probe_codex() {
  cat > "$1" <<'PROBE'
import { spawn } from 'node:child_process';
const [runner, js] = process.argv.slice(2);
const child = spawn(runner, [js, 'app-server'], { stdio: ['pipe', 'pipe', 'pipe'] });
let buf = '';
let done = false;
const finish = (code) => {
  if (done) return;
  done = true;
  try { child.kill(); } catch {}
  process.exit(code);
};
child.stdout.on('data', (chunk) => {
  buf += chunk.toString();
  let idx;
  while ((idx = buf.indexOf('\n')) >= 0) {
    const line = buf.slice(0, idx).trim();
    buf = buf.slice(idx + 1);
    if (!line) continue;
    try {
      const msg = JSON.parse(line);
      if (msg.id === 2 && msg.result && Array.isArray(msg.result.data)) {
        const ids = msg.result.data
          .filter((m) => !m.hidden)
          .map((m) => String(m.id ?? m.model ?? ''))
          .filter(Boolean);
        console.log([...new Set(ids)].join(','));
        finish(0);
      }
    } catch {}
  }
});
child.stderr.on('data', () => {});
child.on('error', () => finish(1));
child.on('close', () => finish(1));
const send = (o) => child.stdin.write(JSON.stringify(o) + '\n');
send({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { clientInfo: { name: 'openmaic', version: '1.0' }, capabilities: {} } });
setTimeout(() => send({ jsonrpc: '2.0', method: 'initialized', params: {} }), 300);
setTimeout(() => send({ jsonrpc: '2.0', id: 2, method: 'model/list', params: {} }), 600);
setTimeout(() => finish(2), 12000);
PROBE
}

# $1=dir kerja. Menulis opencode.list/opencode-go.list + penanda .ok.
kumpulkan_model_opencode() {
  local dir="$1" bin raw ids go
  bin="$(cari_opencode_bin)" || return 1
  raw="$(as_owner env HOME="$OWNER_HOME" \
    PATH="${OWNER_HOME}/.opencode/bin:/usr/local/bin:/usr/bin:/bin" \
    timeout "${MODEL_DISCOVERY_TIMEOUT:-45}" "$bin" models 2>/dev/null)" || raw=""
  if [[ -z "$raw" ]]; then
    raw="$(env HOME="$OWNER_HOME" PATH="${OWNER_HOME}/.opencode/bin:/usr/local/bin:/usr/bin:/bin" \
      timeout "${MODEL_DISCOVERY_TIMEOUT:-45}" "$bin" models 2>/dev/null)" || true
  fi
  [[ -n "$raw" ]] || return 1
  ids="$(parse_opencode_models "$raw" opencode)"
  ids="$(buang_model_mati "$ids")"
  [[ -n "$ids" ]] || return 1
  go="$(parse_opencode_models "$raw" opencode-go)"
  printf '%s' "$ids" > "${dir}/opencode.list"
  printf '%s' "$go" > "${dir}/opencode-go.list"
  : > "${dir}/opencode.ok"
}

# $1=dir kerja. Menulis codex.list + penanda .ok.
kumpulkan_model_codex() {
  local dir="$1" js="${ROOT_DIR}/node_modules/@openai/codex/bin/codex.js" ids
  [[ -f "$js" ]] || return 1
  ids="$(as_owner env HOME="$OWNER_HOME" "$BUN_BIN" "${dir}/codex-probe.mjs" "$BUN_BIN" "$js" 2>/dev/null)" || return 1
  ids="$(printf '%s' "$ids" | tr -d '\r\n' | sed -E 's/^[[:space:]]+|[[:space:]]+$//g')"
  [[ -n "$ids" ]] || return 1
  printf '%s' "$ids" > "${dir}/codex.list"
  : > "${dir}/codex.ok"
}

# $1=dir kerja. Menulis antigravity.list + penanda .ok (login-aware; gagal bila
# agy tidak ada atau belum login).
kumpulkan_model_antigravity() {
  local dir="$1" raw ids
  command -v agy >/dev/null 2>&1 || return 1
  raw="$(env HOME="$OWNER_HOME" PATH="${OWNER_HOME}/.local/bin:/usr/local/bin:/usr/bin:/bin" \
    timeout "${MODEL_DISCOVERY_TIMEOUT:-30}" agy models 2>/dev/null)" || return 1
  [[ -n "$raw" ]] || return 1
  ids="$(printf '%s\n' "$raw" | awk '
    { id=$1 }
    id ~ /^[a-zA-Z0-9][a-zA-Z0-9._-]*$/ { print id }
  ' | sort -u | tr '\n' ',' | sed -E 's/,$//')"
  case "$ids" in *"ign in"*) return 1;; esac
  [[ -n "$ids" ]] || return 1
  printf '%s' "$ids" > "${dir}/antigravity.list"
  : > "${dir}/antigravity.ok"
}

# Tulis daftar model ke .env.local hanya bila berubah.
sinkron_env_model() {
  local key="$1" value="$2" cur
  cur="$(env_get .env.local "$key")"
  if [[ "$cur" == "$value" ]]; then return 0; fi
  set_env_value .env.local "$key" "$value"
  info "  ${key} diperbarui (${value:-<kosong>})."
}

model_ada() {
  local csv="${1:-}" id="$2"
  [[ ",${csv}," == *",${id},"* ]]
}

# Default yang stabil bila model lama hilang dari katalog.
pilih_default_opencode() {
  local csv="${1:-}" id
  for id in big-pickle deepseek-v4.1-flash-free glm-5.3-flash-free; do
    if model_ada "$csv" "$id"; then printf '%s' "$id"; return 0; fi
  done
  printf '%s' "${csv%%,*}"
}

# Blok provider YAML dengan marker model (dipakai saat membuat/menambah blok).
blok_provider_yml() {
  local provider="$1" preset="$2" csv="${3:-}" id
  local -a ids
  printf '  %s:\n    preset: %s\n    models:\n' "$provider" "$preset"
  printf '      # >>> models:%s (dikelola install.sh)\n' "$provider"
  if [[ -n "$csv" ]]; then
    IFS=',' read -r -a ids <<< "$csv"
    for id in "${ids[@]}"; do
      id="${id//[[:space:]]/}"
      if [[ -n "$id" ]]; then printf '      - %s\n' "$id"; fi
    done
  fi
  printf '      # <<< models:%s\n\n' "$provider"
}

# Tambah blok provider baru sebelum `slots:` bila belum ada.
tambah_provider_yml() {
  local file="$1" provider="$2" preset="$3" csv="${4:-}" tmp block
  [[ -n "$csv" ]] || return 0
  if grep -qE "^  ${provider}:" "$file"; then return 0; fi
  tmp="$(mktemp)"
  block="$(mktemp)"
  blok_provider_yml "$provider" "$preset" "$csv" > "$block"
  awk -v block="$block" '
    BEGIN { while ((getline l < block) > 0) b = b l "\n" }
    !done && /^slots:[[:space:]]*$/ { printf "%s", b; done=1 }
    { print }
    END { if (!done) printf "\n%s", b }
  ' "$file" > "$tmp"
  mv "$tmp" "$file"
  rm -f "$block"
}

# Pastikan provider punya marker `# >>> models:<provider>` / `# <<<`.
# File lama (dibuat versi installer sebelumnya) dimigrasikan di tempat tanpa
# menyentuh komentar/slot lain. Return 1 bila blok provider tidak ada.
pastikan_marker_yml() {
  local file="$1" provider="$2" tmp
  if grep -qE "^[[:space:]]*# >>> models:${provider}([[:space:]]|$)" "$file"; then return 0; fi
  grep -qE "^  ${provider}:" "$file" || return 1
  tmp="$(mktemp)"
  awk -v prov="$provider" '
    function tutup() { if (inlist) { print "      # <<< models:" prov; inlist=0 } }
    function model_kurang() {
      if (inprov && !punya_models) {
        print "    models:"
        print "      # >>> models:" prov " (dikelola install.sh)"
        print "      # <<< models:" prov
        punya_models=1
      }
    }
    $0 ~ ("^  " prov ":[[:space:]]*$") { tutup(); model_kurang(); inprov=1; punya_models=0; print; next }
    inprov && $0 ~ /^  [A-Za-z0-9_-]+:[[:space:]]*$/ { tutup(); model_kurang(); inprov=0 }
    inprov && $0 ~ /^    models:[[:space:]]*$/ {
      punya_models=1
      print
      print "      # >>> models:" prov " (dikelola install.sh)"
      inlist=1
      next
    }
    inlist {
      if ($0 ~ /^      - /) { print; next }
      tutup()
    }
    { print }
    END { tutup(); if (inprov) model_kurang() }
  ' "$file" > "$tmp"
  mv "$tmp" "$file"
}

# Ganti isi blok marker dengan daftar baru (marker harus sudah ada).
ganti_blok_model() {
  local file="$1" provider="$2" csv="${3:-}" tmp items id
  local -a ids
  tmp="$(mktemp)"
  items="$(mktemp)"
  if [[ -n "$csv" ]]; then
    IFS=',' read -r -a ids <<< "$csv"
    for id in "${ids[@]}"; do
      id="${id//[[:space:]]/}"
      if [[ -n "$id" ]]; then printf '      - %s\n' "$id" >> "$items"; fi
    done
  fi
  awk -v prov="$provider" -v items="$items" '
    BEGIN { while ((getline l < items) > 0) b = b l "\n" }
    $0 ~ ("^[[:space:]]*# >>> models:" prov "([[:space:]]|$)") {
      print; printf "%s", b; skip=1; next
    }
    skip && $0 ~ ("^[[:space:]]*# <<< models:" prov "([[:space:]]|$)") {
      skip=0; print; next
    }
    skip { next }
    { print }
  ' "$file" > "$tmp"
  mv "$tmp" "$file"
  rm -f "$items"
}

baca_slot_llm() {
  awk '
    /^  llm:[[:space:]]*/ {
      line=$0
      sub(/^  llm:[[:space:]]*/, "", line)
      sub(/[[:space:]]*#.*/, "", line)
      gsub(/^[[:space:]]+|[[:space:]]+$/, "", line)
      print line
      exit
    }
  ' "$1"
}

baca_slot_agent_model() {
  awk '
    /^  agent:[[:space:]]*$/ { inagent=1; next }
    inagent && /^  [A-Za-z0-9_-]+:/ { exit }
    inagent && /^    model:[[:space:]]*/ {
      line=$0
      sub(/^    model:[[:space:]]*/, "", line)
      sub(/[[:space:]]*#.*/, "", line)
      gsub(/^[[:space:]]+|[[:space:]]+$/, "", line)
      print line
      exit
    }
  ' "$1"
}

ganti_slot_llm() {
  local file="$1" model="$2" tmp
  tmp="$(mktemp)"
  awk -v m="$model" '
    !done && /^  llm:[[:space:]]*/ { print "  llm: " m; done=1; next }
    { print }
    END { if (!done) print "  llm: " m }
  ' "$file" > "$tmp"
  mv "$tmp" "$file"
}

# Set model agent + api transport-nya, membuat baris yang belum ada.
set_slot_agent() {
  local file="$1" model="$2" api="${3:-}" tmp
  tmp="$(mktemp)"
  awk -v m="$model" -v api="$api" '
    function ensure_model() { if (!gotmodel) { print "    model: " m; gotmodel=1 } }
    function ensure_api() { if (api != "" && !gotapi) { print "    api: " api; gotapi=1 } }
    /^  agent:[[:space:]]*$/ { inagent=1; print; next }
    inagent && /^  [A-Za-z0-9_-]+:/ { ensure_model(); ensure_api(); inagent=0 }
    inagent && /^    model:[[:space:]]*/ { print "    model: " m; gotmodel=1; next }
    inagent && api != "" && /^    api:[[:space:]]*/ { print "    api: " api; gotapi=1; next }
    { print }
    END { if (inagent) { ensure_model(); ensure_api() } }
  ' "$file" > "$tmp"
  mv "$tmp" "$file"
}

# Buat openmaic.yml installer-owned dari hasil discovery (belum ada file).
buat_openmaic_yml() {
  local op_list="$1" go_list="$2" cx_list="$3" ag_list="${4:-}" default_model google_list=""
  if [[ "$WITH_GOOGLE" -eq 1 ]]; then
    google_list="$(env_get .env.local GOOGLE_MODELS)"
    default_model="google:${GOOGLE_MODEL_UTAMA}"
  else
    default_model="opencode:$(pilih_default_opencode "$op_list")"
  fi
  {
    cat <<'EOF'
# =============================================================================
# openmaic.yml — konfigurasi model/provider deployment (dibuat oleh install.sh)
#
# Pembagian tugas:
#   .env.local   : secret (API key, DATABASE_URL, ACCESS_CODE), path runtime
#                  (OPENCODE_BIN) dan feature flag.
#   openmaic.yml : provider, allowlist model, dan slot (llm, agent, tts, ...).
#                  Secret dirujuk ${VAR}; nilainya tetap di .env.local.
#
# Blok `models:` bertanda `# >>> models:<provider>` dikelola install.sh dan
# disegarkan setiap run (termasuk model terbaru dari OpenCode/Codex). Edit di
# luar blok itu untuk kustomisasi; file ini dibaca SEKALI saat server start:
#   pm2 startOrReload ecosystem.bun.config.cjs --update-env
# =============================================================================
providers:
EOF
    if [[ -n "$google_list" ]]; then
      printf '  # Gemini native (Google AI Studio). Urutan allowlist = kualitas:\n'
      printf '  # 3.8 > 3.6 > 3.5-flash-lite > 3.1-flash-lite. Free tier: 3.8/3.6 =\n'
      printf '  # 20 request/hari, *-flash-lite = 500/hari.\n'
      printf '  google:\n    preset: google\n    apiKey: ${GOOGLE_API_KEY}\n    models:\n'
      printf '      # >>> models:google (dikelola install.sh)\n'
      local _gid
      local -a _gids
      IFS=',' read -r -a _gids <<< "$google_list"
      for _gid in "${_gids[@]}"; do
        _gid="${_gid//[[:space:]]/}"
        [[ -n "$_gid" ]] && printf '      - %s\n' "$_gid"
      done
      printf '      # <<< models:google\n\n'
    fi
    if [[ "$WITH_OPENCODE" -eq 1 && -n "$op_list" ]]; then
      blok_provider_yml opencode opencode "$op_list"
      if [[ -n "$go_list" ]]; then
        printf '  # OpenCode Go (butuh `opencode auth login`).\n'
        blok_provider_yml opencode-go opencode-go "$go_list"
      fi
    fi
    if [[ "$WITH_CODEX" -eq 1 && -n "$cx_list" ]]; then
      printf '  # Codex SDK (auth lewat `codex login` / CODEX_API_KEY).\n'
      blok_provider_yml codex codex "$cx_list"
    fi
    if [[ "$WITH_ANTIGRAVITY" -eq 1 && -n "$ag_list" ]]; then
      printf '  # Google Antigravity CLI (agy; login Google lewat `agy`).\n'
      blok_provider_yml antigravity antigravity "$ag_list"
    fi
    cat <<EOF

slots:
  # Default chat: chat classic + seluruh slot course/classroom yang mengikutinya.
EOF
    if [[ "$WITH_GOOGLE" -eq 1 ]]; then
      printf '  llm:\n    model: %s\n    fallback: google:%s\n' "$default_model" "$GOOGLE_MODEL_FALLBACK"
    else
      printf '  llm: %s\n' "$default_model"
    fi
    cat <<EOF

  # Pro Workbench / agent runtime (butuh tool calling).
  agent:
    model: ${default_model}
EOF
    if [[ "$WITH_GOOGLE" -eq 1 ]]; then
      printf '    fallback: google:%s\n' "$GOOGLE_MODEL_FALLBACK"
    else
      printf '    api: opencode-cli\n'
    fi
    if [[ "$WITH_GOOGLE" -eq 1 ]]; then
      printf '\n  # Classroom: banyak turn; pakai model kuota besar.\n'
      printf '  classroom: google:%s\n' "$GOOGLE_MODEL_CLASSROOM"
    fi
  } > openmaic.yml
  info "openmaic.yml dibuat dari katalog: slot llm+agent = ${default_model}."
  komentari_env_model DEFAULT_MODEL "dipindah ke openmaic.yml -> slots.llm"
  komentari_env_model MODEL_ROUTES "tidak dibaca server; pakai slots di openmaic.yml"
  komentari_env_model MODEL_FALLBACK "dipindah ke openmaic.yml -> slots.llm.fallback"
}

# Inti: discovery paralel + tulis .env.local + segarkan openmaic.yml.
sinkron_model() {
  local dir op_ok=0 cx_ok=0 ag_ok=0 pid_op pid_cx pid_ag
  local op_list="" go_list="" cx_list="" ag_list="" llm_cur agent_cur default_id dm

  if [[ "$WITH_MODEL_REFRESH" -ne 1 ]]; then
    info "Sinkron katalog model dilewati (--no-model-refresh)."
    return 0
  fi
  if [[ "$WITH_OPENCODE" -ne 1 && "$WITH_CODEX" -ne 1 && "$WITH_ANTIGRAVITY" -ne 1 ]]; then
    info "Katalog model CLI tidak disegarkan: transport opencode/codex/antigravity nonaktif."
    return 0
  fi

  LANGKAH="sinkron katalog model"
  # Antigravity: model ditemukan dari `agy models` (login-aware), sama seperti
  # discovery OpenCode/Codex; tanpa agy/login daftar lama dipertahankan.
  ag_list="$(env_get .env.local ANTIGRAVITY_MODELS)"
  dir="$(mktemp -d)"
  chmod 0755 "$dir"
  if [[ "$WITH_CODEX" -eq 1 ]]; then
    tulis_probe_codex "${dir}/codex-probe.mjs"
    chmod 0644 "${dir}/codex-probe.mjs"
  fi

  # Paralel: `opencode models` bisa puluhan detik; Codex hanya ~1 detik.
  if [[ "$WITH_OPENCODE" -eq 1 ]]; then
    ( kumpulkan_model_opencode "$dir" ) &
    pid_op=$!
  fi
  if [[ "$WITH_CODEX" -eq 1 ]]; then
    ( kumpulkan_model_codex "$dir" ) &
    pid_cx=$!
  fi
  if [[ "$WITH_ANTIGRAVITY" -eq 1 ]]; then
    ( kumpulkan_model_antigravity "$dir" ) &
    pid_ag=$!
  fi
  if [[ -n "${pid_op:-}" ]]; then wait "$pid_op" 2>/dev/null || true; fi
  if [[ -n "${pid_cx:-}" ]]; then wait "$pid_cx" 2>/dev/null || true; fi
  if [[ -n "${pid_ag:-}" ]]; then wait "$pid_ag" 2>/dev/null || true; fi

  if [[ -f "${dir}/opencode.ok" ]]; then op_ok=1; fi
  if [[ -f "${dir}/codex.ok" ]]; then cx_ok=1; fi
  if [[ -f "${dir}/antigravity.ok" ]]; then ag_ok=1; fi
  if [[ "$op_ok" -eq 1 ]]; then op_list="$(cat "${dir}/opencode.list")"; fi
  if [[ "$op_ok" -eq 1 ]]; then go_list="$(cat "${dir}/opencode-go.list")"; fi
  if [[ "$cx_ok" -eq 1 ]]; then cx_list="$(cat "${dir}/codex.list")"; fi
  if [[ "$ag_ok" -eq 1 ]]; then ag_list="$(cat "${dir}/antigravity.list")"; fi

  if [[ "$WITH_OPENCODE" -eq 1 ]]; then
    if [[ "$op_ok" -eq 1 ]]; then
      sinkron_env_model OPENCODE_MODELS "$op_list"
      sinkron_env_model OPENCODE_GO_MODELS "$go_list"
      info "Katalog opencode: ${op_list//,/, }"
    else
      info "Katalog opencode tidak tersedia — OPENCODE_MODELS dipertahankan."
    fi
  fi
  if [[ "$WITH_CODEX" -eq 1 ]]; then
    if [[ "$cx_ok" -eq 1 ]]; then
      sinkron_env_model CODEX_MODELS "$cx_list"
      info "Katalog codex: ${cx_list//,/, }"
    else
      info "Katalog codex tidak tersedia — CODEX_MODELS dipertahankan."
    fi
  fi
  if [[ "$WITH_ANTIGRAVITY" -eq 1 ]]; then
    if [[ "$ag_ok" -eq 1 ]]; then
      sinkron_env_model ANTIGRAVITY_MODELS "$ag_list"
      info "Katalog antigravity: ${ag_list//,/, }"
    else
      info "Katalog antigravity tidak tersedia — ANTIGRAVITY_MODELS dipertahankan."
    fi
  fi

  if [[ "$WITH_OPENMAIC_YML" -ne 1 ]]; then
    rm -rf "$dir"
    return 0
  fi

  if [[ ! -f openmaic.yml ]]; then
    dm="$(env_get .env.local DEFAULT_MODEL)"
    if [[ -n "$dm" && "$dm" != opencode:* && "$dm" != opencode-go:* && "$dm" != codex:* && "$dm" != antigravity:* ]]; then
      info "openmaic.yml belum ada; DEFAULT_MODEL=${dm} bukan transport CLI — tidak dibuat otomatis."
    elif [[ "$op_ok" -eq 1 && -n "$op_list" ]] || [[ "$WITH_GOOGLE" -eq 1 && -n "$(env_get .env.local GOOGLE_MODELS)" ]]; then
      buat_openmaic_yml "$op_list" "$go_list" "$cx_list" "$ag_list"
    else
      info "openmaic.yml belum ada dan tidak ada katalog provider — tidak dibuat."
    fi
    rm -rf "$dir"
    return 0
  fi

  if ! grep -q "dibuat oleh install.sh" openmaic.yml; then
    info "openmaic.yml ada tetapi bukan milik installer — tidak diubah."
    rm -rf "$dir"
    return 0
  fi

  # Segarkan blok model tiap provider yang diaktifkan dan berhasil didiscovery.
  if [[ "$WITH_OPENCODE" -eq 1 && "$op_ok" -eq 1 ]]; then
    pastikan_marker_yml openmaic.yml opencode || tambah_provider_yml openmaic.yml opencode opencode "$op_list"
    ganti_blok_model openmaic.yml opencode "$op_list"
    if [[ -n "$go_list" ]]; then
      pastikan_marker_yml openmaic.yml opencode-go || tambah_provider_yml openmaic.yml opencode-go opencode-go "$go_list"
      ganti_blok_model openmaic.yml opencode-go "$go_list"
    fi
  fi
  if [[ "$WITH_CODEX" -eq 1 && "$cx_ok" -eq 1 ]]; then
    pastikan_marker_yml openmaic.yml codex || tambah_provider_yml openmaic.yml codex codex "$cx_list"
    ganti_blok_model openmaic.yml codex "$cx_list"
  fi
  if [[ "$WITH_ANTIGRAVITY" -eq 1 && "$ag_ok" -eq 1 ]]; then
    pastikan_marker_yml openmaic.yml antigravity || tambah_provider_yml openmaic.yml antigravity antigravity "$ag_list"
    ganti_blok_model openmaic.yml antigravity "$ag_list"
  fi

  # Bila model default lama hilang dari katalog, pindahkan slot ke model yang
  # masih ada. Pilihan user yang masih valid tidak pernah ditimpa.
  if [[ "$op_ok" -eq 1 ]]; then
    default_id="$(pilih_default_opencode "$op_list")"
    llm_cur="$(baca_slot_llm openmaic.yml)"
    if [[ "$llm_cur" == opencode:* ]] && ! model_ada "$op_list" "${llm_cur#opencode:}"; then
      ganti_slot_llm openmaic.yml "opencode:${default_id}"
      info "slots.llm: ${llm_cur} hilang dari katalog -> opencode:${default_id}."
    fi
    agent_cur="$(baca_slot_agent_model openmaic.yml)"
    if [[ "$agent_cur" == opencode:* ]] && ! model_ada "$op_list" "${agent_cur#opencode:}"; then
      set_slot_agent openmaic.yml "opencode:${default_id}" opencode-cli
      info "slots.agent: ${agent_cur} hilang dari katalog -> opencode:${default_id}."
    fi
  fi

  info "Katalog model disinkronkan ke .env.local dan openmaic.yml."
  rm -rf "$dir"
}

# Gemini disiapkan setelah helper YAML di atas terdefinisi (ganti_blok_model,
# baca_slot_model_yml) dan sebelum server/PM2 membaca .env.local + openmaic.yml.
siapkan_provider_google

# ================================= 6a. Google Antigravity CLI (agy)
# Transport `antigravity` berjalan native lewat CLI `agy` (turn diproses
# `agy`, tool-loop tetap milik harness). Model ditemukan dari `agy models`
# (login-aware); login Google dilakukan interaktif (`agy`) atau lewat UI Pro
# Workbench. Tidak ada dependensi Python.
ANTIGRAVITY_MODELS_DEFAULT="gemini-3.8-flash,claude-sonnet-4-6,claude-opus-4-6"
if [[ "$WITH_ANTIGRAVITY" -eq 1 ]]; then
  if command -v agy >/dev/null 2>&1; then
    info "Antigravity CLI (agy) sudah terpasang."
  else
    info "Memasang Google Antigravity CLI (agy)..."
    if curl -fsSL https://antigravity.google/cli/install.sh | bash >/tmp/opencode/agy-install.log 2>&1; then
      info "Antigravity CLI (agy) terpasang di ~/.local/bin (jalankan 'agy' untuk login Google)."
    else
      warn "Gagal memasang Antigravity CLI (agy); lihat /tmp/opencode/agy-install.log."
    fi
  fi
  # Pastikan ~/.local/bin masuk PATH untuk proses server (PM2).
  case ":$PATH:" in
    *":$HOME/.local/bin:"*) ;;
    *) export PATH="$HOME/.local/bin:$PATH" ;;
  esac
  # Isi ANTIGRAVITY_MODELS bila kosong; sinkron_model menyegarkannya dari
  # `agy models`.
  if ! grep -qE "^[[:space:]]*ANTIGRAVITY_MODELS=.+" .env.local 2>/dev/null; then
    pastikan_var_env .env.local ANTIGRAVITY_MODELS "$ANTIGRAVITY_MODELS_DEFAULT"
  fi
else
  # Transport antigravity nonaktif: agy tidak dipasang dan katalognya tidak
  # disegarkan. Nilai ANTIGRAVITY_MODELS yang sudah ada dibiarkan (tidak
  # mengubah konfigurasi user); aktifkan dengan --with-antigravity.
  info "Google Antigravity CLI dilewati (transport antigravity OFF)."
fi
preset_mark "antigravity selesai"

# ======================================= 6b. Sinkron katalog model (OpenCode/Codex)
# Dijalankan setelah dependensi agar binary Codex sudah tersedia. Menulis
# .env.local + openmaic.yml sebelum PM2 menyalin konfigurasi.
# Discovery (`opencode models`) bisa sampai puluhan detik, sementara build
# produksi tidak membaca kedua file itu: saat build berjalan, discovery
# dijalankan paralel dan log-nya diputar setelah build selesai.
sinkron_model_di_latar() {
  if [[ "$WITH_OPENCODE" -ne 1 && "$WITH_CODEX" -ne 1 && "$WITH_ANTIGRAVITY" -ne 1 ]]; then
    info "Katalog model CLI tidak disegarkan: transport opencode/codex/antigravity nonaktif."
    SYNC_MODEL_DONE=1
    return 0
  fi
  MODEL_SYNC_LOG="$(mktemp)"
  MODEL_SYNC_RC_FILE="${MODEL_SYNC_LOG}.rc"
  rm -f "$MODEL_SYNC_RC_FILE"
  (
    sinkron_model || _sync_rc=$?
    printf '%s\n' "${_sync_rc:-0}" > "$MODEL_SYNC_RC_FILE"
  ) >"$MODEL_SYNC_LOG" 2>&1 &
  MODEL_SYNC_PID=$!
  info "Sinkron katalog model berjalan paralel dengan build."
}

pastikan_sinkron_model() {
  if [[ "$SYNC_MODEL_DONE" -eq 1 ]]; then return 0; fi
  if [[ -n "$MODEL_SYNC_PID" ]]; then
    wait "$MODEL_SYNC_PID" 2>/dev/null || true
    MODEL_SYNC_PID=""
    if [[ -n "$MODEL_SYNC_LOG" && -f "$MODEL_SYNC_LOG" ]]; then cat "$MODEL_SYNC_LOG"; fi
    if [[ -f "$MODEL_SYNC_RC_FILE" ]] \
      && [[ "$(cat "$MODEL_SYNC_RC_FILE" 2>/dev/null || echo 1)" != "0" ]]; then
      warn "Sinkron katalog model gagal; nilai lama di .env.local/openmaic.yml dipertahankan."
    fi
    if [[ -n "$MODEL_SYNC_LOG" ]]; then rm -f "$MODEL_SYNC_LOG"; fi
    if [[ -n "$MODEL_SYNC_RC_FILE" ]]; then rm -f "$MODEL_SYNC_RC_FILE"; fi
    MODEL_SYNC_LOG=""
    MODEL_SYNC_RC_FILE=""
  else
    sinkron_model
  fi
  SYNC_MODEL_DONE=1
  preset_mark "sinkron katalog model selesai"
}

if [[ "$WITH_DEV" -ne 1 ]] && { [[ "$WITH_BUILD" -eq 1 ]] || [[ "$WITH_PM2" -eq 1 ]]; }; then
  # Dimulai di dalam jalankan_build() agar tetap sinkron bila build ternyata
  # dilewati (mis. rerun dengan .next/standalone sudah ada).
  SYNC_MODEL_PARALLEL=1
else
  pastikan_sinkron_model
fi

# ============================================================ 7. Playwright
if [[ "$WITH_PLAYWRIGHT" -eq 1 ]]; then
  LANGKAH="playwright: chromium"
  if [[ "$WITH_INSTALL" -ne 1 ]]; then
    warn "--with-playwright butuh dependensi terpasang; dilewati. Jalankan: bun install && bun x playwright install --with-deps chromium"
  else
    info "Menginstal dependensi OS Chromium (apt) ..."
    run_as_root env PATH="$BUN_INSTALL_PREFIX/bin:$PATH" "$BUN_BIN" x playwright install-deps chromium \
      || warn "install-deps Playwright gagal; coba manual: sudo bun x playwright install-deps chromium"
    info "Mengunduh browser Chromium untuk user ${OWNER_USER}..."
    as_owner env PATH="$BUN_INSTALL_PREFIX/bin:$PATH" "$BUN_BIN" x playwright install chromium \
      || warn "Instalasi browser Playwright gagal; jalankan manual sebagai ${OWNER_USER}: bun x playwright install chromium"
  fi
fi

# ============================================================ 8. Build
BUILD_DONE=0

# ------------------------------------------------- build: sidik jari sumber
# `bun run build` (Turbopack) memakan ~2 menit walau hanya env non-build yang
# berubah. Sidik jari = HEAD + perubahan tracked/untracked + NEXT_PUBLIC_* yang
# dipanggang build + stamp paket workspace + versi Bun + mode --fast. Rerun
# installer yang tidak mengubah input build cukup menyegarkan aset + PM2.
BUILD_STAMP_DIR="$ROOT_DIR/node_modules/.cache/kelaska"
BUILD_STAMP_FILE="$BUILD_STAMP_DIR/build.sha256"

build_fingerprint() {
  local head status pkg mode="normal"
  head="$(git -C "$ROOT_DIR" rev-parse HEAD 2>/dev/null || echo tanpa-git)"
  # node_modules/.next/public/docs-site diabaikan oleh .gitignore; jaring
  # pengaman di bawah menjaga file hasil installer tidak memicu build ulang.
  status="$(git -C "$ROOT_DIR" status --porcelain=v1 --untracked-files=normal 2>/dev/null \
    | grep -vE '^.. (node_modules/|\.next/|public/docs-site/)' || true)"
  pkg="$(cat "$ROOT_DIR/node_modules/.kelaska-build-packages.sha256" 2>/dev/null || echo -)"
  [[ "$FAST_BUILD" == "1" ]] && mode="fast"
  {
    printf 'kelaska-build-v1\n'
    printf 'head=%s\n' "$head"
    printf 'status=%s\n' "$status"
    printf 'packages=%s\n' "$pkg"
    printf 'bun=%s\n' "${BUN_TERPASANG:-?}"
    printf 'mode=%s\n' "$mode"
    if [[ -f "$ROOT_DIR/.env.local" ]]; then
      grep -E '^[[:space:]]*(NEXT_PUBLIC_[A-Za-z0-9_]+|NODE_ENV|INTERACTIVE_ASSET_BASE_URL)=' \
        "$ROOT_DIR/.env.local" | sed -E 's/[[:space:]]+$//' | sort || true
    fi
  } | sha256sum | awk '{print $1}'
}

build_stamp_valid() {
  [[ "$FORCE_BUILD" -eq 0 ]] || return 1
  [[ -f "$BUILD_STAMP_FILE" ]] || return 1
  [[ -f "$ROOT_DIR/.next/standalone/server.js" ]] || return 1
  [[ -d "$ROOT_DIR/.next/static" ]] || return 1
  [[ "$(cat "$BUILD_STAMP_FILE" 2>/dev/null)" == "$(build_fingerprint)" ]]
}

build_stamp_write() {
  mkdir -p "$BUILD_STAMP_DIR"
  build_fingerprint > "$BUILD_STAMP_FILE"
}

# PM2 menyajikan `.next/standalone`; `next build` menulis ulang `.next` di
# tempat. Hentikan proses dulu supaya pengunjung tidak mendapat 500 di tengah
# build (dan CPU tidak dipakai request saat kompilasi). Bagian PM2 menyalakannya
# lagi sesudah aset disinkronkan.
pm2_hentikan_untuk_build() {
  [[ "$WITH_PM2" -eq 1 ]] || return 0
  local pm2_bin
  pm2_bin="$(command -v pm2 2>/dev/null || true)"
  [[ -n "$pm2_bin" ]] || [[ -x /usr/local/bin/pm2 ]] || return 0
  pm2_bin="${pm2_bin:-/usr/local/bin/pm2}"
  if as_owner env PATH="/usr/local/bin:/usr/bin:/bin" "$pm2_bin" pid kelaska 2>/dev/null \
      | grep -qE '^[1-9][0-9]*$'; then
    info "Menghentikan kelaska via PM2 selama build (hindari 500 saat .next ditulis)..."
    as_owner env PATH="/usr/local/bin:/usr/bin:/bin" "$pm2_bin" stop kelaska >/dev/null 2>&1 || true
  fi
}

jalankan_build() {
  LANGKAH="bun: build produksi"
  # Heap adaptif untuk tsc/esbuild yang dijalankan bun saat build (pola
  # install-node.sh). Plafon 30 GB sesuai AGENTS.md: host 31 GB memakai
  # ~29 GB, Colab 12 GB memakai 10 GB; sisakan ~2 GB agar kernel tidak
  # kehabisan memori.
  if [[ -z "${NODE_OPTIONS:-}" ]]; then
    BUILD_HEAP=30720
    _ram_mb="$(awk '/^MemTotal:/ {printf "%d", $2/1024}' /proc/meminfo 2>/dev/null || true)"
    if [[ "$_ram_mb" =~ ^[0-9]+$ ]]; then
      _heap_ram=$((_ram_mb - 2048))
      if [[ "$_heap_ram" -lt 1024 ]]; then _heap_ram=1024; fi
      if [[ "$_heap_ram" -lt "$BUILD_HEAP" ]]; then BUILD_HEAP="$_heap_ram"; fi
    fi
    unset _ram_mb _heap_ram
    export NODE_OPTIONS="--max-old-space-size=${BUILD_HEAP}"
  fi
  if [[ "$SYNC_MODEL_PARALLEL" -eq 1 && "$SYNC_MODEL_DONE" -eq 0 && -z "$MODEL_SYNC_PID" ]]; then
    sinkron_model_di_latar
  fi

  if build_stamp_valid; then
    BUILD_DONE=1
    info "Build produksi dilewati: sumber + NEXT_PUBLIC tidak berubah sejak build terakhir."
    info "  Sidik jari: ${BUILD_STAMP_FILE} (paksa build ulang: --rebuild)"
    preset_mark "build produksi dilewati (sumber tidak berubah)"
    if [[ "$SYNC_MODEL_PARALLEL" -eq 1 ]]; then pastikan_sinkron_model; fi
    return 0
  fi

  pm2_hentikan_untuk_build

  info "Menjalankan build produksi Bun (bun --bun run build)..."
  as_owner env NEXT_TELEMETRY_DISABLED=1 "${BUILD_ENV[@]}" "$BUN_BIN" --bun run build
  BUILD_DONE=1

  build_stamp_write
  preset_mark "build produksi selesai"
  # PM2 menyalin openmaic.yml setelah build; pastikan discovery sudah selesai.
  if [[ "$SYNC_MODEL_PARALLEL" -eq 1 ]]; then pastikan_sinkron_model; fi
}

if [[ "$WITH_BUILD" -eq 1 ]]; then
  if [[ "$WITH_INSTALL" -ne 1 ]]; then
    fail "--build butuh dependensi terinstal; ulangi tanpa --no-install."
  fi
  jalankan_build
fi
# Dokumentasi dibangun paralel dengan build utama; PM2 menyalin public/ di
# bawah, jadi tunggu hasilnya sebelum salinan standalone dibuat.
pastikan_docs
# Skema database berjalan di latar sejak bun install; build tidak membutuhkannya
# tetapi PM2 (di bawah) butuh skema siap saat server start.
pastikan_bootstrap_db

# ============================================================ 9. Kepemilikan
LANGKAH="kepemilikan file"
if [[ "$(id -u)" -eq 0 && "$OWNER_USER" != "root" ]]; then
  # Hanya chown path yang masih milik root. Semua langkah berat (bun install,
  # build) dijalankan sebagai OWNER_USER, jadi rerun biasanya tidak perlu
  # menyentuh node_modules/.next yang berukuran GB.
  chown_path() {
    local path="$1" owner
    [[ -e "$path" ]] || return 0
    owner="$(stat -c %U "$path" 2>/dev/null || true)"
    [[ "$owner" == "$OWNER_USER" ]] && return 0
    chown -R "$OWNER_USER" "$path" 2>/dev/null \
      || warn "Gagal chown $path ke ${OWNER_USER}; jalankan manual: sudo chown -R ${OWNER_USER} $path"
  }
  info "Menyerahkan kepemilikan artefak ke user ${OWNER_USER}..."
  for path in .env.local data node_modules public/vendor .next bun.lock package.json; do
    chown_path "$path"
  done
  for bak in .env.local.bak.*; do
    [[ -e "$bak" ]] || continue
    chown "$OWNER_USER" "$bak" 2>/dev/null || true
  done
  if [[ -d packages ]]; then
    while IFS= read -r -d '' dir; do
      chown_path "$dir"
    done < <(find packages -maxdepth 3 -name node_modules -type d -print0 2>/dev/null)
  fi
fi

# ============================================================ 10. PM2 (opsional)
if [[ "$WITH_PM2" -eq 1 ]]; then
  if [[ "$WITH_INSTALL" -ne 1 ]]; then
    fail "--with-pm2 butuh dependensi terinstal; ulangi tanpa --no-install."
  fi
  PM2_USER="$OWNER_USER"

  LANGKAH="pm2: instalasi"
  if /usr/local/bin/pm2 --version >/dev/null 2>&1; then
    info "PM2 sudah tersedia via Bun."
  else
    info "Menginstal PM2 global via Bun (tanpa Node)..."
    run_as_root env BUN_INSTALL="$BUN_INSTALL_PREFIX" "$BUN_BIN" add -g pm2 --no-progress \
      || fail "Instalasi PM2 via Bun gagal. Coba manual: sudo BUN_INSTALL=/usr/local bun add -g pm2"
  fi

  # Binari PM2 dari Bun masih memakai shebang `#!/usr/bin/env node`. Bila Node
  # tidak ada, bungkus dengan skrip kecil yang menjalankan Bun.
  PM2_JS="${BUN_INSTALL_PREFIX}/install/global/node_modules/pm2/bin/pm2"
  if [[ -f "$PM2_JS" ]] && { [[ -L /usr/local/bin/pm2 ]] || ! /usr/local/bin/pm2 --version >/dev/null 2>&1; }; then
    PM2_WRAPPER="$(mktemp)"
    {
      echo '#!/bin/sh'
      printf 'exec "%s" "%s" "$@"\n' "$BUN_BIN" "$PM2_JS"
    } > "$PM2_WRAPPER"
    run_as_root install -m 0755 "$PM2_WRAPPER" /usr/local/bin/pm2
    rm -f "$PM2_WRAPPER"
    hash -r 2>/dev/null || true
  fi
  /usr/local/bin/pm2 --version >/dev/null 2>&1 \
    || fail "PM2 tidak bisa dijalankan. Cek: /usr/local/bin/pm2 --version"

  pm2_as_owner() {
    as_owner env PATH="/usr/local/bin:/usr/bin:/bin" /usr/local/bin/pm2 "$@"
  }

  if [[ ! -f .next/standalone/server.js ]]; then
    if [[ "$WITH_BUILD" -eq 1 && "$BUILD_DONE" -eq 1 ]]; then
      fail "Build selesai tetapi .next/standalone/server.js tidak ada; cek output Next.js."
    fi
    info "Build standalone belum ada — menjalankan build untuk PM2..."
    jalankan_build
  else
    info "Memakai build standalone yang sudah ada."
    warn "Bila NEXT_PUBLIC_* berubah, build ulang: bun --bun run build"
  fi
  [[ -f .next/standalone/server.js ]] \
    || fail "server.js standalone tidak ada; PM2 tidak bisa dijalankan."

  # Build bisa dilewati (standalone sudah ada); discovery model tetap harus
  # selesai sebelum openmaic.yml disalin ke standalone.
  if [[ "$SYNC_MODEL_PARALLEL" -eq 1 ]]; then pastikan_sinkron_model; fi

  # Wrapper PM2 (run-server.sh) memaksa HOSTNAME=0.0.0.0; pastikan executable.
  if [[ -f run-server.sh ]]; then
    run_as_root chmod +x run-server.sh 2>/dev/null || chmod +x run-server.sh
  fi

  LANGKAH="pm2: sinkron aset standalone"
  mkdir -p .next/standalone/.next
  rm -rf .next/standalone/.next/static .next/standalone/public
  cp -a .next/static .next/standalone/.next/static
  cp -a public .next/standalone/public
  # Codex CLI (binary) harus ikut ke standalone agar resolveCodexBinary()
  # menemukannya tanpa bergantung pada parent node_modules.
  if [[ -d node_modules/@openai ]]; then
    mkdir -p .next/standalone/node_modules
    cp -aL node_modules/@openai .next/standalone/node_modules/ 2>/dev/null \
      || warn "Gagal menyalin @openai ke standalone."
  fi
  if [[ -f openmaic.yml ]]; then
    cp -f openmaic.yml .next/standalone/openmaic.yml
  fi
  if [[ ! -f .next/standalone/packages/@openmaic/generation/prompts-pbl/planner-single-call-system.md ]]; then
    warn "prompts-pbl PBL tidak ada di standalone — scene PBL akan gagal ENOENT. Pastikan outputFileTracingIncludes di next.config.ts lalu build ulang."
  fi
  info "Aset standalone disinkronkan (.next/static + public)."

  if [[ "$(id -u)" -eq 0 && "$PM2_USER" != "root" ]]; then
    chown -R "$PM2_USER" .next 2>/dev/null \
      || warn "Gagal chown .next ke ${PM2_USER}."
  fi

  # Dev server sisa --dev memakai PORT yang sama; hentikan sebelum PM2 start
  # agar server standalone tidak gagal bind (EADDRINUSE).
  DEV_PID_LAMA="$ROOT_DIR/data/dev-server.pid"
  if [[ -f "$DEV_PID_LAMA" ]]; then
    _dev_pid="$(tr -dc '0-9' < "$DEV_PID_LAMA" 2>/dev/null || true)"
    if [[ -n "$_dev_pid" ]] && kill -0 -- "-$_dev_pid" 2>/dev/null; then
      info "Menghentikan dev server lama (grup PID ${_dev_pid}) sebelum PM2..."
      kill -- "-$_dev_pid" 2>/dev/null || true
      for _ in {1..20}; do
        kill -0 -- "-$_dev_pid" 2>/dev/null || break
        sleep 1
      done
      kill -9 -- "-$_dev_pid" 2>/dev/null || true
    fi
    rm -f "$DEV_PID_LAMA"
    unset _dev_pid
  fi
  PM2_PORT="$(env_get .env.local PORT)"
  PM2_PORT="${PM2_PORT:-3000}"
  if port_sibuk "$PM2_PORT"; then
    warn "Port ${PM2_PORT} sudah dipakai proses lain. Hentikan dulu (ss -ltnp | grep :${PM2_PORT}) atau ubah PORT di .env.local; PM2 start bisa gagal bind."
  fi

  if [[ "$WITH_SERVER_START" -eq 1 ]]; then
  LANGKAH="pm2: start/reload"
  [[ -f ecosystem.bun.config.cjs ]] \
    || fail "ecosystem.bun.config.cjs tidak ditemukan; file ini dibutuhkan PM2 Bun."
  # --update-env agar perubahan .env.local/openmaic.yml ikut terpakai saat
  # installer dijalankan ulang (PM2 menyimpan env proses lama tanpa flag ini).
  # `restart` (bukan `startOrReload`) dipakai agar aset statis yang baru
  # disalin benar-benar dimuat ulang (reload graceful bisa mempertahankan
  # file descriptor lama dan menyebabkan 404 pada chunk CSS/JS).
  if pm2_as_owner pid kelaska 2>/dev/null | grep -qE '^[1-9][0-9]*$'; then
    pm2_as_owner restart kelaska --update-env
  else
    pm2_as_owner start ecosystem.bun.config.cjs --update-env
  fi
  pm2_as_owner save || warn "pm2 save gagal; jalankan manual: pm2 save"
  info "Aplikasi berjalan via PM2 (proses: kelaska, runtime Bun)."
  preset_mark "PM2 start selesai"
  LANGKAH="pm2: startup systemd"
  if [[ "$KAGGLE_ENV" -eq 1 ]]; then
    # Kaggle tidak menyediakan systemd dan sesinya berbatas 12 jam; unit
    # pm2-<user>.service hanya akan gagal atau basi.
    info "Kaggle: tanpa unit systemd (sesi notebook berakhir <12 jam) — setelah sesi habis, jalankan ulang installer/notebook."
  elif [[ -d /run/systemd/system ]] && command -v systemctl >/dev/null 2>&1; then
    PM2_HOME_USER="${OWNER_HOME}/.pm2"
    PM2_UNIT="/etc/systemd/system/pm2-${PM2_USER}.service"
    PM2_UNIT_TMP="$(mktemp)"
    cat > "$PM2_UNIT_TMP" <<EOF
[Unit]
Description=PM2 process manager for ${PM2_USER} (Kelas Kecerdasan Artifisial/Bun)
After=network.target

[Service]
Type=forking
User=${PM2_USER}
Environment=PATH=/usr/local/bin:/usr/bin:/bin
Environment=PM2_HOME=${PM2_HOME_USER}
PIDFile=${PM2_HOME_USER}/pm2.pid
ExecStart=/usr/local/bin/pm2 resurrect
ExecReload=/usr/local/bin/pm2 reload all
ExecStop=/usr/local/bin/pm2 kill
Restart=on-failure
RestartSec=5

[Install]
WantedBy=multi-user.target
EOF
    run_as_root install -m 0644 "$PM2_UNIT_TMP" "$PM2_UNIT"
    rm -f "$PM2_UNIT_TMP"
    run_as_root systemctl daemon-reload
    run_as_root systemctl enable "pm2-${PM2_USER}.service" >/dev/null 2>&1 \
      || warn "systemctl enable pm2-${PM2_USER} gagal."
    run_as_root systemctl restart "pm2-${PM2_USER}.service" \
      || warn "systemctl restart pm2-${PM2_USER} gagal; cek: systemctl status pm2-${PM2_USER}"
    info "Unit systemd pm2-${PM2_USER}.service aktif (hidup lagi setelah reboot)."
  else
    info "Tanpa systemd — lewati startup otomatis (setelah reboot: pm2 resurrect sebagai ${PM2_USER})."
  fi
  else
    info "PM2 tidak dijalankan (--no-start). Build standalone sudah siap; jalankan: pm2 start ecosystem.bun.config.cjs --update-env"
  fi
else
  info "Lewati PM2 (pakai --with-pm2 untuk produksi via PM2)."
fi

# ======================== 10b. OmniRoute (omniroute.riau.ai, non-headless)
# ---------------------------------------------------------------------------
# Persistensi sesi: OmniRoute (SQLite + secret) dan Webmin (/etc/webmin)
# di-snapshot ke Supabase Storage. Kaggle menghapus /kaggle/working dan /etc
# saat sesi berakhir, jadi tanpa snapshot provider/client key OmniRoute dan
# konfigurasi Webmin hilang. `scripts/session-persist.py` juga bisa dipanggil
# manual: `python3 scripts/session-persist.py status`.
PERSIST_LOOP_STARTED=0
persist_script_ok() {
  [[ -f "$ROOT_DIR/scripts/session-persist.py" ]] && command -v python3 >/dev/null 2>&1
}
persist_supabase_ok() {
  local url key
  url="$(env_get .env.local SUPABASE_URL)"
  [[ -n "$url" ]] || url="$(env_get .env.local NEXT_PUBLIC_SUPABASE_URL)"
  [[ -n "$url" ]] || url="${SUPABASE_URL:-}"
  key="$(env_get .env.local SUPABASE_SERVICE_ROLE_KEY)"
  [[ -n "$key" ]] || key="$(env_get .env.local SUPABASE_SECRET_KEY)"
  [[ -n "$key" ]] || key="$(env_get .env.local SUPABASE_SERVICE_KEY)"
  [[ -n "$key" ]] || key="${SUPABASE_SERVICE_ROLE_KEY:-}"
  [[ -n "$url" && -n "$key" ]]
}
persist_run() {
  python3 "$ROOT_DIR/scripts/session-persist.py" "$@"
}
persist_start_loop() {
  [[ "$PERSIST_LOOP_STARTED" -eq 1 ]] && return 0
  [[ "$WITH_SERVER_START" -eq 1 ]] || return 0
  persist_script_ok || return 0
  persist_supabase_ok || {
    info "Snapshot sesi dilewati: SUPABASE_URL + service-role key tidak diset."
    return 0
  }
  local log="${KELASKA_PERSIST_LOG:-$ROOT_DIR/data/session-persist.log}"
  local omni_dir="${OMNI_DATA:-${KELASKA_OMNIROUTE_DATA:-/kaggle/working/omniroute-data}}"
  local interval="${KELASKA_PERSIST_INTERVAL:-300}"
  mkdir -p "$(dirname "$log")" 2>/dev/null || log="/tmp/session-persist.log"
  pkill -f 'session-persist[.]py loop' 2>/dev/null || true
  if command -v setsid >/dev/null 2>&1; then
    setsid nohup env KELASKA_OMNIROUTE_DATA="$omni_dir" \
      python3 "$ROOT_DIR/scripts/session-persist.py" loop --interval "$interval" \
      >>"$log" 2>&1 </dev/null &
  else
    nohup env KELASKA_OMNIROUTE_DATA="$omni_dir" \
      python3 "$ROOT_DIR/scripts/session-persist.py" loop --interval "$interval" \
      >>"$log" 2>&1 </dev/null &
  fi
  sleep 1
  pgrep -f 'session-persist[.]py loop' | tail -1 >"$ROOT_DIR/data/session-persist.pid" 2>/dev/null || true
  PERSIST_LOOP_STARTED=1
  info "Snapshot sesi aktif: OmniRoute + Webmin -> Supabase setiap ${interval}s (${log})."
}

# Watchdog: PM2 mengawasi app, tetapi OmniRoute, Webmin, konektor cloudflared,
# dan loop snapshot adalah proses terpisah. Satu crash tidak boleh mematikan
# omniroute.riau.ai/webmin.riau.ai sampai sesi berakhir.
persist_start_watchdog() {
  [[ "${KELASKA_WATCHDOG:-1}" == "0" ]] && { info "Watchdog sesi dimatikan (KELASKA_WATCHDOG=0)."; return 0; }
  [[ "$WITH_SERVER_START" -eq 1 ]] || return 0
  local script="$ROOT_DIR/scripts/session-watchdog.sh"
  [[ -f "$script" ]] || return 0
  local log="${KELASKA_WATCHDOG_LOG:-$ROOT_DIR/data/session-watchdog.log}"
  mkdir -p "$(dirname "$log")" 2>/dev/null || log="/tmp/session-watchdog.log"
  pkill -f 'session-watchdog[.]sh' 2>/dev/null || true
  if command -v setsid >/dev/null 2>&1; then
    setsid nohup bash "$script" >>"$log" 2>&1 </dev/null &
  else
    nohup bash "$script" >>"$log" 2>&1 </dev/null &
  fi
  sleep 1
  pgrep -f 'session-watchdog[.]sh' | tail -1 >"$ROOT_DIR/data/session-watchdog.pid" 2>/dev/null || true
  info "Watchdog sesi aktif: OmniRoute, Webmin, cloudflared, snapshot (${KELASKA_WATCHDOG_INTERVAL:-60}s)."
}

# Gateway dijalankan dari artifact dataset (bukan `npm install` di sesi dingin)
# dengan dashboard aktif: `/` -> `/dashboard` -> `/login`. Data dir di
# /kaggle/working bertahan antar sesi notebook, jadi provider dan client key
# yang dibuat lewat dashboard tidak hilang saat sesi berikutnya dimulai.
if [[ "$WITH_OMNIROUTE" -eq 1 ]]; then
  LANGKAH="omniroute: gateway"
  OMNI_PORT="${KELASKA_OMNIROUTE_PORT:-20128}"
  [[ "$OMNI_PORT" =~ ^[0-9]+$ ]] || OMNI_PORT=20128
  OMNI_DIR="${KELASKA_OMNIROUTE_DIR:-/kaggle/temp/omniroute}"
  OMNI_DATASET="${KELASKA_OMNIROUTE_DATASET:-akjdev/kelaska-omniroute}"
  OMNI_PIN="$(tr -d '[:space:]' < deploy/omniroute.version 2>/dev/null || true)"
  if [[ -n "${KELASKA_OMNIROUTE_DATA:-}" ]]; then
    OMNI_DATA="$KELASKA_OMNIROUTE_DATA"
  elif [[ "$KAGGLE_ENV" -eq 1 && -d /kaggle/working && -w /kaggle/working ]]; then
    OMNI_DATA="/kaggle/working/omniroute-data"
  else
    OMNI_DATA="${GPU_DIR}/omniroute-data"
  fi
  OMNI_LOG="${KELASKA_OMNIROUTE_LOG:-${GPU_DIR}/logs/omniroute.log}"
  if ! mkdir -p "$(dirname "$OMNI_LOG")" 2>/dev/null; then
    OMNI_LOG="${OMNI_DATA}/omniroute.log"
  fi
  OMNI_READY=0
  OMNI_STARTED=0

  omni_health() {
    curl -fsS --max-time 5 "http://127.0.0.1:${OMNI_PORT}/api/monitoring/health" >/dev/null 2>&1
  }
  omni_dashboard() {
    local code
    code="$(curl -s -o /dev/null -w '%{http_code}' --max-time 5 \
      "http://127.0.0.1:${OMNI_PORT}/" 2>/dev/null || true)"
    [[ "$code" == 2?? || "$code" == 3?? ]]
  }
  # The tree only counts as ready when the runtime and the dependencies the
  # server imports at startup are present. `node_modules/omniroute/package.json`
  # alone is not enough: an interrupted extraction leaves it in place while
  # `ws` (and most of the tree) is still missing, and the gateway then crashes
  # on its first request instead of failing loudly here.
  omni_tree_complete() {
    local dir="$1" required
    [[ -f "$dir/node" ]] || return 1
    for required in \
      node_modules/omniroute/package.json \
      node_modules/omniroute/bin/omniroute.mjs \
      node_modules/ws/package.json \
      node_modules/tsx/package.json \
      node_modules/better-sqlite3/package.json; do
      [[ -e "$dir/$required" ]] || return 1
    done
  }
  omni_artifact_ok() {
    omni_tree_complete "$OMNI_DIR"
  }
  # Extract/copy into `<dir>.new`, prove the result complete, and only then
  # swap it in. A killed installer (Kaggle stops the cell) must never leave a
  # half-populated tree that the next run mistakes for a finished artifact.
  omni_swap_tree() {
    local staging="$1"
    rm -rf "$OMNI_DIR"
    mv "$staging" "$OMNI_DIR"
  }
  omni_extract_bin() {
    local archive="$1" staging="${OMNI_DIR}.new" expected actual
    # A truncated download must be rejected before it can replace a good tree;
    # the pipeline below would otherwise hide tar's non-zero status behind wc.
    tar -tzf "$archive" >/dev/null 2>&1 || return 1
    expected="$(tar -tzf "$archive" | wc -l)"
    # A gzipped ~3 GB tree has ~166k entries; anything tiny is not this archive.
    [[ "$expected" -gt 1000 ]] || return 1
    rm -rf "$staging"
    mkdir -p "$staging" || return 1
    if ! tar -xzf "$archive" -C "$staging"; then
      rm -rf "$staging"
      return 1
    fi
    actual="$(find "$staging" 2>/dev/null | wc -l)"
    if [[ "$actual" -lt "$expected" ]]; then
      rm -rf "$staging"
      warn "Ekstraksi OmniRoute tidak lengkap (${actual}/${expected} entri)."
      return 1
    fi
    if ! omni_tree_complete "$staging"; then
      rm -rf "$staging"
      warn "Artifact OmniRoute tidak lengkap (dependency runtime hilang)."
      return 1
    fi
    omni_swap_tree "$staging"
  }
  omni_copy_tree() {
    local source="$1" staging="${OMNI_DIR}.new"
    rm -rf "$staging"
    mkdir -p "$staging" || return 1
    if ! cp -a "$source/." "$staging/"; then
      rm -rf "$staging"
      return 1
    fi
    if ! omni_tree_complete "$staging"; then
      rm -rf "$staging"
      warn "Artifact OmniRoute tidak lengkap (dependency runtime hilang)."
      return 1
    fi
    omni_swap_tree "$staging"
  }

  if ! omni_artifact_ok; then
    info "Menyiapkan artifact OmniRoute (pin: ${OMNI_PIN:-?}) di ${OMNI_DIR}..."
    mkdir -p "$OMNI_DIR"
    OMNI_ARCHIVE=""
    OMNI_TREE=""
    for candidate in /kaggle/input/*/omniroute.bin /kaggle/input/*/omniroute.tar.gz \
      /kaggle/input/*/omniroute.tgz /kaggle/input/*/omniroute.tar; do
      [[ -f "$candidate" ]] && { OMNI_ARCHIVE="$candidate"; break; }
    done
    if [[ -z "$OMNI_ARCHIVE" ]]; then
      for candidate in /kaggle/input/*/omniroute/node_modules/omniroute/package.json; do
        if [[ -f "$candidate" ]]; then
          OMNI_TREE="$(cd "$(dirname "$candidate")/../.." && pwd)"
          break
        fi
      done
    fi
    if [[ -n "$OMNI_ARCHIVE" ]]; then
      omni_extract_bin "$OMNI_ARCHIVE" || warn "Gagal mengekstrak ${OMNI_ARCHIVE}."
    elif [[ -n "$OMNI_TREE" ]]; then
      omni_copy_tree "$OMNI_TREE" || warn "Gagal menyalin artifact ${OMNI_TREE}."
    elif command -v kaggle >/dev/null 2>&1; then
      OMNI_TMP="$(mktemp -d)"
      info "Mengunduh artifact OmniRoute dari dataset ${OMNI_DATASET} (~850 MB)..."
      if kaggle datasets download -d "$OMNI_DATASET" -p "$OMNI_TMP" >"$OMNI_TMP/download.log" 2>&1; then
        for _zip in "$OMNI_TMP"/*.zip; do
          [[ -f "$_zip" ]] || continue
          unzip -q -o "$_zip" -d "$OMNI_TMP/unpacked" >>"$OMNI_TMP/download.log" 2>&1 || true
        done
        unset _zip
        OMNI_ARCHIVE="$(find "$OMNI_TMP" -name 'omniroute.bin' -type f -print -quit 2>/dev/null || true)"
        if [[ -z "$OMNI_ARCHIVE" ]]; then
          _pkg="$(find "$OMNI_TMP" -path '*/omniroute/node_modules/omniroute/package.json' -type f -print -quit 2>/dev/null || true)"
          if [[ -n "$_pkg" ]]; then OMNI_TREE="$(cd "$(dirname "$_pkg")/../.." && pwd)"; fi
          unset _pkg
        fi
        if [[ -n "$OMNI_ARCHIVE" ]]; then
          omni_extract_bin "$OMNI_ARCHIVE" || warn "Gagal mengekstrak artifact unduhan."
        elif [[ -n "$OMNI_TREE" ]]; then
          omni_copy_tree "$OMNI_TREE" || warn "Gagal menyalin artifact unduhan."
        fi
      else
        warn "Unduhan dataset OmniRoute gagal: $(tail -n 1 "$OMNI_TMP/download.log" 2>/dev/null || true)"
      fi
      rm -rf "$OMNI_TMP" || true
    else
      warn "Artifact OmniRoute tidak ditemukan dan CLI kaggle tidak tersedia."
    fi
  fi

  if omni_artifact_ok; then
    OMNI_READY=1
    OMNI_TERPASANG="$(sed -n 's/^[[:space:]]*"version": *"\([^"]*\)".*/\1/p' \
      "$OMNI_DIR/node_modules/omniroute/package.json" 2>/dev/null | head -1 || true)"
    if [[ -n "$OMNI_PIN" && -n "$OMNI_TERPASANG" && "$OMNI_TERPASANG" != "$OMNI_PIN" ]]; then
      warn "OmniRoute v${OMNI_TERPASANG} berbeda dari pin v${OMNI_PIN} di deploy/omniroute.version; segarkan dataset artifact."
    fi

    # Artifact lama bisa membawa data/ terkonfigurasi. Seed ke data dir
    # persisten sekali, supaya provider/key tidak hilang di sesi berikutnya.
    if [[ -f "$OMNI_DIR/data/storage.sqlite" && ! -f "$OMNI_DATA/storage.sqlite" ]]; then
      mkdir -p "$OMNI_DATA"
      cp -a "$OMNI_DIR/data/." "$OMNI_DATA/" || warn "Gagal menyalin data artifact OmniRoute."
    fi
    mkdir -p "$OMNI_DATA" "$(dirname "$OMNI_LOG")"
    chmod 700 "$OMNI_DATA" 2>/dev/null || true

    # Sesi baru: pulihkan SQLite + secret terakhir dari Supabase sebelum
    # OmniRoute dijalankan. Bila belum ada snapshot, artifact/local tetap dipakai.
    if ! omni_health && persist_script_ok && persist_supabase_ok; then
      if persist_run restore omniroute --dest "$OMNI_DATA"; then
        info "Data OmniRoute dipulihkan dari snapshot Supabase."
      else
        info "Belum ada snapshot OmniRoute; memakai data artifact/lokal."
      fi
    fi

    omni_secret() {
      local file="$1" envname="$2" value=""
      if [[ -n "${!envname:-}" ]]; then
        value="${!envname}"
      elif [[ -s "$file" ]]; then
        value="$(cat "$file")"
      else
        value="$(openssl rand -base64 48)"
        (umask 077; printf '%s' "$value" >"$file")
      fi
      chmod 600 "$file" 2>/dev/null || true
      printf '%s' "$value"
    }
    OMNI_JWT="$(omni_secret "$OMNI_DATA/jwt.secret" KELASKA_OMNIROUTE_JWT_SECRET)"
    OMNI_APPSECRET="$(omni_secret "$OMNI_DATA/api_key.secret" KELASKA_OMNIROUTE_API_KEY_SECRET)"
    if [[ -n "${KELASKA_OMNIROUTE_INITIAL_PASSWORD:-}" ]]; then
      OMNI_PW="$KELASKA_OMNIROUTE_INITIAL_PASSWORD"
    elif [[ -s "$OMNI_DATA/admin-password" ]]; then
      OMNI_PW="$(cat "$OMNI_DATA/admin-password")"
    else
      OMNI_PW="$(openssl rand -base64 24)"
      (umask 077; printf '%s' "$OMNI_PW" >"$OMNI_DATA/admin-password")
    fi
    chmod 600 "$OMNI_DATA/admin-password" 2>/dev/null || true

    if omni_health && omni_dashboard; then
      OMNI_STARTED=1
      info "OmniRoute sudah berjalan (non-headless) di 127.0.0.1:${OMNI_PORT}."
    elif [[ "$WITH_SERVER_START" -ne 1 ]]; then
      info "OmniRoute: artifact siap; start dilewati (--no-start)."
    else
      # Instance lama bisa headless (dari versi installer sebelumnya); matikan
      # dulu supaya dashboard `/` hidup di port yang sama.
      if omni_health; then
        info "OmniRoute lama berjalan headless; me-restart ke mode dashboard..."
        if [[ -s "$OMNI_DATA/omniroute.pid" ]]; then
          kill "$(cat "$OMNI_DATA/omniroute.pid")" 2>/dev/null || true
        fi
        pkill -f "${OMNI_DIR}/node_modules/omniroute/bin/omniroute.mjs serve" 2>/dev/null || true
        for _ in {1..30}; do
          if ! omni_health; then break; fi
          sleep 1
        done
      fi
      if ! env DATA_DIR="$OMNI_DATA" JWT_SECRET="$OMNI_JWT" API_KEY_SECRET="$OMNI_APPSECRET" \
        "$OMNI_DIR/node" "$OMNI_DIR/node_modules/omniroute/bin/omniroute.mjs" \
        setup --password "$OMNI_PW" --non-interactive >>"$OMNI_LOG" 2>&1; then
        warn "Gagal menyetel password admin OmniRoute; dashboard bisa menolak login."
      fi
      info "Menjalankan OmniRoute (non-headless) di 127.0.0.1:${OMNI_PORT}..."
      (
        umask 077
        nohup env -u OMNIROUTE_HEADLESS \
          DATA_DIR="$OMNI_DATA" \
          REQUIRE_API_KEY=true \
          OMNIROUTE_SERVER_HOST=127.0.0.1 \
          PORT="$OMNI_PORT" \
          NODE_ENV=production \
          JWT_SECRET="$OMNI_JWT" \
          API_KEY_SECRET="$OMNI_APPSECRET" \
          "$OMNI_DIR/node" "$OMNI_DIR/node_modules/omniroute/bin/omniroute.mjs" \
          serve --port "$OMNI_PORT" --no-open --no-tray \
          >>"$OMNI_LOG" 2>&1 </dev/null &
        echo $! >"$OMNI_DATA/omniroute.pid"
      )
      info "Menunggu OmniRoute siap di port ${OMNI_PORT} (maks 240 detik)..."
      for _ in {1..240}; do
        if omni_health; then OMNI_STARTED=1; break; fi
        sleep 1
      done
      if [[ "$OMNI_STARTED" -eq 1 ]]; then
        if omni_dashboard; then
          info "OmniRoute siap: http://127.0.0.1:${OMNI_PORT}/ (login; password: ${OMNI_DATA}/admin-password)"
        else
          warn "OmniRoute sehat tetapi dashboard belum merespons di /; cek ${OMNI_LOG}."
        fi
      else
        warn "OmniRoute belum merespons di port ${OMNI_PORT}. Log: ${OMNI_LOG}"
        tail -n 20 "$OMNI_LOG" >&2 2>/dev/null || true
      fi
    fi
  else
    warn "Artifact OmniRoute tidak siap — gateway dilewati (omniroute.riau.ai tetap 502)."
  fi
fi

# ======================== 10c. Webmin (webmin.riau.ai, Kaggle default ON)
# Webmin menyimpan konfigurasi di /etc/webmin dan autentikasi lewat
# /etc/shadow. Snapshot /etc/webmin dipulihkan dari Supabase; password root
# disimpan di .env.local dan diterapkan ulang setelah restore.
if [[ "$WITH_WEBMIN" -eq 1 ]]; then
  LANGKAH="webmin: panel admin"
  WEBMIN_PORT="${KELASKA_WEBMIN_PORT:-10000}"
  [[ "$WEBMIN_PORT" =~ ^[0-9]+$ ]] || WEBMIN_PORT=10000
  WEBMIN_READY=0
  WEBMIN_USER="$(env_get .env.local KELASKA_WEBMIN_ROOT_USER)"
  [[ -n "$WEBMIN_USER" ]] || WEBMIN_USER="root"
  WEBMIN_PASS="$(env_get .env.local KELASKA_WEBMIN_ROOT_PASSWORD)"
  if [[ -z "$WEBMIN_PASS" ]]; then
    WEBMIN_PASS="$(openssl rand -hex 16)"
    set_env_value .env.local KELASKA_WEBMIN_ROOT_USER "$WEBMIN_USER"
    set_env_value .env.local KELASKA_WEBMIN_ROOT_PASSWORD "$WEBMIN_PASS"
    info "Password Webmin dibuat dan disimpan di .env.local (mode 600)."
  fi

  if [[ ! -f /usr/share/webmin/miniserv.pl ]]; then
    info "Memasang Webmin (repo resmi, stable)..."
    if command -v apt-get >/dev/null 2>&1; then
      if curl -fsSL --max-time 120 \
        https://raw.githubusercontent.com/webmin/webmin/master/webmin-setup-repo.sh \
        -o /tmp/webmin-setup-repo.sh \
        && bash /tmp/webmin-setup-repo.sh --stable -f >>/tmp/webmin-install.log 2>&1 \
        && DEBIAN_FRONTEND=noninteractive apt-get install -y --install-recommends webmin \
          >>/tmp/webmin-install.log 2>&1; then
        info "Webmin terpasang."
      else
        warn "Instalasi Webmin gagal; lihat /tmp/webmin-install.log."
      fi
    else
      warn "apt-get tidak tersedia — Webmin tidak bisa dipasang di host ini."
    fi
  fi

  if [[ -f /usr/share/webmin/miniserv.pl ]]; then
    if persist_script_ok && persist_supabase_ok; then
      if persist_run restore webmin; then
        info "Konfigurasi Webmin dipulihkan dari snapshot Supabase."
      else
        info "Belum ada snapshot Webmin; memakai konfigurasi baru."
      fi
    fi
    # Snapshot membawa port lama; samakan dengan port yang diminta.
    if [[ "$WEBMIN_PORT" != "10000" && -f /etc/webmin/miniserv.conf ]]; then
      sed -i -E "s|^(port|listen)=.*|\1=${WEBMIN_PORT}|" /etc/webmin/miniserv.conf 2>/dev/null || true
    fi
    if printf '%s:%s\n' "$WEBMIN_USER" "$WEBMIN_PASS" | chpasswd 2>/dev/null; then
      info "Password Webmin diterapkan untuk ${WEBMIN_USER}."
    else
      warn "Gagal menerapkan password Webmin untuk ${WEBMIN_USER}."
    fi
    if [[ -x /etc/init.d/webmin ]]; then
      /etc/init.d/webmin restart >>/tmp/webmin-service.log 2>&1 \
        || warn "Webmin restart gagal; cek /tmp/webmin-service.log."
    else
      nohup /usr/share/webmin/miniserv.pl /etc/webmin/miniserv.conf \
        >>/var/webmin/miniserv.log 2>&1 </dev/null &
    fi
    info "Menunggu Webmin siap di port ${WEBMIN_PORT}..."
    for _ in {1..60}; do
      if curl -ksS --max-time 2 "https://127.0.0.1:${WEBMIN_PORT}/" >/dev/null 2>&1; then
        WEBMIN_READY=1
        break
      fi
      sleep 1
    done
    if [[ "$WEBMIN_READY" -eq 1 ]]; then
      info "Webmin siap: https://webmin.riau.ai/ (user: ${WEBMIN_USER}; password di .env.local)."
    else
      warn "Webmin belum merespons di port ${WEBMIN_PORT}; cek /var/webmin/miniserv.error."
    fi
  fi
fi

# Snapshot loop: satu proses untuk OmniRoute + Webmin. Aman dipanggil walau
# salah satu layanan dimatikan (snapshot yang tidak ada dilewati).
persist_start_loop
persist_start_watchdog

# ============================================================ 11. Dev server (opsional)
DEV_PORT=""
DEV_STARTED=0
DEV_PID_FILE="$ROOT_DIR/data/dev-server.pid"
DEV_LOG_FILE="$ROOT_DIR/data/dev-server.log"
DEV_WRAPPER="$ROOT_DIR/data/dev-server.sh"

if [[ "$WITH_DEV" -eq 1 ]]; then
  DEV_PORT="$(env_get .env.local PORT)"
  DEV_PORT="${DEV_PORT:-3000}"
  [[ "$DEV_PORT" =~ ^[0-9]+$ ]] || DEV_PORT=3000

  dev_pid() {
    [[ -f "$DEV_PID_FILE" ]] || return 0
    tr -dc '0-9' < "$DEV_PID_FILE" 2>/dev/null || true
  }
  dev_pid_hidup() {
    local pid
    pid="$(dev_pid)"
    # PID file berisi pemimpin grup proses (setsid), bukan hanya proses Bun:
    # Bun bisa spawn `next dev` sebagai anak, jadi periksa seluruh grup.
    [[ -n "$pid" ]] && kill -0 -- "-$pid" 2>/dev/null
  }
  dev_health() {
    curl -fsS --max-time 5 "http://127.0.0.1:${DEV_PORT}/api/health" >/dev/null 2>&1
  }

  if [[ "$WITH_INSTALL" -ne 1 ]]; then
    warn "Mode dev butuh dependensi terpasang; dev server tidak dijalankan. Jalankan manual: bun --bun run dev"
  elif [[ "$WITH_SERVER_START" -ne 1 ]]; then
    info "Mode dev: dev server tidak dijalankan (--no-start). Jalankan manual: bun --bun run dev"
  elif dev_pid_hidup && dev_health; then
    DEV_STARTED=1
    info "Dev server sudah berjalan (PID $(dev_pid)) di http://localhost:${DEV_PORT}."
  elif dev_health; then
    DEV_STARTED=1
    info "Sudah ada server Kelas Kecerdasan Artifisial di http://localhost:${DEV_PORT} — dev server tidak dijalankan ulang."
  else
    LANGKAH="dev: server"
    mkdir -p data
    info "Menjalankan dev server (bun --bun run dev) di latar belakang..."
    # Wrapper mencatat PID-nya sendiri lalu exec Bun, jadi isi PID file tetap
    # valid untuk `kill $(cat data/dev-server.pid)`.
    {
      echo '#!/usr/bin/env bash'
      echo "echo \$\$ > $(printf '%q' "$DEV_PID_FILE")"
      printf 'exec env NEXT_TELEMETRY_DISABLED=1 PORT=%q %q --bun run dev\n' \
        "$DEV_PORT" "$BUN_BIN"
    } > "$DEV_WRAPPER"
    chmod 0755 "$DEV_WRAPPER"
    if [[ "$(id -u)" -eq 0 && "$OWNER_USER" != "root" ]]; then
      chown "$OWNER_USER" "$DEV_WRAPPER" data 2>/dev/null || true
    fi
    # setsid melepas dev server dari sesi installer, sehingga tetap hidup
    # setelah skrip selesai (pola yang sama dengan PM2, tanpa systemd).
    as_owner setsid "$DEV_WRAPPER" >>"$DEV_LOG_FILE" 2>&1 < /dev/null &
    info "Menunggu dev server siap di port ${DEV_PORT} (maks 300 detik)..."
    DEV_OK=0
    for i in {1..300}; do
      if dev_health; then DEV_OK=1; break; fi
      # Beri waktu wrapper menulis PID file; setelah itu berhenti bila seluruh
      # grup proses sudah mati (bukan sekadar health check belum siap).
      if [[ "$i" -gt 5 && -f "$DEV_PID_FILE" ]] && ! dev_pid_hidup; then break; fi
      sleep 1
    done
    if [[ "$(id -u)" -eq 0 && "$OWNER_USER" != "root" ]]; then
      for f in "$DEV_LOG_FILE" "$DEV_PID_FILE"; do
        [[ -e "$f" ]] && chown "$OWNER_USER" "$f" 2>/dev/null || true
      done
    fi
    if [[ "$DEV_OK" -eq 1 ]]; then
      DEV_STARTED=1
      info "Dev server siap: http://localhost:${DEV_PORT} (log: data/dev-server.log)"
    else
      warn "Dev server belum merespons di port ${DEV_PORT}. Lihat: tail -n 40 data/dev-server.log"
      [[ -f "$DEV_LOG_FILE" ]] && tail -n 20 "$DEV_LOG_FILE" >&2 || true
    fi
  fi
fi

# ============================================================ Selesai
LANGKAH="ringkasan"
echo ""
info "Instalasi selesai. Ringkasan:"
info "  Bun ${BUN_TERPASANG} (${BUN_BIN})"
if command -v node >/dev/null 2>&1; then
  info "  Node: $(node -v 2>/dev/null) (tidak dipakai installer; runtime Bun)"
else
  info "  Node: tidak diinstal (Bun-only)"
fi
if [[ "$WITH_COLAB" -eq 1 ]]; then
  if [[ -n "$GPU_AKTIF" ]]; then
    info "  Preset Colab: produksi (build standalone + PM2) + semua feature flag ON (workbench opt-in)"
    info "  Layanan GPU lokal:${GPU_AKTIF} (status: $GPU_DIR/gpu-services.env)"
  else
    info "  Preset Colab: produksi (build standalone + PM2) + semua feature flag ON (workbench opt-in); Docker/Ollama/model lokal OFF"
  fi
fi
if [[ "$WITH_KAGGLE" -eq 1 ]]; then
  if [[ -n "$GPU_AKTIF" ]]; then
    info "  Preset Kaggle: produksi (build standalone + PM2), feature flag default upstream (workbench opt-in)"
    info "  Layanan GPU lokal:${GPU_AKTIF} (status: $GPU_DIR/gpu-services.env)"
  else
    info "  Preset Kaggle: produksi (build standalone + PM2), feature flag default upstream; Ollama/model lokal OFF"
  fi
fi
# Kaggle: /kaggle/working ikut tersimpan saat "Save Version" (kuota output
# 20 GB), jadi bobot model beberapa GB sebaiknya di /kaggle/temp.
if [[ "$KAGGLE_ENV" -eq 1 && "$WITH_GPU" -eq 1 && "$GPU_DIR" == /kaggle/working/* ]]; then
  warn "GPU_DIR=${GPU_DIR} berada di /kaggle/working (output notebook, kuota 20 GB)."
  warn "  Bobot model ikut tersimpan saat Save Version; pakai --gpu-dir=/kaggle/temp/gpu-models bila tidak diinginkan."
fi
if [[ "$WITH_POSTGRES" -eq 1 ]]; then
  if [[ -n "$PGPORT" ]] && pg_isready -h localhost -p "$PGPORT" >/dev/null 2>&1; then
    info "  Postgres ${PG_MAJOR}: OK (localhost:${PGPORT})"
  else
    warn "Postgres ${PG_MAJOR} tidak merespons — cek: sudo systemctl status postgresql"
  fi
fi
if [[ -f public/vendor/maic-importer/index.js ]]; then
  info "  Vendor PPTX: OK"
else
  warn "Vendor PPTX hilang — jalankan: bun run build:packages"
fi
if command -v ffmpeg >/dev/null 2>&1; then
  info "  ffmpeg: OK"
else
  info "  ffmpeg: tidak ada (--no-ffmpeg)"
fi
if [[ "$WITH_CODEX" -eq 1 ]]; then
  if [[ -d node_modules/@openai/codex ]]; then
    info "  Codex CLI: OK (auth via UI Pro Workbench: ikon kunci)"
  else
    warn "Codex CLI tidak terdeteksi — fitur transport codex-sdk tidak akan jalan."
  fi
fi
if [[ "$WITH_ANTIGRAVITY" -eq 1 ]]; then
  if command -v agy >/dev/null 2>&1; then
    info "  Antigravity CLI (agy): terpasang; login lewat 'agy' atau UI Pro Workbench."
  else
    warn "Antigravity CLI (agy) tidak terpasang — transport antigravity tidak akan jalan."
  fi
fi
if [[ "$WITH_PLAYWRIGHT" -eq 1 ]]; then
  if [[ -d "${OWNER_HOME}/.cache/ms-playwright" ]]; then
    info "  Playwright Chromium: OK (e2e: bun x playwright test)"
  else
    warn "Playwright Chromium tidak terdeteksi."
  fi
fi
if [[ "$WITH_BUILD" -eq 1 || "$WITH_PM2" -eq 1 ]]; then
  if [[ -d .next ]]; then
    info "  Build produksi: OK (jalankan: bun --bun run start)"
    if [[ "$FAST_BUILD" -eq 1 ]]; then
      info "  Mode cepat: typecheck dilewati (build penuh: ./install.sh --build --no-fast)"
    fi
  else
    warn "Build produksi tidak menghasilkan .next — ulangi: bun --bun run build"
  fi
fi
if [[ "$WITH_DEV" -eq 1 ]]; then
  if [[ "$DEV_STARTED" -eq 1 ]]; then
    info "  Dev server: OK (http://localhost:${DEV_PORT}, log: data/dev-server.log)"
  else
    info "  Dev server: tidak berjalan (mulai manual: bun --bun run dev)"
  fi
fi
if [[ "$WITH_PM2" -eq 1 ]]; then
  if [[ "$WITH_SERVER_START" -ne 1 ]]; then
    info "  PM2: tidak dijalankan (--no-start); jalankan: pm2 start ecosystem.bun.config.cjs --update-env"
  elif pm2_as_owner pid kelaska 2>/dev/null | grep -qE '^[1-9][0-9]*$'; then
    info "  PM2: OK (proses kelaska; kelola: pm2 logs kelaska | pm2 reload kelaska)"
  else
    warn "PM2 tidak menjalankan kelaska — cek sebagai ${PM2_USER}: pm2 list && pm2 logs kelaska"
  fi
fi
if [[ "$WITH_OMNIROUTE" -eq 1 ]]; then
  if [[ "${OMNI_STARTED:-0}" -eq 1 ]] || { [[ -n "${OMNI_PORT:-}" ]] && omni_health; }; then
    info "  OmniRoute: OK (non-headless; http://127.0.0.1:${OMNI_PORT}, password: ${OMNI_DATA}/admin-password)"
  else
    warn "OmniRoute tidak berjalan — cek ${OMNI_LOG:-log OmniRoute}."
  fi
fi
if [[ "$WITH_WEBMIN" -eq 1 ]]; then
  if [[ "${WEBMIN_READY:-0}" -eq 1 ]]; then
    info "  Webmin: OK (https://webmin.riau.ai/, port ${WEBMIN_PORT:-10000})"
  else
    warn "Webmin tidak merespons — cek /var/webmin/miniserv.error."
  fi
fi
if pgrep -f 'session-watchdog[.]sh' >/dev/null 2>&1; then
  info "  Watchdog: OK (OmniRoute/Webmin/cloudflared/snapshot; log: data/session-watchdog.log)"
fi
if [[ -f openmaic.yml ]]; then
  info "  Model config: openmaic.yml (secret tetap di .env.local, dirujuk \${VAR})"
else
  info "  Model config: legacy (.env.local/Settings) — buat openmaic.yml untuk default deployment"
fi
echo ""
if [[ -f .env.local ]]; then
  CURRENT_AUTH="$(env_get .env.local AUTH_ENABLED)"
  if [[ "$CURRENT_AUTH" == "true" || "$CURRENT_AUTH" == "1" ]]; then
    CURRENT_ADMIN_EMAIL="$(env_get .env.local AUTH_ADMIN_EMAILS)"
    [[ -n "$CURRENT_ADMIN_EMAIL" ]] || CURRENT_ADMIN_EMAIL="$(env_get .env.local AUTH_ADMIN_EMAIL)"
    CURRENT_SUPABASE_URL="$(env_get .env.local NEXT_PUBLIC_SUPABASE_URL)"
    [[ -n "$CURRENT_SUPABASE_URL" ]] || CURRENT_SUPABASE_URL="$(env_get .env.local SUPABASE_URL)"
    CURRENT_PUBLIC_URL="$(env_get .env.local AUTH_PUBLIC_URL)"
    echo "Akun aktif (AUTH_ENABLED=true, masuk hanya dengan Google lewat Supabase Auth):"
    echo "  Login     : /login  (siswa -> beranda, guru -> ruang kerja, admin -> /admin)"
    if [[ -n "$CURRENT_ADMIN_EMAIL" ]]; then
      echo "  Admin     : ${CURRENT_ADMIN_EMAIL} (admin aktif saat pertama masuk dengan Google)"
    else
      echo "  Admin     : belum diset — setel AUTH_ADMIN_EMAILS agar ada yang menyetujui akun baru"
    fi
    if [[ -n "$CURRENT_SUPABASE_URL" ]]; then
      echo "  Supabase  : ${CURRENT_SUPABASE_URL} (provider Google + redirect URL /api/auth/supabase/callback harus aktif di dashboard)"
    else
      echo "  Supabase  : BELUM diset (NEXT_PUBLIC_SUPABASE_URL + kunci anon/publishable) — /login belum bisa masuk"
    fi
    if [[ -n "$CURRENT_PUBLIC_URL" ]]; then
      echo "  Publik    : ${CURRENT_PUBLIC_URL} (dipakai untuk redirect alur login)"
    fi
    echo "  Persetujuan: akun Google baru berstatus menunggu; setujui di /admin."
    echo ""
  else
    CURRENT_ACCESS_CODE="$(env_get .env.local ACCESS_CODE)"
    if [[ -n "$CURRENT_ACCESS_CODE" ]]; then
      echo "ACCESS_CODE Anda (untuk modal login di browser):"
      echo "  ${CURRENT_ACCESS_CODE}"
      echo ""
    else
      warn "ACCESS_CODE tidak diset — API fail-open (tanpa proteksi)."
    fi
  fi
fi
echo "Langkah berikutnya:"
echo "  cd $ROOT_DIR"
echo "  bun --bun run dev     # pengembangan  -> http://localhost:3000"
echo "  bun --bun run build   # build produksi"
echo "  bun --bun run start   # jalankan hasil build -> http://localhost:3000"
echo "  scripts/github-credentials.sh --check   # status token GitHub + helper git"
if [[ "$WITH_PM2" -eq 1 ]]; then
  echo ""
  echo "PM2 (produksi, runtime Bun):"
  echo "  pm2 logs kelaska    # lihat log"
  echo "  pm2 reload kelaska  # reload tanpa downtime"
  echo "  pm2 stop kelaska    # hentikan"
  echo "  Config: ecosystem.bun.config.cjs"
fi
if [[ "$WITH_DEV" -eq 1 ]]; then
  echo ""
  echo "Mode pengembangan (dev):"
  echo "  curl http://localhost:${DEV_PORT}/api/health    # cek status server"
  echo "  tail -f data/dev-server.log                     # ikuti log"
  echo "  kill -- -\$(cat data/dev-server.pid)             # hentikan dev server"
  echo "  bun --bun run dev                               # jalankan manual (foreground)"
fi
if [[ "$WITH_COLAB" -eq 1 || "$WITH_KAGGLE" -eq 1 ]]; then
  echo ""
  echo "Server produksi berjalan via PM2 (standalone, NODE_ENV=production)."
  echo "  curl http://localhost:${PM2_PORT:-3000}/api/health   # cek status"
  echo "  pm2 logs kelaska --lines 100              # ikuti log"
  echo "  pm2 restart kelaska --update-env          # terapkan .env.local baru"
  echo ""
  if [[ "$KAGGLE_ENV" -eq 1 ]]; then
    echo "Kaggle: tidak ada helper port seperti google.colab.output. Buka port"
    echo "  ${PM2_PORT:-3000} lewat proxy notebook atau tunnel:"
    echo "  - proxy Jupyter (bila instance mendukung):"
    echo "    https://<instance>.kaggleusercontent.com/proxy/${PM2_PORT:-3000}/"
    echo "  - tunnel ke http://127.0.0.1:${PM2_PORT:-3000} (cloudflared/ngrok/localtunnel)"
    echo "  Sesi Kaggle berakhir setelah 12 jam (idle ~20 menit), jadi jaga kernel"
    echo "  tetap berjalan dan jalankan ulang installer/notebook setelah sesi habis."
  else
    echo "Colab: ekspos port ${PM2_PORT:-3000} ke browser dengan sel Python:"
    echo "  from google.colab import output"
    echo "  output.serve_kernel_port_as_window(${PM2_PORT:-3000})"
    echo ""
    echo "Colab: jaga runtime tetap hidup (anti-idle) dengan sel Python looping:"
    echo "  from IPython.display import display, Javascript"
    echo "  import threading, time"
    echo "  display(Javascript(\"(function(){if(window.__openmaicKeepAlive)return;window.__openmaicKeepAlive=true;function tick(){try{const x=Math.floor(Math.random()*window.innerWidth),y=Math.floor(Math.random()*window.innerHeight);['mousemove','mousedown','mouseup','click'].forEach(function(t){document.dispatchEvent(new MouseEvent(t,{bubbles:true,clientX:x,clientY:y}));window.dispatchEvent(new MouseEvent(t,{bubbles:true,clientX:x,clientY:y}));});window.scrollBy(0,1);window.scrollBy(0,-1);document.querySelectorAll('colab-connect-button,colab-toolbar-button,button[aria-label*=\"Connect\" i],button[aria-label*=\"Reconnect\" i]').forEach(function(el){if(el&&!el.disabled)try{el.click();}catch(e){}});fetch('http://localhost:${PM2_PORT:-3000}/api/health',{mode:'no-cors'}).catch(function(){});console.log('[keep-alive] tick',new Date().toISOString());}catch(e){console.warn('[keep-alive] err',e);}} tick();setInterval(tick,30000);})()\")"
    echo "  def _hb():"
    echo "      while True:"
    echo "          print('[keep-alive] kernel heartbeat', time.strftime('%H:%M:%S'), flush=True); time.sleep(120)"
    echo "  threading.Thread(target=_hb, daemon=True).start()"
  fi
  echo ""
  echo "Autentikasi OpenCode Console / Antigravity / Codex dilakukan di"
  echo "  UI Pro Workbench: buka pemilih model (di atas composer / header chat"
  echo "  pane), lalu pilih 'Hubungkan model AI' di bagian bawah popover — tidak"
  echo "  perlu terminal. Login OpenCode Console memakai device code otomatis;"
  echo "  kredensial disimpan oleh CLI. Pemilih model hanya menampilkan model"
  echo "  yang bisa dipakai akun yang login."
fi
echo ""
echo "Catatan:"
echo "  - Installer ini menambahkan 'workspaces' + 'trustedDependencies' ke"
echo "    package.json dan membuat bun.lock. Itu bagian migrasi ke Bun."
echo "  - .env.local berisi secret (600); jangan commit."
echo "  - Isi API key LLM di .env.local; provider/model/slot ada di openmaic.yml"
echo "    (dibuat otomatis dari DEFAULT_MODEL atau katalog OpenCode)."
echo "  - Blok models: di openmaic.yml disegarkan setiap run dari katalog"
echo "    OpenCode/Codex; edit di luar blok itu untuk kustomisasi, lalu:"
echo "    pm2 startOrReload ecosystem.bun.config.cjs --update-env"
echo "  - Ambil ACCESS_CODE kapan saja: grep '^ACCESS_CODE=' .env.local"
echo "  - Akun aktif: --with-auth/--no-auth; masuk dengan Google, admin pertama"
echo "    dari AUTH_ADMIN_EMAILS, akun baru disetujui di /admin."
echo "  - Node.js/pnpm tidak dipakai. Installer Node lama: ./install-node.sh"
