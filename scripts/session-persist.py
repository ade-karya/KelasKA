#!/usr/bin/env python3
"""Persist Kaggle-session state (OmniRoute + Webmin) outside the notebook.

Kaggle notebooks are ephemeral: /kaggle/working and /etc are gone when the
session ends. This script snapshots the two stateful pieces into a private
Supabase Storage bucket and restores them at the start of the next session:

  omniroute/omniroute-data.tar.gz   SQLite DB (consistent copy), .env,
                                    jwt.secret, api_key.secret, admin-password
  webmin/webmin-data.tar.gz         /etc/webmin (users, ACLs, module config,
                                    miniserv.pem)

The Supabase service-role key and URL are read from .env.local (or the
environment). Hugging Face S3 is optional: set KELASKA_PERSIST_HF_S3=1 and the
HF_S3_* variables to mirror every snapshot to that bucket as well. A failing
HF upload is logged but never blocks the Supabase copy.

Usage:
  python3 scripts/session-persist.py restore omniroute [--dest DIR]
  python3 scripts/session-persist.py backup  omniroute [--src DIR]
  python3 scripts/session-persist.py restore webmin [--dest DIR]
  python3 scripts/session-persist.py backup  webmin
  python3 scripts/session-persist.py loop [--interval SECONDS]
  python3 scripts/session-persist.py status

`restore` exits 1 when no snapshot exists, so a caller can fall back to the
packaged artifact. `backup` exits 1 when there is nothing to snapshot.
"""

from __future__ import annotations

import argparse
import base64
import json
import os
import shutil
import signal
import sqlite3
import subprocess
import sys
import tarfile
import tempfile
import time
import urllib.error
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
ENV_FILE = Path(os.environ.get("KELASKA_ENV_FILE", ROOT / ".env.local"))
BUCKET = os.environ.get("KELASKA_PERSIST_BUCKET", "kelaska-persist")
OMNI_DEFAULT = Path(
    os.environ.get("KELASKA_OMNIROUTE_DATA", "/kaggle/working/omniroute-data")
)
WEBMIN_DIR = Path(os.environ.get("KELASKA_WEBMIN_DIR", "/etc/webmin"))
OBJECTS = {
    "omniroute": "omniroute/omniroute-data.tar.gz",
    "webmin": "webmin/webmin-data.tar.gz",
}
# Files that must not be copied verbatim: SQLite WAL/SHM are folded into the
# consistent DB copy, and logs/caches are not configuration.
OMNI_SKIP = {
    "storage.sqlite",
    "storage.sqlite-wal",
    "storage.sqlite-shm",
    "omniroute.pid",
    "cache",
    "call_logs",
    "logs",
    "db_backups",
}


def log(message: str) -> None:
    print(f"[session-persist] {message}", flush=True)


def parse_env_text(text: str) -> dict[str, str]:
    values: dict[str, str] = {}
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
            values[key] = value
    return values


def load_env() -> dict[str, str]:
    values: dict[str, str] = {}
    if ENV_FILE.exists():
        values.update(
            parse_env_text(ENV_FILE.read_text(encoding="utf-8", errors="replace"))
        )
    # The Kaggle kernel gets the same snapshot as a Kaggle Secret / Vercel
    # payload even when it never writes .env.local beside this script.
    encoded = os.environ.get("KELASKA_ENV_B64", "")
    if encoded:
        try:
            values.update(
                parse_env_text(base64.b64decode(encoded).decode("utf-8", "replace"))
            )
        except Exception as error:  # noqa: BLE001 - a bad snapshot must not crash
            log(f"KELASKA_ENV_B64 could not be decoded: {type(error).__name__}")
    # The process environment wins (install.sh exports overrides, and the GPU
    # kernel receives Supabase/HF keys as environment variables).
    for key, value in os.environ.items():
        if key.startswith(("SUPABASE_", "HF_S3_", "KELASKA_")) and value:
            values[key] = value
    return values


def supabase_config() -> tuple[str, str]:
    env = load_env()
    url = (env.get("SUPABASE_URL") or env.get("NEXT_PUBLIC_SUPABASE_URL") or "").rstrip("/")
    key = (
        env.get("SUPABASE_SERVICE_ROLE_KEY")
        or env.get("SUPABASE_SECRET_KEY")
        or env.get("SUPABASE_SERVICE_KEY")
        or ""
    )
    if not url or not key:
        raise SystemExit(
            "SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY/SUPABASE_SECRET_KEY are required"
        )
    return url, key


