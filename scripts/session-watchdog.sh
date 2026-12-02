#!/usr/bin/env bash
# Watchdog layanan sesi Kaggle/Colab.
#
# PM2 mengawasi app Next.js, tetapi OmniRoute, Webmin, konektor cloudflared,
# dan loop snapshot dijalankan sebagai proses terpisah. Tanpa penjaga, satu
# crash membuat omniroute.riau.ai / webmin.riau.ai mati sampai sesi berakhir.
# Skrip ini memeriksa keempatnya setiap KELASKA_WATCHDOG_INTERVAL detik dan
# menyalakan ulang yang mati. install.sh menjalankannya detached:
#   setsid nohup bash scripts/session-watchdog.sh >>data/session-watchdog.log 2>&1 &
set -u

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
ENV_FILE="$ROOT_DIR/.env.local"
LOG="${KELASKA_WATCHDOG_LOG:-$ROOT_DIR/data/session-watchdog.log}"
INTERVAL="${KELASKA_WATCHDOG_INTERVAL:-60}"
OMNI_DIR="${KELASKA_OMNIROUTE_DIR:-/kaggle/temp/omniroute}"
OMNI_DATA="${KELASKA_OMNIROUTE_DATA:-/kaggle/working/omniroute-data}"
OMNI_PORT="${KELASKA_OMNIROUTE_PORT:-20128}"
WEBMIN_PORT="${KELASKA_WEBMIN_PORT:-10000}"
PERSIST_INTERVAL="${KELASKA_PERSIST_INTERVAL:-300}"

mkdir -p "$(dirname "$LOG")" 2>/dev/null || LOG="/tmp/session-watchdog.log"
log() { printf '[%s] %s\n' "$(date -Is)" "$*" >>"$LOG"; }

env_get() {
  local value=""
  if [[ -f "$ENV_FILE" ]]; then
    value="$(grep -E "^$1=" "$ENV_FILE" 2>/dev/null | tail -1 | cut -d= -f2-)"
  fi
  # Kernel/app-mode sessions get the snapshot as environment variables and
  # may not have a .env.local beside the script.
  [[ -n "$value" ]] || value="${!1:-}"
  printf '%s' "$value"
}

http_ok() { curl -ksSf --max-time 5 "$1" >/dev/null 2>&1; }

wait_http() {
  local url="$1" tries="${2:-30}" i
  for ((i = 0; i < tries; i++)); do
    http_ok "$url" && return 0
    sleep 1
  done
  return 1
}

declare -A LAST_RESTART=()
cooldown_ok() {
  local now last
  now="$(date +%s)"
  last="${LAST_RESTART[$1]:-0}"
  ((now - last >= 120))
}
mark_restart() { LAST_RESTART[$1]="$(date +%s)"; }

# The runtime files the server imports at startup. `package.json` alone is not
# enough: an interrupted extraction leaves it behind with most of the tree
# missing, and the gateway then crashes on its first request.
omni_tree_complete() {
  local dir="$1" required
  [[ -x "$dir/node" ]] || return 1
  for required in \
    node_modules/omniroute/bin/omniroute.mjs \
    node_modules/ws/package.json \
    node_modules/tsx/package.json \
    node_modules/better-sqlite3/package.json; do
    [[ -e "$dir/$required" ]] || return 1
  done
}

restart_omniroute() {
  cooldown_ok omniroute || return 0
  mark_restart omniroute
  if [[ ! -x "$OMNI_DIR/node" || ! -f "$OMNI_DIR/node_modules/omniroute/bin/omniroute.mjs" ]]; then
    log "omniroute: artifact tidak ada di $OMNI_DIR"
    return 1
  fi
  # Do not restart a tree that install.sh still has to stage: it would crash on
  # its first request and retry forever.
  if ! omni_tree_complete "$OMNI_DIR"; then
    log "omniroute: artifact tidak lengkap di $OMNI_DIR (dependency runtime hilang); jalankan install.sh --kaggle/--colab"
    return 1
  fi
  local jwt appsecret
  jwt="$(cat "$OMNI_DATA/jwt.secret" 2>/dev/null || true)"
  appsecret="$(cat "$OMNI_DATA/api_key.secret" 2>/dev/null || true)"
  if [[ -z "$jwt" || -z "$appsecret" ]]; then
    log "omniroute: jwt.secret/api_key.secret tidak ada di $OMNI_DATA"
    return 1
  fi
  log "omniroute: mati; menyalakan ulang di 127.0.0.1:${OMNI_PORT}"
  (
    umask 077
    setsid nohup env -u OMNIROUTE_HEADLESS \
      DATA_DIR="$OMNI_DATA" \
      REQUIRE_API_KEY=true \
      OMNIROUTE_SERVER_HOST=127.0.0.1 \
      PORT="$OMNI_PORT" \
      NODE_ENV=production \
      JWT_SECRET="$jwt" \
      API_KEY_SECRET="$appsecret" \
      "$OMNI_DIR/node" "$OMNI_DIR/node_modules/omniroute/bin/omniroute.mjs" \
      serve --port "$OMNI_PORT" --no-open --no-tray \
      >>"$OMNI_DATA/omniroute.log" 2>&1 </dev/null &
    echo $! >"$OMNI_DATA/omniroute.pid"
  )
  if wait_http "http://127.0.0.1:${OMNI_PORT}/api/monitoring/health" 120; then
    log "omniroute: siap"
  else
    log "omniroute: belum merespons setelah 120s"
  fi
}

