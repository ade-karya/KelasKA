"""
KelasKA GPU kernel — runs the GPU services on a Kaggle 2x T4 box.

The Cloudflare Worker pushes this file as a new version of a private Kaggle
script kernel and starts it when a generation asks for a GPU. The kernel:

  1. clones this repo (for scripts/gpu-services.sh and the gpu_servers adapters),
  2. links/copies a prepared model dataset into /kaggle/temp/gpu-models,
  3. starts ComfyUI, FunASR, VoxCPM2 and Ollama through gpu-services.sh,
  4. exposes them on one Cloudflare Tunnel with path routing
     (/comfyui, /asr, /tts, /ollama, /health),
  5. polls the Worker's lease endpoint and exits itself when the Worker stops
     it or the box has been idle, so the weekly GPU quota is not burned by a
     warm tunnel with no traffic.

With KELASKA_APP_MODE=1 the kernel also runs the prebuilt standalone Next.js
app (deployed from the model dataset) behind a second tunnel, so the browser's
SPA has an API backend while the GPU services are on the same 2x T4 box.

APP_MODE also starts OmniRoute (`npm i omniroute`, prebuilt into the model
dataset by deploy/scripts/package-omniroute.sh) with its dashboard on
127.0.0.1:20128.
Nothing is installed at boot: the package tree is copied out of the dataset,
and its preconfigured SQLite data dir (provider connections, API keys) is
copied too. The app then boots openmaic.kaggle.omniroute.yml with
`omniroute:auto` in the chat slots and Gemini as the fallback.

OmniRoute does not get a tunnel of its own: `omniroute.riau.ai` is an ingress
rule on the operator's general Cloudflare Tunnel (`900afb81…` on the live
deployment), together with webmin.riau.ai and the other dashboards. That is a
separate connector from `api.`/`gpu.`, so APP_MODE starts it beside them when
`KELASKA_GENERAL_TUNNEL_TOKEN` is present. Without that secret the hostname
only answers while another host keeps the general tunnel alive, which looks
like "OmniRoute is down" even though 127.0.0.1:20128 is healthy.

Required Kaggle Secrets (Secrets -> Add new secret):
  KELASKA_GPU_TUNNEL_TOKEN   token of the named Cloudflare Tunnel for gpu.
  KELASKA_GPU_LEASE_KEY      same value as the Worker's GPU_LEASE_KEY.
  APP_MODE additionally:
    KELASKA_APP_TUNNEL_TOKEN  named tunnel for app.kelaska.riau.ai -> :3000
    KELASKA_GENERAL_TUNNEL_TOKEN  optional; general tunnel that owns
                              omniroute.riau.ai/webmin.riau.ai, started beside
                              the app tunnel so the gateway URL stays reachable
    KELASKA_ENV_B64           base64 of the production .env.local
    KELASKA_OPENMAIC_YML_B64  optional; overrides both shipped manifests
    KELASKA_LLMRIAU_API_KEY   optional; key for the llm.riau.ai LLM gateway.
                              Also accepted as LLMRIAU_API_KEY. When absent
                              (and not already in KELASKA_ENV_B64) the kernel
                              writes openmaic.kaggle.google.yml instead of
                              openmaic.kaggle.yml, so a deployment without
                              the key still boots.
    KELASKA_APP_MODE          "1" enables APP_MODE when no env var is set
    KELASKA_OMNIROUTE_API_KEY          OmniRoute API key the app sends; also
                                       accepted as OMNIROUTE_API_KEY or a line
                                       in KELASKA_ENV_B64. Without it the app
                                       keeps the riau/Gemini manifest.
    KELASKA_OMNIROUTE_JWT_SECRET       server session signing key (>= 32 chars)
    KELASKA_OMNIROUTE_API_KEY_SECRET   validates the API keys stored in the data
                                       dir; must match the one the data artifact
                                       was created with
    KELASKA_OMNIROUTE_INITIAL_PASSWORD optional dashboard password; when unset
                                       a random one is generated and written to
                                       <data-dir>/admin-password (600)

Optional Kaggle Secrets / environment:
  KELASKA_REPO_URL           default https://github.com/ade-karya/KelasKA.git
  KELASKA_REPO_REF           default Colab
  KELASKA_GPU_SERVICES       default comfyui,funasr,voxcpm,ollama
  KELASKA_GPU_DATASET_DIR    default: first /kaggle/input/* with model dirs
  KELASKA_APP_ARTIFACT_DIR   default <model-dataset>/app (prebuilt standalone app)
  KELASKA_APP_ARCHIVE        default <model-dataset>/app.bin (gzipped tar artifact)
  KELASKA_OMNIROUTE_ENABLED  default on in APP_MODE; "0" disables it
  KELASKA_OMNIROUTE_ARTIFACT_DIR  default <model-dataset>/omniroute
  KELASKA_OMNIROUTE_ARCHIVE  default <model-dataset>/omniroute.bin (gzipped tar artifact)
  KELASKA_OMNIROUTE_DATA_ARTIFACT_DIR  default <artifact>/data or <model-dataset>/omniroute-data
"""

from __future__ import annotations

import asyncio
import base64
import json
import os
import re
import secrets
import shutil
import signal
import socket
import sqlite3
import subprocess
import sys
import tarfile
import time
import urllib.error
import urllib.request
from pathlib import Path

REPO_URL = os.environ.get("KELASKA_REPO_URL", "https://github.com/ade-karya/KelasKA.git")
REPO_REF = os.environ.get("KELASKA_REPO_REF", "Colab")
SRC_DIR = Path(os.environ.get("KELASKA_SRC_DIR", "/kaggle/temp/KelasKA-src"))
GPU_DIR = Path(os.environ.get("KELASKA_GPU_DIR", "/kaggle/temp/gpu-models"))
LEASE_URL = os.environ.get(
    "KELASKA_GPU_LEASE_URL", "https://kelaska.riau.ai/__kelaska/gpu/lease"
)
LEASE_SECONDS = int(os.environ.get("KELASKA_GPU_LEASE_SECONDS", "60"))
MAX_RUNTIME_SECONDS = int(os.environ.get("KELASKA_GPU_MAX_RUNTIME", "42000"))  # 11h40m
PROXY_PORT = int(os.environ.get("KELASKA_GPU_PROXY_PORT", "8790"))
# Required secrets share one retry budget: the Kaggle secrets service can be
# unavailable for the first minutes of a batch session (observed 2026-11-29:
# one secret recovered after ~2 min, the next stayed down for 10 min).
SECRET_RETRY_SECONDS = int(os.environ.get("KELASKA_SECRET_RETRY_SECONDS", "1800"))
SECRET_RETRY_MAX_DELAY = int(os.environ.get("KELASKA_SECRET_RETRY_MAX_DELAY", "60"))


