#!/usr/bin/env bash
# Vercel `installCommand`: fetch Bun from the npm registry (@oven/bun-linux-*)
# and run the frozen install, mirroring install.sh's Bun source (the official
# bun.sh installer fetches GitHub Releases, which intermittently answers 504
# on build machines). npx is only the fallback: Vercel's build environment sets
# `npm_config_cache-dir`, which every newer npm prints as
# "npm warn Unknown env config", and a direct binary download sidesteps npm
# entirely.
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
cd "$ROOT"

export ONNXRUNTIME_NODE_INSTALL_CUDA=skip
VER="${KELASKA_BUN_VERSION:-1.4.5}"
REGISTRY="${BUN_NPM_REGISTRY:-https://registry.npmjs.org}"

case "$(uname -m)" in
  x86_64) ARCH=x64 ;;
  aarch64 | arm64) ARCH=arm64 ;;
  *) ARCH="" ;;
esac

TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT

BUN=""
if [[ -n "$ARCH" ]]; then
  if curl -fsSL "$REGISTRY/@oven/bun-linux-$ARCH/-/bun-linux-$ARCH-$VER.tgz" | tar xz -C "$TMP"; then
    if [[ -x "$TMP/package/bin/bun" ]]; then
      BUN="$TMP/package/bin/bun"
      "$BUN" --version >/dev/null || BUN=""
    fi
  fi
fi

if [[ -n "$BUN" ]]; then
  exec "$BUN" install --frozen-lockfile
fi

# Fallback: the registry tarball was unreachable. npx also fetches from npm,
# so this keeps deploys building at the cost of the npm config warning.
npx --yes "bun@$VER" install --frozen-lockfile
