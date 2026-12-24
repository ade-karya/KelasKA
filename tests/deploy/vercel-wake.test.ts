import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  DEFAULT_BENCHMARK_MODEL_SLUG,
  DEFAULT_KERNEL_SOURCE_URL,
  benchmarkCreationStatus,
  benchmarkRunStatus,
  createBenchmarkTaskBody,
  injectedKernelSource,
  kernelStatus,
  kaggleAuthHeader,
  pyPercentToNotebook,
  saveKernelBody,
  scheduleBenchmarkRunBody,
  splitKernelRef,
  startColabGpuRuntime,
} from '@/api/wake';
import { canWakeCompute } from '@/api/_lib/auth';
import { isWakeAdminEmail as isServerWakeAdmin } from '@/api/_lib/env';
import {
  wakeComputeBackend,
  isWakeAdminEmail as isClientWakeAdmin,
} from '@/lib/deploy/wake-compute';
import { isSameOriginJsonRequest } from '@/api/_lib/http';

describe('wake authorization', () => {
  const user = {
    id: 'user-1',
    email: 'ade781@dinas.belajar.id',
    name: 'Admin',
    role: 'admin' as const,
    active: true,
    createdAt: '2026-12-24T00:00:00.000Z',
    updatedAt: '2026-12-24T00:00:00.000Z',
    lastLoginAt: null,
    apiKeyExempt: false,
  };

  it('allows only the active admin wake account', () => {
    expect(isServerWakeAdmin('ade781@dinas.belajar.id')).toBe(true);
    expect(isClientWakeAdmin('ADE781@DINAS.BELAJAR.ID')).toBe(true);
    expect(isServerWakeAdmin('other-admin@example.com')).toBe(false);
    expect(canWakeCompute(user)).toBe(true);
    expect(canWakeCompute({ ...user, email: 'other-admin@example.com' })).toBe(false);
    expect(canWakeCompute({ ...user, active: false })).toBe(false);
    expect(canWakeCompute({ ...user, role: 'teacher' })).toBe(false);
  });
});