def parse_flag(value: str) -> bool:
    return value.strip().lower() in {"1", "true", "yes"}


# With APP_MODE on, the same kernel also runs the standalone Next.js app on
# :3000 (behind its own tunnel) so the SPA's /api/* calls have a live backend.
# A Kaggle Secret can enable it too (see main()); env still takes precedence.
APP_MODE = parse_flag(os.environ.get("KELASKA_APP_MODE", ""))
APP_PORT = 3000
APP_DIR = Path(os.environ.get("KELASKA_APP_DIR", "/kaggle/temp/kelaska-app"))
# OmniRoute is the app-mode chat gateway. It is on by default with APP_MODE and
# can be turned off (KELASKA_OMNIROUTE_ENABLED=0) on a box that should only run
# the llm.riau.ai manifest.
OMNIROUTE_ENABLED = os.environ.get("KELASKA_OMNIROUTE_ENABLED", "").strip().lower() not in {
    "0",
    "false",
    "no",
    "off",
}
OMNIROUTE_PORT = int(os.environ.get("KELASKA_OMNIROUTE_PORT", "20128"))
OMNIROUTE_DIR = Path(os.environ.get("KELASKA_OMNIROUTE_DIR", "/kaggle/temp/omniroute"))
OMNIROUTE_DATA_DIR = Path(
    os.environ.get("KELASKA_OMNIROUTE_DATA", "/kaggle/temp/omniroute-data")
)
OMNIROUTE_HEALTH_TIMEOUT = int(os.environ.get("KELASKA_OMNIROUTE_HEALTH_TIMEOUT", "240"))
OMNIROUTE_DATA_PATH = OMNIROUTE_DATA_DIR
OMNIROUTE_ACTIVE = False
SERVICES = [
    name.strip()
    for name in os.environ.get("KELASKA_GPU_SERVICES", "comfyui,funasr,voxcpm,ollama").split(",")
    if name.strip()
]
PORTS = {"comfyui": 8188, "funasr": 8000, "voxcpm": 8001, "ollama": 11434}

CHILDREN: list[subprocess.Popen] = []
READY = False
STOP_REQUESTED = False
CLEANED = False


def log(message: str) -> None:
    print(f"[kelaska-gpu] {time.strftime('%H:%M:%S')} {message}", flush=True)


def secret(name: str, default: str = "", retries: int | None = None) -> str:
    value = os.environ.get(name, "")
    if value:
        return value
    # The secrets service can be unavailable right after a new kernel starts
    # ("Connection error trying to communicate with service"). It killed a real
    # GPU session on 2026-11-26 after 18 s of retries, a ten-minute window still
    # lost the 2026-11-29 run (the tunnel token recovered after ~2 min, the
    # lease key stayed down for another 10 min), so required secrets share one
    # startup budget instead of each retrying on its own. Give up immediately
    # when Kaggle says the secret does not exist: that is configuration, not an
    # outage. Optional flags pass retries=0 for a single attempt so an unset
    # secret never stalls a GPU-only start.
    if retries == 0:
        deadline = time.monotonic()
    elif retries is None:
        deadline = time.monotonic() + SECRET_RETRY_SECONDS
    else:
        deadline = time.monotonic() + retries * SECRET_RETRY_MAX_DELAY
    delay = 3
    attempt = 0
    while True:
        attempt += 1
        try:
            from kaggle_secrets import UserSecretsClient  # type: ignore

            value = UserSecretsClient().get_secret(name) or default
            if value:
                return value
            # The secret resolved to an empty value: retrying cannot help.
            return default
        except Exception as error:  # local dry run without the Kaggle runtime
            message = str(error)
            missing = "No user secrets exist" in message or "does not exist" in message
            if missing:
                log(f"secret {name} is not set: {message}")
                return default
            remaining = deadline - time.monotonic()
            if remaining <= 0:
                log(f"secret {name} unavailable after {attempt} attempts: {message}")
                return default
            wait = min(delay, max(1, int(remaining)))
            log(f"secret {name} attempt {attempt} failed: {message}; retrying in {wait}s")
            time.sleep(wait)
            delay = min(delay * 2, SECRET_RETRY_MAX_DELAY)


def env_value(text: str, name: str) -> str:
    """The last non-empty NAME=value in a .env.local-style text (empty if absent)."""
    value = ""
    for match in re.finditer(rf"^{re.escape(name)}=(.*)$", text, re.MULTILINE):
        candidate = match.group(1).strip()
        if len(candidate) >= 2 and candidate[0] == candidate[-1] and candidate[0] in "\"'":
            candidate = candidate[1:-1]
        value = candidate
    return value


def run(
    *args: str,
    check: bool = True,
    cwd: Path | None = None,
    logfile: Path | None = None,
) -> subprocess.CompletedProcess:
    log("$ " + " ".join(args))
    sink = open(logfile, "ab") if logfile else subprocess.DEVNULL
    try:
        return subprocess.run(
            args, check=check, cwd=str(cwd) if cwd else None, stdout=sink, stderr=subprocess.STDOUT
        )
    finally:
        if logfile:
            sink.close()


def port_open(port: int) -> bool:
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as sock:
        sock.settimeout(1)
        return sock.connect_ex(("127.0.0.1", port)) == 0


def find_dataset_dir() -> Path | None:
    configured = os.environ.get("KELASKA_GPU_DATASET_DIR")
    if configured:
        return Path(configured) if Path(configured).is_dir() else None
    root = Path("/kaggle/input")
    if not root.is_dir():
        return None
    candidates = sorted(root.iterdir())
    # Prefer a mount with model weights so a gateway/app-only dataset never
    # shadows the weight cache on a box that has both.
    for name in ("comfyui", "ollama"):
        for candidate in candidates:
            if (candidate / name).is_dir():
                return candidate
    # kelaska-gpu-models started as a small dataset with no weights at all; a
    # mount carrying only the gateway (or the prebuilt app) must still be
    # found, otherwise OmniRoute silently falls back to Gemini.
    for name in (
        "omniroute",
        "omniroute-data",
        "omniroute.bin",
        "omniroute.tar.gz",
        "omniroute.tar",
        "omniroute.tgz",
        "app.bin",
        "app.tar.gz",
        "app.tar",
        "app.tgz",
        "app",
    ):
        for candidate in candidates:
            if (candidate / name).exists():
                return candidate
    return None


