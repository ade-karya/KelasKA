#!/usr/bin/env bash
# Package the OmniRoute gateway for the Kaggle APP_MODE kernel.
#
# A cold Kaggle container must not `npm install` this package: the production
# tree is ~3 GB and the native better-sqlite3 build costs minutes on 2 vCPU.
# This script installs the pinned stable version once, embeds the exact Node
# runtime that built the native module, and produces a directory that is
# uploaded as the `omniroute/` subfolder of the private Kaggle model dataset.
# kelaska-gpu.py then only copies it to /kaggle/temp/omniroute and starts it
# with its dashboard on 127.0.0.1:20128.
#
# Run this on a Linux x64 host; the runtime and native module must match the
# Kaggle container (x86_64, glibc).
set -euo pipefail

REPO="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
OUT=""
VERSION=""
DATA=""
ARCHIVE=""

usage() {
  cat >&2 <<'EOF'
Usage: deploy/scripts/package-omniroute.sh --out DIR [--version X.Y.Z] [--data DIR] [--archive FILE]

  --out DIR        destination directory (uploaded as <model-dataset>/omniroute)
  --version X.Y.Z  override deploy/omniroute.version (stable releases only)
  --data DIR       optional preconfigured data dir (normally ~/.omniroute) copied
                   to <out>/data, so provider connections and API keys survive a
                   new Kaggle session. Create its API keys with the same
                   API_KEY_SECRET you set as the Kaggle Secret
                   KELASKA_OMNIROUTE_API_KEY_SECRET, or they are rejected.
  --archive FILE   also write a single gzipped tar of the tree (contents at
                   the root). Name it omniroute.bin and upload it as
                   <model-dataset>/omniroute.bin: Kaggle's dataset processor
                   unpacks archives by extension and drops a version that
                   expands to the ~150k-file node_modules tree, so a .tar.gz
                   never persists while the same bytes named .bin do.
EOF
  exit 2
}

while [[ $# -gt 0 ]]; do
  case "$1" in
    --out)
      OUT="${2:-}"
      shift 2
      ;;
    --version)
      VERSION="${2:-}"
      shift 2
      ;;
    --data)
      DATA="${2:-}"
      shift 2
      ;;
    --archive)
      ARCHIVE="${2:-}"
      shift 2
      ;;
    -h | --help)
      usage
      ;;
    *)
      echo "unknown option: $1" >&2
      usage
      ;;
  esac
done

[[ -n "$OUT" ]] || usage
if [[ -z "$VERSION" ]]; then
  VERSION="$(tr -d '[:space:]' <"$REPO/deploy/omniroute.version")"
fi
if [[ ! "$VERSION" =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]]; then
  echo "invalid OmniRoute version: $VERSION" >&2
  exit 1
fi

case "$OUT" in
  / | "$REPO" | "$REPO"/*)
    echo "refusing to overwrite the source tree: $OUT" >&2
    exit 1
    ;;
esac

platform="$(node -e 'process.stdout.write(process.platform + "-" + process.arch)')"
if [[ "$platform" != "linux-x64" ]]; then
  echo "warning: packaging on $platform; the Kaggle kernel is linux-x64." >&2
  echo "         better-sqlite3 and the embedded node binary will not run there." >&2
fi

node_version="$(node -p 'process.versions.node')"
# OmniRoute declares >=22.22.2 <23 || >=24.0.0 <27. The embedded node is the
# one that runs it on the kernel, so packaging with an unsupported runtime
# would produce an artifact that dies at boot with a version error.
if ! node -e '
const [major, minor, patch] = process.versions.node.split(".").map(Number);
const ok =
  (major === 22 && (minor > 22 || (minor === 22 && patch >= 2))) ||
  (major >= 24 && major < 27);
process.exit(ok ? 0 : 1);
'; then
  echo "node $node_version cannot run omniroute (needs >=22.22.2 <23 or >=24 <27)" >&2
  exit 1
fi
echo "packaging omniroute@$VERSION with node $node_version ($platform)"

rm -rf "$OUT"
mkdir -p "$OUT"
npm install --prefix "$OUT" --no-audit --no-fund --omit=dev "omniroute@$VERSION"

installed="$(node -e 'process.stdout.write(require(process.argv[1]).version)' \
  "$OUT/node_modules/omniroute/package.json")"
if [[ "$installed" != "$VERSION" ]]; then
  echo "expected omniroute@$VERSION but installed $installed" >&2
  exit 1
fi

# The embedded runtime is the one that installed better-sqlite3, so its ABI is
# guaranteed to match the native module regardless of the kernel's Node version.
NODE_BIN="$(node -e 'process.stdout.write(process.execPath)')"
cp -a "$NODE_BIN" "$OUT/node"
chmod 755 "$OUT/node"

if [[ -n "$DATA" ]]; then
  if [[ ! -d "$DATA" ]]; then
    echo "data dir not found: $DATA" >&2
    exit 1
  fi
  mkdir -p "$OUT/data"
  cp -a "$DATA/." "$OUT/data/"
  # A data dir copied from a running install carries its pid files and logs;
  # neither is meaningful on the kernel (the server checks the port, not the pid).
  rm -rf "$OUT/data/server" "$OUT/data/supervisor" "$OUT/data/logs"
  echo "embedded OmniRoute data dir: $DATA"
fi

printf 'packaged %s\n' "$OUT"
printf 'omniroute version: %s\n' "$installed"
printf 'node: %s (%s)\n' "$node_version" "$NODE_BIN"
printf 'size: %s\n' "$(du -sh "$OUT" | cut -f1)"
if [[ -n "$ARCHIVE" ]]; then
  mkdir -p "$(dirname "$ARCHIVE")"
  echo "writing single-file artifact $ARCHIVE"
  # Contents at the root: the kernel extracts straight into /kaggle/temp/omniroute.
  tar -czf "$ARCHIVE" -C "$OUT" .
  printf 'archive: %s (%s)\n' "$ARCHIVE" "$(du -sh "$ARCHIVE" | cut -f1)"
fi
echo
echo "Next: upload this directory as <model-dataset>/omniroute:"
echo "  kaggle datasets version -p <dataset-root> -m 'refresh OmniRoute <version>' --dir-mode zip"
echo "Then set the KELASKA_OMNIROUTE_* Kaggle Secrets and start APP_MODE."
