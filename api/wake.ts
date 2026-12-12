/**
 * Vercel function that wakes the on-demand Kaggle compute node.
 *
 * The static Vercel UI has zero functions for normal traffic: `vercel.json`
 * rewrites `/api/*` straight to the tunnel. This single function exists only
 * for `/api/wake`, which the auth session provider calls when `/api/auth/me`
 * is unreachable (the Kaggle session was stopped). The browser polls
 * `/api/auth/me` until the app behind the named tunnel answers again.
 *
 * CPU app sessions start through the Kaggle Benchmarks scheduler
 * (`CreateBenchmarkTask` + `BatchScheduleBenchmarkTaskRuns`, the
 * kaggle-benchmarks invocation scheme): a committed batch kernel
 * (`SaveKernel` + `SAVE_AND_RUN_ALL`) can sit in QUEUED for hours, while a
 * scheduled benchmark run starts executing immediately. The kernel source is
 * a `# %%` percent-format script, converted to a notebook here exactly like
 * `deploy/kaggle/make-notebook.mjs` does for manual pushes. `KAGGLE_WAKE_SCHEME=kernel`
 * falls back to the old `SaveKernel` path for the CPU app.
 *
 * GPU worker sessions stay on `SaveKernel`: benchmarks runs are CPU-shaped
 * (no GPU/machine-shape option), and an interactive `CreateKernelSession`
 * GPU/TPU session starts instantly but dies seconds later without a Jupyter
 * websocket client — its channels URL (a signed proxy JWT) is only issued to
 * a browser notebook session, never through the public API, so a Vercel
 * function cannot provision or hold one.
 *
 * Hobby allows at most 12 functions, so keep every wake path in this file.
 */
import type { IncomingMessage, ServerResponse } from 'node:http';

const KAGGLE_API = 'https://api.kaggle.com/v1/kernels.KernelsApiService';
const BENCHMARKS_API = 'https://api.kaggle.com/v1/benchmarks.BenchmarkTasksApiService';
// The benchmarks scheduler runs the task against a registered model; the
// kernel ignores the model chat and serves the app instead. Overridable
// because the catalogue rotates slugs (KAGGLE_BENCHMARK_MODEL_SLUG).
export const DEFAULT_BENCHMARK_MODEL_SLUG = 'gemini-3.8-flash';
// A benchmark run is a bounded execution, not an 11 h kernel session: the
// injected KELASKA_MAX_RUNTIME caps the kernel loop for this variant and the
// next wake (browser polls /api/auth/me) schedules a fresh run.
export const DEFAULT_BENCHMARK_MAX_RUNTIME_SECONDS = '5400';
// Hobby functions default to a 10 s wall clock; keep each Kaggle call short.
const REQUEST_TIMEOUT_MS = 8_000;
const COOLDOWN_MS = 5 * 60 * 1000;
export const DEFAULT_KERNEL_SOURCE_URL =
  'https://raw.githubusercontent.com/ade-karya/KelasKA/refs/heads/deploy/kaggle/deploy/kaggle/kelaska-vercel-kernel.py';

export const config = { api: { bodyParser: false } };

export type KernelStatus = 'queued' | 'running' | 'complete' | 'error' | 'cancelled' | 'unknown';

export interface WakeResult {
  started: boolean;
  status: string;
  ref?: string;
  url?: string;
  message?: string;
}

type Env = NodeJS.ProcessEnv;

/** KGAT tokens use Bearer; classic kaggle.json keys use Basic. */
export function kaggleAuthHeader(env: Env = process.env): string {
  const key = env.KAGGLE_KEY?.trim() ?? '';
  if (!key) throw new Error('KAGGLE_KEY is not configured on Vercel');
  if (key.startsWith('KGAT_')) return `Bearer ${key}`;
  const username = env.KAGGLE_USERNAME?.trim();
  if (!username) throw new Error('KAGGLE_USERNAME is required for a classic Kaggle key');
  return `Basic ${Buffer.from(`${username}:${key}`).toString('base64')}`;
}