restart_webmin() {
  cooldown_ok webmin || return 0
  mark_restart webmin
  if [[ ! -f /usr/share/webmin/miniserv.pl ]]; then
    log "webmin: belum terpasang"
    return 1
  fi
  log "webmin: mati; menyalakan ulang di port ${WEBMIN_PORT}"
  if [[ -x /etc/init.d/webmin ]]; then
    /etc/init.d/webmin restart >>"$ROOT_DIR/data/webmin-service.log" 2>&1 || true
  else
    setsid nohup /usr/share/webmin/miniserv.pl /etc/webmin/miniserv.conf \
      >>/var/webmin/miniserv.log 2>&1 </dev/null &
  fi
  if wait_http "https://127.0.0.1:${WEBMIN_PORT}/" 60; then
    log "webmin: siap"
  else
    log "webmin: belum merespons setelah 60s"
  fi
}

restart_cloudflared() {
  cooldown_ok cloudflared || return 0
  mark_restart cloudflared
  local token
  token="$(env_get KELASKA_GENERAL_TUNNEL_TOKEN)"
  if [[ -z "$token" ]]; then
    log "cloudflared: KELASKA_GENERAL_TUNNEL_TOKEN tidak ada; konektor tidak bisa dinyalakan"
    return 1
  fi
  if ! command -v cloudflared >/dev/null 2>&1; then
    log "cloudflared: binary tidak ada"
    return 1
  fi
  log "cloudflared: mati; menyalakan ulang tunnel umum"
  setsid nohup env TUNNEL_TOKEN="$token" cloudflared tunnel --no-autoupdate run \
    >>"$ROOT_DIR/data/cloudflared.log" 2>&1 </dev/null &
  sleep 3
  if pgrep -f '[c]loudflared tunnel' >/dev/null 2>&1; then
    log "cloudflared: berjalan"
  else
    log "cloudflared: gagal start"
  fi
}

restart_persist() {
  cooldown_ok persist || return 0
  mark_restart persist
  [[ -f "$ROOT_DIR/scripts/session-persist.py" ]] || return 0
  log "session-persist: mati; menyalakan ulang loop"
  setsid nohup env KELASKA_OMNIROUTE_DATA="$OMNI_DATA" \
    python3 "$ROOT_DIR/scripts/session-persist.py" loop --interval "$PERSIST_INTERVAL" \
    >>"$ROOT_DIR/data/session-persist.log" 2>&1 </dev/null &
  sleep 2
  if pgrep -f '[s]ession-persist.py loop' >/dev/null 2>&1; then
    log "session-persist: berjalan"
  else
    log "session-persist: gagal start"
  fi
}

check_all() {
  if [[ -x "$OMNI_DIR/node" && -f "$OMNI_DIR/node_modules/omniroute/bin/omniroute.mjs" ]]; then
    if ! omni_tree_complete "$OMNI_DIR"; then
      # Warn at most every 30 minutes: the fix is a re-run of install.sh, not
      # another restart, and a 60 s log line would bury everything else.
      local now last
      now="$(date +%s)"
      last="${LAST_ARTIFACT_WARN:-0}"
      if ((now - last >= 1800)); then
        LAST_ARTIFACT_WARN="$now"
        log "omniroute: artifact tidak lengkap di $OMNI_DIR (dependency runtime hilang); jalankan install.sh --kaggle/--colab"
      fi
    else
      http_ok "http://127.0.0.1:${OMNI_PORT}/api/monitoring/health" \
        || restart_omniroute || true
    fi
  fi
  if [[ -f /usr/share/webmin/miniserv.pl ]]; then
    http_ok "https://127.0.0.1:${WEBMIN_PORT}/" \
      || restart_webmin || true
  fi
  if [[ -n "$(env_get KELASKA_GENERAL_TUNNEL_TOKEN)" ]]; then
    pgrep -f '[c]loudflared tunnel' >/dev/null 2>&1 \
      || restart_cloudflared || true
  fi
  if [[ -f "$ROOT_DIR/scripts/session-persist.py" ]] \
    && { [[ -n "$(env_get SUPABASE_URL)" ]] || [[ -n "$(env_get NEXT_PUBLIC_SUPABASE_URL)" ]]; }; then
    pgrep -f '[s]ession-persist.py loop' >/dev/null 2>&1 \
      || restart_persist || true
  fi
}

# Satu instance saja; lock dilepas otomatis saat proses berakhir.
mkdir -p "$ROOT_DIR/data" 2>/dev/null || true
exec 9>"$ROOT_DIR/data/session-watchdog.lock" 2>/dev/null || true
if command -v flock >/dev/null 2>&1; then
  flock -n 9 || exit 0
fi

if [[ "${KELASKA_WATCHDOG_ONCE:-0}" == "1" ]]; then
  check_all
  exit 0
fi

trap 'log "watchdog berhenti"; exit 0' TERM INT
echo $$ >"$ROOT_DIR/data/session-watchdog.pid" 2>/dev/null || true
log "watchdog aktif: interval ${INTERVAL}s (omniroute, webmin, cloudflared, session-persist)"

while true; do
  check_all
  if [[ -f "$LOG" ]] && (( $(stat -c %s "$LOG" 2>/dev/null || echo 0) > 5242880 )); then
    mv -f "$LOG" "$LOG.1" 2>/dev/null || true
  fi
  sleep "$INTERVAL"
done
