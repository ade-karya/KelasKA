# %% [markdown]
# # KelasKA — Kaggle compute node for the Vercel UI
#
# This notebook turns a **Kaggle session** into the compute half of the split
# deployment:
#
# - the full Next.js app (API + generation engine) runs on `127.0.0.1:3000`;
# - one Cloudflare Tunnel publishes the app;
# - the Vercel project (`deploy/vercel` branch) serves the static UI and proxies
#   every `/api/*` call here;
# - **CPU is the default**: GPU services (ComfyUI/VoxCPM/FunASR) start only when
#   the session actually has a GPU. A GPU session is started on demand by
#   `POST /api/wake` with `{"gpu": true}`.
# - the OmniRoute chat gateway runs headless on `127.0.0.1:20128` and is served
#   at `https://omniroute.riau.ai` as a second public hostname on the **same**
#   `api.` tunnel (no dedicated connector, no Cloudflare Access).
#
# ## Before you run
#
# 1. **Settings → Accelerator → None** for CPU-only (no weekly GPU quota), or
#    **GPU T4 x2** only when GPU generation is needed. The kernel detects the
#    accelerator and picks `openmaic.cpu.yml` or `openmaic.kaggle.yml` accordingly.
# 2. **Kaggle → Add-ons → Secrets** (the notebook reads them; never paste them
#    into a cell):
#
# | Secret | Required | Meaning |
# | --- | --- | --- |
# | `KELASKA_ENV_B64` | yes | `base64 -w0 .env.local` of the app environment (Supabase, database, Gemini, secrets) |
# | `KELASKA_AUTH_PUBLIC_URL` | yes with accounts | the Vercel production URL, e.g. `https://kelaska.vercel.app` |
# | `KELASKA_PROXY_TOKEN` | strongly recommended | shared secret the Vercel rewrite injects; without it the tunnel is open |
# | `KELASKA_APP_TUNNEL_TOKEN` | app mode | Cloudflare named tunnel token for `api.<domain>` -> :3000 |
# | (gpu. tunnel token) | — | owned by the Colab branch kernel; worker mode publishes no named tunnel |
# | `KELASKA_GENERAL_TUNNEL_TOKEN` | optional, app mode | general tunnel that owns `omniroute.riau.ai`/`webmin.riau.ai`; started beside the `api.` tunnel when set |
# | `KELASKA_OMNIROUTE_API_KEY` | app mode, recommended | dashboard key the app sends to the loopback gateway; also enables the OmniRoute manifest |
# | `KELASKA_OMNIROUTE_API_KEY_SECRET` | app mode | verifies keys stored in the packaged data dir; must match the one used when it was packaged |
# | `KELASKA_OMNIROUTE_JWT_SECRET` | optional | server session signing key (>= 32 chars); generated ephemerally when unset |
# | `KELASKA_OMNIROUTE_INITIAL_PASSWORD` | optional | one-time `/login` bootstrap password for the gateway |
# | `KELASKA_GITHUB_TOKEN` | private repo only | token that can clone `ade-karya/KelasKA` |
# | `KELASKA_OPENMAIC_YML_B64` | optional | override the shipped manifest |
#
# 3. In Vercel (Project → Settings → Environment Variables), set:
#    `KAGGLE_ORIGIN=https://<tunnel-host>` and
#    `KAGGLE_PROXY_TOKEN=<same value as KELASKA_PROXY_TOKEN>`.
#
# 4. Attach `omniroute.riau.ai -> http://127.0.0.1:20128` to the tunnel that
#    owns the operator hostnames (the general tunnel, alongside
#    `webmin.riau.ai`). With `KELASKA_GENERAL_TUNNEL_TOKEN` set, the kernel
#    starts that connector itself; without it the hostname only works while
#    another host keeps the general tunnel alive. It can alternatively live on
#    the `api.` tunnel. Do not put a Cloudflare Access policy on it: the
#    gateway enforces its own API key.
#
# A **named** tunnel keeps the hostname across restarts, so `KAGGLE_ORIGIN`
# never changes. A quick tunnel prints a new URL on every start; update
# `KAGGLE_ORIGIN` and redeploy when that happens.

# %%
from __future__ import annotations

import base64
import json
import os
import re
import secrets
import shutil
import signal
import socket
import subprocess
import sys
import tarfile
import tempfile
import time
import urllib.error
import urllib.request
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

# %% [markdown]
# ## Configuration
#
# The defaults match the split-deployment branches. Override them with the
# environment (or edit this cell) only when the fork lives elsewhere.

# %%
REPO_URL = os.environ.get("KELASKA_REPO_URL", "https://github.com/ade-karya/KelasKA.git")
REPO_REF = os.environ.get("KELASKA_REPO_REF", "deploy/kaggle")
SRC_DIR = Path(os.environ.get("KELASKA_SRC_DIR", "/kaggle/temp/KelasKA-src"))
APP_DIR = Path(os.environ.get("KELASKA_APP_DIR", "/kaggle/temp/kelaska-app"))
GPU_DIR = Path(os.environ.get("KELASKA_GPU_DIR", "/kaggle/temp/gpu-models"))
LOG_DIR = Path(os.environ.get("KELASKA_LOG_DIR", "/kaggle/temp/kelaska-logs"))
APP_PORT = 3000
# The gpu. tunnel's ingress points at 127.0.0.1:8790 on this kernel.
PROXY_PORT = int(os.environ.get("KELASKA_GPU_PROXY_PORT", "8790"))
# `app` (default) serves the full Next app + tunnel; `gpu-worker` starts only
# the GPU services + the separate gpu. tunnel so it can run beside an app
# session (no second DB pool, no competing api. tunnel).
MODE = os.environ.get("KELASKA_MODE", "app").strip().lower()
IS_WORKER = MODE == "gpu-worker"
GPU_SERVICES = [
    name.strip()
    for name in os.environ.get("KELASKA_GPU_SERVICES", "comfyui,funasr,voxcpm").split(",")
    if name.strip()
]
BUN_VERSION = os.environ.get("KELASKA_BUN_VERSION", "1.4.4")
MAX_RUNTIME_SECONDS = int(os.environ.get("KELASKA_MAX_RUNTIME", "42000"))  # 11h40m