/** Kaggle's slug is the full `owner/kernel` ref; userName/kernelSlug are separate. */
export function splitKernelRef(ref: string): { owner: string; slug: string } {
  const [owner, slug, extra] = ref.split('/');
  if (!owner || !slug || extra) {
    throw new Error(`KAGGLE_KERNEL_REF must be owner/kernel-slug, got ${JSON.stringify(ref)}`);
  }
  return { owner, slug };
}

export function kernelStatus(value: unknown): KernelStatus {
  const raw = typeof value === 'string' ? value.toUpperCase() : value;
  if (raw === 0 || raw === '0' || raw === 'QUEUED') return 'queued';
  if (raw === 1 || raw === '1' || raw === 'RUNNING') return 'running';
  if (raw === 2 || raw === '2' || raw === 'COMPLETE') return 'complete';
  if (raw === 3 || raw === '3' || raw === 'ERROR') return 'error';
  if (
    raw === 4 ||
    raw === '4' ||
    raw === '5' ||
    raw === 'CANCEL_REQUESTED' ||
    raw === 'CANCEL_ACKNOWLEDGED'
  ) {
    return 'cancelled';
  }
  return 'unknown';
}

/**
 * Inject the application environment into the kernel source before any
 * `secret()` call runs. The kernel reads `os.environ` first, so a Vercel
 * Secret is enough and the operator does not have to set Kaggle Secrets by
 * hand. The payload lives only in this private kernel on Kaggle, never in git.
 */
function parseEnvText(text: string): Record<string, string> {
  const values: Record<string, string> = {};
  for (let line of text.split(/\r?\n/)) {
    line = line.trim();
    if (!line || line.startsWith('#')) continue;
    if (line.startsWith('export ')) line = line.slice(7).trim();
    const separator = line.indexOf('=');
    if (separator < 0) continue;
    const key = line.slice(0, separator).trim();
    let value = line.slice(separator + 1).trim();
    if (value.length >= 2 && ['"', "'"].includes(value[0]) && value.at(-1) === value[0]) {
      value = value.slice(1, -1);
    }
    if (key) values[key] = value;
  }
  return values;
}

export function injectedKernelSource(source: string, env: Env = process.env): string {
  // A full .env.local is ~10 KB base64, above Vercel's per-variable value
  // limit. It is stored as numbered chunks; keep the legacy single value as
  // the first chunk so older deployments still work.
  const chunks = Array.from(
    { length: 8 },
    (_, i) => env[`KELASKA_ENV_B64_${i + 1}`]?.trim() ?? '',
  ).join('');
  // Prefer chunks: a legacy single value alongside them doubles the base64
  // and the kernel's base64.b64decode(...).decode('utf-8') then fails.
  const encoded = chunks || env.KELASKA_ENV_B64?.trim() || '';
  if (!encoded) throw new Error('KELASKA_ENV_B64 is not configured on Vercel');
  const values = parseEnvText(Buffer.from(encoded, 'base64').toString('utf8'));
  // The kernel calls secret("KELASKA_ENV_B64") before touching the values; it
  // needs the variable itself, not just the env text it decodes to.
  values.KELASKA_ENV_B64 = encoded;
  for (const key of [
    'KELASKA_AUTH_PUBLIC_URL',
    'KELASKA_APP_TUNNEL_TOKEN',
    'KELASKA_APP_PUBLIC_URL',
    'KELASKA_GPU_TUNNEL_TOKEN',
    // The general tunnel owns `omniroute.riau.ai` (and the Webmin/dashboard
    // hostnames). The kernel starts it beside the `api.` connector when this
    // is set; without it a woken session answers 502 on the gateway URL.
    'KELASKA_GENERAL_TUNNEL_TOKEN',
    'KELASKA_GPU_PUBLIC_URL',
    'KELASKA_GPU_SERVICES',
    'KELASKA_MODE',
    // Benchmarks wake variant (see wakeBenchmarkCompute): the kernel wraps
    // main() in a kbench task and caps its loop via KELASKA_MAX_RUNTIME.
    'KELASKA_BENCHMARK_RUN',
    'KELASKA_BENCHMARK_TASK_NAME',
    'KELASKA_MAX_RUNTIME',
    'KELASKA_OPENMAIC_YML_B64',
    'KELASKA_PROXY_TOKEN',
    'KELASKA_GITHUB_TOKEN',
    // OmniRoute gateway (https://omniroute.riau.ai). The app session starts it
    // headless on 127.0.0.1:20128 from the prebuilt artifact in the private
    // model dataset; these are the secrets its kernel reads before its first
    // Kaggle Secret lookup.
    'KELASKA_OMNIROUTE_ENABLED',
    'KELASKA_OMNIROUTE_HEADLESS',
    'KELASKA_OMNIROUTE_API_KEY',
    'KELASKA_OMNIROUTE_API_KEY_SECRET',
    'KELASKA_OMNIROUTE_JWT_SECRET',
    'KELASKA_OMNIROUTE_INITIAL_PASSWORD',
  ]) {
    const override = env[key]?.trim();
    if (override) values[key] = override;
  }
  const payload = Buffer.from(JSON.stringify(values), 'utf8').toString('base64');
  const prefix =
    '# App environment injected by the Vercel wake function (Vercel Secret, not Kaggle Secrets).\n' +
    'import os as _kelaska_env_os, base64 as _kelaska_env_b64, json as _kelaska_env_json\n' +
    `_kelaska_env_os.environ.update(_kelaska_env_json.loads(_kelaska_env_b64.b64decode('${payload}').decode('utf-8')))\n`;
  // `from __future__ import annotations` must stay the first statement in the
  // kernel, otherwise Python exits with a SyntaxError before any cell runs.
  const lines = source.split(/\r?\n/);
  const futureIndex = lines.findIndex((line) =>
    line.trimStart().startsWith('from __future__ import '),
  );
  if (futureIndex >= 0) {
    lines.splice(futureIndex + 1, 0, prefix);
    return lines.join('\n');
  }
  return `${prefix}\n${source}`;
}

