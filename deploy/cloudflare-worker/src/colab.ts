import { json, secretEquals, withSecurityHeaders } from './http';
import type { Env } from './types';

const MCP_ENDPOINT = 'https://colaboratory.googleapis.com/mcp';
const OAUTH_TOKEN_ENDPOINT = 'https://oauth2.googleapis.com/token';
const MAX_JOB_BODY_BYTES = 42 * 1024 * 1024;
const MAX_JOB_INPUT_BYTES = 30 * 1024 * 1024;
const MAX_JOB_OUTPUT_BYTES = 30 * 1024 * 1024;
const JOB_CODE_LIMIT = 128 * 1024;
const CONTROL_TIMEOUT_MS = 30_000;
const EXECUTION_TIMEOUT_MS = 600_000;
const CREATE_RUNTIME_TIMEOUT_MS = 25_000;
const CREATE_REQUEST_ID_KEY = 'colab:api:createRequestId';
const CREATE_RETRY_COUNT_KEY = 'colab:api:createRetryCount';
const CREATE_RETRY_AT_KEY = 'colab:api:createRetryAt';
const COLAB_JOB_PREFIX = 'colab:api:job:';
const COLAB_JOB_TTL_SECONDS = 3_600;
const COLAB_JOB_ABANDONED_MS = 15 * 60_000;

export type ColabMediaJobKind = 'image' | 'asr' | 'tts';

export interface ColabJobFile {
  name: string;
  mimeType: string;
  dataBase64: string;
}

export interface ColabMediaJob {
  jobId: string;
  kind: ColabMediaJobKind;
  /** Trusted Python source supplied by the server-side media adapter. */
  code: string;
  files?: ColabJobFile[];
  outputFile?: string;
}

interface RuntimeSpecKey {
  accelerator?: string;
  shape?: string;
  variant?: string;
}

interface Runtime {
  name?: string;
  runtimeSpec?: RuntimeSpecKey;
}

interface RuntimeConnectionInfo {
  url: string;
  token: string;
}

interface ExecuteResult {
  stdout?: string;
  stderr?: string;
  result?: string;
  outputTruncated?: boolean;
  executionError?: {
    name?: string;
    value?: string;
    traceback?: string[];
  };
}

export class ColabRuntimePendingError extends Error {
  constructor() {
    super('Colab runtime creation is still in progress');
    this.name = 'ColabRuntimePendingError';
  }
}

export class ColabRuntimeRateLimitedError extends Error {
  constructor() {
    super('Colab API rate limit; runtime creation will retry with backoff');
    this.name = 'ColabRuntimeRateLimitedError';
  }
}

export function colabApiConfigured(env: Env): boolean {
  return Boolean(
    env.COLAB_API_CLIENT_ID?.trim() &&
    env.COLAB_API_CLIENT_SECRET?.trim() &&
    env.COLAB_API_REFRESH_TOKEN?.trim(),
  );
}

async function accessToken(env: Env, fetchImpl: typeof fetch): Promise<string> {
  const clientId = env.COLAB_API_CLIENT_ID?.trim();
  const clientSecret = env.COLAB_API_CLIENT_SECRET?.trim();
  const refreshToken = env.COLAB_API_REFRESH_TOKEN?.trim();
  if (!clientId || !clientSecret || !refreshToken) {
    throw new Error('Colab API OAuth credentials are not configured on the Cloudflare Worker');
  }

  const body = new URLSearchParams({
    client_id: clientId,
    client_secret: clientSecret,
    refresh_token: refreshToken,
    grant_type: 'refresh_token',
  });
  const response = await fetchImpl(OAUTH_TOKEN_ENDPOINT, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body,
    signal: AbortSignal.timeout(CONTROL_TIMEOUT_MS),
  });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok || !isRecord(payload) || typeof payload.access_token !== 'string') {
    const detail =
      isRecord(payload) && typeof payload.error_description === 'string'
        ? payload.error_description
        : 'Google did not return an access token';
    throw new Error(`Colab OAuth refresh failed (${response.status}): ${detail}`);
  }
  return payload.access_token;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value && typeof value === 'object' && !Array.isArray(value));
}