# OmniRoute (npm package `omniroute`) is the chat gateway in app mode. It runs
# with its dashboard on loopback and is published as `omniroute.riau.ai` on the
# general tunnel (or the api. tunnel when configured there). The app session
# starts the general connector too when `KELASKA_GENERAL_TUNNEL_TOKEN` is set,
# so a Vercel-woken kernel serves the hostname instead of answering 502. It
# needs no Cloudflare Access policy (the gateway enforces its own API key).
# Installed once on the operator host and mounted from the private model
# dataset; a cold Kaggle kernel only copies it (npm install of the ~3 GB tree
# is far too slow here). Disable with KELASKA_OMNIROUTE_ENABLED=0. A gpu-worker
# never starts it: the gateway belongs to the app session.
OMNIROUTE_ENABLED = os.environ.get("KELASKA_OMNIROUTE_ENABLED", "").strip().lower() not in {
    "0",
    "false",
    "no",
    "off",
}
OMNIROUTE_PORT = int(os.environ.get("KELASKA_OMNIROUTE_PORT", "20128"))
# Headless serves the proxy and /login only, while `/` still redirects to
# /dashboard — which headless answers with 404, so the public hostname would
# look broken. The dashboard is therefore on by default; set
# KELASKA_OMNIROUTE_HEADLESS=1 for the smaller proxy-only surface.
OMNIROUTE_HEADLESS = os.environ.get("KELASKA_OMNIROUTE_HEADLESS", "").strip().lower() in {
    "1",
    "true",
    "yes",
    "on",
}
OMNIROUTE_DIR = Path(os.environ.get("KELASKA_OMNIROUTE_DIR", "/kaggle/temp/omniroute"))
OMNIROUTE_DATA_DIR = Path(
    os.environ.get("KELASKA_OMNIROUTE_DATA", "/kaggle/temp/omniroute-data")
)
OMNIROUTE_HEALTH_TIMEOUT = int(os.environ.get("KELASKA_OMNIROUTE_HEALTH_TIMEOUT", "240"))
OMNIROUTE_DATA_PATH = OMNIROUTE_DATA_DIR
OMNIROUTE_ACTIVE = False

CHILDREN: list[subprocess.Popen] = []
STOP_REQUESTED = False
CLEANED = False
TUNNEL_URL = ""


def log(message: str) -> None:
    print(f"[kelaska] {time.strftime('%H:%M:%S')} {message}", flush=True)


def has_gpu() -> bool:
    """CPU is the default; a GPU session is only started on explicit request."""
    if not shutil.which("nvidia-smi"):
        return False
    result = subprocess.run(
        ["nvidia-smi", "--query-gpu=name", "--format=csv,noheader"],
        capture_output=True,
        text=True,
        check=False,
    )
    return result.returncode == 0 and bool(result.stdout.strip())


def redact(text: str) -> str:
    """Mask credentials before a command line reaches the notebook output."""
    text = re.sub(r"x-access-token:[^@\s]+@", "x-access-token:***@", text)
    text = re.sub(r"(--token[= ])\S+", r"\1***", text)
    return text


def run(
    *args: str,
    check: bool = True,
    cwd: Path | None = None,
    env: dict[str, str] | None = None,
    logfile: Path | None = None,
) -> subprocess.CompletedProcess:
    log("$ " + redact(" ".join(args)))
    LOG_DIR.mkdir(parents=True, exist_ok=True)
    sink = open(logfile, "ab") if logfile else subprocess.DEVNULL
    try:
        return subprocess.run(
            args,
            check=check,
            cwd=str(cwd) if cwd else None,
            env=env,
            stdout=sink,
            stderr=subprocess.STDOUT,
        )
    finally:
        if logfile:
            sink.close()


def copy_tree(source: Path, target: Path) -> None:
    """Copy a directory tree while keeping symlinks as symlinks.

    Bun's isolated linker keeps every package behind a symlink
    (`node_modules/<pkg> -> .bun/<pkg>@<version>/node_modules/<pkg>`), and the
    Next standalone tracer copies a few of those links without their target —
    `node_modules/.bun/node_modules/ignore` is the one that breaks today. The
    default `shutil.copytree` follows links, so it aborts with
    "No such file or directory" on the dangling entry; preserving the links
    copies exactly the tree the build produced, which is what the Colab host
    already serves.
    """
    if target.exists():
        shutil.rmtree(target)
    target.parent.mkdir(parents=True, exist_ok=True)
    shutil.copytree(source, target, symlinks=True)


def extract_tar(
    tar: tarfile.TarFile,
    target: Path,
    member: tarfile.TarInfo | None = None,
    *,
    trusted: bool = False,
) -> None:
    """Extract with an explicit filter.

    Python 3.14 changes the default extraction filter; ask for the intended
    one now instead of inheriting the deprecation warning. Older interpreters
    without the `filter` argument fall back to the legacy behaviour.
    """
    kwargs = {"filter": "fully_trusted" if trusted else "data"}
    try:
        if member is None:
            tar.extractall(target, **kwargs)
        else:
            tar.extract(member, path=target, **kwargs)
    except TypeError:  # Python < 3.12 has no filter argument
        if member is None:
            tar.extractall(target)
        else:
            tar.extract(member, path=target)


def secret(name: str, default: str = "", retries: int = 6) -> str:
    """Read a Kaggle Secret, with a short retry window right after start."""
    value = os.environ.get(name, "")
    if value:
        return value
    for attempt in range(retries):
        try:
            from kaggle_secrets import UserSecretsClient  # type: ignore

            value = UserSecretsClient().get_secret(name) or default
            if value:
                return value
        except Exception as error:  # local dry run without the Kaggle runtime
            if attempt == retries - 1:
                log(f"secret {name} unavailable: {error}")
            else:
                time.sleep(3)
    return default


def port_open(port: int) -> bool:
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as sock:
        sock.settimeout(1)
        return sock.connect_ex(("127.0.0.1", port)) == 0


def input_roots() -> list[Path]:
    """Dataset roots under /kaggle/input, up to a model variation's depth.

    A dataset mounts at `/kaggle/input/<slug>` and a model variation at
    `/kaggle/input/<slug>/<framework>/<instance>`. Scanning only those levels
    keeps the walk away from a prebuilt app's `node_modules` (hundreds of
    thousands of files) while still finding an artifact in its own dataset.
    """
    root = Path("/kaggle/input")
    if not root.is_dir():
        return []
    roots: list[Path] = []
    for first in sorted(root.iterdir()):
        if not first.is_dir():
            continue
        roots.append(first)
        for second in sorted(first.iterdir()):
            if not second.is_dir():
                continue
            roots.append(second)
            for third in sorted(second.iterdir()):
                if third.is_dir():
                    roots.append(third)
    return roots


def find_omniroute_artifact() -> tuple[Path | None, Path | None]:
    """Locate the gateway tree or its single-file archive under /kaggle/input.

    It may sit in the weights dataset, in the runtime dataset, or in a small
    dataset of its own (the cheapest upload: ~3 GB instead of re-publishing
    the 8 GB weights), so every mount is checked instead of one dataset dir.
    """
    roots = input_roots()
    for base in roots:
        candidate = base / "omniroute"
        if (candidate / "node_modules/omniroute/package.json").is_file():
            return candidate, None
    for base in roots:
        for name in ("omniroute.bin", "omniroute.tar.gz", "omniroute.tar", "omniroute.tgz"):
            archive = base / name
            if archive.is_file():
                return None, archive
    return None, None


def find_omniroute_data() -> Path | None:
    for base in input_roots():
        candidate = base / "omniroute-data"
        if (candidate / "storage.sqlite").is_file():
            return candidate
    return None


