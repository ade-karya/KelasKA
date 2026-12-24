# Preparing the `kelaska-gpu-models` Kaggle dataset

A Kaggle GPU session starts on a fresh container. Without a dataset mount,
every cold start spends 10+ minutes and several GB re-downloading SDXL,
FunASR, VoxCPM2 and Ollama weights. The private dataset below is mounted read-
only into the kernel and linked into the writable model directory by
`scripts/gpu-services.sh` (`GPU_MODEL_CACHE`).

## Expected layout

```
kelaska-gpu-models/
├── app/                                        (prebuilt standalone Next.js app)
├── app.bin                                     (single-file alternative to app/, see below)
├── omniroute/                                  (prebuilt OmniRoute gateway, see below)
├── omniroute.bin                               (single-file alternative to omniroute/)
├── omniroute-data/                             (optional preconfigured OmniRoute SQLite)
│   └── storage.sqlite
├── comfyui/
│   └── models/
│       └── checkpoints/
│           └── sd_xl_base_1.0.safetensors      (~6.9 GB)
├── hf/                                         (HF cache: hub/, xet/)
│   └── hub/
│       ├── models--Open-AI-Speech--VoxCPM2/    (or the exact VoxCPM cache id)
│       └── models--iic--SenseVoiceSmall/
├── modelscope/                                 (modelscope cache, if used)
└── ollama/                                     (Ollama models/ layout)
    ├── blobs/
    └── manifests/
        └── registry.ollama.ai/
            └── library/
                └── llama3.2/
                    └── 3b/                      (tag file with the digest)
```

The container paths are read-only. `gpu-services.sh` only **links** files that
already exist there; anything missing is still downloaded into
`/kaggle/temp/gpu-models`, so a partial dataset degrades gracefully. The kernel
detects a mount by any of `comfyui/`, `ollama/`, `omniroute/`, `omniroute-data/`
or `app/` (weights take precedence), so publishing only `omniroute/` into the
small `kelaska-gpu-models` dataset is enough to start the gateway before the
weights are uploaded.

## Building it once on a machine with a GPU

The simplest source is a host that already ran `scripts/gpu-services.sh` with
the same model versions (see AGENTS.md → "Local GPU model services"). Copy the
model directory it produced:

```bash
GPU_DIR=/opt/gpu-models              # or /kaggle/working/gpu-models on a prior run
STAGE=$(mktemp -d)
mkdir -p "$STAGE/comfyui/models/checkpoints" "$STAGE/hf" "$STAGE/modelscope" "$STAGE/ollama"
cp -a "$GPU_DIR/comfyui/models/checkpoints/." "$STAGE/comfyui/models/checkpoints/"
cp -a "$GPU_DIR/hf/." "$STAGE/hf/"
cp -a "$GPU_DIR/modelscope/." "$STAGE/modelscope/"
cp -a "$GPU_DIR/ollama/." "$STAGE/ollama/"
```

