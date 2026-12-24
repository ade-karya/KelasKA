import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  ColabRuntimePendingError,
  ensureColabRuntime,
  handleColabJob,
  handleColabRuntimeStart,
  reapAbandonedColabJobs,
  resumePendingColabRuntime,
} from '@/deploy/cloudflare-worker/src/colab';
import type { Env } from '@/deploy/cloudflare-worker/src/types';

const OAUTH_URL = 'https://oauth2.googleapis.com/token';
const MCP_URL = 'https://colaboratory.googleapis.com/mcp';
const JOB_ID = 'e6e2ce5e-58c3-4a3f-81a5-a73fe593cc87';

function fakeEnv(overrides: Record<string, unknown> = {}) {
  const values = new Map<string, string>();
  const env = {
    COLAB_API_CLIENT_ID: 'client-id',
    COLAB_API_CLIENT_SECRET: 'client-secret',
    COLAB_API_REFRESH_TOKEN: 'refresh-token',
    COLAB_GPU_ACCELERATOR: 'T4',
    COLAB_GPU_SHAPE: 'SHAPE_STANDARD',
    COLAB_JOB_TOKEN: 'job-secret',
    EDGE_ADMIN_TOKEN: 'admin-secret',
    STATE: {
      get: async (key: string) => values.get(key) ?? null,
      put: async (key: string, value: string) => {
        values.set(key, value);
      },
      delete: async (key: string) => {
        values.delete(key);
      },
      list: async ({ prefix }: { prefix?: string } = {}) => ({
        keys: [...values.keys()]
          .filter((key) => !prefix || key.startsWith(prefix))
          .map((name) => ({ name })),
      }),
    },
    ...overrides,
  } as unknown as Env;
  return { env, values };
}

function mcpTool(request: RequestInit | undefined): {
  name: string;
  arguments: Record<string, unknown>;
} {
  const body = JSON.parse(String(request?.body ?? '{}')) as {
    params?: { name?: string; arguments?: Record<string, unknown> };
  };
  return {
    name: body.params?.name ?? '',
    arguments: body.params?.arguments ?? {},
  };
}

function mcpResponse(structuredContent: unknown, contentType = 'application/json'): Response {
  return new Response(
    JSON.stringify({
      jsonrpc: '2.0',
      id: 'request',
      result: { structuredContent },
    }),
    { status: 200, headers: { 'content-type': contentType } },
  );
}