def find_dataset_dir() -> Path | None:
    """Locate the private model dataset mounted under /kaggle/input.

    Kaggle mounts a dataset at `/kaggle/input/<slug>` but a model variation
    (`modelDataSources`, e.g. `akjdev/kelaska-gpu-models/PyTorch/default`) one
    or more levels deeper, so a weight cache is found by walking for a
    directory that holds the service caches rather than assuming a flat
    layout. A gateway-only or app-only mount has no weights; it is found by
    its own marker so `omniroute.bin` in a separate dataset still resolves.
    """
    configured = os.environ.get("KELASKA_GPU_DATASET_DIR")
    if configured:
        return Path(configured) if Path(configured).is_dir() else None
    root = Path("/kaggle/input")
    if not root.is_dir():
        return None
    # Weights take precedence over a gateway/app-only mount on a box that has
    # both: gpu-services.sh links the caches from this directory.
    weight_names = ("comfyui", "hf", "modelscope", "ollama")
    for candidate in sorted(root.rglob("*")):
        if not candidate.is_dir() or candidate.name in weight_names:
            continue
        if any((candidate / name).is_dir() for name in weight_names):
            return candidate
    # kelaska-gpu-models started as a small dataset with no weights at all; a
    # mount carrying only the gateway (or the prebuilt app) must still be
    # found, otherwise OmniRoute silently falls back to Gemini.
    for marker in ("omniroute", "omniroute-data"):
        for candidate in sorted(root.rglob(marker)):
            if candidate.is_dir():
                return candidate.parent
    for marker in (
        "omniroute.bin",
        "omniroute.tar.gz",
        "omniroute.tar",
        "omniroute.tgz",
    ):
        for candidate in sorted(root.rglob(marker)):
            if candidate.is_file():
                return candidate.parent
    for candidate in sorted(root.rglob("app/server.js")):
        if candidate.is_file():
            return candidate.parent.parent
    return None


# %% [markdown]
# ## 1. Bun and the repository
#
# Kaggle images change their Node version; Bun is the runtime this repository
# pins (`packageManager: bun@1.4.4`) and the one `install.sh` uses. It is
# fetched from the npm registry, because the official installer downloads from
# GitHub Releases and that host intermittently answers 504 on Kaggle.

# %%
def install_bun() -> str:
    existing = shutil.which("bun")
    if existing:
        log(f"bun already installed: {existing}")
        return existing

    arch = "x64" if os.uname().machine in {"x86_64", "amd64"} else "arm64"
    package = f"@oven/bun-linux-{arch}"
    url = f"https://registry.npmjs.org/{package}/-/{package.split('/')[-1]}-{BUN_VERSION}.tgz"
    target = Path("/usr/local/bin/bun")
    log(f"downloading {package}@{BUN_VERSION} from the npm registry")
    with tempfile.TemporaryDirectory() as tmp:
        archive = Path(tmp) / "bun.tgz"
        for attempt in range(3):
            try:
                urllib.request.urlretrieve(url, archive)
                break
            except Exception as error:
                if attempt == 2:
                    raise
                log(f"bun download attempt {attempt + 1} failed: {error}; retrying")
                time.sleep(3)
        with tarfile.open(archive) as tar:
            member = next(item for item in tar.getmembers() if item.name.endswith("/bin/bun"))
            member.name = "bun"
            extract_tar(tar, Path(tmp), member)
        binary = Path(tmp) / "bun"
        binary.chmod(0o755)
        shutil.copy2(binary, target)
    log(f"bun installed: {target}")
    return str(target)


def unpack_staged() -> bool:
    """Restore staged app/source from private Kaggle dataset chunks.

    Kaggle rejects bracketed filenames (Next dynamic routes) even inside a
    zip, and zip loses the `.bun` symlinks Node needs. The stage is therefore a
    tar.gz stored as numbered base64 `.txt` files; Kaggle only sees plain text.
    """
    import io
    import tarfile

    found = False
    root = Path("/kaggle/input")
    if not root.is_dir():
        return False

    def restore(prefix: str, marker: Path, target: Path) -> None:
        nonlocal found
        if marker.is_file():
            return
        parts = []
        for candidate in sorted(root.iterdir()):
            parts.extend(sorted(candidate.glob(f"{prefix}_*.txt")))
        if not parts:
            return
        log(f"restoring staged {prefix} from {len(parts)} chunks")
        encoded = "".join(part.read_text(encoding="ascii") for part in parts)
        archive = io.BytesIO(base64.b64decode(encoded))
        if target.exists():
            shutil.rmtree(target)
        target.parent.mkdir(parents=True, exist_ok=True)
        # tarfile preserves symlinks, unlike zipfile; entries were created
        # with `tar -C <dir> .` so they unpack straight into the target.
        with tarfile.open(fileobj=archive, mode="r:gz") as tf:
            # The archive is the operator's own staged tree; keep its modes and
            # links exactly as packaged.
            extract_tar(tf, target, trusted=True)
        found = True

    restore("repo_targz_b64", SRC_DIR / "install.sh", SRC_DIR)
    restore("app_targz_b64", APP_DIR / "server.js", APP_DIR)
    return found


def clone_repo() -> None:
    LOG_DIR.mkdir(parents=True, exist_ok=True)
    if (SRC_DIR / "install.sh").is_file():
        log(f"source already staged at {SRC_DIR}; skipping clone")
        return
    input_root = Path("/kaggle/input")
    staged = None
    if input_root.is_dir():
        staged = next(
            (
                candidate / "repo"
                for candidate in sorted(input_root.iterdir())
                if (candidate / "repo" / "install.sh").is_file()
            ),
            None,
        )
    if staged is not None:
        # Pre-staged private dataset: no GitHub clone, no network wait.
        log(f"using pre-staged repo from {staged}")
        copy_tree(staged, SRC_DIR)
        return

    token = secret("KELASKA_GITHUB_TOKEN", retries=0)
    # The token rides a one-shot http.extraheader config in the environment:
    # embedding it in the clone URL would print it in the notebook output (and
    # in `ps`), which is how it leaked into a shared run log once already.
    git_env = None
    if token:
        basic = base64.b64encode(f"x-access-token:{token}".encode()).decode()
        git_env = {
            **os.environ,
            "GIT_CONFIG_COUNT": "1",
            "GIT_CONFIG_KEY_0": "http.https://github.com/.extraheader",
            "GIT_CONFIG_VALUE_0": f"Authorization: Basic {basic}",
        }

    if (SRC_DIR / ".git").is_dir():
        run(
            "git",
            "-C",
            str(SRC_DIR),
            "fetch",
            "origin",
            REPO_REF,
            env=git_env,
            logfile=LOG_DIR / "git.log",
        )
        run(
            "git",
            "-C",
            str(SRC_DIR),
            "reset",
            "--hard",
            f"origin/{REPO_REF}",
            env=git_env,
            logfile=LOG_DIR / "git.log",
        )
        return
    SRC_DIR.parent.mkdir(parents=True, exist_ok=True)
    run(
        "git",
        "clone",
        "--depth",
        "1",
        "--branch",
        REPO_REF,
        REPO_URL,
        str(SRC_DIR),
        env=git_env,
        logfile=LOG_DIR / "git.log",
    )


# %% [markdown]
# ## 2. Environment
#
# The standalone server does not read `.env.local` by itself, so this cell both
# writes the file (for build-time tools) and merges its keys into the process
# environment that the server inherits.

# %%
def parse_env_file(text: str) -> dict[str, str]:
    values: dict[str, str] = {}
    for raw in text.splitlines():
        line = raw.strip()
        if not line or line.startswith("#"):
            continue
        if line.startswith("export "):
            line = line[len("export ") :].strip()
        if "=" not in line:
            continue
        key, value = line.split("=", 1)
        key = key.strip()
        value = value.strip()
        if len(value) >= 2 and value[0] == value[-1] and value[0] in {'"', "'"}:
            value = value[1:-1]
        values[key] = value
    return values