/** The SDK serializes enums by name and expects the full slug. */
export function saveKernelBody(
  ref: string,
  source: string,
  env: Env = process.env,
): Record<string, unknown> {
  const { owner, slug } = splitKernelRef(ref);
  const timeout = Number(env.KAGGLE_SESSION_TIMEOUT_SECONDS ?? '');
  // CPU is the default: a GPU session is started only when the caller asks
  // for it with POST /api/wake {"gpu": true}.
  const gpu = env.KAGGLE_ENABLE_GPU?.trim().toLowerCase() === 'true';
  const shape = env.KAGGLE_MACHINE_SHAPE?.trim();
  return {
    slug: `${owner}/${slug}`,
    newTitle: env.KAGGLE_KERNEL_TITLE?.trim() || 'KelasKA Compute',
    text: source,
    language: 'python',
    kernelType: 'script',
    isPrivate: true,
    enableGpu: gpu,
    enableInternet: true,
    ...(gpu && shape ? { machineShape: shape } : {}),
    // Private datasets are attached read-only at /kaggle/input: the prebuilt
    // app + source (no clone/build) and the cached GPU weights.
    datasetDataSources: (env.KAGGLE_DATASETS?.trim() || env.KAGGLE_DATASET?.trim() || '')
      .split(',')
      .map((value) => value.trim())
      .filter(Boolean),
    modelDataSources: (
      env.KAGGLE_MODEL_DATASOURCES?.trim() || 'akjdev/kelaska-gpu-models/PyTorch/default'
    )
      .split(',')
      .map((value) => value.trim())
      .filter(Boolean),
    categoryIds: [],
    kernelExecutionType: 'SAVE_AND_RUN_ALL',
    ...(Number.isFinite(timeout) && timeout > 0
      ? { sessionTimeoutSeconds: Math.floor(timeout) }
      : {}),
  };
}

