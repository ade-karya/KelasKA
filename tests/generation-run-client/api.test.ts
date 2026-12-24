/** The run calls as the browser makes them: the generated SDK behind the client's own functions. */
import { buildSync } from 'esbuild';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  discardGenerationRun,
  fetchGenerationRun,
  holdRunOutline,
  listActiveGenerationRuns,
  ownerNotificationsUrl,
  RunApiError,
  runApiErrorText,
  startGenerationRun,
} from '@/lib/generation-run-client/api';
import { startDefinitelyRefused } from '@/lib/generation-run-client/start';

import { snapshot } from './fixtures';

const RUN = 'run-AAAAAAAAAAAAAAAA';
const fetchMock = vi.fn();
const answer = (status: number, body: unknown) =>
  fetchMock.mockImplementation(async () => new Response(JSON.stringify(body), { status }));
const refused = (status: number, code: string, message = 'Said by the server') =>
  answer(status, { error: { code, message } });
const keys = () =>
  fetchMock.mock.calls.map(([, init]) => new Headers(init.headers).get('idempotency-key'));

beforeEach(() => {
  fetchMock.mockReset();
  vi.stubGlobal('fetch', fetchMock);
});
afterEach(() => vi.unstubAllGlobals());

const failure = (call: Promise<unknown>) =>
  call.then(
    () => undefined,
    (error) => error as RunApiError,
  );

describe('the run calls', () => {
  it('start through the legacy run route on this origin, so the edge queue can park it', async () => {
    // Fork: a start goes to POST /api/generation-runs, whose 202 carries the run
    // snapshot (or, from the edge queue, `{ queued, jobId, secret }` replayed by
    // waitForQueuedRun). The route forwards to the Runtime and assigns the
    // idempotency key itself, so the browser sends none.
    answer(202, { run: snapshot() });
    const input = { requirement: 'x' } as never;
    expect((await startGenerationRun(input)).id).toBe(RUN);
    await startGenerationRun(input);
    const [url, init] = fetchMock.mock.calls[0]!;
    expect(url).toBe('/api/generation-runs');
    expect(init).toMatchObject({ method: 'POST', body: '{"requirement":"x"}' });
    expect(new Headers(init.headers).has('authorization')).toBe(false);
    expect(keys().every((key) => key === null)).toBe(true);
    expect(ownerNotificationsUrl()).toBe('/api/v1/notifications?tail=true');
  });

  it('answer the list with its limits, and null for a run that is not there', async () => {
    const run = snapshot();
    const limits = { maxActive: 2, maxWaiting: 10 };
    answer(200, { generations: [run], limits });
    expect(await listActiveGenerationRuns()).toEqual({ runs: [run], limits });
    refused(404, 'NOT_FOUND');
    expect(await fetchGenerationRun(RUN)).toBeNull();
    await discardGenerationRun(RUN);
    expect(fetchMock.mock.lastCall![0]).toBe(`/api/v1/generations/${RUN}/cancel`);
  });

  it('say what the server refused, or the translated fallback when it explained nothing', async () => {
    const t = (key: string) => `t:${key}`;
    // The legacy run route answers the app's flat error shape (the Runtime's is
    // translated back by lib/server/runtime-forward/legacy-runs.ts).
    answer(429, { success: false, errorCode: 'ACTIVE_RUN_LIMIT', error: 'Too many runs' });
    const limit = (await failure(startGenerationRun({} as never)))!;
    expect(limit).toBeInstanceOf(RunApiError);
    expect(startDefinitelyRefused(limit)).toBe(true);
    expect(runApiErrorText(limit, t)).toBe('t:generation.activeRunLimit');

    refused(409, 'RUN_STATE_CONFLICT');
    const conflict = (await failure(holdRunOutline(RUN, { commandId: 'c' })))!;
    expect(conflict.errorCode).toBe('RUN_STATE_CONFLICT');
    expect(runApiErrorText(conflict, t)).toBe('Said by the server');

    for (const [status, code] of [
      [404, 'NOT_FOUND'],
      [500, 'INTERNAL_ERROR'],
    ] as const) {
      refused(status, code);
      const error = (await failure(holdRunOutline(RUN, { commandId: 'c' })))!;
      expect(runApiErrorText(error, t)).toBe('t:generation.outlineGenerateFailed');
    }
    fetchMock.mockImplementation(async () => new Response('<html>', { status: 502 }));
    const proxied = (await failure(startGenerationRun({} as never)))!;
    expect(proxied.errorCode).toBeUndefined();
    expect(runApiErrorText(proxied, t)).toBe('t:upload.generateFailed');
    expect(startDefinitelyRefused(proxied)).toBe(false);
  });
});

it('keeps the server and the contract’s schemas out of the browser', () => {
  const { metafile } = buildSync({
    entryPoints: [
      'lib/generation-run-client/api.ts',
      'lib/generation-run-client/use-owner-runs.ts',
      'lib/generation-run-client/use-generation-run.ts',
    ],
    outdir: 'unused',
    bundle: true,
    platform: 'browser',
    packages: 'external',
    format: 'esm',
    metafile: true,
    write: false,
  });
  const files = Object.keys(metafile.inputs);
  expect(files.filter((file) => file.startsWith('runtime/'))).toEqual([
    'runtime/contract/generated/sdk.ts',
  ]);
  expect(files.filter((file) => file.startsWith('lib/server/'))).toEqual([
    'lib/server/generation/run/types.ts',
  ]);
  const packages = Object.values(metafile.inputs)
    .flatMap((input) => input.imports)
    .filter(({ external }) => external)
    .map(({ path }) => path);
  expect(packages.filter((name) => /^(?:node:|typebox|zod|pg$)/.test(name))).toEqual([]);
});