function mcpResponse(raw: string, contentType: string): Record<string, unknown> {
  if (!contentType.includes('text/event-stream')) {
    try {
      const parsed: unknown = JSON.parse(raw);
      if (isRecord(parsed)) return parsed;
    } catch {
      // Use the common error below.
    }
    throw new Error('Colab MCP returned an invalid JSON response');
  }

  const messages: Record<string, unknown>[] = [];
  for (const block of raw.split(/\r?\n\r?\n/)) {
    const data = block
      .split(/\r?\n/)
      .filter((line) => line.startsWith('data:'))
      .map((line) => line.slice(5).trimStart())
      .join('\n');
    if (!data || data === '[DONE]') continue;
    try {
      const parsed: unknown = JSON.parse(data);
      if (isRecord(parsed)) messages.push(parsed);
    } catch {
      // MCP may emit progress notifications before the terminal JSON-RPC reply.
    }
  }
  const terminal = [...messages]
    .reverse()
    .find((message) => 'result' in message || 'error' in message);
  if (!terminal) throw new Error('Colab MCP stream ended without a tool result');
  return terminal;
}

function toolResult<T>(message: Record<string, unknown>, name: string): T {
  if (isRecord(message.error)) {
    const messageText =
      typeof message.error.message === 'string' ? message.error.message : 'MCP request failed';
    throw new Error(`Colab MCP ${name}: ${messageText}`);
  }
  const result = message.result;
  if (!isRecord(result)) throw new Error(`Colab MCP ${name} returned no result`);
  if (result.isError === true) {
    const text = Array.isArray(result.content)
      ? result.content
          .filter((part): part is Record<string, unknown> => isRecord(part))
          .map((part) => (typeof part.text === 'string' ? part.text : ''))
          .filter(Boolean)
          .join('\n')
      : '';
    throw new Error(`Colab MCP ${name} failed${text ? `: ${text.slice(0, 1_000)}` : ''}`);
  }
  if (isRecord(result.structuredContent)) return result.structuredContent as T;

  const firstText = Array.isArray(result.content)
    ? result.content.find(
        (part): part is Record<string, unknown> => isRecord(part) && typeof part.text === 'string',
      )?.text
    : undefined;
  if (typeof firstText === 'string') {
    try {
      return JSON.parse(firstText) as T;
    } catch {
      return { text: firstText } as T;
    }
  }
  return {} as T;
}

async function callTool<T>(
  env: Env,
  token: string,
  name: string,
  arguments_: Record<string, unknown>,
  timeoutMs = CONTROL_TIMEOUT_MS,
  fetchImpl: typeof fetch = fetch,
): Promise<T> {
  const response = await fetchImpl(MCP_ENDPOINT, {
    method: 'POST',
    headers: {
      authorization: `Bearer ${token}`,
      accept: 'application/json, text/event-stream',
      'content-type': 'application/json',
    },
    body: JSON.stringify({
      jsonrpc: '2.0',
      id: crypto.randomUUID(),
      method: 'tools/call',
      params: { name, arguments: arguments_ },
    }),
    signal: AbortSignal.timeout(timeoutMs),
  });
  const raw = await response.text();
  if (!response.ok) {
    throw new Error(`Colab MCP ${name} failed (${response.status})`);
  }
  return toolResult<T>(mcpResponse(raw, response.headers.get('content-type') ?? ''), name);
}

function runtimeIsGpu(runtime: Runtime, accelerator: string, shape: string): boolean {
  return (
    runtime.runtimeSpec?.variant === 'VARIANT_GPU' &&
    runtime.runtimeSpec.accelerator?.toLowerCase() === accelerator.toLowerCase() &&
    runtime.runtimeSpec.shape === shape
  );
}

function desiredAccelerator(env: Env): string {
  return env.COLAB_GPU_ACCELERATOR?.trim() || 'T4';
}