# ------------------------------------------------------------------ repo
def prepare_repo() -> None:
    if (SRC_DIR / ".git").is_dir():
        run("git", "-C", str(SRC_DIR), "fetch", "origin", REPO_REF, logfile=GPU_DIR / "logs" / "git.log")
        run(
            "git", "-C", str(SRC_DIR), "reset", "--hard", f"origin/{REPO_REF}",
            logfile=GPU_DIR / "logs" / "git.log",
        )
        return
    SRC_DIR.parent.mkdir(parents=True, exist_ok=True)
    run(
        "git", "clone", "--depth", "1", "--branch", REPO_REF, REPO_URL, str(SRC_DIR),
        logfile=GPU_DIR / "logs" / "git.log",
    )


def prepare_models() -> None:
    dataset = find_dataset_dir()
    if not dataset:
        log("no prepared model dataset found; gpu-services.sh will download weights")
        return
    log(f"model dataset: {dataset}")
    (GPU_DIR / "logs").mkdir(parents=True, exist_ok=True)
    os.environ["GPU_MODEL_CACHE"] = str(dataset)


# ------------------------------------------------------------- omniroute
def omniroute_expected_version() -> str:
    """The stable version pinned in deploy/omniroute.version (bumped in git)."""
    try:
        return (SRC_DIR / "deploy/omniroute.version").read_text(encoding="utf-8").strip()
    except OSError:
        return ""


def omniroute_healthy() -> bool:
    try:
        with urllib.request.urlopen(
            f"http://127.0.0.1:{OMNIROUTE_PORT}/api/monitoring/health", timeout=3
        ) as response:
            return response.status == 200
    except Exception:
        return False


OMNIROUTE_REQUIRED_FILES = (
    "node_modules/omniroute/bin/omniroute.mjs",
    "node_modules/ws/package.json",
    "node_modules/tsx/package.json",
    "node_modules/better-sqlite3/package.json",
)


def omniroute_tree_complete(root: Path) -> bool:
    """True when the copied tree can actually serve requests.

    An interrupted extraction/copy leaves `node_modules/omniroute/package.json`
    behind long before the rest of the tree (e.g. `ws`) is written. Checking
    only that file boots a gateway that crashes on its first request, which
    looks like "omniroute.riau.ai is down" from the dashboard.
    """
    if not (root / "node").is_file():
        return False
    return all((root / name).exists() for name in OMNIROUTE_REQUIRED_FILES)


def extract_archive(archive: Path, destination: Path, what: str = "archive") -> bool:
    """Extract a single-file dataset artifact, rejecting paths outside it.

    The documented artifacts are one `omniroute.bin` / `app.bin` file instead
    of a directory: Kaggle's dataset processor unpacks archives by extension
    and drops a version that expands to many files (the ~150k-file OmniRoute
    node_modules tree never persisted as a directory, its auto-zip or a plain
    `.tar.gz`; the identical bytes named `.bin` did, and a 191 MB `app.zip`
    of 13.7k files vanished the same way on 2026-12-10). Each file is a
    gzipped tar with the tree contents at its root (tar -C <artifact> .),
    which `r:*` detects by magic and extracts directly.
    """
    destination.mkdir(parents=True, exist_ok=True)
    root = destination.resolve()
    try:
        with tarfile.open(archive, "r:*") as bundle:
            for member in bundle.getmembers():
                target = (root / member.name).resolve()
                if target != root and root not in target.parents:
                    log(f"{what} archive contains an unsafe path: {member.name}")
                    return False
            try:
                bundle.extractall(root, filter="data")
            except TypeError:  # Python < 3.12 has no extraction filter.
                bundle.extractall(root)
    except (OSError, EOFError, tarfile.TarError) as error:
        log(f"could not extract {what} archive {archive}: {error}")
        return False
    return True


def extract_omniroute_archive(archive: Path, destination: Path) -> bool:
    return extract_archive(archive, destination, "OmniRoute")