describe('Kaggle wake function', () => {
  it('accepts only same-origin JSON wake requests', () => {
    expect(
      isSameOriginJsonRequest({
        headers: {
          'content-type': 'application/json',
          'sec-fetch-site': 'same-origin',
          host: 'kelaska-ui.vercel.app',
        },
      } as never),
    ).toBe(true);
    expect(
      isSameOriginJsonRequest({
        headers: {
          'content-type': 'text/plain',
          'sec-fetch-site': 'same-origin',
          host: 'kelaska-ui.vercel.app',
        },
      } as never),
    ).toBe(false);
    expect(
      isSameOriginJsonRequest({
        headers: {
          'content-type': 'application/json',
          'sec-fetch-site': 'cross-site',
          host: 'kelaska-ui.vercel.app',
        },
      } as never),
    ).toBe(false);
  });

  it('uses Bearer for KGAT tokens and Basic for classic keys', () => {
    expect(kaggleAuthHeader({ KAGGLE_KEY: 'KGAT_abc' })).toBe('Bearer KGAT_abc');
    expect(kaggleAuthHeader({ KAGGLE_USERNAME: 'akjdev', KAGGLE_KEY: 'secret' })).toBe(
      `Basic ${Buffer.from('akjdev:secret').toString('base64')}`,
    );
    expect(() => kaggleAuthHeader({})).toThrow('KAGGLE_KEY is not configured');
    expect(() => kaggleAuthHeader({ KAGGLE_KEY: 'secret' })).toThrow('KAGGLE_USERNAME is required');
  });

  it('requires the full owner/kernel ref', () => {
    expect(splitKernelRef('akjdev/kelaska-app')).toEqual({
      owner: 'akjdev',
      slug: 'kelaska-app',
    });
    expect(() => splitKernelRef('kelaska-app')).toThrow('owner/kernel-slug');
    expect(() => splitKernelRef('a/b/c')).toThrow('owner/kernel-slug');
  });

  it('maps Kaggle session statuses', () => {
    expect(kernelStatus(1)).toBe('running');
    expect(kernelStatus('QUEUED')).toBe('queued');
    expect(kernelStatus(2)).toBe('complete');
    expect(kernelStatus(3)).toBe('error');
    expect(kernelStatus('CANCEL_REQUESTED')).toBe('cancelled');
    expect(kernelStatus('mystery')).toBe('unknown');
  });

  it('pushes the full slug with SAVE_AND_RUN_ALL and a bounded session', () => {
    const body = saveKernelBody('akjdev/kelaska-app', 'print("hello")', {
      KAGGLE_SESSION_TIMEOUT_SECONDS: '42000',
    });
    expect(body.slug).toBe('akjdev/kelaska-app');
    expect(body.kernelExecutionType).toBe('SAVE_AND_RUN_ALL');
    expect(body.sessionTimeoutSeconds).toBe(42000);
    expect(body.enableGpu).toBe(false);
    expect(body.machineShape).toBeUndefined();
    expect(body.text).toBe('print("hello")');
  });

  it('attaches every staged dataset to the kernel', () => {
    const body = saveKernelBody('akjdev/kelaska-compute', 'print(1)', {
      KAGGLE_DATASETS: 'akjdev/kelaska-runtime, akjdev/kelaska-gpu-models',
    });
    expect(body.datasetDataSources).toEqual([
      'akjdev/kelaska-runtime',
      'akjdev/kelaska-gpu-models',
    ]);
  });

  it('defaults to the Vercel kernel source on deploy/kaggle', () => {
    expect(DEFAULT_KERNEL_SOURCE_URL).toContain('refs/heads/deploy/kaggle');
    expect(DEFAULT_KERNEL_SOURCE_URL).toContain('kelaska-vercel-kernel.py');
  });

  it('injects the app env into the kernel before its first secret() call', () => {
    const envB64 = Buffer.from('FOO=bar\nAUTH_PUBLIC_URL=https://kelaska.riau.ai\n').toString(
      'base64',
    );
    const source = injectedKernelSource('from __future__ import annotations\nprint("kernel")', {
      KELASKA_ENV_B64: envB64,
      KELASKA_AUTH_PUBLIC_URL: 'https://kelaska-ui.vercel.app',
      KELASKA_APP_TUNNEL_TOKEN: 'tunnel',
      KELASKA_APP_PUBLIC_URL: 'https://api.kelaska.riau.ai',
      KELASKA_OPENMAIC_YML_B64: 'eW1sOiB0cnVlCg==',
      KELASKA_PROXY_TOKEN: 'proxy',
      KELASKA_OMNIROUTE_HEADLESS: '0',
      KELASKA_OMNIROUTE_API_KEY: 'or-key',
      KELASKA_OMNIROUTE_API_KEY_SECRET: 'or-secret',
      KELASKA_OMNIROUTE_JWT_SECRET: 'or-jwt',
      KELASKA_OMNIROUTE_INITIAL_PASSWORD: 'or-password',
      KELASKA_GENERAL_TUNNEL_TOKEN: 'general-tunnel',
    });
    const match = source.match(/b64decode\('([^']+)'\)/);
    expect(match).not.toBeNull();
    const decoded = JSON.parse(Buffer.from(match![1], 'base64').toString('utf8'));
    expect(decoded.FOO).toBe('bar');
    expect(decoded.KELASKA_ENV_B64).toBe(envB64);
    expect(decoded.AUTH_PUBLIC_URL).toBe('https://kelaska.riau.ai');
    expect(decoded.KELASKA_AUTH_PUBLIC_URL).toBe('https://kelaska-ui.vercel.app');
    expect(decoded.KELASKA_APP_TUNNEL_TOKEN).toBe('tunnel');
    expect(decoded.KELASKA_APP_PUBLIC_URL).toBe('https://api.kelaska.riau.ai');
    expect(decoded.KELASKA_GPU_SERVICES).toBeUndefined();
    expect(decoded.KELASKA_OPENMAIC_YML_B64).toBe('eW1sOiB0cnVlCg==');
    expect(decoded.KELASKA_PROXY_TOKEN).toBe('proxy');
    expect(decoded.KELASKA_OMNIROUTE_HEADLESS).toBe('0');
    expect(decoded.KELASKA_OMNIROUTE_API_KEY).toBe('or-key');
    expect(decoded.KELASKA_OMNIROUTE_API_KEY_SECRET).toBe('or-secret');
    expect(decoded.KELASKA_OMNIROUTE_JWT_SECRET).toBe('or-jwt');
    expect(decoded.KELASKA_OMNIROUTE_INITIAL_PASSWORD).toBe('or-password');
    expect(decoded.KELASKA_GENERAL_TUNNEL_TOKEN).toBe('general-tunnel');
    expect(source.startsWith('from __future__ import annotations')).toBe(true);
    expect(source.indexOf('b64decode')).toBeGreaterThan(source.indexOf('from __future__'));
    expect(source.endsWith('print("kernel")')).toBe(true);
  });

  it('reassembles a chunked env value', () => {
    const envB64 = Buffer.from('TOKEN=abc\n').toString('base64');
    const source = injectedKernelSource('from __future__ import annotations\nprint(1)', {
      KELASKA_ENV_B64_1: envB64.slice(0, 8),
      KELASKA_ENV_B64_2: envB64.slice(8),
    });
    const match = source.match(/b64decode\('([^']+)'\)/);
    expect(match).not.toBeNull();
    expect(JSON.parse(Buffer.from(match![1], 'base64').toString('utf8')).TOKEN).toBe('abc');
  });

  it('fails clearly when the injected env is missing', () => {
    expect(() => injectedKernelSource('print("kernel")', {})).toThrow(
      'KELASKA_ENV_B64 is not configured',
    );
  });
});