function findExistingRuntime(
  payload: unknown,
  accelerator: string,
  shape: string,
): Runtime | undefined {
  if (!isRecord(payload) || !Array.isArray(payload.runtimes)) return undefined;
  return payload.runtimes.find(
    (runtime): runtime is Runtime =>
      isRecord(runtime) && runtimeIsGpu(runtime as Runtime, accelerator, shape),
  );
}

function validateRuntimeName(value: unknown): string {
  if (typeof value !== 'string' || !/^runtimes\/[a-z](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(value)) {
    throw new Error('Colab API returned an invalid runtime name');
  }
  return value;
}

function configuredRuntimeId(env: Env): string {
  const value = env.COLAB_RUNTIME_ID?.trim() || 'kelaska-media-gpu';
  if (!/^[a-z](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(value)) {
    throw new Error('COLAB_RUNTIME_ID must be a lowercase Colab runtime id');
  }
  return value;
}

async function listRuntimes(env: Env, token: string, fetchImpl: typeof fetch): Promise<unknown> {
  return callTool(env, token, 'list_runtimes', {}, CONTROL_TIMEOUT_MS, fetchImpl);
}

export async function ensureColabRuntime(
  env: Env,
  fetchImpl: typeof fetch = fetch,
): Promise<string> {
  const token = await accessToken(env, fetchImpl);
  return ensureColabRuntimeWithToken(env, token, fetchImpl);
}

function parseJob(value: unknown): ColabMediaJob {
  if (!isRecord(value)) throw new Error('Expected a JSON object');
  const jobId = value.jobId;
  if (
    typeof jobId !== 'string' ||
    !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(jobId)
  ) {
    throw new Error('jobId must be a UUIDv4');
  }
  if (value.kind !== 'image' && value.kind !== 'asr' && value.kind !== 'tts') {
    throw new Error('kind must be image, asr, or tts');
  }
  if (typeof value.code !== 'string' || value.code.trim().length === 0) {
    throw new Error('code is required');
  }
  if (value.code.length > JOB_CODE_LIMIT) throw new Error('code exceeds the Colab job limit');

  const files = value.files === undefined ? [] : value.files;
  if (!Array.isArray(files)) throw new Error('files must be an array');
  let totalBytes = 0;
  const names = new Set<string>();
  const parsedFiles = files.map((file): ColabJobFile => {
    if (!isRecord(file)) throw new Error('Each input file must be an object');
    if (
      typeof file.name !== 'string' ||
      !/^[A-Za-z0-9][A-Za-z0-9._-]{0,79}$/.test(file.name) ||
      file.name.includes('..')
    ) {
      throw new Error('Input file name is invalid');
    }
    if (names.has(file.name)) throw new Error('Input file names must be unique');
    names.add(file.name);
    if (typeof file.mimeType !== 'string' || file.mimeType.length > 128) {
      throw new Error('Input file MIME type is invalid');
    }
    if (typeof file.dataBase64 !== 'string' || !isBase64(file.dataBase64)) {
      throw new Error('Input file must contain standard base64 data');
    }
    totalBytes += base64ByteLength(file.dataBase64);
    if (totalBytes > MAX_JOB_INPUT_BYTES) throw new Error('Colab job input exceeds 30 MiB');
    return { name: file.name, mimeType: file.mimeType, dataBase64: file.dataBase64 };
  });

  const outputFile = value.outputFile;
  if (
    outputFile !== undefined &&
    (typeof outputFile !== 'string' ||
      !/^[A-Za-z0-9][A-Za-z0-9._-]{0,79}$/.test(outputFile) ||
      outputFile.includes('..'))
  ) {
    throw new Error('Output file name is invalid');
  }
  if (typeof outputFile === 'string' && names.has(outputFile)) {
    throw new Error('Output file must not overwrite an input file');
  }

  return {
    jobId,
    kind: value.kind,
    code: value.code,
    files: parsedFiles,
    ...(typeof outputFile === 'string' ? { outputFile } : {}),
  };
}

function isBase64(value: string): boolean {
  return (
    value.length > 0 &&
    value.length % 4 === 0 &&
    /^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(value)
  );
}

function base64ByteLength(value: string): number {
  const padding = value.endsWith('==') ? 2 : value.endsWith('=') ? 1 : 0;
  return Math.floor((value.length * 3) / 4) - padding;
}

async function readBoundedText(request: Request, limit: number): Promise<string> {
  const reader = request.body?.getReader();
  if (!reader) return '';
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > limit) {
      await reader.cancel();
      throw new Error('Colab job request is too large');
    }
    chunks.push(value);
  }
  const merged = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    merged.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return new TextDecoder().decode(merged);
}