def prepare_environment() -> dict[str, str]:
    env_b64 = secret("KELASKA_ENV_B64")
    if not env_b64:
        raise SystemExit("KELASKA_ENV_B64 must be set as a Kaggle Secret")
    env_text = base64.b64decode(env_b64).decode("utf-8")

    values = parse_env_file(env_text)
    public_url = secret("KELASKA_AUTH_PUBLIC_URL", retries=0).rstrip("/")
    if public_url:
        values["AUTH_PUBLIC_URL"] = public_url
    elif values.get("AUTH_ENABLED", "").lower() in {"1", "true"}:
        log("WARNING: KELASKA_AUTH_PUBLIC_URL is unset; Google sign-in will")
        log("         redirect to the tunnel host instead of the Vercel domain.")

    proxy_token = secret("KELASKA_PROXY_TOKEN", retries=0)
    if proxy_token:
        values["KELASKA_PROXY_TOKEN"] = proxy_token
    else:
        log("WARNING: KELASKA_PROXY_TOKEN is unset; the tunnel is reachable")
        log("         without the Vercel proxy header.")

    # A 2× T4 box can synthesize two narration clips at once and run more
    # generation jobs than the single-GPU default.
    values.setdefault("OPENMAIC_AGENT_TTS_CONCURRENCY", "2")
    values.setdefault("OPENMAIC_GENERATION_RUN_MAX_CONCURRENT", "4")
    values.setdefault("HOSTNAME", "0.0.0.0")
    values.setdefault("PORT", str(APP_PORT))

    # The app authenticates to the loopback gateway with a dashboard-created
    # key. It belongs in the env snapshot, but an operator may also keep it as
    # its own Vercel/Kaggle Secret; inject it before writing .env.local so the
    # OmniRoute manifest can reference ${OMNIROUTE_API_KEY}.
    if OMNIROUTE_ACTIVE and not values.get("OMNIROUTE_API_KEY"):
        omniroute_key = secret("KELASKA_OMNIROUTE_API_KEY", retries=0) or secret(
            "OMNIROUTE_API_KEY", retries=0
        )
        if omniroute_key:
            values["OMNIROUTE_API_KEY"] = omniroute_key
            log("injected OMNIROUTE_API_KEY from the deployment secrets")
        else:
            log(
                "OmniRoute is running but no OMNIROUTE_API_KEY is configured; "
                "the app keeps the Gemini manifest"
            )

    # Same gate for the llm.riau.ai manifest: openmaic.kaggle.yml references
    # ${LLMRIAU_API_KEY}, which is fatal at boot when unset (the Colab sync made
    # that file the gateway manifest). Inject it from Kaggle Secrets when the
    # env snapshot lacks it; template selection below falls back to
    # openmaic.kaggle.google.yml without it.
    if not values.get("LLMRIAU_API_KEY"):
        llm_key = secret("KELASKA_LLMRIAU_API_KEY", retries=0) or secret(
            "LLMRIAU_API_KEY", retries=0
        )
        if llm_key:
            values["LLMRIAU_API_KEY"] = llm_key
            log("injected LLMRIAU_API_KEY from the deployment secrets")

    yml_b64 = secret("KELASKA_OPENMAIC_YML_B64", retries=0)
    if yml_b64:
        (SRC_DIR / "openmaic.yml").write_text(
            base64.b64decode(yml_b64).decode("utf-8"), encoding="utf-8"
        )
        log("openmaic.yml written from KELASKA_OPENMAIC_YML_B64")
    else:
        # ${VAR} interpolation is fatal at boot, so a gateway manifest is only
        # safe when its key is present; otherwise ship the Gemini one.
        if OMNIROUTE_ACTIVE and values.get("OMNIROUTE_API_KEY"):
            template = (
                "openmaic.kaggle.omniroute.yml"
                if has_gpu()
                else "openmaic.cpu.omniroute.yml"
            )
        elif has_gpu():
            template = (
                "openmaic.kaggle.yml"
                if values.get("LLMRIAU_API_KEY")
                else "openmaic.kaggle.google.yml"
            )
        else:
            template = "openmaic.cpu.yml"
        shipped = SRC_DIR / "deploy" / "kaggle" / template
        # A staged source snapshot (`<dataset>/repo`) can predate the OmniRoute
        # manifests; booting with Gemini is better than exiting the session
        # because the gateway config is one commit newer than the snapshot.
        if not shipped.is_file() and template.endswith(".omniroute.yml"):
            log(f"missing {shipped}; falling back to the Gemini manifest")
            template = (
                "openmaic.kaggle.yml"
                if values.get("LLMRIAU_API_KEY")
                else "openmaic.kaggle.google.yml"
            ) if has_gpu() else "openmaic.cpu.yml"
            shipped = SRC_DIR / "deploy" / "kaggle" / template
        if not shipped.is_file():
            raise SystemExit(f"missing {shipped}")
        shutil.copy2(shipped, SRC_DIR / "openmaic.yml")
        log(f"openmaic.yml copied from deploy/kaggle/{template}")
        # The GPU manifests point agent.title at Ollama, which this kernel
        # skips on purpose. Leaving the slot assigned would send every
        # conversation title to a dead endpoint (10 s timeout, no title).
        # Without the line the slot follows `agent`.
        if (
            template
            in {
                "openmaic.kaggle.yml",
                "openmaic.kaggle.google.yml",
                "openmaic.kaggle.omniroute.yml",
            }
            and "ollama" not in GPU_SERVICES
        ):
            yml_path = SRC_DIR / "openmaic.yml"
            kept = [
                line
                for line in yml_path.read_text(encoding="utf-8").splitlines(keepends=True)
                if not line.lstrip().startswith("agent.title:")
            ]
            yml_path.write_text("".join(kept), encoding="utf-8")
            log("agent.title follows agent (Ollama is not started)")

    # The standalone server chdirs into its own directory before reading
    # `openmaic.yml`, so a relative lookup would miss the repo-root file and
    # the app would silently fall back to the legacy env-only config (no
    # slots). start_app() passes the absolute path, exactly like PM2 does on
    # Colab. It is not written into .env.local: the build must not bake the
    # deployment's slot config into prerendered pages.
    rendered = "\n".join(f"{key}={value}" for key, value in values.items()) + "\n"
    (SRC_DIR / ".env.local").write_text(rendered, encoding="utf-8")
    os.environ.update(values)
    log(f"environment prepared ({len(values)} keys)")
    return values


# %% [markdown]
# ## 3. The app
#
# Building Next.js on a 2-vCPU Kaggle kernel takes 10–15 minutes. The fast path
# is a prebuilt artifact in a Kaggle dataset (`<dataset>/app/server.js`, made by
# `deploy/scripts/package-kaggle-app.sh`); without one this cell builds from
# source and serves that build in place. Either way the client assets are copied
# into the standalone tree, because `next build` does not do that itself, and
# every copy keeps symlinks as links: Bun's isolated `node_modules` layout has a
# dangling `.bun/node_modules/ignore` entry that a following copy aborts on.