def prepare_omniroute() -> bool:
    """Copy or extract the prebuilt OmniRoute tree out of the dataset.

    `npm install` would cost minutes on a cold 2 vCPU container for a ~3 GB
    tree plus a native better-sqlite3 build, so it runs once on the operator
    host (deploy/scripts/package-omniroute.sh) and ships as a dataset
    subfolder, or as `<model-dataset>/omniroute.bin` when the directory has
    too many files for Kaggle's dataset processor. The artifact includes the
    Node runtime that installed the native module, so the kernel's own Node
    version cannot break it.
    """
    global OMNIROUTE_DATA_PATH
    dataset = find_dataset_dir()
    artifact = Path(os.environ.get("KELASKA_OMNIROUTE_ARTIFACT_DIR", "") or "")
    if not (artifact / "node_modules/omniroute/package.json").is_file():
        candidate = dataset / "omniroute" if dataset else None
        if candidate and (candidate / "node_modules/omniroute/package.json").is_file():
            artifact = candidate

    archive = Path(os.environ.get("KELASKA_OMNIROUTE_ARCHIVE", "") or "")
    if not archive.is_file() and dataset:
        for name in (
            "omniroute.bin",
            "omniroute.tar.gz",
            "omniroute.tar",
            "omniroute.tgz",
        ):
            if (dataset / name).is_file():
                archive = dataset / name
                break

    staging = OMNIROUTE_DIR.with_name(OMNIROUTE_DIR.name + ".new")
    try:
        if (artifact / "node_modules/omniroute/package.json").is_file():
            log(f"OmniRoute artifact: {artifact}")
            if staging.exists():
                shutil.rmtree(staging)
            # symlinks=True: same dangling-link hazard as prepare_app
            # (ported from deploy/kaggle b23117e4).
            shutil.copytree(artifact, staging, symlinks=True)
        elif archive.is_file():
            log(f"OmniRoute archive: {archive}")
            if staging.exists():
                shutil.rmtree(staging)
            if not extract_omniroute_archive(archive, staging):
                return False
        else:
            log("no OmniRoute artifact in the model dataset; skipping the gateway")
            return False
        # Stage first, verify, then swap: a killed kernel must not leave a
        # partial tree that the next `prepare_omniroute` call mistakes for a
        # finished artifact.
        if not omniroute_tree_complete(staging):
            log("OmniRoute artifact tidak lengkap (dependency runtime hilang); gateway dilewati")
            return False
        if OMNIROUTE_DIR.exists():
            shutil.rmtree(OMNIROUTE_DIR)
        staging.rename(OMNIROUTE_DIR)
    finally:
        if staging.exists():
            shutil.rmtree(staging, ignore_errors=True)

    package_path = OMNIROUTE_DIR / "node_modules/omniroute/package.json"
    if not package_path.is_file():
        log(f"OmniRoute artifact has no {package_path.name}; skipping the gateway")
        return False
    package = json.loads(package_path.read_text(encoding="utf-8"))
    installed = str(package.get("version", "unknown"))
    expected = omniroute_expected_version()
    log(f"OmniRoute version: {installed}")
    if expected and installed != expected:
        log(
            f"OmniRoute v{installed} differs from the pinned v{expected} in "
            "deploy/omniroute.version; refresh the dataset artifact with "
            "deploy/scripts/package-omniroute.sh"
        )

    runtime = OMNIROUTE_DIR / "node"
    if runtime.is_file():
        runtime.chmod(0o755)

    # Provider connections and API keys live in SQLite. A data dir shipped in
    # the artifact or beside it in the dataset makes every session start with
    # the same configuration instead of a blank dashboard.
    bundled = OMNIROUTE_DIR / "data"
    data_artifact = Path(os.environ.get("KELASKA_OMNIROUTE_DATA_ARTIFACT_DIR", "") or "")
    if not (data_artifact / "storage.sqlite").is_file():
        dataset = find_dataset_dir()
        candidate = dataset / "omniroute-data" if dataset else None
        if candidate and (candidate / "storage.sqlite").is_file():
            data_artifact = candidate
    if bundled.is_dir():
        OMNIROUTE_DATA_PATH = bundled
    elif (data_artifact / "storage.sqlite").is_file():
        if OMNIROUTE_DATA_DIR.exists():
            shutil.rmtree(OMNIROUTE_DATA_DIR)
        shutil.copytree(data_artifact, OMNIROUTE_DATA_DIR)
        OMNIROUTE_DATA_PATH = OMNIROUTE_DATA_DIR
    else:
        OMNIROUTE_DATA_DIR.mkdir(parents=True, exist_ok=True)
        OMNIROUTE_DATA_PATH = OMNIROUTE_DATA_DIR
        log("no OmniRoute data artifact; starting with an empty configuration")
    log(f"OmniRoute data dir: {OMNIROUTE_DATA_PATH}")
    return True


def omniroute_has_password() -> bool:
    """True when the data dir already stores a dashboard password hash."""
    database = OMNIROUTE_DATA_PATH / "storage.sqlite"
    if not database.is_file():
        return False
    connection = None
    try:
        connection = sqlite3.connect(f"file:{database}?mode=ro", uri=True)
        row = connection.execute(
            "SELECT value FROM key_value WHERE namespace='settings' AND key='password'"
        ).fetchone()
    except sqlite3.Error as error:
        log(f"could not read the OmniRoute settings database: {error}")
        return False
    finally:
        if connection is not None:
            connection.close()
    if not row or not isinstance(row[0], str):
        return False
    # Stored values are JSON-encoded by OmniRoute; a hash is a bcrypt string.
    return "$2" in row[0]


def session_persist_script() -> Path | None:
    candidate = SRC_DIR / "scripts/session-persist.py"
    return candidate if candidate.is_file() else None


def persist_configured() -> bool:
    return bool(os.environ.get("SUPABASE_URL")) and bool(
        os.environ.get("SUPABASE_SERVICE_ROLE_KEY")
        or os.environ.get("SUPABASE_SECRET_KEY")
    )


def load_env_snapshot() -> None:
    """Apply KELASKA_ENV_B64 to os.environ for a manually started kernel.

    The Vercel wake function injects the same JSON before the first cell; a
    kernel started by hand only gets the Kaggle Secret, so decode it here.
    Existing variables win (Kaggle Secrets are the operator override).
    """
    encoded = os.environ.get("KELASKA_ENV_B64", "")
    if not encoded:
        encoded = secret("KELASKA_ENV_B64", retries=0)
    if not encoded:
        return
    try:
        text = base64.b64decode(encoded).decode("utf-8", "replace")
    except Exception as error:  # noqa: BLE001
        log(f"KELASKA_ENV_B64 could not be decoded: {type(error).__name__}")
        return
    for line in text.splitlines():
        line = line.strip()
        if not line or line.startswith("#"):
            continue
        if line.startswith("export "):
            line = line[7:].strip()
        if "=" not in line:
            continue
        key, value = line.split("=", 1)
        key = key.strip()
        value = value.strip()
        if len(value) >= 2 and value[0] in {'"', "'"} and value[-1] == value[0]:
            value = value[1:-1]
        if key:
            os.environ.setdefault(key, value)


def restore_omniroute_snapshot() -> None:
    """Restore the latest Supabase snapshot before OmniRoute reads its DB."""
    script = session_persist_script()
    if not script or not persist_configured():
        return
    env = os.environ.copy()
    env["KELASKA_OMNIROUTE_DATA"] = str(OMNIROUTE_DATA_PATH)
    log("restoring the OmniRoute data snapshot from Supabase")
    try:
        result = subprocess.run(
            [
                sys.executable,
                str(script),
                "restore",
                "omniroute",
                "--dest",
                str(OMNIROUTE_DATA_PATH),
            ],
            env=env,
            capture_output=True,
            text=True,
            timeout=240,
        )
        if result.returncode == 0:
            log("OmniRoute data snapshot restored")
        else:
            log("no OmniRoute snapshot yet; using the local/artifact data")
    except Exception as error:  # noqa: BLE001 - persistence must not block boot
        log(f"OmniRoute snapshot restore skipped: {type(error).__name__}: {error}")