function runtimeUrl(info: RuntimeConnectionInfo, suffix: string): URL {
  const url = new URL(info.url);
  if (url.protocol !== 'https:' || url.username || url.password) {
    throw new Error('Colab API returned an unsafe runtime connection URL');
  }
  url.pathname = `${url.pathname.replace(/\/+$/, '')}/${suffix
    .split('/')
    .map(encodeURIComponent)
    .join('/')}`;
  url.search = '';
  url.hash = '';
  return url;
}

async function runtimeFetch(
  info: RuntimeConnectionInfo,
  suffix: string,
  init: RequestInit,
  fetchImpl: typeof fetch,
): Promise<Response> {
  return fetchImpl(runtimeUrl(info, suffix), {
    ...init,
    redirect: 'manual',
    headers: {
      ...Object.fromEntries(new Headers(init.headers).entries()),
      'x-colab-runtime-proxy-token': info.token,
    },
  });
}

async function createDirectory(
  info: RuntimeConnectionInfo,
  path: string,
  fetchImpl: typeof fetch,
): Promise<void> {
  const response = await runtimeFetch(
    info,
    `api/contents/${path}`,
    {
      method: 'PUT',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ type: 'directory' }),
    },
    fetchImpl,
  );
  if (!response.ok && response.status !== 409 && response.status !== 412) {
    throw new Error(`Could not create Colab job directory (${response.status})`);
  }
}

async function writeJobFile(
  info: RuntimeConnectionInfo,
  path: string,
  file: ColabJobFile,
  fetchImpl: typeof fetch,
): Promise<void> {
  const response = await runtimeFetch(
    info,
    `api/contents/${path}/${file.name}`,
    {
      method: 'PUT',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        type: 'file',
        format: 'base64',
        content: file.dataBase64,
        mimetype: file.mimeType,
      }),
    },
    fetchImpl,
  );
  if (!response.ok) throw new Error(`Could not upload Colab job input (${response.status})`);
}

async function readJobOutput(
  info: RuntimeConnectionInfo,
  path: string,
  outputFile: string,
  fetchImpl: typeof fetch,
): Promise<{ bytes: Uint8Array; contentType: string }> {
  const response = await runtimeFetch(
    info,
    `files/${path}/${outputFile}`,
    { method: 'GET' },
    fetchImpl,
  );
  if (!response.ok) throw new Error(`Could not download Colab job output (${response.status})`);
  const declaredLength = Number(response.headers.get('content-length') ?? 0);
  if (declaredLength > MAX_JOB_OUTPUT_BYTES) throw new Error('Colab job output exceeds 30 MiB');
  const reader = response.body?.getReader();
  if (!reader)
    return {
      bytes: new Uint8Array(),
      contentType: response.headers.get('content-type') ?? 'application/octet-stream',
    };
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > MAX_JOB_OUTPUT_BYTES) {
      await reader.cancel();
      throw new Error('Colab job output exceeds 30 MiB');
    }
    chunks.push(value);
  }
  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return {
    bytes,
    contentType: response.headers.get('content-type') ?? 'application/octet-stream',
  };
}

async function getRuntimeConnection(
  env: Env,
  token: string,
  runtimeName: string,
  fetchImpl: typeof fetch,
): Promise<RuntimeConnectionInfo> {
  const runtime = await callTool<{
    connectionInfo?: { url?: unknown; token?: unknown };
  }>(env, token, 'get_runtime', { name: runtimeName }, CONTROL_TIMEOUT_MS, fetchImpl);
  const info = runtime.connectionInfo;
  if (typeof info?.url !== 'string' || typeof info.token !== 'string') {
    throw new Error('Colab API did not return runtime connection information');
  }
  return { url: info.url, token: info.token };
}