# %%
def find_app_artifact() -> Path | None:
    if (APP_DIR / "server.js").is_file():
        return APP_DIR
    configured = os.environ.get("KELASKA_APP_ARTIFACT_DIR", "").strip()
    if configured and (Path(configured) / "server.js").is_file():
        return Path(configured)
    root = Path("/kaggle/input")
    if root.is_dir():
        for candidate in sorted(root.iterdir()):
            if (candidate / "app" / "server.js").is_file():
                return candidate / "app"
    return None


def install_dependencies(bun: str) -> None:
    env = os.environ.copy()
    # Kaggle's GitHub egress answers 404 for the onnxruntime CUDA asset; the
    # CPU/WebGPU build is enough for this app.
    env["ONNXRUNTIME_NODE_INSTALL_CUDA"] = "skip"
    args = ["install", "--no-progress"]
    if (SRC_DIR / "bun.lock").is_file():
        args.append("--frozen-lockfile")
    if run(bun, *args, check=False, cwd=SRC_DIR, env=env, logfile=LOG_DIR / "install.log").returncode:
        log("bun install failed; retrying without --frozen-lockfile")
        if run(bun, "install", "--no-progress", check=False, cwd=SRC_DIR, env=env,
               logfile=LOG_DIR / "install.log").returncode:
            log("bun install still failed; installing without lifecycle scripts")
            run(bun, "install", "--no-progress", "--ignore-scripts", check=True, cwd=SRC_DIR,
                env=env, logfile=LOG_DIR / "install.log")
            run(bun, "run", "build:packages", check=True, cwd=SRC_DIR, env=env,
                logfile=LOG_DIR / "install.log")


def build_app(bun: str) -> Path:
    env = os.environ.copy()
    env["STATIC_UI"] = "0"
    env["NODE_ENV"] = "production"
    # A deployment build does not need the TypeScript pass; it costs ~2.5 min
    # on this box and the branch is type-checked on the host before pushing.
    env.setdefault("OPENMAIC_SKIP_TYPECHECK", "1")
    env.setdefault("NODE_OPTIONS", "--max-old-space-size=10240")

    install_dependencies(bun)
    run(bun, "run", "build", check=True, cwd=SRC_DIR, env=env, logfile=LOG_DIR / "build.log")

    standalone = SRC_DIR / ".next/standalone"
    if not (standalone / "server.js").is_file():
        raise SystemExit(f"build produced no standalone server: {standalone}")
    for name in (".next/static", "public"):
        source = SRC_DIR / name
        target = standalone / name
        if not source.exists():
            raise SystemExit(f"build produced no {name}")
        copy_tree(source, target)
    return standalone


def prepare_app(bun: str) -> Path:
    artifact = find_app_artifact()
    if artifact:
        log(f"using prebuilt app artifact: {artifact}")
        if artifact == APP_DIR:
            return APP_DIR
        copy_tree(artifact, APP_DIR)
        return APP_DIR

    log("no prebuilt artifact found; building the app in this kernel")
    standalone = build_app(bun)
    # Serve the build in place. The standalone tree already carries server.js,
    # .next/static, public and node_modules; copying ~500 MB into APP_DIR only
    # re-created the dangling-symlink failure this kernel used to die on.
    log(f"using the in-kernel build at {standalone}")
    return standalone


# %% [markdown]
# ## 4. GPU services
#
# On a CPU-only session this cell returns immediately and the app uses
# `openmaic.cpu.yml` (browser-native narration, no image slot). On a GPU session
# `scripts/gpu-services.sh` installs and starts ComfyUI, FunASR and VoxCPM2 on
# the two T4s. Ollama is deliberately skipped: chat runs on Gemini and a
# resident local model would compete for the same VRAM as TTS/ASR. The shipped
# `openmaic.kaggle.yml` assigns `agent.title` to Ollama, so the kernel removes
# that line when Ollama is not started and conversation titles follow `agent`
# on Gemini. Set `KELASKA_GPU_SERVICES=comfyui,funasr,voxcpm,ollama` to keep
# the local title model instead.

# %%
def detect_model_cache() -> None:
    """Point gpu-services.sh at the private model dataset when attached."""
    dataset = find_dataset_dir()
    if not dataset:
        return
    os.environ["GPU_MODEL_CACHE"] = str(dataset)
    log(f"GPU model cache: {dataset}")


def start_gpu_services() -> None:
    if not has_gpu():
        log("no NVIDIA GPU; CPU-only mode (GPU services and media slots skipped)")
        return
    detect_model_cache()
    result = subprocess.run(
        ["nvidia-smi", "--query-gpu=name,memory.total", "--format=csv,noheader"],
        capture_output=True,
        text=True,
        check=False,
    )
    log("GPUs:\n" + result.stdout.strip())

    GPU_DIR.mkdir(parents=True, exist_ok=True)
    log("installing/starting GPU services (10+ minutes on a cold kernel)")
    run(
        "bash",
        "scripts/gpu-services.sh",
        "--dir",
        str(GPU_DIR),
        "--only",
        ",".join(GPU_SERVICES),
        check=False,
        cwd=SRC_DIR,
        logfile=LOG_DIR / "gpu-services.log",
    )
    state = GPU_DIR / "gpu-services.env"
    if state.is_file():
        log(state.read_text(encoding="utf-8").strip())


def start_gpu_proxy() -> None:
    """Backend for the gpu. tunnel: 127.0.0.1:8790 -> local GPU services."""
    routes = (
        ("/comfyui", "http://127.0.0.1:8188"),
        ("/tts", "http://127.0.0.1:8001"),
        ("/asr", "http://127.0.0.1:8000"),
        ("/ollama", "http://127.0.0.1:11434"),
    )

    class ProxyHandler(BaseHTTPRequestHandler):
        def _forward(self) -> None:
            path = self.path
            target = next(
                (base + path[len(prefix) :] for prefix, base in routes if path.startswith(prefix)),
                None,
            )
            if not target:
                self.send_error(404, "unknown GPU route")
                return
            length = int(self.headers.get("content-length") or 0)
            body = self.rfile.read(length) if length else None
            headers = {
                key: value
                for key, value in self.headers.items()
                if key.lower() not in {"host", "content-length", "connection"}
            }
            request = urllib.request.Request(target, data=body, method=self.command, headers=headers)
            try:
                with urllib.request.urlopen(request, timeout=120) as response:
                    payload = response.read()
                    self.send_response(response.status)
                    for key, value in response.headers.items():
                        if key.lower() not in {"content-length", "transfer-encoding", "connection"}:
                            self.send_header(key, value)
                    self.send_header("content-length", str(len(payload)))
                    self.end_headers()
                    if self.command != "HEAD":
                        self.wfile.write(payload)
            except Exception as error:  # noqa: BLE001 - surface the upstream failure
                self.send_error(502, str(error))

        do_GET = do_POST = do_PUT = do_PATCH = do_DELETE = do_HEAD = _forward

        def log_message(self, *_args: object) -> None:
            return

    server = ThreadingHTTPServer(("127.0.0.1", PROXY_PORT), ProxyHandler)
    import threading

    threading.Thread(target=server.serve_forever, name="gpu-proxy", daemon=True).start()
    log(f"GPU reverse proxy listening on 127.0.0.1:{PROXY_PORT}")