def start_persistence_loop() -> None:
    """Snapshot OmniRoute every KELASKA_PERSIST_INTERVAL seconds."""
    script = session_persist_script()
    if not script or not persist_configured():
        return
    env = os.environ.copy()
    env["KELASKA_OMNIROUTE_DATA"] = str(OMNIROUTE_DATA_PATH)
    logfile = (GPU_DIR / "logs" / "session-persist.log").open("ab")
    child = subprocess.Popen(
        [
            sys.executable,
            str(script),
            "loop",
            "--interval",
            os.environ.get("KELASKA_PERSIST_INTERVAL", "300"),
        ],
        env=env,
        stdout=logfile,
        stderr=subprocess.STDOUT,
        stdin=subprocess.DEVNULL,
    )
    CHILDREN.append(child)
    log("session persistence loop started")


def start_watchdog() -> None:
    """Keep OmniRoute, the snapshot loop and the public connector alive.

    PM2 is not used in app mode, so a crashed gateway would otherwise stay
    down until Kaggle ends the session.
    """
    script = SRC_DIR / "scripts/session-watchdog.sh"
    if not script.is_file():
        return
    env = os.environ.copy()
    env["KELASKA_OMNIROUTE_DATA"] = str(OMNIROUTE_DATA_PATH)
    env["KELASKA_WATCHDOG_LOG"] = str(GPU_DIR / "logs" / "session-watchdog.log")
    logfile = (GPU_DIR / "logs" / "session-watchdog.log").open("ab")
    child = subprocess.Popen(
        ["bash", str(script)],
        env=env,
        stdout=logfile,
        stderr=subprocess.STDOUT,
        stdin=subprocess.DEVNULL,
    )
    CHILDREN.append(child)
    log("session watchdog started")


def start_omniroute() -> bool:
    """Start the OmniRoute dashboard on loopback and wait for its health route."""
    global OMNIROUTE_ACTIVE
    cli = OMNIROUTE_DIR / "node_modules/omniroute/bin/omniroute.mjs"
    if not cli.is_file():
        log("OmniRoute CLI missing after copy; skipping the gateway")
        return False

    runtime = OMNIROUTE_DIR / "node"
    if runtime.is_file():
        runtime.chmod(0o755)
    else:
        system_node = shutil.which("node")
        if not system_node:
            log("no bundled node and no system node; skipping OmniRoute")
            return False
        runtime = Path(system_node)

    env = os.environ.copy()
    env.update(
        {
            "DATA_DIR": str(OMNIROUTE_DATA_PATH),
            # The omniroute. hostname is public: the SPA sends the user's
            # OmniRoute key from the browser, which cannot carry a Cloudflare
            # Access service token, so API-key enforcement must stay on.
            "REQUIRE_API_KEY": env.get("REQUIRE_API_KEY", "true"),
            "OMNIROUTE_SERVER_HOST": "127.0.0.1",
            "PORT": str(OMNIROUTE_PORT),
            "NODE_ENV": "production",
        }
    )
    jwt_secret = env.get("JWT_SECRET", "") or secret(
        "KELASKA_OMNIROUTE_JWT_SECRET", retries=0
    )
    if not jwt_secret:
        jwt_secret = secrets.token_urlsafe(48)
        log("KELASKA_OMNIROUTE_JWT_SECRET is not set; generated an ephemeral JWT_SECRET")
    env["JWT_SECRET"] = jwt_secret

    # API_KEY_SECRET is what makes the keys stored in DATA_DIR verifiable: a
    # data artifact created with a different value cannot be reused, so warn
    # instead of silently generating a throwaway secret beside an existing
    # database.
    api_key_secret = env.get("API_KEY_SECRET", "") or secret(
        "KELASKA_OMNIROUTE_API_KEY_SECRET", retries=0
    )
    if not api_key_secret:
        api_key_secret = secrets.token_urlsafe(48)
        log("KELASKA_OMNIROUTE_API_KEY_SECRET is not set; generated an ephemeral value")
        if (OMNIROUTE_DATA_PATH / "storage.sqlite").is_file():
            log(
                "WARNING: a data artifact exists but KELASKA_OMNIROUTE_API_KEY_SECRET is "
                "unset; its stored API keys were created with a different secret"
            )
    env["API_KEY_SECRET"] = api_key_secret

    # The dashboard is reachable on the public hostname, so a fresh data dir
    # must never be left without a password: anyone could claim the first-run
    # wizard. An operator-supplied secret wins; a password already stored in
    # DATA_DIR always takes precedence over it, and the generated fallback is
    # written beside the data so the operator can read it back.
    initial_password = env.get("INITIAL_PASSWORD", "") or secret(
        "KELASKA_OMNIROUTE_INITIAL_PASSWORD", retries=0
    )
    if not initial_password and not omniroute_has_password():
        password_file = OMNIROUTE_DATA_PATH / "admin-password"
        if password_file.is_file() and password_file.read_text(encoding="utf-8").strip():
            initial_password = password_file.read_text(encoding="utf-8").strip()
        else:
            initial_password = secrets.token_urlsafe(24)
            password_file.parent.mkdir(parents=True, exist_ok=True)
            password_file.write_text(initial_password + "\n", encoding="utf-8")
            password_file.chmod(0o600)
            log(f"generated the OmniRoute dashboard password: {password_file}")
    if initial_password:
        env["INITIAL_PASSWORD"] = initial_password

    log(f"starting OmniRoute on 127.0.0.1:{OMNIROUTE_PORT}")
    logfile = (GPU_DIR / "logs" / "omniroute.log").open("ab")
    child = subprocess.Popen(
        [
            str(runtime),
            str(cli),
            "serve",
            "--port",
            str(OMNIROUTE_PORT),
            "--no-open",
            "--no-tray",
        ],
        cwd=str(OMNIROUTE_DIR),
        env=env,
        stdout=logfile,
        stderr=subprocess.STDOUT,
        stdin=subprocess.DEVNULL,
    )
    CHILDREN.append(child)
    deadline = time.time() + OMNIROUTE_HEALTH_TIMEOUT
    while time.time() < deadline:
        if child.poll() is not None:
            log("OmniRoute exited during startup; see logs/omniroute.log")
            return False
        if omniroute_healthy():
            OMNIROUTE_ACTIVE = True
            log(f"OmniRoute is healthy on :{OMNIROUTE_PORT}")
            return True
        time.sleep(2)
    log(f"OmniRoute was not healthy in {OMNIROUTE_HEALTH_TIMEOUT}s; see logs/omniroute.log")
    child.terminate()
    return False