interface ColabJobCleanupRecord {
  runtimeName: string;
  createdAt: number;
}

function jobCleanupKey(jobId: string): string {
  return `${COLAB_JOB_PREFIX}${jobId}`;
}

async function trackColabJob(env: Env, jobId: string, runtimeName: string): Promise<void> {
  const key = jobCleanupKey(jobId);
  const stored = await env.STATE.get(key);
  let createdAt = Date.now();
  if (stored) {
    try {
      const parsed = JSON.parse(stored) as Partial<ColabJobCleanupRecord>;
      if (typeof parsed.createdAt === 'number' && Number.isFinite(parsed.createdAt)) {
        createdAt = parsed.createdAt;
      }
    } catch {
      // Replace a malformed record with a clean bounded record.
    }
  }
  await env.STATE.put(key, JSON.stringify({ runtimeName, createdAt }), {
    expirationTtl: 24 * 60 * 60,
  });
}

async function cleanupJobArtifacts(
  env: Env,
  token: string,
  info: RuntimeConnectionInfo,
  runtimeName: string,
  jobId: string,
  fetchImpl: typeof fetch,
): Promise<boolean> {
  const sessionName = `${runtimeName}/sessions/kelaska-${jobId}`;
  let sessionClean = false;
  try {
    await callTool(
      env,
      token,
      'delete_session',
      { name: sessionName },
      CONTROL_TIMEOUT_MS,
      fetchImpl,
    );
    sessionClean = true;
  } catch (error) {
    sessionClean = error instanceof Error && /not found|NOT_FOUND|\b404\b/i.test(error.message);
  }

  let filesClean = false;
  try {
    const response = await runtimeFetch(
      info,
      `api/contents/content/kelaska-media-jobs/${jobId}`,
      { method: 'DELETE' },
      fetchImpl,
    );
    filesClean = response.ok || response.status === 404 || response.status === 410;
  } catch {
    filesClean = false;
  }
  return sessionClean && filesClean;
}

async function executeJob(
  env: Env,
  token: string,
  runtimeName: string,
  job: ColabMediaJob,
  fetchImpl: typeof fetch,
  onCleanupComplete?: () => void,
): Promise<Response> {
  const info = await getRuntimeConnection(env, token, runtimeName, fetchImpl);
  const directory = `content/kelaska-media-jobs/${job.jobId}`;
  await createDirectory(info, 'content/kelaska-media-jobs', fetchImpl);
  await createDirectory(info, directory, fetchImpl);
  for (const file of job.files ?? []) await writeJobFile(info, directory, file, fetchImpl);

  const sessionId = `kelaska-${job.jobId}`;
  const session = await callTool<{ name?: unknown }>(
    env,
    token,
    'create_session',
    { parent: runtimeName, sessionId },
    CONTROL_TIMEOUT_MS,
    fetchImpl,
  );
  const sessionName =
    typeof session.name === 'string' ? session.name : `${runtimeName}/sessions/${sessionId}`;
  if (!sessionName.startsWith(`${runtimeName}/sessions/`)) {
    throw new Error('Colab API returned a session outside the selected runtime');
  }

  let executionSettled = false;
  try {
    const result = await callTool<ExecuteResult>(
      env,
      token,
      'execute_code',
      { session: sessionName, executionId: job.jobId, code: job.code },
      EXECUTION_TIMEOUT_MS,
      fetchImpl,
    );
    executionSettled = true;
    if (result.executionError) {
      return json(
        {
          success: false,
          jobId: job.jobId,
          kind: job.kind,
          error: result.executionError,
          stdout: result.stdout ?? '',
          stderr: result.stderr ?? '',
        },
        422,
      );
    }
    if (result.outputTruncated) {
      return json(
        { success: false, jobId: job.jobId, error: 'Colab job output was truncated' },
        422,
      );
    }
    if (job.outputFile) {
      const output = await readJobOutput(info, directory, job.outputFile, fetchImpl);
      return withSecurityHeaders(
        new Response(output.bytes, {
          status: 200,
          headers: {
            'content-type': output.contentType,
            'cache-control': 'no-store',
            'x-kelaska-colab-job-id': job.jobId,
          },
        }),
      );
    }
    return json({
      success: true,
      jobId: job.jobId,
      kind: job.kind,
      stdout: result.stdout ?? '',
      stderr: result.stderr ?? '',
      result: result.result ?? '',
    });
  } finally {
    // Keep the named session and job files after an ambiguous timeout so a
    // retry can reattach with the same executionId instead of rerunning code.
    if (executionSettled) {
      if (
        await cleanupJobArtifacts(env, token, info, runtimeName, job.jobId, fetchImpl).catch(
          () => false,
        )
      ) {
        onCleanupComplete?.();
      }
    }
  }
}