function oauthResponse(): Response {
  return new Response(JSON.stringify({ access_token: 'google-access-token' }), {
    status: 200,
    headers: { 'content-type': 'application/json' },
  });
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe('Colab API runtime bridge', () => {
  it('reuses an eligible GPU runtime without creating another one', async () => {
    const calls: string[] = [];
    const fetchImpl = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      calls.push(url);
      if (url === OAUTH_URL) return oauthResponse();
      if (url === MCP_URL) {
        const tool = mcpTool(init);
        if (tool.name === 'list_runtimes') {
          return mcpResponse({
            runtimes: [
              {
                name: 'runtimes/existing-gpu',
                runtimeSpec: {
                  variant: 'VARIANT_GPU',
                  accelerator: 'T4',
                  shape: 'SHAPE_STANDARD',
                },
              },
            ],
          });
        }
        throw new Error(`unexpected MCP tool ${tool.name}`);
      }
      throw new Error(`unexpected request ${url}`);
    });

    await expect(ensureColabRuntime(fakeEnv().env, fetchImpl)).resolves.toBe(
      'runtimes/existing-gpu',
    );
    expect(calls).toEqual([OAUTH_URL, MCP_URL]);
  });

  it('creates an eligible GPU runtime and pins the requested spec', async () => {
    const tools: Array<{ name: string; arguments: Record<string, unknown> }> = [];
    const fetchImpl = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url === OAUTH_URL) return oauthResponse();
      if (url === MCP_URL) {
        const tool = mcpTool(init);
        tools.push(tool);
        if (tool.name === 'list_runtimes') return mcpResponse({ runtimes: [] });
        if (tool.name === 'list_runtime_specs') {
          return mcpResponse({
            runtimeSpecs: [
              {
                eligible: false,
                key: {
                  variant: 'VARIANT_GPU',
                  accelerator: 'T4',
                  shape: 'SHAPE_STANDARD',
                },
              },
              {
                eligible: true,
                key: {
                  variant: 'VARIANT_GPU',
                  accelerator: 'T4',
                  shape: 'SHAPE_STANDARD',
                },
              },
            ],
          });
        }
        if (tool.name === 'create_runtime') {
          return mcpResponse({ name: 'runtimes/kelaska-media-gpu' });
        }
      }
      throw new Error(`unexpected request ${url}`);
    });

    const result = await ensureColabRuntime(fakeEnv().env, fetchImpl);
    expect(result).toBe('runtimes/kelaska-media-gpu');
    const create = tools.find((tool) => tool.name === 'create_runtime');
    expect(create?.arguments.runtime).toEqual({
      runtimeSpec: {
        variant: 'VARIANT_GPU',
        accelerator: 'T4',
        shape: 'SHAPE_STANDARD',
      },
    });
    expect(create?.arguments.runtimeId).toBe('kelaska-media-gpu');
    expect(create?.arguments.requestId).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i,
    );
  });

  it('does not reuse a GPU runtime with a different requested shape', async () => {
    const tools: Array<{ name: string; arguments: Record<string, unknown> }> = [];
    const fetchImpl = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url === OAUTH_URL) return oauthResponse();
      if (url !== MCP_URL) throw new Error(`unexpected request ${url}`);
      const tool = mcpTool(init);
      tools.push(tool);
      if (tool.name === 'list_runtimes') {
        return mcpResponse({
          runtimes: [
            {
              name: 'runtimes/standard-gpu',
              runtimeSpec: {
                variant: 'VARIANT_GPU',
                accelerator: 'T4',
                shape: 'SHAPE_STANDARD',
              },
            },
          ],
        });
      }
      if (tool.name === 'list_runtime_specs') {
        return mcpResponse({
          runtimeSpecs: [
            {
              eligible: true,
              key: {
                variant: 'VARIANT_GPU',
                accelerator: 'T4',
                shape: 'SHAPE_HIGHMEM',
              },
            },
          ],
        });
      }
      if (tool.name === 'create_runtime') {
        return mcpResponse({ name: 'runtimes/highmem-gpu' });
      }
      throw new Error(`unexpected MCP tool ${tool.name}`);
    });

    await expect(
      ensureColabRuntime(fakeEnv({ COLAB_GPU_SHAPE: 'SHAPE_HIGHMEM' }).env, fetchImpl),
    ).resolves.toBe('runtimes/highmem-gpu');
    expect(tools.filter((tool) => tool.name === 'create_runtime')).toHaveLength(1);
  });

  it('retries a slow create_runtime operation with the same request id', async () => {
    const { env, values } = fakeEnv();
    const requestIds: string[] = [];
    let createCount = 0;
    const fetchImpl = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url === OAUTH_URL) return oauthResponse();
      if (url !== MCP_URL) throw new Error(`unexpected request ${url}`);

      const tool = mcpTool(init);
      if (tool.name === 'list_runtimes') return mcpResponse({ runtimes: [] });
      if (tool.name === 'list_runtime_specs') {
        return mcpResponse({
          runtimeSpecs: [
            {
              eligible: true,
              key: {
                variant: 'VARIANT_GPU',
                accelerator: 'T4',
                shape: 'SHAPE_STANDARD',
              },
            },
          ],
        });
      }
      if (tool.name === 'create_runtime') {
        requestIds.push(String(tool.arguments.requestId));
        createCount += 1;
        if (createCount === 1) {
          return new Response(
            JSON.stringify({
              jsonrpc: '2.0',
              id: 'request',
              error: { code: -1, message: 'DEADLINE_EXCEEDED' },
            }),
            { status: 200, headers: { 'content-type': 'application/json' } },
          );
        }
        return mcpResponse({ name: 'runtimes/kelaska-media-gpu' });
      }
      throw new Error(`unexpected MCP tool ${tool.name}`);
    });

    await expect(ensureColabRuntime(env, fetchImpl)).rejects.toBeInstanceOf(
      ColabRuntimePendingError,
    );
    expect(values.get('colab:api:createRequestId')).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i,
    );
    await expect(ensureColabRuntime(env, fetchImpl)).resolves.toBe('runtimes/kelaska-media-gpu');
    expect(requestIds).toHaveLength(2);
    expect(requestIds[0]).toBe(requestIds[1]);
    expect(values.has('colab:api:createRequestId')).toBe(false);
  });

  it('backs off and retries Colab runtime rate limits from the scheduled worker', async () => {
    const { env, values } = fakeEnv();
    let createCalls = 0;
    const fetchImpl = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url === OAUTH_URL) return oauthResponse();
      if (url !== MCP_URL) throw new Error(`unexpected request ${url}`);
      const tool = mcpTool(init);
      if (tool.name === 'list_runtimes') return mcpResponse({ runtimes: [] });
      if (tool.name === 'list_runtime_specs') {
        return mcpResponse({
          runtimeSpecs: [
            {
              eligible: true,
              key: {
                variant: 'VARIANT_GPU',
                accelerator: 'T4',
                shape: 'SHAPE_STANDARD',
              },
            },
          ],
        });
      }
      if (tool.name === 'create_runtime') {
        createCalls += 1;
        return new Response(
          JSON.stringify({
            jsonrpc: '2.0',
            id: 'request',
            error: { code: 8, message: 'RESOURCE_EXHAUSTED' },
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      }
      throw new Error(`unexpected MCP tool ${tool.name}`);
    });

    const tasks: Promise<unknown>[] = [];
    const response = await handleColabRuntimeStart(
      new Request('https://kelaska.riau.ai/__kelaska/admin/colab/start', { method: 'POST' }),
      env,
      {
        waitUntil: (task) => {
          tasks.push(task);
        },
      } as unknown as ExecutionContext,
      fetchImpl,
    );
    expect(response.status).toBe(202);
    await Promise.all(tasks);
    expect(values.get('colab:api:status')).toBe('starting');
    const retryAt = Number(values.get('colab:api:createRetryAt'));
    expect(retryAt).toBeGreaterThan(Date.now());
    expect(values.get('colab:api:createRetryCount')).toBe('1');

    await expect(resumePendingColabRuntime(env, fetchImpl)).resolves.toBeUndefined();
    expect(createCalls).toBe(1);
  });

  it('does not start Colab from the admin action unless credentials are configured', async () => {
    const { env, values } = fakeEnv({
      COLAB_API_CLIENT_ID: '',
      COLAB_API_CLIENT_SECRET: '',
      COLAB_API_REFRESH_TOKEN: '',
    });
    const waitUntil = vi.fn();
    const response = await handleColabRuntimeStart(
      new Request('https://kelaska.riau.ai/__kelaska/admin/colab/start', { method: 'POST' }),
      env,
      { waitUntil } as unknown as ExecutionContext,
    );

    expect(response.status).toBe(503);
    await expect(response.json()).resolves.toMatchObject({
      errorCode: 'COLAB_API_NOT_CONFIGURED',
    });
    expect(waitUntil).not.toHaveBeenCalled();
    expect(values.size).toBe(0);
  });

  it('accepts only the internal job secret and returns a Colab output file', async () => {
    const requests: Array<{ url: string; method: string; headers: Headers }> = [];
    const fetchImpl = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const method = init?.method ?? 'GET';
      const headers = new Headers(init?.headers);
      requests.push({ url, method, headers });

      if (url === OAUTH_URL) return oauthResponse();
      if (url === MCP_URL) {
        const tool = mcpTool(init);
        switch (tool.name) {
          case 'list_runtimes':
            return mcpResponse({
              runtimes: [
                {
                  name: 'runtimes/active-gpu',
                  runtimeSpec: {
                    variant: 'VARIANT_GPU',
                    accelerator: 'T4',
                    shape: 'SHAPE_STANDARD',
                  },
                },
              ],
            });
          case 'get_runtime':
            return mcpResponse({
              connectionInfo: {
                url: 'https://runtime.example.test/proxy',
                token: 'runtime-proxy-token',
              },
            });
          case 'create_session':
            return mcpResponse({
              name: `runtimes/active-gpu/sessions/kelaska-${JOB_ID}`,
            });
          case 'execute_code':
            return mcpResponse({
              stdout: 'generated',
              stderr: '',
              result: '',
            });
          case 'delete_session':
            return mcpResponse({});
          default:
            throw new Error(`unexpected MCP tool ${tool.name}`);
        }
      }
      if (url.includes('/api/contents/')) {
        return new Response('{}', { status: method === 'DELETE' ? 204 : 201 });
      }
      if (url.includes('/files/content/kelaska-media-jobs/')) {
        return new Response(new Uint8Array([1, 2, 3, 4]), {
          status: 200,
          headers: { 'content-type': 'audio/wav' },
        });
      }
      throw new Error(`unexpected request ${url}`);
    });

    const forbidden = await handleColabJob(
      new Request('https://kelaska.riau.ai/__kelaska/colab/jobs', {
        method: 'POST',
        headers: { 'x-kelaska-colab-job-token': 'wrong' },
        body: '{}',
      }),
      fakeEnv().env,
      fetchImpl,
    );
    expect(forbidden.status).toBe(401);
    expect(fetchImpl).not.toHaveBeenCalled();

    const job = await handleColabJob(
      new Request('https://kelaska.riau.ai/__kelaska/colab/jobs', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-kelaska-colab-job-token': 'job-secret',
        },
        body: JSON.stringify({
          jobId: JOB_ID,
          kind: 'asr',
          code: "from pathlib import Path\nprint('transcribed')",
          files: [
            {
              name: 'recording.wav',
              mimeType: 'audio/wav',
              dataBase64: 'AQIDBA==',
            },
          ],
          outputFile: 'result.wav',
        }),
      }),
      fakeEnv().env,
      fetchImpl,
    );
    expect(job.status).toBe(200);
    expect(job.headers.get('content-type')).toBe('audio/wav');
    expect(job.headers.get('x-kelaska-colab-job-id')).toBe(JOB_ID);
    await expect(job.arrayBuffer()).resolves.toEqual(new Uint8Array([1, 2, 3, 4]).buffer);

    const upload = requests.find(
      (request) => request.method === 'PUT' && request.url.endsWith('/recording.wav'),
    );
    expect(upload?.headers.get('x-colab-runtime-proxy-token')).toBe('runtime-proxy-token');
    expect(upload?.url).toContain(`/api/contents/content/kelaska-media-jobs/${JOB_ID}/`);
    expect(requests.some((request) => request.method === 'DELETE')).toBe(true);
  });

  it('reaps timed-out sessions and files after the bounded retention period', async () => {
    vi.useFakeTimers();
    const startTime = new Date('2026-12-24T10:00:00.000Z');
    vi.setSystemTime(startTime);
    const { env, values } = fakeEnv();
    const requests: Array<{ url: string; method: string; tool?: string }> = [];
    const fetchImpl = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const method = init?.method ?? 'GET';
      if (url === OAUTH_URL) return oauthResponse();
      if (url === MCP_URL) {
        const tool = mcpTool(init);
        requests.push({ url, method, tool: tool.name });
        switch (tool.name) {
          case 'list_runtimes':
            return mcpResponse({
              runtimes: [
                {
                  name: 'runtimes/active-gpu',
                  runtimeSpec: {
                    variant: 'VARIANT_GPU',
                    accelerator: 'T4',
                    shape: 'SHAPE_STANDARD',
                  },
                },
              ],
            });
          case 'get_runtime':
            return mcpResponse({
              connectionInfo: {
                url: 'https://runtime.example.test/proxy',
                token: 'runtime-proxy-token',
              },
            });
          case 'create_session':
            return mcpResponse({
              name: `runtimes/active-gpu/sessions/kelaska-${JOB_ID}`,
            });
          case 'execute_code':
            throw new DOMException('timed out', 'TimeoutError');
          case 'delete_session':
            return mcpResponse({});
          default:
            throw new Error(`unexpected MCP tool ${tool.name}`);
        }
      }
      requests.push({ url, method });
      if (url.includes('/api/contents/')) {
        return new Response(null, { status: method === 'DELETE' ? 204 : 201 });
      }
      throw new Error(`unexpected request ${url}`);
    });

    const response = await handleColabJob(
      new Request('https://kelaska.riau.ai/__kelaska/colab/jobs', {
        method: 'POST',
        headers: { 'x-kelaska-colab-job-token': 'job-secret' },
        body: JSON.stringify({ jobId: JOB_ID, kind: 'image', code: 'print(1)' }),
      }),
      env,
      fetchImpl,
    );
    expect(response.status).toBe(502);
    const cleanupKey = `colab:api:job:${JOB_ID}`;
    expect(values.has(cleanupKey)).toBe(true);

    vi.setSystemTime(new Date(startTime.getTime() + 16 * 60_000));
    await reapAbandonedColabJobs(env, fetchImpl);

    expect(values.has(cleanupKey)).toBe(false);
    expect(requests.some((request) => request.tool === 'delete_session')).toBe(true);
    expect(
      requests.some(
        (request) =>
          request.method === 'DELETE' &&
          request.url.endsWith(`/content/kelaska-media-jobs/${JOB_ID}`),
      ),
    ).toBe(true);
  });

  it('rejects path-like input filenames before calling Google', async () => {
    const fetchImpl = vi.fn();
    const response = await handleColabJob(
      new Request('https://kelaska.riau.ai/__kelaska/colab/jobs', {
        method: 'POST',
        headers: { 'x-kelaska-colab-job-token': 'job-secret' },
        body: JSON.stringify({
          jobId: JOB_ID,
          kind: 'image',
          code: 'print(1)',
          files: [{ name: '../secret', mimeType: 'text/plain', dataBase64: 'AQ==' }],
        }),
      }),
      fakeEnv().env,
      fetchImpl,
    );
    expect(response.status).toBe(502);
    await expect(response.json()).resolves.toMatchObject({
      error: 'Input file name is invalid',
    });
    expect(fetchImpl).not.toHaveBeenCalled();
  });
});