async function kagglePost<T>(
  method: string,
  body: unknown,
  env: Env,
  apiBase: string = KAGGLE_API,
): Promise<T> {
  const response = await fetch(`${apiBase}/${method}`, {
    method: 'POST',
    headers: {
      authorization: kaggleAuthHeader(env),
      'content-type': 'application/json',
      accept: 'application/json',
      'user-agent': 'kelaska-vercel-wake/1.0',
    },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });
  const raw = await response.text();
  let payload: Record<string, unknown> = {};
  if (raw) {
    try {
      payload = JSON.parse(raw) as Record<string, unknown>;
    } catch {
      payload = { message: raw.slice(0, 300) };
    }
  }
  if (!response.ok) {
    const message =
      (typeof payload.message === 'string' && payload.message) ||
      (typeof payload.error === 'string' && payload.error) ||
      `Kaggle ${method} failed (${response.status})`;
    throw new Error(message);
  }
  return payload as T;
}

/** Private datasets attached to a wake, split like `SaveKernel`'s list. */
export function wakeDatasetSources(env: Env = process.env): string[] {
  return (env.KAGGLE_DATASETS?.trim() || env.KAGGLE_DATASET?.trim() || '')
    .split(',')
    .map((value) => value.trim())
    .filter(Boolean);
}

/**
 * Convert the `# %%` percent-format kernel source to notebook JSON.
 *
 * Mirrors `deploy/kaggle/make-notebook.mjs` (the manual-push converter) and
 * the kaggle-benchmarks `kaggle_client` conversion (py:percent via jupytext):
 * `# %% [markdown]` cells become markdown with the leading `#` stripped,
 * every other cell stays code. No `kaggle` metadata block is emitted — a
 * benchmarks backing notebook gets its accelerator/dataset settings from the
 * task options, not the notebook metadata.
 */