def start_services() -> None:
    args = [
        "bash", "scripts/gpu-services.sh",
        "--dir", str(GPU_DIR),
        "--only", ",".join(SERVICES),
    ]
    log("installing/starting GPU services (this can take 10+ minutes on a cold kernel)")
    result = run(*args, check=False, cwd=SRC_DIR, logfile=GPU_DIR / "logs" / "gpu-services.log")
    if result.returncode != 0:
        log(f"gpu-services.sh exited {result.returncode}; see logs/gpu-services.log")
    state = GPU_DIR / "gpu-services.env"
    if state.exists():
        log(state.read_text(encoding="utf-8").strip())


# ------------------------------------------------------------------ app
def prepare_app() -> None:
    """Install the prebuilt standalone app from the dataset into APP_DIR.

    Building Next.js here would cost 10-15 minutes on a Kaggle kernel, so the
    artifact is produced once by deploy/scripts/package-kaggle-app.sh and
    mounted in the model dataset, either as an `app/` subfolder or as a
    single gzipped tar named `app.bin` (the form Kaggle's dataset processor
    keeps; see extract_archive). Either way it is staged, verified and only
    then swapped into APP_DIR, so an interrupted copy/extraction cannot
    leave a half-written app behind.
    """
    artifact = Path(os.environ.get("KELASKA_APP_ARTIFACT_DIR", "") or "")
    archive = Path(os.environ.get("KELASKA_APP_ARCHIVE", "") or "")
    dataset = find_dataset_dir()
    if not (artifact / "server.js").is_file():
        candidate = dataset / "app" if dataset else None
        if candidate and (candidate / "server.js").is_file():
            artifact = candidate
    if not archive.is_file() and dataset:
        for name in ("app.bin", "app.tar.gz", "app.tar", "app.tgz"):
            if (dataset / name).is_file():
                archive = dataset / name
                break

    staging = APP_DIR.with_name(APP_DIR.name + ".new")
    try:
        if (artifact / "server.js").is_file():
            log(f"app artifact: {artifact}")
            if staging.exists():
                shutil.rmtree(staging)
            # Keep symlinks as symlinks (ported from deploy/kaggle b23117e4):
            # Bun's isolated linker leaves `node_modules/.bun/node_modules/…`
            # links pointing at targets the Next tracer never copied, and a
            # link-following copy aborts on the dangling target.
            shutil.copytree(artifact, staging, symlinks=True)
        elif archive.is_file():
            log(f"app archive: {archive}")
            if staging.exists():
                shutil.rmtree(staging)
            if not extract_archive(archive, staging, "app"):
                raise SystemExit(f"could not extract app archive {archive}")
        else:
            raise SystemExit(
                "KELASKA_APP_MODE needs a prebuilt standalone app: "
                "put server.js in <model-dataset>/app, ship <model-dataset>/app.bin, "
                "or set KELASKA_APP_ARTIFACT_DIR / KELASKA_APP_ARCHIVE"
            )
        if not (staging / "server.js").is_file():
            raise SystemExit("app artifact is incomplete (server.js missing); refresh it with deploy/scripts/package-kaggle-app.sh")
        if APP_DIR.exists():
            shutil.rmtree(APP_DIR)
        staging.rename(APP_DIR)
    finally:
        if staging.exists():
            shutil.rmtree(staging, ignore_errors=True)

    env_b64 = secret("KELASKA_ENV_B64")
    if not env_b64:
        raise SystemExit("KELASKA_ENV_B64 must be set as a Kaggle Secret in APP_MODE")
    env_text = base64.b64decode(env_b64).decode("utf-8")
    # Behind the Worker, the app would otherwise mint sign-in redirects from
    # its own 0.0.0.0:3000 origin (see AUTH_PUBLIC_URL in deploy/README.md).
    if "AUTH_PUBLIC_URL=" not in env_text:
        env_text += "\nAUTH_PUBLIC_URL=https://kelaska.riau.ai\n"
    # The llm.riau.ai key may live in the snapshot or in its own Kaggle Secret;
    # inject it before writing so the gateway manifest can reference it.
    if not env_value(env_text, "LLMRIAU_API_KEY"):
        llm_key = secret("KELASKA_LLMRIAU_API_KEY", retries=0) or secret(
            "LLMRIAU_API_KEY", retries=0
        )
        if llm_key:
            env_text += f"\nLLMRIAU_API_KEY={llm_key}\n"
            log("injected LLMRIAU_API_KEY from Kaggle Secrets")
    # Same for OmniRoute: the key the app sends to 127.0.0.1:20128 belongs to a
    # dashboard-created API key, so an operator may keep it in the snapshot.
    if OMNIROUTE_ACTIVE and not env_value(env_text, "OMNIROUTE_API_KEY"):
        omniroute_key = secret("KELASKA_OMNIROUTE_API_KEY", retries=0) or secret(
            "OMNIROUTE_API_KEY", retries=0
        )
        if omniroute_key:
            env_text += f"\nOMNIROUTE_API_KEY={omniroute_key}\n"
            log("injected OMNIROUTE_API_KEY from Kaggle Secrets")
        else:
            log(
                "OmniRoute is running but no OMNIROUTE_API_KEY is configured; "
                "the app keeps the riau/Gemini manifest"
            )
    (APP_DIR / ".env.local").write_text(env_text, encoding="utf-8")

    yml_b64 = secret("KELASKA_OPENMAIC_YML_B64")
    if yml_b64:
        (APP_DIR / "openmaic.yml").write_text(
            base64.b64decode(yml_b64).decode("utf-8"), encoding="utf-8"
        )
        log("wrote openmaic.yml from KELASKA_OPENMAIC_YML_B64")
    else:
        # ${VAR} interpolation is fatal at boot, so a gateway manifest is only
        # safe when its key is present; otherwise ship the Gemini one.
        if OMNIROUTE_ACTIVE and env_value(env_text, "OMNIROUTE_API_KEY"):
            name = "openmaic.kaggle.omniroute.yml"
        elif env_value(env_text, "LLMRIAU_API_KEY"):
            name = "openmaic.kaggle.yml"
        else:
            name = "openmaic.kaggle.google.yml"
        shipped = SRC_DIR / "deploy/kaggle" / name
        if shipped.is_file():
            shutil.copy(shipped, APP_DIR / "openmaic.yml")
            log(f"wrote openmaic.yml from deploy/kaggle/{name}")


