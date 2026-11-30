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

Required Kaggle Secrets (Secrets -> Add new secret):
  KELASKA_GPU_TUNNEL_TOKEN   token of the named Cloudflare Tunnel for gpu.
  KELASKA_GPU_LEASE_KEY      same value as the Worker's GPU_LEASE_KEY.
  APP_MODE additionally:
    KELASKA_APP_TUNNEL_TOKEN  named tunnel for app.kelaska.riau.ai -> :3000
    KELASKA_ENV_B64           base64 of the production .env.local
    KELASKA_OPENMAIC_YML_B64  optional; overrides both shipped manifests
    KELASKA_LLMRIAU_API_KEY   optional; key for the llm.riau.ai LLM gateway.
                              Also accepted as LLMRIAU_API_KEY. When absent
                              (and not already in KELASKA_ENV_B64) the kernel
                              writes openmaic.kaggle.google.yml instead of
                              openmaic.kaggle.yml, so a deployment without
                              the key still boots.
    KELASKA_APP_MODE          "1" enables APP_MODE when no env var is set

Optional Kaggle Secrets / environment:
  KELASKA_REPO_URL           default https://github.com/ade-karya/KelasKA.git
  KELASKA_REPO_REF           default Colab
  KELASKA_GPU_SERVICES       default comfyui,funasr,voxcpm,ollama
  KELASKA_GPU_DATASET_DIR    default: first /kaggle/input/* with model dirs
"""

from __future__ import annotations

import asyncio
import base64
import json
import os
import re
import shutil
import signal
import socket
import subprocess
import sys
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
    for candidate in sorted(root.iterdir()):
        if (candidate / "comfyui").is_dir() or (candidate / "ollama").is_dir():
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
    mounted as a subfolder of the model dataset.
    """
    artifact = Path(os.environ.get("KELASKA_APP_ARTIFACT_DIR", "") or "")
    if not artifact.is_dir():
        dataset = find_dataset_dir()
        candidate = dataset / "app" if dataset else None
        if candidate and (candidate / "server.js").is_file():
            artifact = candidate
    if not (artifact / "server.js").is_file():
        raise SystemExit(
            "KELASKA_APP_MODE needs a prebuilt standalone app: "
            "put server.js in <model-dataset>/app or set KELASKA_APP_ARTIFACT_DIR"
        )

    log(f"app artifact: {artifact}")
    if APP_DIR.exists():
        shutil.rmtree(APP_DIR)
    shutil.copytree(artifact, APP_DIR)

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
    (APP_DIR / ".env.local").write_text(env_text, encoding="utf-8")

    yml_b64 = secret("KELASKA_OPENMAIC_YML_B64")
    if yml_b64:
        (APP_DIR / "openmaic.yml").write_text(
            base64.b64decode(yml_b64).decode("utf-8"), encoding="utf-8"
        )
        log("wrote openmaic.yml from KELASKA_OPENMAIC_YML_B64")
    else:
        # ${VAR} interpolation is fatal at boot, so the gateway manifest is
        # only safe when its key is present; otherwise ship the Gemini one.
        name = (
            "openmaic.kaggle.yml"
            if env_value(env_text, "LLMRIAU_API_KEY")
            else "openmaic.kaggle.google.yml"
        )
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
        app_ready = (not APP_MODE) or port_open(APP_PORT)
        # The Worker flips gpu:status from this response. In APP_MODE it must
        # also prove the app is up before API traffic is sent to the session.
        ready = READY and app_ready
        response = {
            "ok": ready,
            "ready": ready,
            "port": PROXY_PORT,
            "services": services,
            "app": app_ready if APP_MODE else None,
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
    log("shutting down GPU services and tunnel")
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
        prepare_app()
        start_app()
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