export async function handleColabJob(
  request: Request,
  env: Env,
  fetchImpl: typeof fetch = fetch,
): Promise<Response> {
  if (!secretEquals(env.COLAB_JOB_TOKEN, request.headers.get('x-kelaska-colab-job-token'))) {
    return json({ success: false, error: 'forbidden' }, 401);
  }
  if (request.method !== 'POST') return json({ success: false, error: 'method_not_allowed' }, 405);

  try {
    const raw = await readBoundedText(request, MAX_JOB_BODY_BYTES);
    const parsed: unknown = JSON.parse(raw);
    const job = parseJob(parsed);
    const token = await accessToken(env, fetchImpl);
    const runtimeName = await ensureColabRuntimeWithToken(env, token, fetchImpl);
    await env.STATE.put('colab:api:status', 'online');
    await env.STATE.put('colab:api:lastReadyAt', String(Date.now()));
    await env.STATE.delete('colab:api:lastError');
    await trackColabJob(env, job.jobId, runtimeName);
    let cleanupComplete = false;
    const response = await executeJob(env, token, runtimeName, job, fetchImpl, () => {
      cleanupComplete = true;
    });
    if (cleanupComplete) await env.STATE.delete(jobCleanupKey(job.jobId));
    return response;
  } catch (error) {
    if (error instanceof ColabRuntimePendingError) {
      await env.STATE.put('colab:api:status', 'starting');
      return json(
        {
          success: false,
          status: 'starting',
          error: error.message,
        },
        503,
      );
    }
    if (error instanceof ColabRuntimeRateLimitedError) {
      await scheduleColabRuntimeRetry(env, error);
      return json(
        {
          success: false,
          status: 'starting',
          error: error.message,
        },
        503,
      );
    }
    return json(
      {
        success: false,
        error: error instanceof Error ? error.message : String(error),
      },
      502,
    );
  }
}