def start_app() -> None:
    """Run the standalone server in the same kernel as the GPU services."""
    bun = APP_DIR / "bun"
    if bun.is_file():
        bun.chmod(0o755)
        command = [str(bun), "server.js"]
    else:
        node = shutil.which("node")
        if not node:
            raise SystemExit("no bun in the app artifact and no node on PATH")
        command = [node, "server.js"]

    log("starting standalone app on 127.0.0.1:3000")
    logfile = (GPU_DIR / "logs" / "app.log").open("ab")
    child = subprocess.Popen(
        command,
        cwd=str(APP_DIR),
        env=os.environ.copy(),
        stdout=logfile,
        stderr=subprocess.STDOUT,
        stdin=subprocess.DEVNULL,
    )
    CHILDREN.append(child)
    for _ in range(120):
        if port_open(APP_PORT):
            log("app is listening on :3000")
            return
        if child.poll() is not None:
            raise SystemExit("app exited during startup; see logs/app.log")
        time.sleep(1)
    raise SystemExit("app did not open :3000 in 120 s; see logs/app.log")


# ------------------------------------------------------------------ proxy
def make_proxy_app():
    try:
        from aiohttp import ClientSession, ClientTimeout, web
    except ImportError:
        # Kaggle images normally ship aiohttp. If an image does not, installing
        # it here is a few seconds compared with the model downloads above.
        subprocess.run([sys.executable, "-m", "pip", "install", "-q", "aiohttp"], check=True)
        from aiohttp import ClientSession, ClientTimeout, web

    PREFIX_PORTS = {
        "/comfyui": PORTS["comfyui"],
        "/tts": PORTS["voxcpm"],
        "/asr": PORTS["funasr"],
        "/ollama": PORTS["ollama"],
    }

    async def health(request):
        services = {name: port_open(port) for name, port in PORTS.items() if name in SERVICES}
        if OMNIROUTE_ACTIVE:
            services["omniroute"] = port_open(OMNIROUTE_PORT)
        app_ready = (not APP_MODE) or port_open(APP_PORT)
        # The Worker flips gpu:status from this response. In APP_MODE it must
        # also prove the app is up before API traffic is sent to the session.
        # OmniRoute is reported but not gating: the app's slots fall back to
        # Gemini if the gateway dies, so a gateway crash must not mark the
        # whole session offline.
        ready = READY and app_ready
        response = {
            "ok": ready,
            "ready": ready,
            "port": PROXY_PORT,
            "services": services,
            "app": app_ready if APP_MODE else None,
            "omniroute": (port_open(OMNIROUTE_PORT) if OMNIROUTE_ACTIVE else None),
            "time": int(time.time()),
        }
        return web.json_response(response, status=200 if ready else 503)

    async def forward(request):
        path = request.path
        prefix = next(
            (candidate for candidate in PREFIX_PORTS if path == candidate or path.startswith(candidate + "/")),
            None,
        )
        if prefix is None:
            return web.json_response({"ok": False, "error": "unknown GPU path"}, status=404)
        suffix = path[len(prefix):] or "/"
        target = f"http://127.0.0.1:{PREFIX_PORTS[prefix]}{suffix}"
        if request.query_string:
            target += "?" + request.query_string

        headers = {
            name: value
            for name, value in request.headers.items()
            if name.lower() not in {"host", "content-length", "cf-access-client-id", "cf-access-client-secret"}
        }
        headers["x-kelaska-gpu-proxy"] = "1"
        body = await request.read() if request.method not in {"GET", "HEAD"} else None
        timeout = ClientTimeout(total=900, connect=10)
        session: ClientSession = request.app["session"]
        try:
            async with session.request(
                request.method, target, headers=headers, data=body, timeout=timeout
            ) as upstream:
                response_headers = {
                    name: value
                    for name, value in upstream.headers.items()
                    if name.lower() not in {"transfer-encoding", "content-encoding", "content-length"}
                }
                return web.Response(
                    body=await upstream.read(), status=upstream.status, headers=response_headers
                )
        except Exception as error:
            log(f"proxy {request.method} {path} -> {target}: {error}")
            return web.json_response({"ok": False, "error": str(error)}, status=502)

    app = web.Application(client_max_size=256 * 1024 * 1024)
    app["session"] = None
    app.router.add_get("/health", health)
    app.router.add_get("/healthz", health)
    for prefix in PREFIX_PORTS:
        app.router.add_route("*", prefix, forward)
        app.router.add_route("*", prefix + "/{tail:.*}", forward)

    async def on_startup(app):
        app["session"] = ClientSession()

    async def on_cleanup(app):
        session = app.get("session")
        if session:
            await session.close()

    app.on_startup.append(on_startup)
    app.on_cleanup.append(on_cleanup)
    return app


def start_proxy() -> None:
    from aiohttp import web

    log(f"starting GPU reverse proxy on 127.0.0.1:{PROXY_PORT}")
    # This runs in a daemon thread, not the main thread. aiohttp's default
    # handle_signals=True calls loop.add_signal_handler(), which raises
    # RuntimeError ("set_wakeup_fd only works in main thread") and kills the
    # proxy before it ever binds. SIGTERM is handled by main() instead.
    web.run_app(
        make_proxy_app(), host="127.0.0.1", port=PROXY_PORT, print=None, handle_signals=False
    )


def start_general_tunnel() -> None:
    """Publish the hostnames that live on the operator's general tunnel.

    `omniroute.riau.ai` (and webmin.riau.ai) are ingress rules on the general
    tunnel, not on the `api.`/`gpu.` connectors this kernel already starts.
    Without this connector an app-mode session answers 502 on the gateway URL
    even though OmniRoute is healthy on 127.0.0.1:20128.
    """
    if not APP_MODE:
        return
    token = secret("KELASKA_GENERAL_TUNNEL_TOKEN", retries=0)
    if not token:
        log("KELASKA_GENERAL_TUNNEL_TOKEN unset; omniroute.riau.ai needs another connector")
        return
    try:
        start_tunnel(
            token,
            "omniroute.riau.ai/webmin.riau.ai (general)",
            "cloudflared-general.log",
        )
    except Exception as error:
        # The gateway itself is loopback-only; a failed optional connector must
        # not take down the app and GPU services on this box.
        log(f"general tunnel failed: {error} (omniroute.riau.ai needs another connector)")
        return
    log("general tunnel started (omniroute./webmin. hostnames)")