Without an existing GPU host, let one Kaggle run populate `/kaggle/temp/gpu-models`
(the Worker's first start), then copy that directory into a new dataset version.
Subsequent starts are fast.

## Prebuilt app (APP_MODE)

Consumed by the deploy/kaggle branch kernel (the Colab branch kernel is
GPU-only and does not mount the app). `app/` is the prebuilt standalone
Next.js app from
`deploy/scripts/package-kaggle-app.sh`. Upload
**one** form, not both: with `--dir-mode zip` the directory becomes `app.zip`,
and Kaggle's dataset processor unpacks archives by extension and drops a
version that expands to many files (observed 2026-12-10: a 191 MB `app.zip`
of 13.7k files was accepted — "Dataset version is being created" — but `app/`
never appeared in `kaggle datasets files` while the status stayed `ready`).
Ship `app.bin` instead, the same single-file form as `omniroute.bin`:

```bash
bash deploy/scripts/package-kaggle-app.sh --out "$STAGE/app" --archive "$STAGE/app.bin"
# then remove "$STAGE/app" from the staging folder before uploading
```

`app.bin` is a gzipped tar with the tree contents at its root; the kernel
detects the compression by magic, extracts it into a staging dir, verifies
`server.js`, and only then swaps it into place. Keep the uncompressed
directory out of the staging folder once the archive exists.

## OmniRoute gateway

`omniroute/` is the prebuilt npm package tree (plus the Node runtime that built
its native better-sqlite3 module). Build it once on a Linux x64 host; a cold
Kaggle kernel only copies it, so no `npm install` happens at boot:

```bash
bash deploy/scripts/package-omniroute.sh --out "$STAGE/omniroute" \
  --archive "$STAGE/omniroute.bin"
# or embed the configured provider connections and API keys in it:
bash deploy/scripts/package-omniroute.sh --out "$STAGE/omniroute" \
  --data ~/.omniroute --archive "$STAGE/omniroute.bin"
```

Upload **one** form, not both. Kaggle's dataset processor unpacks archives by
extension and drops a version whose archive expands to the ~150k-file
`node_modules` tree (observed 2026-12-01: the directory, its auto-zip and a
plain `omniroute.tar.gz` all failed; the identical tar.gz bytes named
`omniroute.bin` stayed `Ready`). `omniroute.bin` is a gzipped tar with the tree
contents at its root; the kernel detects the compression by magic and extracts
it into `/kaggle/temp/omniroute`. Keep the uncompressed directory out of the
staging folder once the archive exists.

The artifact can live in `kelaska-gpu-models`, in `kelaska-runtime`, or in a
small dataset of its own: the kernel looks for `omniroute/`, `omniroute.bin` and
`omniroute-data/` at every mount under `/kaggle/input`, so a gateway refresh
never re-uploads the 8 GB weights. `akjdev/kelaska-omniroute` is the dedicated
private dataset created on 2026-12-01 with `omniroute.bin` 3.8.54
(`kaggle datasets create -p <dir-with-omniroute.bin> -r skip`); a deployment
that keeps the artifact there only has to add it to Vercel's `KAGGLE_DATASETS`
next to `akjdev/kelaska-runtime`, because a dataset is not attached unless the
kernel's `datasetDataSources` names it.

The version is pinned in `deploy/omniroute.version` (currently the latest
stable release). Stop OmniRoute before copying `~/.omniroute` so SQLite
checkpoints the WAL; the kernel warns when the packaged version differs from the
pin. A data dir left outside the artifact goes in `omniroute-data/` (the kernel
looks for `storage.sqlite` there). Create the API keys in that data dir with the
same `API_KEY_SECRET` as the Kaggle Secret `KELASKA_OMNIROUTE_API_KEY_SECRET`, or
they are rejected; its `.env` also carries `STORAGE_ENCRYPTION_KEY`, which
decrypts the connected provider credentials, so keep the dataset private.

## Publishing

```bash
# First version
kaggle datasets create -p "$STAGE" \
  --dir-mode zip \
  -m 'KelasKA GPU model weights (ComfyUI/SDXL, HF caches, Ollama)' \
  --private

# Later versions (keeps the same dataset slug)
kaggle datasets version -p "$STAGE" -m 'refresh weights' --dir-mode zip
```

The dataset slug must match the Worker's `KAGGLE_DATASET` variable
(`akjdev/kelaska-gpu-models`). Kaggle mounts it at
`/kaggle/input/kelaska-gpu-models/`; the kernel also auto-detects any
`/kaggle/input/*` directory containing `comfyui/` or `ollama/`.

## Size and quota notes

- Kaggle private datasets have a size limit; check the current limit before
  adding more checkpoints. SDXL alone is ~6.9 GB and VoxCPM2 a few GB, and the
  prebuilt OmniRoute tree is ~3 GB (its embedded `node` runtime included).
- Do not copy the `.venv*`, ComfyUI source tree, logs or PID files into the
  dataset — those are installed or created on every run by the kernel.
- Keep `hf/` and `modelscope/` caches in the dataset even if a model appears
  unused: FunASR/VoxCPM download through HF at import time and a missing cache
  entry silently adds minutes to the cold start.