# %% [markdown]
# ## 4b. OmniRoute gateway
#
# OmniRoute is the chat gateway for the app session. It is **not** installed in
# the kernel: `deploy/scripts/package-omniroute.sh` builds the ~3 GB tree once
# on the operator host (with the Node runtime that compiled its native
# better-sqlite3 module) and it ships as `<model-dataset>/omniroute` or the
# single-file `<model-dataset>/omniroute.bin`. Kaggle's dataset processor drops
# archives that expand to the ~150k-file `node_modules` tree, so the `.bin`
# name is deliberate.
#
# The gateway listens on loopback only. `omniroute.riau.ai` is a public
# hostname on the **api.** tunnel (ingress -> `127.0.0.1:20128`), so the same
# connector that publishes the app serves the gateway; no second token and no
# Cloudflare Access policy are involved. `REQUIRE_API_KEY=true` stays on
# because the browser cannot carry an Access service token.

# %%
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
    """True when the staged tree can actually serve requests.

    An interrupted extraction/copy leaves `node_modules/omniroute/package.json`
    behind long before the rest of the tree (e.g. `ws`) is written. Checking
    only that file boots a gateway that crashes on its first request, which
    looks like "omniroute.riau.ai is down" from the Vercel UI.
    """
    if not (root / "node").is_file():
        return False
    return all((root / name).exists() for name in OMNIROUTE_REQUIRED_FILES)


def omniroute_secret_file(name: str, data_dir: Path) -> str:
    """Read a secret persisted beside the SQLite store (install.sh layout)."""
    try:
        return (data_dir / name).read_text(encoding="utf-8").strip()
    except OSError:
        return ""


def extract_omniroute_archive(archive: Path, destination: Path) -> bool:
    """Extract a single-file OmniRoute artifact, rejecting paths outside it.

    The documented artifact is one `omniroute.bin` file instead of a directory:
    Kaggle's dataset processor unpacks archives by extension and drops a
    version that expands to the ~150k-file node_modules tree (a plain
    `.tar.gz` of it never persisted; the identical bytes named `.bin` did).
    The file is a gzipped tar with the tree contents at its root
    (tar -C <artifact> .), which `r:*` detects by magic and extracts directly.
    """
    destination.mkdir(parents=True, exist_ok=True)
    root = destination.resolve()
    try:
        with tarfile.open(archive, "r:*") as bundle:
            for member in bundle.getmembers():
                target = (root / member.name).resolve()
                if target != root and root not in target.parents:
                    log(f"OmniRoute archive contains an unsafe path: {member.name}")
                    return False
            try:
                bundle.extractall(root, filter="data")
            except TypeError:  # Python < 3.12 has no extraction filter.
                bundle.extractall(root)
    except (OSError, EOFError, tarfile.TarError) as error:
        log(f"could not extract OmniRoute archive {archive}: {error}")
        return False
    return True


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
    artifact = Path(os.environ.get("KELASKA_OMNIROUTE_ARTIFACT_DIR", "") or "")
    archive = Path(os.environ.get("KELASKA_OMNIROUTE_ARCHIVE", "") or "")
    if not (artifact / "node_modules/omniroute/package.json").is_file():
        found_artifact, found_archive = find_omniroute_artifact()
        if found_artifact:
            artifact = found_artifact
        if not archive.is_file() and found_archive:
            archive = found_archive

    if (artifact / "node_modules/omniroute/package.json").is_file():
        log(f"OmniRoute artifact: {artifact}")
        staging = OMNIROUTE_DIR.with_name(OMNIROUTE_DIR.name + ".new")
        try:
            copy_tree(artifact, staging)
            # Stage first, verify, then swap: a killed kernel must not leave a
            # partial tree that the next `prepare_omniroute` call (or the
            # watchdog) mistakes for a finished artifact.
            if not omniroute_tree_complete(staging):
                log("OmniRoute artifact is incomplete (runtime dependencies missing)")
                return False
            if OMNIROUTE_DIR.exists():
                shutil.rmtree(OMNIROUTE_DIR)
            staging.rename(OMNIROUTE_DIR)
        finally:
            if staging.exists():
                shutil.rmtree(staging, ignore_errors=True)
    elif archive.is_file():
        log(f"OmniRoute archive: {archive}")
        staging = OMNIROUTE_DIR.with_name(OMNIROUTE_DIR.name + ".new")
        try:
            if not extract_omniroute_archive(archive, staging):
                return False
            if not omniroute_tree_complete(staging):
                log("OmniRoute archive is incomplete (runtime dependencies missing)")
                return False
            if OMNIROUTE_DIR.exists():
                shutil.rmtree(OMNIROUTE_DIR)
            staging.rename(OMNIROUTE_DIR)
        finally:
            if staging.exists():
                shutil.rmtree(staging, ignore_errors=True)
    else:
        log("no OmniRoute artifact under /kaggle/input; skipping the gateway")
        return False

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
        candidate = find_omniroute_data()
        if candidate:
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