export function pyPercentToNotebook(source: string): string {
  const cells: Array<Record<string, unknown>> = [];
  let current: string[] | null = null;
  let kind: 'code' | 'markdown' = 'code';
  const flush = () => {
    if (!current) return;
    while (current.length && current[current.length - 1].trim() === '') current.pop();
    if (current.length) {
      if (kind === 'markdown') {
        const text = current.map((line) => line.replace(/^# ?/, '')).join('\n');
        cells.push({
          cell_type: 'markdown',
          metadata: {},
          source: text.split('\n').map((line, i, all) => (i === all.length - 1 ? line : `${line}\n`)),
        });
      } else {
        cells.push({
          cell_type: 'code',
          execution_count: null,
          metadata: {},
          outputs: [],
          source: current.map((line, i, all) => (i === all.length - 1 ? line : `${line}\n`)),
        });
      }
    }
    current = null;
  };
  for (const line of source.split('\n')) {
    const marker = /^# %%(.*)$/.exec(line);
    if (marker) {
      flush();
      kind = marker[1].trim() === '[markdown]' ? 'markdown' : 'code';
      current = [];
      continue;
    }
    if (current) current.push(line);
  }
  flush();
  return JSON.stringify({
    cells,
    metadata: {
      kernelspec: { display_name: 'Python 3', language: 'python', name: 'python3' },
      language_info: { name: 'python', version: '3.11' },
    },
    nbformat: 4,
    nbformat_minor: 5,
  });
}

/**
 * `CreateBenchmarkTask` body. Field names mirror the Kaggle SDK field map
 * (`slug`/`text`/`options.datasetDataSources`): omitting `options` entirely
 * would clear a previously attached dataset list, so always send it.
 */
export function createBenchmarkTaskBody(
  taskSlug: string,
  notebookJson: string,
  env: Env = process.env,
): Record<string, unknown> {
  return {
    slug: taskSlug,
    text: notebookJson,
    options: { datasetDataSources: wakeDatasetSources(env) },
  };
}

/** `BatchScheduleBenchmarkTaskRuns` body (SDK field-map spellings). */
export function scheduleBenchmarkRunBody(
  owner: string,
  taskSlug: string,
  env: Env = process.env,
): Record<string, unknown> {
  return {
    task_slugs: [{ ownerSlug: owner, taskSlug }],
    model_version_slugs: [
      env.KAGGLE_BENCHMARK_MODEL_SLUG?.trim() || DEFAULT_BENCHMARK_MODEL_SLUG,
    ],
  };
}

export type BenchmarkCreationStatus = 'creating' | 'completed' | 'error' | 'unknown';

/** Map a task-version creation state (either JSON spelling) to a coarse status. */
export function benchmarkCreationStatus(value: unknown): BenchmarkCreationStatus {
  const raw = typeof value === 'string' ? value.toUpperCase() : '';
  if (raw.includes('COMPLETED')) return 'completed';
  if (raw.includes('QUEUED') || raw.includes('RUNNING')) return 'creating';
  if (raw.includes('ERRORED') || raw.includes('KERNEL_WITHOUT_RUN') || raw.includes('FAILED')) {
    return 'error';
  }
  return 'unknown';
}

export type BenchmarkRunStatus = 'queued' | 'running' | 'complete' | 'error' | 'unknown';

/** Map a benchmark run state (either JSON spelling) to the kernel vocabulary. */
export function benchmarkRunStatus(value: unknown): BenchmarkRunStatus {
  const raw = typeof value === 'string' ? value.toUpperCase() : '';
  if (raw.includes('QUEUED')) return 'queued';
  if (raw.includes('RUNNING')) return 'running';
  if (raw.includes('COMPLETED')) return 'complete';
  if (raw.includes('ERRORED') || raw.includes('CANCEL')) return 'error';
  return 'unknown';
}

function benchmarkTaskUrl(ref: string, returned?: string): string {
  if (returned?.startsWith('/')) return `https://www.kaggle.com${returned}`;
  if (returned) return returned;
  return `https://www.kaggle.com/benchmarks/tasks/${ref}`;
}

let lastStartAt = 0;

/**
 * Start the compute node only when nothing is already starting or running.
 *
 * GPU workers always take the `SaveKernel` path (benchmarks runs have no GPU
 * shape, and interactive sessions cannot be provisioned through the public
 * API — see the file header). CPU app sessions take the benchmarks path
 * unless `KAGGLE_WAKE_SCHEME=kernel` keeps the old batch-kernel behaviour.
 */
export async function wakeKaggleCompute(env: Env = process.env): Promise<WakeResult> {
  const ref = env.KAGGLE_KERNEL_REF?.trim();
  if (!ref) throw new Error('KAGGLE_KERNEL_REF is not configured on Vercel');
  // Calling the auth header early gives a clear error before any source fetch.
  kaggleAuthHeader(env);
  const { owner, slug } = splitKernelRef(ref);

  if (Date.now() - lastStartAt < COOLDOWN_MS) {
    return { started: false, status: 'cooldown' };
  }

  const gpu = env.KAGGLE_ENABLE_GPU?.trim().toLowerCase() === 'true';
  const scheme = env.KAGGLE_WAKE_SCHEME?.trim().toLowerCase();
  if (!gpu && scheme !== 'kernel') {
    return wakeBenchmarkCompute(env, ref, owner, slug);
  }
  return wakeKernelSession(env, ref, owner, slug);
}

async function fetchKernelSourceText(env: Env): Promise<string> {
  const sourceUrl = env.KAGGLE_KERNEL_SOURCE_URL?.trim() || DEFAULT_KERNEL_SOURCE_URL;
  const response = await fetch(sourceUrl, { signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) });
  if (!response.ok) throw new Error(`Kernel source fetch failed (${response.status})`);
  const text = await response.text();
  if (text.length < 200) throw new Error('Kernel source is unexpectedly short');
  return text;
}

/**
 * CPU app wake through the benchmarks scheduler, in two phases:
 *
 * 1. No completed task version yet (or `KAGGLE_BENCHMARK_REPUSH=1`): push a
 *    new version with `CreateBenchmarkTask`. Creation executes the notebook
 *    once as validation — the app may briefly answer during it — and this
 *    call only reports `creating`; a later wake schedules the real run.
 * 2. Task version completed: `BatchScheduleBenchmarkTaskRuns` starts the
 *    run that serves the app until its loop cap, then exits; the browser's
 *    next failed `/api/auth/me` wakes a fresh run (existing version, no
 *    re-push, so rotated Vercel secrets need the repush flag above).
 */
async function wakeBenchmarkCompute(
  env: Env,
  ref: string,
  owner: string,
  slug: string,
): Promise<WakeResult> {
  const taskSlug: { ownerSlug: string; taskSlug: string } = { ownerSlug: owner, taskSlug: slug };
  const creationCheck = kagglePost<{ creationState?: unknown; creation_state?: unknown }>(
    'GetBenchmarkTask',
    { slug: taskSlug },
    env,
    BENCHMARKS_API,
  )
    .then((task) => benchmarkCreationStatus(task.creationState ?? task.creation_state))
    .catch(() => 'unknown' as BenchmarkCreationStatus);
  const runCheck = kagglePost<{ runs?: Array<{ state?: unknown }> }>(
    'ListBenchmarkTaskRuns',
    { task_slug: taskSlug },
    env,
    BENCHMARKS_API,
  )
    .then((list) => benchmarkRunStatus(list.runs?.[0]?.state))
    .catch(() => 'unknown' as BenchmarkRunStatus);
  const [creation, latestRun] = await Promise.all([creationCheck, runCheck]);

  if (creation === 'creating') {
    return { started: false, status: 'creating', ref, url: benchmarkTaskUrl(ref) };
  }
  if (latestRun === 'queued' || latestRun === 'running') {
    return { started: false, status: latestRun, ref, url: benchmarkTaskUrl(ref) };
  }

  const repush = env.KAGGLE_BENCHMARK_REPUSH?.trim() === '1';
  if (creation !== 'completed' || repush) {
    const source = await fetchKernelSourceText(env);
    const injected = injectedKernelSource(source, {
      ...env,
      KELASKA_BENCHMARK_RUN: '1',
      KELASKA_BENCHMARK_TASK_NAME: slug,
      KELASKA_MAX_RUNTIME:
        env.KAGGLE_BENCHMARK_MAX_RUNTIME?.trim() || DEFAULT_BENCHMARK_MAX_RUNTIME_SECONDS,
    });
    const created = await kagglePost<{ url?: string; error?: string }>(
      'CreateBenchmarkTask',
      createBenchmarkTaskBody(slug, pyPercentToNotebook(injected), env),
      env,
      BENCHMARKS_API,
    );
    if (created.error) throw new Error(created.error);
    lastStartAt = Date.now();
    return {
      started: false,
      status: 'creating',
      ref,
      url: benchmarkTaskUrl(ref, created.url),
      message:
        'Benchmark task version pushed; creation runs the notebook once as validation, a later wake schedules the serving run.',
    };
  }

  const scheduled = await kagglePost<{
    results?: Array<{ runScheduled?: boolean; run_scheduled?: boolean; runSkippedReason?: string }>;
    error?: string;
  }>('BatchScheduleBenchmarkTaskRuns', scheduleBenchmarkRunBody(owner, slug, env), env, BENCHMARKS_API);
  if (scheduled.error) throw new Error(scheduled.error);
  const result = scheduled.results?.[0];
  if (result && (result.runScheduled ?? result.run_scheduled) === false) {
    return {
      started: false,
      status: 'skipped',
      ref,
      url: benchmarkTaskUrl(ref),
      message: result.runSkippedReason || 'Benchmark run was not scheduled',
    };
  }
  lastStartAt = Date.now();
  return { started: true, status: 'started', ref, url: benchmarkTaskUrl(ref) };
}

/** Legacy batch-kernel wake (`SaveKernel` + `SAVE_AND_RUN_ALL`); GPU mode always lands here. */
async function wakeKernelSession(
  env: Env,
  ref: string,
  owner: string,
  slug: string,
): Promise<WakeResult> {

  // Status and source fetch do not depend on each other; running them together
  // keeps the whole function inside Hobby's 10 s wall clock.
  const statusCheck = kagglePost<{ status?: unknown }>(
    'GetKernelSessionStatus',
    { userName: owner, kernelSlug: slug },
    env,
  )
    .then((current) => kernelStatus(current.status))
    .catch((error: unknown) => {
      // Some tokens can push but not read status; the cooldown bounds retries.
      if (
        error instanceof Error &&
        /not configured|must be owner\/kernel-slug/.test(error.message)
      ) {
        throw error;
      }
      return 'unknown';
    });
  const [status, source] = await Promise.all([statusCheck, fetchKernelSourceText(env)]);
  if (status === 'running' || status === 'queued') {
    return { started: false, status };
  }

  const saved = await kagglePost<{ ref?: string; url?: string; error?: string }>(
    'SaveKernel',
    saveKernelBody(ref, injectedKernelSource(source, env), env),
    env,
  );
  if (saved.error) throw new Error(saved.error);
  lastStartAt = Date.now();
  return {
    started: true,
    status: 'started',
    ref: saved.ref || ref,
    url: saved.url || `https://www.kaggle.com/code/${ref}`,
  };
}

function json(res: ServerResponse, status: number, body: unknown): void {
  res.statusCode = status;
  res.setHeader('content-type', 'application/json; charset=utf-8');
  res.setHeader('cache-control', 'no-store');
  res.end(JSON.stringify(body));
}

/** CPU app and GPU worker are separate kernels, tunnels and domains. */
export function wakeEnv(base: Env, gpu: boolean): Env {
  return {
    ...base,
    KAGGLE_ENABLE_GPU: gpu ? 'true' : 'false',
    KAGGLE_MACHINE_SHAPE: gpu ? base.KAGGLE_MACHINE_SHAPE?.trim() || 'NvidiaTeslaT4' : '',
    KAGGLE_KERNEL_REF: gpu
      ? base.KAGGLE_GPU_KERNEL_REF?.trim() || base.KAGGLE_KERNEL_REF
      : base.KAGGLE_KERNEL_REF,
    KAGGLE_KERNEL_TITLE: gpu ? 'KelasKA GPU Worker' : base.KAGGLE_KERNEL_TITLE,
    KELASKA_MODE: gpu ? 'gpu-worker' : 'app',
  };
}

async function readJsonBody(req: IncomingMessage): Promise<Record<string, unknown>> {
  const chunks: Buffer[] = [];
  for await (const chunk of req) chunks.push(Buffer.from(chunk));
  if (chunks.length === 0) return {};
  try {
    const parsed: unknown = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : {};
  } catch {
    return {};
  }
}

/** GET is a credential-free readiness probe; POST starts the kernel. */
export default async function handler(req: IncomingMessage, res: ServerResponse): Promise<void> {
  const path = new URL(req.url || '/', 'http://localhost').pathname;
  if (path !== '/api/wake') {
    json(res, 404, { success: false, message: 'Not found' });
    return;
  }
  if (req.method === 'GET') {
    json(res, 200, {
      success: true,
      configured: Boolean(process.env.KAGGLE_KEY && process.env.KAGGLE_KERNEL_REF),
      kernelRef: process.env.KAGGLE_KERNEL_REF?.trim() || null,
      gpuKernelRef: process.env.KAGGLE_GPU_KERNEL_REF?.trim() || null,
      wakeScheme:
        process.env.KAGGLE_WAKE_SCHEME?.trim().toLowerCase() === 'kernel' ? 'kernel' : 'benchmarks',
      benchmarkModelSlug:
        process.env.KAGGLE_BENCHMARK_MODEL_SLUG?.trim() || DEFAULT_BENCHMARK_MODEL_SLUG,
    });
    return;
  }
  if (req.method !== 'POST') {
    json(res, 405, { success: false, message: 'Method not allowed' });
    return;
  }
  try {
    const body = await readJsonBody(req);
    const gpu = body.gpu === true;
    // A GPU session is a separate worker kernel beside the running app, not a
    // replacement: different tunnel (gpu.) and no second Next app/DB pool.
    const env = wakeEnv(process.env, gpu);
    json(res, 200, {
      success: true,
      mode: gpu ? 'gpu' : 'cpu',
      ...(await wakeKaggleCompute(env)),
    });
  } catch (error) {
    json(res, 502, {
      success: false,
      message: error instanceof Error ? error.message : String(error),
    });
  }
}