def storage_request(
    method: str,
    path: str,
    data: bytes | None = None,
    headers: dict[str, str] | None = None,
    timeout: int = 60,
) -> tuple[int, bytes]:
    url, key = supabase_config()
    request_headers = {
        "Authorization": f"Bearer {key}",
        "apikey": key,
    }
    if headers:
        request_headers.update(headers)
    request = urllib.request.Request(
        url + path,
        data=data,
        headers=request_headers,
        method=method,
    )
    try:
        with urllib.request.urlopen(request, timeout=timeout) as response:
            return response.status, response.read()
    except urllib.error.HTTPError as error:
        return error.code, error.read()
    except urllib.error.URLError as error:
        raise SystemExit(f"Supabase Storage unreachable: {error}") from error


def ensure_bucket() -> None:
    status, body = storage_request(
        "POST",
        "/storage/v1/bucket",
        json.dumps({"name": BUCKET, "public": False}).encode(),
        {"Content-Type": "application/json"},
    )
    if status not in {200, 201, 400, 409}:
        raise SystemExit(f"cannot create Supabase bucket {BUCKET}: {status} {body[:200]!r}")


def upload(path: Path, key: str) -> None:
    ensure_bucket()
    data = path.read_bytes()
    status, body = storage_request(
        "POST",
        f"/storage/v1/object/{BUCKET}/{key}",
        data,
        {"Content-Type": "application/gzip", "x-upsert": "true"},
        timeout=180,
    )
    if status not in {200, 201}:
        raise SystemExit(f"Supabase upload {key} failed: {status} {body[:300]!r}")
    log(f"uploaded {key} ({len(data) / 1024:.0f} KiB)")


def download(key: str, destination: Path) -> bool:
    status, body = storage_request(
        "GET", f"/storage/v1/object/{BUCKET}/{key}", timeout=180
    )
    if status == 404:
        return False
    if status != 200:
        raise SystemExit(f"Supabase download {key} failed: {status} {body[:300]!r}")
    destination.parent.mkdir(parents=True, exist_ok=True)
    destination.write_bytes(body)
    log(f"downloaded {key} ({len(body) / 1024:.0f} KiB)")
    return True


def hf_s3_enabled() -> bool:
    return os.environ.get("KELASKA_PERSIST_HF_S3", "0").strip().lower() in {
        "1",
        "true",
        "yes",
    }


def hf_s3_upload(path: Path, key: str) -> None:
    if not hf_s3_enabled():
        return
    try:
        import boto3  # type: ignore

        env = load_env()
        bucket = env.get("HF_S3_BUCKET", "")
        if not bucket:
            log("HF S3 mirror skipped: HF_S3_BUCKET is empty")
            return
        client = boto3.client(
            "s3",
            endpoint_url=env.get("HF_S3_ENDPOINT") or None,
            region_name=env.get("HF_S3_REGION") or "us-east-1",
            aws_access_key_id=env.get("HF_S3_ACCESS_KEY_ID"),
            aws_secret_access_key=env.get("HF_S3_SECRET_ACCESS_KEY"),
        )
        client.upload_file(
            str(path), bucket, f"session-backups/{key}", ExtraArgs={"ContentType": "application/gzip"}
        )
        log(f"mirrored {key} to Hugging Face S3 ({bucket})")
    except Exception as error:  # noqa: BLE001 - optional mirror must never block
        log(f"HF S3 mirror skipped: {type(error).__name__}: {error}")


def hf_s3_download(key: str, destination: Path) -> bool:
    if not hf_s3_enabled():
        return False
    try:
        import boto3  # type: ignore

        env = load_env()
        bucket = env.get("HF_S3_BUCKET", "")
        if not bucket:
            return False
        client = boto3.client(
            "s3",
            endpoint_url=env.get("HF_S3_ENDPOINT") or None,
            region_name=env.get("HF_S3_REGION") or "us-east-1",
            aws_access_key_id=env.get("HF_S3_ACCESS_KEY_ID"),
            aws_secret_access_key=env.get("HF_S3_SECRET_ACCESS_KEY"),
        )
        destination.parent.mkdir(parents=True, exist_ok=True)
        client.download_file(bucket, f"session-backups/{key}", str(destination))
        log(f"downloaded {key} from Hugging Face S3 ({bucket})")
        return True
    except Exception as error:  # noqa: BLE001
        log(f"HF S3 restore skipped: {type(error).__name__}: {error}")
        return False