def start_tunnel(token: str, label: str, logname: str) -> None:
    binary = Path("/usr/local/bin/cloudflared")
    if not binary.exists():
        arch = "amd64" if os.uname().machine in {"x86_64", "amd64"} else "arm64"
        url = f"https://github.com/cloudflare/cloudflared/releases/latest/download/cloudflared-linux-{arch}"
        log("downloading cloudflared")
        urllib.request.urlretrieve(url, "/kaggle/temp/cloudflared")
        binary = Path("/kaggle/temp/cloudflared")
        binary.chmod(0o755)
    log(f"starting cloudflared tunnel for {label}")
    logfile = (GPU_DIR / "logs" / logname).open("ab")
    child = subprocess.Popen(
        [str(binary), "tunnel", "--no-autoupdate", "run", "--token", token],
        stdout=logfile,
        stderr=subprocess.STDOUT,
        stdin=subprocess.DEVNULL,
    )
    CHILDREN.append(child)
    time.sleep(5)
    if child.poll() is not None:
        raise RuntimeError(f"cloudflared for {label} exited immediately; see logs/{logname}")


# ------------------------------------------------------------------ lease
def lease(lease_key: str) -> dict:
    request = urllib.request.Request(
        LEASE_URL,
        headers={"x-kelaska-gpu-key": lease_key, "accept": "application/json"},
        method="GET",
    )
    with urllib.request.urlopen(request, timeout=20) as response:
        return json.loads(response.read().decode("utf-8"))


def cleanup(signum=None, frame=None) -> None:
    global CLEANED
    if CLEANED:
        return
    CLEANED = True
    log("shutting down GPU services, OmniRoute and tunnels")
    for child in CHILDREN:
        if child.poll() is None:
            child.send_signal(signal.SIGTERM)
    for child in CHILDREN:
        try:
            child.wait(timeout=15)
        except subprocess.TimeoutExpired:
            child.kill()
    # gpu-services.sh leaves one pid file per service. Kill only those PIDs;
    # a broad `pkill -f` would also match the kernel process itself.
    for pid_file in (GPU_DIR / "pids").glob("*.pid"):
        try:
            pid = int(pid_file.read_text(encoding="utf-8").strip())
            os.kill(pid, signal.SIGTERM)
        except (ValueError, OSError, FileNotFoundError):
            pass


def request_stop(signum=None, frame=None) -> None:
    """Kaggle stops a session with SIGTERM. Record it and let the main loop
    leave normally: a handler that only kills the children leaves the kernel
    process (and the GPU quota clock) running until Kaggle force-kills it."""
    global STOP_REQUESTED
    STOP_REQUESTED = True
    log(f"received signal {signum}; stopping after the current lease interval")


def main() -> None:
    global APP_MODE, READY
    load_env_snapshot()
    if not APP_MODE and parse_flag(secret("KELASKA_APP_MODE", retries=0)):
        APP_MODE = True
        log("APP_MODE enabled via Kaggle Secret")
    started_at = time.time()
    (GPU_DIR / "logs").mkdir(parents=True, exist_ok=True)

    tunnel_token = secret("KELASKA_GPU_TUNNEL_TOKEN")
    lease_key = secret("KELASKA_GPU_LEASE_KEY")
    if not tunnel_token or not lease_key:
        raise SystemExit(
            "KELASKA_GPU_TUNNEL_TOKEN and KELASKA_GPU_LEASE_KEY must be set as Kaggle Secrets"
        )
    app_token = secret("KELASKA_APP_TUNNEL_TOKEN") if APP_MODE else ""
    if APP_MODE and not app_token:
        raise SystemExit("KELASKA_APP_TUNNEL_TOKEN must be set as a Kaggle Secret in APP_MODE")

    signal.signal(signal.SIGTERM, request_stop)
    signal.signal(signal.SIGINT, request_stop)

    prepare_repo()
    prepare_models()
    if APP_MODE:
        if OMNIROUTE_ENABLED and prepare_omniroute():
            restore_omniroute_snapshot()
            start_omniroute()
            start_persistence_loop()
        prepare_app()
        start_app()
        start_watchdog()
    start_services()

    import threading

    threading.Thread(target=start_proxy, name="gpu-proxy", daemon=True).start()
    for _ in range(30):
        if port_open(PROXY_PORT):
            break
        time.sleep(1)
    # The Worker's /health is what flips gpu:status to online. A single ready
    # service must not do that: an image/TTS request would then hit a box
    # whose ComfyUI or VoxCPM never came up.
    READY = all(port_open(PORTS[name]) for name in SERVICES)
    missing = [name for name in SERVICES if not port_open(PORTS[name])]
    log(f"services ready: {READY}" + (f" (missing: {', '.join(missing)})" if missing else ""))

    start_tunnel(tunnel_token, "gpu.kelaska.riau.ai", "cloudflared.log")
    if APP_MODE:
        start_tunnel(app_token, "app.kelaska.riau.ai", "cloudflared-app.log")
        # omniroute.riau.ai/webmin.riau.ai are ingresses on the general tunnel,
        # not on this kernel's api. connector.
        start_general_tunnel()

    log(f"entering lease loop ({LEASE_SECONDS}s); lease endpoint {LEASE_URL}")
    while not STOP_REQUESTED:
        if time.time() - started_at > MAX_RUNTIME_SECONDS:
            log("maximum runtime reached; exiting to free GPU quota")
            break
        if not READY and all(port_open(PORTS[name]) for name in SERVICES):
            READY = True
            log("all services became ready")
        try:
            answer = lease(lease_key)
            if not answer.get("keepAlive", True):
                log(f"Worker asked to stop: {answer.get('reason')}")
                break
        except Exception as error:
            # A Worker outage must not strand a GPU box forever; the max
            # runtime above is the backstop. Keep serving while it is down.
            log(f"lease check failed (continuing): {error}")
        # Sleep in short slices: PEP 475 restarts a single long time.sleep()
        # after a signal handler returns, so SIGTERM could otherwise be ignored
        # for a whole lease interval and Kaggle would SIGKILL us before
        # cleanup() gets to release the tunnel and service PIDs.
        for _ in range(max(1, LEASE_SECONDS)):
            if STOP_REQUESTED:
                break
            time.sleep(1)

    cleanup()


if __name__ == "__main__":
    try:
        main()
    finally:
        cleanup()