def start_omniroute() -> bool:
    """Start OmniRoute headless on loopback and wait for its health route."""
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
            # `/` redirects to /dashboard, and headless answers that with 404,
            # so the public hostname would look broken. Keep the dashboard on
            # unless the operator asks for the proxy-only surface.
            "OMNIROUTE_HEADLESS": "1" if OMNIROUTE_HEADLESS else "0",
            # The omniroute. hostname is public: the app sends the gateway key
            # from the server side, and a browser cannot carry a Cloudflare
            # Access service token, so API-key enforcement must stay on.
            "REQUIRE_API_KEY": env.get("REQUIRE_API_KEY", "true"),
            "OMNIROUTE_SERVER_HOST": "127.0.0.1",
            "PORT": str(OMNIROUTE_PORT),
            "NODE_ENV": "production",
        }
    )
    jwt_secret = (
        env.get("JWT_SECRET", "")
        or secret("KELASKA_OMNIROUTE_JWT_SECRET", retries=0)
        # A data artifact/dir seeded by install.sh keeps the secrets beside the
        # SQLite store; reusing them keeps the gateway sessions stable.
        or omniroute_secret_file("jwt.secret", OMNIROUTE_DATA_PATH)
    )
    if not jwt_secret:
        jwt_secret = secrets.token_urlsafe(48)
        log("KELASKA_OMNIROUTE_JWT_SECRET is not set; generated an ephemeral JWT_SECRET")
    env["JWT_SECRET"] = jwt_secret

    # API_KEY_SECRET is what makes the keys stored in DATA_DIR verifiable: a
    # data artifact created with a different value cannot be reused, so warn
    # instead of silently generating a throwaway secret beside an existing
    # database.
    api_key_secret = (
        env.get("API_KEY_SECRET", "")
        or secret("KELASKA_OMNIROUTE_API_KEY_SECRET", retries=0)
        or omniroute_secret_file("api_key.secret", OMNIROUTE_DATA_PATH)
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

    # Headless closes /dashboard, but /login and the management API stay up.
    # Set the one-time bootstrap password when the operator supplied one; a
    # password already saved in DATA_DIR always takes precedence.
    initial_password = (
        env.get("INITIAL_PASSWORD", "")
        or secret("KELASKA_OMNIROUTE_INITIAL_PASSWORD", retries=0)
        or omniroute_secret_file("admin-password", OMNIROUTE_DATA_PATH)
    )
    if initial_password:
        env["INITIAL_PASSWORD"] = initial_password

    log(f"starting OmniRoute on 127.0.0.1:{OMNIROUTE_PORT}")
    LOG_DIR.mkdir(parents=True, exist_ok=True)
    logfile = (LOG_DIR / "omniroute.log").open("ab")
    args = [str(runtime), str(cli), "serve"]
    if OMNIROUTE_HEADLESS:
        args.append("--headless")
    args += ["--port", str(OMNIROUTE_PORT), "--no-open"]
    child = subprocess.Popen(
        args,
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


# %% [markdown]
# ## 5. Start the app and the tunnel
#
# The tunnel token is optional. With it, a named tunnel keeps the same hostname
# forever; without it, `cloudflared` creates a random `*.trycloudflare.com`
# URL that changes on every restart.

# %%
def start_app(app_dir: Path, bun: str) -> subprocess.Popen:
    log(f"starting the standalone app on 127.0.0.1:{APP_PORT}")
    env = os.environ.copy()
    # `server.js` chdirs into the standalone directory, so the model config
    # has to be absolute or the app boots on the legacy env-only fallback.
    env["OPENMAIC_CONFIG"] = str(SRC_DIR / "openmaic.yml")
    logfile = (LOG_DIR / "app.log").open("ab")
    child = subprocess.Popen(
        [bun, "server.js"],
        cwd=str(app_dir),
        env=env,
        stdout=logfile,
        stderr=subprocess.STDOUT,
        stdin=subprocess.DEVNULL,
    )
    CHILDREN.append(child)
    for _ in range(120):
        if port_open(APP_PORT):
            log("app is listening")
            return child
        if child.poll() is not None:
            raise SystemExit("app exited during startup; see logs/app.log")
        time.sleep(1)
    raise SystemExit("app did not open :3000 in 120 s; see logs/app.log")


def download_cloudflared() -> Path:
    binary = Path("/usr/local/bin/cloudflared")
    if binary.is_file():
        return binary
    target = Path("/kaggle/temp/cloudflared")
    # A second connector (the general tunnel beside the api. one) must reuse
    # the binary instead of downloading it again.
    if target.is_file():
        return target
    arch = "amd64" if os.uname().machine in {"x86_64", "amd64"} else "arm64"
    url = f"https://github.com/cloudflare/cloudflared/releases/latest/download/cloudflared-linux-{arch}"
    for attempt in range(3):
        try:
            urllib.request.urlretrieve(url, target)
            target.chmod(0o755)
            return target
        except Exception as error:
            if attempt == 2:
                raise
            log(f"cloudflared download attempt {attempt + 1} failed: {error}; retrying")
            time.sleep(5)
    raise SystemExit("cloudflared could not be downloaded")


def start_tunnel() -> None:
    global TUNNEL_URL
    binary = download_cloudflared()
    # Worker mode publishes no named tunnel: the gpu. tunnel token is
    # owned by the Colab branch kernel (tunnel-token ownership is split by
    # branch, see AGENTS.md), so worker mode falls through to a quick
    # tunnel below.
    token = "" if IS_WORKER else secret("KELASKA_APP_TUNNEL_TOKEN", retries=0)
    logfile = LOG_DIR / "cloudflared.log"
    if token:
        log("starting the named Cloudflare tunnel")
        command = [str(binary), "tunnel", "--no-autoupdate", "run", "--token", token]
        child = subprocess.Popen(
            command,
            stdout=open(logfile, "ab"),
            stderr=subprocess.STDOUT,
            stdin=subprocess.DEVNULL,
        )
        CHILDREN.append(child)
        time.sleep(5)
        if child.poll() is not None:
            raise SystemExit("cloudflared exited immediately; see logs/cloudflared.log")
        TUNNEL_URL = os.environ.get(
            "KELASKA_GPU_PUBLIC_URL" if IS_WORKER else "KELASKA_APP_PUBLIC_URL", ""
        ).strip().rstrip("/")
        if TUNNEL_URL:
            log(f"public URL: {TUNNEL_URL}")
        else:
            log("named tunnel started; set KAGGLE_ORIGIN in Vercel to its hostname")
        return

    log("starting a quick Cloudflare tunnel (the URL changes on every restart)")
    target_port = PROXY_PORT if IS_WORKER else APP_PORT
    child = subprocess.Popen(
        [str(binary), "tunnel", "--no-autoupdate", "--url", f"http://127.0.0.1:{target_port}"],
        stdout=open(logfile, "ab"),
        stderr=subprocess.STDOUT,
        stdin=subprocess.DEVNULL,
    )
    CHILDREN.append(child)
    deadline = time.time() + 90
    while time.time() < deadline:
        text = logfile.read_text(encoding="utf-8", errors="replace") if logfile.is_file() else ""
        for token_part in text.split():
            if token_part.startswith("https://") and ".trycloudflare.com" in token_part:
                TUNNEL_URL = token_part.strip().rstrip("/")
                log(f"public app URL: {TUNNEL_URL}")
                log("set KAGGLE_ORIGIN to this URL in Vercel, then redeploy")
                return
        if child.poll() is not None:
            raise SystemExit("cloudflared exited immediately; see logs/cloudflared.log")
        time.sleep(3)
    log("tunnel URL not detected yet; watch logs/cloudflared.log")


def start_general_tunnel() -> None:
    """Publish the operator hostnames that live on the general tunnel.

    The app session always starts the `api.` tunnel for the Next.js app, but
    `omniroute.riau.ai` (and Webmin and the GPU dashboards) are ingress rules
    on the separate general tunnel. Without that connector a woken session
    answers 502 on the gateway hostname even though OmniRoute itself is
    healthy, which is exactly what looked like "OmniRoute is down".
    """
    if IS_WORKER or not OMNIROUTE_ENABLED:
        return
    token = os.environ.get("KELASKA_GENERAL_TUNNEL_TOKEN", "") or secret(
        "KELASKA_GENERAL_TUNNEL_TOKEN", retries=0
    )
    if not token:
        log(
            "KELASKA_GENERAL_TUNNEL_TOKEN is unset; omniroute.riau.ai stays on "
            "the other connector"
        )
        return
    binary = download_cloudflared()
    child = subprocess.Popen(
        [str(binary), "tunnel", "--no-autoupdate", "run", "--token", token],
        stdout=open(LOG_DIR / "cloudflared-general.log", "ab"),
        stderr=subprocess.STDOUT,
        stdin=subprocess.DEVNULL,
    )
    CHILDREN.append(child)
    time.sleep(5)
    if child.poll() is not None:
        log("general cloudflared exited immediately; see logs/cloudflared-general.log")
        return
    log("general tunnel started (omniroute./webmin. hostnames)")


# %% [markdown]
# ## 6. Health check and keep-alive
#
# Kaggle stops a session with SIGTERM; the loop exits cleanly so the tunnel and
# the GPU service PIDs are released before Kaggle force-kills the kernel.

# %%
def app_health() -> dict:
    request = urllib.request.Request(
        f"http://127.0.0.1:{APP_PORT}/api/health",
        headers={"accept": "application/json"},
    )
    with urllib.request.urlopen(request, timeout=10) as response:
        return json.loads(response.read().decode("utf-8"))


def wait_for_app() -> None:
    for _ in range(60):
        try:
            payload = app_health()
            if payload.get("success"):
                log(f"app health: {payload}")
                return
        except Exception as error:
            log(f"health check not ready: {error}")
        time.sleep(2)
    log("app did not answer /api/health; check logs/app.log")


def cleanup(signum=None, frame=None) -> None:
    global CLEANED
    if CLEANED:
        return
    CLEANED = True
    log("shutting down the app, the tunnel and the GPU services")
    for child in CHILDREN:
        if child.poll() is None:
            child.send_signal(signal.SIGTERM)
    for child in CHILDREN:
        try:
            child.wait(timeout=15)
        except subprocess.TimeoutExpired:
            child.kill()
    for pid_file in (GPU_DIR / "pids").glob("*.pid"):
        try:
            os.kill(int(pid_file.read_text(encoding="utf-8").strip()), signal.SIGTERM)
        except (ValueError, OSError, FileNotFoundError):
            pass


def request_stop(signum=None, frame=None) -> None:
    global STOP_REQUESTED
    STOP_REQUESTED = True
    log(f"received signal {signum}; stopping after this interval")


# %%
def publish_models() -> None:
    """One-time warmup: publish downloaded GPU weights as a private Kaggle Model."""
    if os.environ.get("KELASKA_PUBLISH_MODELS", "").strip().lower() not in {"1", "true"}:
        return
    import json as _json

    log("publishing GPU model cache to the private Kaggle Model")
    stage = Path("/kaggle/working/kelaska-models-publish")
    if stage.exists():
        shutil.rmtree(stage)
    for relative in ("comfyui/models/checkpoints", "hf", "modelscope", "ollama"):
        source = GPU_DIR / relative
        target = stage / relative
        if source.is_dir():
            target.parent.mkdir(parents=True, exist_ok=True)
            shutil.copytree(source, target)
    (stage / "README.md").write_text("# KelasKA GPU weights cache\n", encoding="utf-8")
    (stage / "model-metadata.json").write_text(
        _json.dumps(
            {
                "ownerSlug": "akjdev",
                "title": "KelasKA GPU Models",
                "slug": "kelaska-gpu-models",
                "subtitle": "ComfyUI/SDXL, VoxCPM, FunASR and Ollama caches",
                "isPrivate": True,
                "description": "# KelasKA GPU cache",
                "publishTime": "",
                "provenanceSources": "",
            },
            indent=2,
        ),
        encoding="utf-8",
    )
    (stage / "model-instance-metadata.json").write_text(
        _json.dumps(
            {
                "ownerSlug": "akjdev",
                "modelSlug": "kelaska-gpu-models",
                "instanceSlug": "default",
                "framework": "pyTorch",
                "overview": "Pre-downloaded GPU weights for KelasKA workers",
                "usage": "# Model Format\n\nNative service caches",
                "licenseName": "Apache 2.0",
                "fineTunable": False,
                "trainingData": [],
                "modelInstanceType": "Unspecified",
                "baseModelInstanceId": 0,
                "externalBaseModelUrl": "",
            },
            indent=2,
        ),
        encoding="utf-8",
    )
    try:
        import kaggle  # noqa: F401 - Kaggle images ship the CLI
    except ImportError:
        run(sys.executable, "-m", "pip", "install", "-q", "kaggle", check=False)
    created = run("kaggle", "models", "create", "-p", str(stage), check=False)
    if created.returncode != 0:
        log("model already exists or creation failed; creating/updating the variation")
    run("kaggle", "models", "instances", "create", "-p", str(stage), check=False)
    version = run(
        "kaggle",
        "models",
        "instances",
        "versions",
        "create",
        "-p",
        str(stage),
        "-r",
        "tar",
        "-n",
        "refresh GPU weights",
        "akjdev/kelaska-gpu-models/PyTorch/default",
        check=False,
    )
    if version.returncode != 0:
        log("model version upload failed; see logs for the kaggle CLI output")
    else:
        log("GPU model cache published as akjdev/kelaska-gpu-models/PyTorch/default")


def main() -> None:
    LOG_DIR.mkdir(parents=True, exist_ok=True)
    signal.signal(signal.SIGTERM, request_stop)
    signal.signal(signal.SIGINT, request_stop)

    unpack_staged()
    bun = install_bun()
    clone_repo()
    # The gateway starts before prepare_environment() so the manifest chooser
    # knows whether OmniRoute is actually up; a failed gateway falls back to
    # the Gemini manifest instead of booting with a dead provider.
    if not IS_WORKER and OMNIROUTE_ENABLED and prepare_omniroute():
        start_omniroute()
    prepare_environment()
    if IS_WORKER and not has_gpu():
        raise SystemExit("gpu-worker requested but this Kaggle session has no GPU")
    start_gpu_services()
    if IS_WORKER:
        publish_models()
        start_gpu_proxy()
    else:
        app_dir = prepare_app(bun)
        start_app(app_dir, bun)
        wait_for_app()
    start_tunnel()
    start_general_tunnel()

    log("")
    log("=" * 72)
    if IS_WORKER:
        log("KelasKA GPU worker is running (no app, no DB pool).")
    else:
        log("KelasKA compute node is running.")
    if TUNNEL_URL:
        log(f"  public URL: {TUNNEL_URL}")
    if not IS_WORKER:
        if OMNIROUTE_ACTIVE:
            log("  OmniRoute: https://omniroute.riau.ai (loopback :20128, general tunnel)")
        log(f"  KAGGLE_PROXY_TOKEN=<same as KELASKA_PROXY_TOKEN>")
        log(f"  health: http://127.0.0.1:{APP_PORT}/api/health")
    log("=" * 72)

    started_at = time.time()
    while not STOP_REQUESTED:
        if time.time() - started_at > MAX_RUNTIME_SECONDS:
            log("maximum runtime reached; exiting to free the quota")
            break
        if not IS_WORKER:
            try:
                payload = app_health()
                log(
                    f"health: {payload.get('status', '?')} "
                    f"tts={payload.get('capabilities', {}).get('tts')}"
                )
            except Exception as error:
                log(f"health check failed: {error}")
            if OMNIROUTE_ACTIVE:
                log(f"omniroute: {'up' if omniroute_healthy() else 'down'}")
        for _ in range(60):
            if STOP_REQUESTED:
                break
            time.sleep(1)
    cleanup()


if __name__ == "__main__":
    try:
        if os.environ.get("KELASKA_BENCHMARK_RUN") == "1":
            # Benchmarks wake (deploy/vercel api/wake.ts): Kaggle executes
            # this notebook through its benchmarks scheduler instead of the
            # batch kernel queue, which can sit in QUEUED for hours. The
            # task run must produce a run file when the loop exits, so main()
            # runs inside a minimal kbench task; the llm argument is unused
            # (the app talks to its own configured providers). The loop cap
            # comes from KELASKA_MAX_RUNTIME in the injected env.
            import kaggle_benchmarks as kbench

            @kbench.task(name=os.environ.get("KELASKA_BENCHMARK_TASK_NAME") or "kelaska_compute")
            def _kelaska_app(llm):  # noqa: ANN001 - kbench injects the model chat
                main()

            _kelaska_app.run(kbench.llm)
        else:
            main()
    finally:
        cleanup()