def safe_extract(archive: Path, destination: Path) -> None:
    destination.mkdir(parents=True, exist_ok=True)
    with tarfile.open(archive, "r:gz") as tar:
        members = tar.getmembers()
        root = destination.resolve()
        for member in members:
            target = (destination / member.name).resolve()
            if target != root and root not in target.parents:
                raise SystemExit(f"refusing path traversal in snapshot: {member.name}")
            if member.issym() or member.islnk():
                link = (target.parent / member.linkname).resolve()
                if link != root and root not in link.parents:
                    raise SystemExit(f"refusing link escape in snapshot: {member.name}")
        try:
            tar.extractall(destination, filter="data")  # Python 3.12+
        except TypeError:
            tar.extractall(destination)


def make_tar(source: Path, archive: Path, arcname: str | None = None) -> None:
    archive.parent.mkdir(parents=True, exist_ok=True)
    with tarfile.open(archive, "w:gz") as tar:
        # Webmin ships absolute symlinks (reload -> /etc/webmin/.reload-init).
        # Dereference them: the target is part of the same snapshot and the
        # restore-side traversal guard rejects absolute links.
        if arcname:
            tar.add(source, arcname=arcname)
        else:
            for item in source.iterdir():
                tar.add(item, arcname=item.name)


def snapshot_omniroute(source: Path, archive: Path) -> bool:
    if not source.is_dir():
        log(f"OmniRoute data dir not found: {source}")
        return False
    with tempfile.TemporaryDirectory(prefix="kelaska-omni-") as temporary:
        stage = Path(temporary)
        for item in source.iterdir():
            if item.name in OMNI_SKIP:
                continue
            target = stage / item.name
            if item.is_dir():
                shutil.copytree(item, target, symlinks=True)
            else:
                shutil.copy2(item, target)
        database = source / "storage.sqlite"
        if database.exists():
            last_error: Exception | None = None
            for attempt in range(3):
                try:
                    source_db = sqlite3.connect(f"file:{database}?mode=ro", uri=True)
                    target_db = sqlite3.connect(stage / "storage.sqlite")
                    with target_db:
                        source_db.backup(target_db)
                    target_db.close()
                    source_db.close()
                    last_error = None
                    break
                except Exception as error:  # noqa: BLE001 - retry a busy DB
                    last_error = error
                    time.sleep(1 + attempt)
            if last_error is not None:
                log(f"SQLite snapshot failed: {last_error}")
                return False
        make_tar(stage, archive)
    return True


def snapshot_webmin(archive: Path) -> bool:
    if not WEBMIN_DIR.is_dir():
        log(f"Webmin config dir not found: {WEBMIN_DIR}")
        return False
    with tempfile.TemporaryDirectory(prefix="kelaska-webmin-") as temporary:
        stage = Path(temporary) / "etc" / "webmin"
        # Dereference the absolute reload/start/stop symlinks so the snapshot
        # contains plain files (the restore guard rejects absolute links).
        shutil.copytree(WEBMIN_DIR, stage, symlinks=False)
        make_tar(Path(temporary), archive)
    return True


def backup(target: str) -> int:
    targets = ["omniroute", "webmin"] if target == "all" else [target]
    did_work = False
    with tempfile.TemporaryDirectory(prefix="kelaska-persist-") as temporary:
        work = Path(temporary)
        for name in targets:
            archive = work / f"{name}.tar.gz"
            if name == "omniroute":
                ok = snapshot_omniroute(OMNI_DEFAULT, archive)
            else:
                ok = snapshot_webmin(archive)
            if not ok:
                continue
            upload(archive, OBJECTS[name])
            hf_s3_upload(archive, OBJECTS[name])
            did_work = True
    return 0 if did_work else 1


def apply_webmin_credentials() -> None:
    """Webmin authenticates against /etc/shadow, which is not in the snapshot.

    Re-apply the saved root password after restoring the config so the login
    keeps working in a fresh session.
    """
    env = load_env()
    user = env.get("KELASKA_WEBMIN_ROOT_USER", "root") or "root"
    password = env.get("KELASKA_WEBMIN_ROOT_PASSWORD", "")
    if not password:
        log("Webmin password not set in .env.local; keeping the current one")
        return
    result = subprocess.run(
        ["chpasswd"],
        input=f"{user}:{password}\n",
        text=True,
        capture_output=True,
        check=False,
    )
    if result.returncode != 0:
        log(
            "Webmin password update failed: "
            f"{result.stderr.strip() or result.stdout.strip() or result.returncode}"
        )
    else:
        log(f"Webmin password re-applied for {user}")