async function ensureColabRuntimeWithToken(
  env: Env,
  token: string,
  fetchImpl: typeof fetch,
): Promise<string> {
  // Keep the job request to a single OAuth exchange.
  const accelerator = desiredAccelerator(env);
  const preferredShape = env.COLAB_GPU_SHAPE?.trim() || 'SHAPE_STANDARD';
  const existing = findExistingRuntime(
    await listRuntimes(env, token, fetchImpl),
    accelerator,
    preferredShape,
  );
  if (existing?.name) {
    await env.STATE.delete(CREATE_REQUEST_ID_KEY);
    return validateRuntimeName(existing.name);
  }

  const specs = await callTool<{ runtimeSpecs?: unknown[] }>(
    env,
    token,
    'list_runtime_specs',
    {},
    CONTROL_TIMEOUT_MS,
    fetchImpl,
  );
  const eligible = (specs.runtimeSpecs ?? [])
    .filter((spec): spec is Record<string, unknown> => isRecord(spec))
    .map((spec) => ({
      eligible: spec.eligible === true,
      key: isRecord(spec.key) ? (spec.key as RuntimeSpecKey) : undefined,
    }))
    .find(
      (spec) =>
        spec.eligible &&
        spec.key?.variant === 'VARIANT_GPU' &&
        spec.key.accelerator?.toLowerCase() === accelerator.toLowerCase() &&
        spec.key.shape === preferredShape,
    );
  if (!eligible?.key) {
    throw new Error(`No eligible Colab GPU runtime spec for ${accelerator}/${preferredShape}`);
  }

  let requestId = await env.STATE.get(CREATE_REQUEST_ID_KEY);
  if (!requestId || !isUuidV4(requestId)) {
    requestId = crypto.randomUUID();
    await env.STATE.put(CREATE_REQUEST_ID_KEY, requestId);
  }

  try {
    const created = await callTool<Runtime>(
      env,
      token,
      'create_runtime',
      {
        runtime: { runtimeSpec: eligible.key },
        requestId,
        runtimeId: configuredRuntimeId(env),
      },
      CREATE_RUNTIME_TIMEOUT_MS,
      fetchImpl,
    );
    if (created.name) {
      await env.STATE.delete(CREATE_REQUEST_ID_KEY);
      return validateRuntimeName(created.name);
    }
  } catch (error) {
    if (createMayStillBeRunning(error)) throw new ColabRuntimePendingError();
    const concurrent = findExistingRuntime(
      await listRuntimes(env, token, fetchImpl).catch(() => null),
      accelerator,
      preferredShape,
    );
    if (concurrent?.name) {
      await env.STATE.delete(CREATE_REQUEST_ID_KEY);
      return validateRuntimeName(concurrent.name);
    }
    if (isResourceExhausted(error)) throw new ColabRuntimeRateLimitedError();
    await env.STATE.delete(CREATE_REQUEST_ID_KEY);
    throw error;
  }
  const afterCreate = findExistingRuntime(
    await listRuntimes(env, token, fetchImpl),
    accelerator,
    preferredShape,
  );
  if (afterCreate?.name) {
    await env.STATE.delete(CREATE_REQUEST_ID_KEY);
    return validateRuntimeName(afterCreate.name);
  }
  throw new ColabRuntimePendingError();
}

function isUuidV4(value: string): boolean {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value);
}

function createMayStillBeRunning(error: unknown): boolean {
  if (error instanceof DOMException && error.name === 'TimeoutError') return true;
  if (!(error instanceof Error)) return false;
  return /deadline_exceeded|unavailable|already_exists|timed?\s*out|timeout/i.test(error.message);
}

function isResourceExhausted(error: unknown): boolean {
  return error instanceof Error && /RESOURCE_EXHAUSTED|rate.?limit/i.test(error.message);
}

async function scheduleColabRuntimeRetry(
  env: Env,
  error: ColabRuntimeRateLimitedError,
): Promise<void> {
  const previous = Number((await env.STATE.get(CREATE_RETRY_COUNT_KEY)) ?? 0);
  const retryCount = Math.min(Number.isFinite(previous) ? previous + 1 : 1, 10);
  const delayMs = Math.min(15 * 60_000, 2 * 60_000 * 2 ** (retryCount - 1));
  await env.STATE.put(CREATE_RETRY_COUNT_KEY, String(retryCount));
  await env.STATE.put(CREATE_RETRY_AT_KEY, String(Date.now() + delayMs));
  await env.STATE.put('colab:api:status', 'starting');
  await env.STATE.put('colab:api:lastError', error.message);
}

async function finishRuntimeStart(env: Env, fetchImpl: typeof fetch): Promise<void> {
  try {
    await ensureColabRuntime(env, fetchImpl);
    await env.STATE.put('colab:api:status', 'online');
    await env.STATE.put('colab:api:lastReadyAt', String(Date.now()));
    await env.STATE.delete('colab:api:lastError');
    await env.STATE.delete(CREATE_RETRY_COUNT_KEY);
    await env.STATE.delete(CREATE_RETRY_AT_KEY);
  } catch (error) {
    if (error instanceof ColabRuntimePendingError) {
      await env.STATE.put('colab:api:status', 'starting');
      return;
    }
    if (error instanceof ColabRuntimeRateLimitedError) {
      await scheduleColabRuntimeRetry(env, error);
      return;
    }
    await env.STATE.put('colab:api:status', 'error');
    await env.STATE.put(
      'colab:api:lastError',
      error instanceof Error ? error.message.slice(0, 1_000) : String(error).slice(0, 1_000),
    );
  }
}