describe('wakeComputeBackend', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('reports success only for a 2xx response', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response('{}', { status: 200 })),
    );
    await expect(wakeComputeBackend()).resolves.toBe(true);
  });

  it('fails closed when the function is missing or errors', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response('nope', { status: 404 })),
    );
    await expect(wakeComputeBackend()).resolves.toBe(false);
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => Promise.reject(new Error('offline'))),
    );
    await expect(wakeComputeBackend()).resolves.toBe(false);
  });
});

describe('Colab API runtime wake', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('asks the Cloudflare Worker to start the Colab API runtime', async () => {
    const fetchMock = vi.fn(
      async (_url: string | URL | Request, init?: RequestInit) =>
        new Response(JSON.stringify({ success: true, started: false, status: 'starting' }), {
          status: 202,
        }),
    );
    vi.stubGlobal('fetch', fetchMock);

    await expect(
      startColabGpuRuntime({
        KELASKA_EDGE_ORIGIN: 'https://kelaska.example',
        KELASKA_EDGE_ADMIN_TOKEN: 'worker-admin-token',
      }),
    ).resolves.toMatchObject({
      started: false,
      status: 'starting',
      ref: 'colab-api',
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(String(fetchMock.mock.calls[0]?.[0])).toBe(
      'https://kelaska.example/__kelaska/admin/colab/start',
    );
    expect(new Headers(fetchMock.mock.calls[0]?.[1]?.headers).get('authorization')).toBe(
      'Bearer worker-admin-token',
    );
  });

  it('rejects a non-HTTPS edge origin before sending the admin token', async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    await expect(
      startColabGpuRuntime({
        KELASKA_EDGE_ORIGIN: 'http://localhost:8787',
        KELASKA_EDGE_ADMIN_TOKEN: 'worker-admin-token',
      }),
    ).rejects.toThrow('must use HTTPS');
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe('benchmarks wake helpers', () => {
  it('converts percent-format cells to a notebook without a kaggle metadata block', () => {
    const notebook = JSON.parse(
      pyPercentToNotebook(
        [
          '# %% [markdown]',
          '# # Title',
          '# Hello',
          '# %%',
          'from __future__ import annotations',
          'print("kernel")',
          '',
          '# %%',
          'print("second")',
        ].join('\n'),
      ),
    );
    expect(notebook.nbformat).toBe(4);
    expect(notebook.metadata.kaggle).toBeUndefined();
    expect(notebook.cells).toHaveLength(3);
    expect(notebook.cells[0].cell_type).toBe('markdown');
    expect(notebook.cells[0].source.join('')).toBe('# Title\nHello');
    expect(notebook.cells[1].cell_type).toBe('code');
    expect(notebook.cells[1].source.join('')).toContain('from __future__ import annotations');
    expect(notebook.cells[2].source.join('')).toBe('print("second")');
  });

  it('builds CreateBenchmarkTask and schedule bodies in SDK field-map spellings', () => {
    const env = { KAGGLE_DATASETS: 'akjdev/kelaska-runtime, akjdev/kelaska-gpu-models' };
    expect(createBenchmarkTaskBody('kelaska-compute', '{}', env)).toEqual({
      slug: 'kelaska-compute',
      text: '{}',
      options: { datasetDataSources: ['akjdev/kelaska-runtime', 'akjdev/kelaska-gpu-models'] },
    });
    expect(scheduleBenchmarkRunBody('akjdev', 'kelaska-compute', {})).toEqual({
      task_slugs: [{ ownerSlug: 'akjdev', taskSlug: 'kelaska-compute' }],
      model_version_slugs: [DEFAULT_BENCHMARK_MODEL_SLUG],
    });
    expect(
      scheduleBenchmarkRunBody('akjdev', 'kelaska-compute', {
        KAGGLE_BENCHMARK_MODEL_SLUG: 'claude-haiku-5-5',
      }),
    ).toMatchObject({ model_version_slugs: ['claude-haiku-5-5'] });
  });

  it('maps creation and run states in either JSON spelling', () => {
    expect(benchmarkCreationStatus('BENCHMARK_TASK_VERSION_CREATION_STATE_COMPLETED')).toBe(
      'completed',
    );
    expect(benchmarkCreationStatus('BENCHMARK_TASK_VERSION_CREATION_STATE_RUNNING')).toBe(
      'creating',
    );
    expect(
      benchmarkCreationStatus('BENCHMARK_TASK_VERSION_CREATION_STATE_KERNEL_WITHOUT_RUN'),
    ).toBe('error');
    expect(benchmarkRunStatus('BENCHMARK_TASK_RUN_STATE_RUNNING')).toBe('running');
    expect(benchmarkRunStatus('BENCHMARK_TASK_RUN_STATE_QUEUED')).toBe('queued');
    expect(benchmarkRunStatus('BENCHMARK_TASK_RUN_STATE_ERRORED')).toBe('error');
    expect(benchmarkRunStatus(undefined)).toBe('unknown');
  });
});

describe('wakeKaggleCompute benchmarks path', () => {
  const envB64 = Buffer.from('FOO=bar\n').toString('base64');
  const kernelSource = [
    '# %% [markdown]',
    '# # KelasKA compute node',
    '# %%',
    'from __future__ import annotations',
    '',
    'print("kernel")',
    '# %%',
    'if __name__ == "__main__":',
    '    print("main")',
    '# padding padding padding padding padding padding padding padding',
  ].join('\n');

  type Call = { url: string; body: Record<string, unknown> | null };

  function stubKaggleFetch(handlers: Record<string, unknown>) {
    const calls: Call[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string, init?: { body?: string }) => {
        const href = String(url);
        if (href.includes('raw.githubusercontent.com')) {
          return new Response(kernelSource, { status: 200 });
        }
        const body = init?.body ? (JSON.parse(init.body) as Record<string, unknown>) : null;
        calls.push({ url: href, body });
        for (const [method, payload] of Object.entries(handlers)) {
          if (href.includes(method)) {
            return new Response(JSON.stringify(payload), { status: 200 });
          }
        }
        return new Response(JSON.stringify({ message: 'unexpected call' }), { status: 404 });
      }),
    );
    return calls;
  }

  async function loadWake() {
    vi.resetModules();
    return import('@/api/wake');
  }

  const baseEnv = {
    KAGGLE_KEY: 'KGAT_test',
    KAGGLE_KERNEL_REF: 'akjdev/kelaska-compute',
    KELASKA_ENV_B64: envB64,
    KAGGLE_DATASETS: 'akjdev/kelaska-runtime',
  };

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('schedules a run when the task version completed and no run is active', async () => {
    const calls = stubKaggleFetch({
      GetBenchmarkTask: {
        creationState: 'BENCHMARK_TASK_VERSION_CREATION_STATE_COMPLETED',
      },
      ListBenchmarkTaskRuns: { runs: [{ state: 'BENCHMARK_TASK_RUN_STATE_ERRORED' }] },
      BatchScheduleBenchmarkTaskRuns: { results: [{ runScheduled: true }] },
    });
    const wake = await loadWake();
    const result = await wake.wakeKaggleCompute({ ...baseEnv });
    expect(result).toMatchObject({
      started: true,
      status: 'started',
      ref: 'akjdev/kelaska-compute',
      url: 'https://www.kaggle.com/benchmarks/tasks/akjdev/kelaska-compute',
    });
    const schedule = calls.find((call) => call.url.includes('BatchScheduleBenchmarkTaskRuns'));
    expect(schedule?.body).toMatchObject({
      task_slugs: [{ ownerSlug: 'akjdev', taskSlug: 'kelaska-compute' }],
      model_version_slugs: [DEFAULT_BENCHMARK_MODEL_SLUG],
    });
    expect(calls.some((call) => call.url.includes('CreateBenchmarkTask'))).toBe(false);
    expect(calls.some((call) => call.url.includes('SaveKernel'))).toBe(false);
  });

  it('reports creating while the task version is still being created', async () => {
    stubKaggleFetch({
      GetBenchmarkTask: { creation_state: 'BENCHMARK_TASK_VERSION_CREATION_STATE_RUNNING' },
      ListBenchmarkTaskRuns: { runs: [] },
    });
    const wake = await loadWake();
    await expect(wake.wakeKaggleCompute({ ...baseEnv })).resolves.toMatchObject({
      started: false,
      status: 'creating',
    });
  });

  it('does not schedule over an active run', async () => {
    const calls = stubKaggleFetch({
      GetBenchmarkTask: {
        creationState: 'BENCHMARK_TASK_VERSION_CREATION_STATE_COMPLETED',
      },
      ListBenchmarkTaskRuns: { runs: [{ state: 'BENCHMARK_TASK_RUN_STATE_RUNNING' }] },
    });
    const wake = await loadWake();
    await expect(wake.wakeKaggleCompute({ ...baseEnv })).resolves.toMatchObject({
      started: false,
      status: 'running',
    });
    expect(calls.some((call) => call.url.includes('BatchScheduleBenchmarkTaskRuns'))).toBe(false);
  });

  it('pushes a new task version with the injected benchmark env when none exists', async () => {
    const calls = stubKaggleFetch({
      GetBenchmarkTask: { message: 'not found' },
      ListBenchmarkTaskRuns: { runs: [] },
      CreateBenchmarkTask: { url: '/benchmarks/tasks/akjdev/kelaska-compute/1' },
    });
    const wake = await loadWake();
    const result = await wake.wakeKaggleCompute({ ...baseEnv });
    expect(result).toMatchObject({ started: false, status: 'creating' });
    const create = calls.find((call) => call.url.includes('CreateBenchmarkTask'));
    expect(create).toBeDefined();
    expect(create?.body).toMatchObject({
      slug: 'kelaska-compute',
      options: { datasetDataSources: ['akjdev/kelaska-runtime'] },
    });
    const notebook = JSON.parse(String(create?.body?.text)) as {
      cells: Array<{ source: string[] }>;
    };
    const code = notebook.cells.map((cell) => cell.source.join('')).join('\n');
    const payload = code.match(/b64decode\('([^']+)'\)/)?.[1];
    const injected = JSON.parse(Buffer.from(payload!, 'base64').toString('utf8')) as Record<
      string,
      string
    >;
    expect(injected.KELASKA_BENCHMARK_RUN).toBe('1');
    expect(injected.KELASKA_BENCHMARK_TASK_NAME).toBe('kelaska-compute');
    expect(injected.KELASKA_MAX_RUNTIME).toBe('5400');
    expect(injected.FOO).toBe('bar');
  });

  it('keeps the Kaggle app kernel CPU-only', async () => {
    const calls = stubKaggleFetch({
      GetBenchmarkTask: {
        creationState: 'BENCHMARK_TASK_VERSION_CREATION_STATE_COMPLETED',
      },
      ListBenchmarkTaskRuns: { runs: [{ state: 'BENCHMARK_TASK_RUN_STATE_ERRORED' }] },
      BatchScheduleBenchmarkTaskRuns: { results: [{ runScheduled: true }] },
    });
    const wake = await loadWake();
    await wake.wakeKaggleCompute({ ...baseEnv });
    expect(calls.some((call) => call.url.includes('SaveKernel'))).toBe(false);
    expect(calls.every((call) => !call.url.includes('GPU'))).toBe(true);
  });
});