def restore(target: str, destination: Path | None) -> int:
    if target == "omniroute":
        dest = destination or OMNI_DEFAULT
    elif target == "webmin":
        dest = destination or Path("/")
    else:
        raise SystemExit("restore needs a concrete target (omniroute or webmin)")
    with tempfile.TemporaryDirectory(prefix="kelaska-restore-") as temporary:
        archive = Path(temporary) / "snapshot.tar.gz"
        if not download(OBJECTS[target], archive) and not hf_s3_download(
            OBJECTS[target], archive
        ):
            log(f"no {target} snapshot found")
            return 1
        if target == "omniroute":
            dest.mkdir(parents=True, exist_ok=True)
            # A stale WAL/SHM pair from the previous data dir must not be
            # replayed against the restored SQLite file.
            for suffix in ("-wal", "-shm"):
                stale = dest / f"storage.sqlite{suffix}"
                if stale.exists():
                    stale.unlink()
            safe_extract(archive, dest)
            log(f"restored OmniRoute data into {dest}")
        else:
            staging = Path(temporary) / "staging"
            safe_extract(archive, staging)
            source = staging / "etc" / "webmin"
            if not source.is_dir():
                log("snapshot has no etc/webmin directory")
                return 1
            if dest == Path("/"):
                # Replace the fresh install's config with the saved one, but
                # keep a copy so a broken restore can be undone by hand.
                backup = Path("/etc/webmin.before-restore")
                if backup.exists():
                    shutil.rmtree(backup)
                if WEBMIN_DIR.exists():
                    shutil.copytree(WEBMIN_DIR, backup, symlinks=True)
                shutil.copytree(source, WEBMIN_DIR, dirs_exist_ok=True)
                log(f"restored Webmin config into {WEBMIN_DIR}")
                apply_webmin_credentials()
            else:
                dest.mkdir(parents=True, exist_ok=True)
                shutil.copytree(source, dest / "etc" / "webmin", dirs_exist_ok=True)
                log(f"restored Webmin config into {dest}")
    return 0


def list_prefix(prefix: str) -> list[dict]:
    status_code, body = storage_request(
        "POST",
        f"/storage/v1/object/list/{BUCKET}",
        json.dumps(
            {
                "prefix": prefix,
                "limit": 100,
                "sortBy": {"column": "name", "order": "asc"},
            }
        ).encode(),
        {"Content-Type": "application/json"},
    )
    if status_code != 200:
        log(f"list {prefix or '/'} failed: {status_code} {body[:300]!r}")
        return []
    return json.loads(body)


def status() -> int:
    ensure_bucket()
    found = False
    for name, key in OBJECTS.items():
        prefix = key.rsplit("/", 1)[0]
        for item in list_prefix(prefix + "/"):
            if item.get("id") is None:
                continue
            found = True
            metadata = item.get("metadata") or {}
            size = metadata.get("size", "?")
            updated = item.get("updated_at", "?")
            print(f"{name}  {item.get('name', '?')}  {size} bytes  {updated}")
    if not found:
        print("(no snapshots)")
    return 0


def loop(interval: int) -> int:
    log(f"backup loop every {interval}s")
    stopping = {"requested": False}

    def request_stop(_signum, _frame):
        stopping["requested"] = True

    signal.signal(signal.SIGTERM, request_stop)
    signal.signal(signal.SIGINT, request_stop)
    while not stopping["requested"]:
        try:
            backup("all")
        except Exception as error:  # noqa: BLE001 - keep the loop alive
            log(f"backup failed: {type(error).__name__}: {error}")
        deadline = time.monotonic() + max(30, interval)
        while not stopping["requested"] and time.monotonic() < deadline:
            time.sleep(1)
    # Best effort: the session manager usually sends SIGTERM before killing
    # the kernel, so take one last consistent snapshot.
    try:
        backup("all")
    except Exception as error:  # noqa: BLE001
        log(f"final backup failed: {type(error).__name__}: {error}")
    return 0


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("command", choices=["backup", "restore", "loop", "status"])
    parser.add_argument("target", nargs="?", default="all", choices=["omniroute", "webmin", "all"])
    parser.add_argument("--src", type=Path, help="source dir for backup omniroute")
    parser.add_argument("--dest", type=Path, help="destination dir for restore")
    parser.add_argument("--interval", type=int, default=300)
    args = parser.parse_args()
    global OMNI_DEFAULT
    if args.src:
        OMNI_DEFAULT = args.src
    if args.command == "backup":
        return backup(args.target)
    if args.command == "restore":
        return restore(args.target, args.dest)
    if args.command == "status":
        return status()
    return loop(args.interval)


if __name__ == "__main__":
    sys.exit(main())