/** Resume an explicitly requested slow runtime creation from the Worker cron. */
export async function resumePendingColabRuntime(
  env: Env,
  fetchImpl: typeof fetch = fetch,
): Promise<void> {
  if ((await env.STATE.get('colab:api:status')) !== 'starting') return;
  if (!colabApiConfigured(env)) return;
  const retryAt = Number(await env.STATE.get(CREATE_RETRY_AT_KEY));
  if (Number.isFinite(retryAt) && retryAt > Date.now()) return;
  await finishRuntimeStart(env, fetchImpl);
}

/** Close old timed-out sessions and remove their runtime files. */
export async function reapAbandonedColabJobs(
  env: Env,
  fetchImpl: typeof fetch = fetch,
): Promise<void> {
  if (!colabApiConfigured(env)) return;
  const listed = await env.STATE.list({ prefix: COLAB_JOB_PREFIX, limit: 100 });
  const token = await accessToken(env, fetchImpl);
  for (const key of listed.keys) {
    const jobId = key.name.slice(COLAB_JOB_PREFIX.length);
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(jobId)) {
      await env.STATE.delete(key.name);
      continue;
    }
    const raw = await env.STATE.get(key.name);
    if (!raw) continue;
    let record: ColabJobCleanupRecord;
    try {
      const parsed: unknown = JSON.parse(raw);
      if (
        !isRecord(parsed) ||
        typeof parsed.runtimeName !== 'string' ||
        typeof parsed.createdAt !== 'number' ||
        !Number.isFinite(parsed.createdAt)
      ) {
        await env.STATE.delete(key.name);
        continue;
      }
      record = {
        runtimeName: validateRuntimeName(parsed.runtimeName),
        createdAt: parsed.createdAt,
      };
    } catch {
      await env.STATE.delete(key.name);
      continue;
    }
    if (Date.now() - record.createdAt < COLAB_JOB_ABANDONED_MS) continue;
    try {
      const info = await getRuntimeConnection(env, token, record.runtimeName, fetchImpl);
      const cleaned = await cleanupJobArtifacts(
        env,
        token,
        info,
        record.runtimeName,
        jobId,
        fetchImpl,
      );
      if (cleaned) await env.STATE.delete(key.name);
    } catch {
      // Keep the KV marker and retry on the next cron tick.
    }
  }
}

export async function handleColabRuntimeStart(
  request: Request,
  env: Env,
  ctx: ExecutionContext,
  fetchImpl: typeof fetch = fetch,
): Promise<Response> {
  if (request.method !== 'POST') return json({ success: false, error: 'method_not_allowed' }, 405);
  if (!colabApiConfigured(env)) {
    return json(
      {
        success: false,
        errorCode: 'COLAB_API_NOT_CONFIGURED',
        error: 'Colab API OAuth credentials are not configured on the Cloudflare Worker',
      },
      503,
    );
  }
  const status = await env.STATE.get('colab:api:status');
  if (status === 'starting') {
    return json({ success: true, started: false, status }, 202);
  }

  await env.STATE.put('colab:api:status', 'starting');
  await env.STATE.delete('colab:api:lastError');
  await env.STATE.delete(CREATE_RETRY_COUNT_KEY);
  await env.STATE.delete(CREATE_RETRY_AT_KEY);
  ctx.waitUntil(finishRuntimeStart(env, fetchImpl));
  return json(
    {
      success: true,
      started: false,
      status: 'starting',
      message: 'Cloudflare is requesting a Colab GPU runtime through the Colab API.',
    },
    202,
  );
}
