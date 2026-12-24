import { describe, expect, it, vi } from 'vitest';

import {
  ColabMediaJobError,
  executeColabMediaJob,
  isColabMediaFileResult,
} from '@/lib/server/colab-media-jobs';

describe('executeColabMediaJob', () => {
  it('sends trusted job data only to the HTTPS Worker endpoint', async () => {
    const fetchImpl = vi.fn(
      async (_input: RequestInfo | URL, _init?: RequestInit) =>
        new Response(
          JSON.stringify({
            success: true,
            stdout: 'transcribed text',
            stderr: '',
            result: '',
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        ),
    );

    const result = await executeColabMediaJob(
      {
        jobId: '4c808aa1-98ee-4cc9-9f87-c3d77ad330cc',
        kind: 'asr',
        code: 'print("transcribed text")',
        files: [
          {
            name: 'clip.wav',
            mimeType: 'audio/wav',
            data: new Uint8Array([1, 2, 3, 4]),
          },
        ],
      },
      {
        env: {
          KELASKA_COLAB_JOB_URL: 'https://kelaska.example/__kelaska/colab/jobs',
          KELASKA_COLAB_JOB_TOKEN: 'worker-job-token',
        },
        fetchImpl,
        timeoutMs: 123_000,
      },
    );

    expect(result).toMatchObject({
      jobId: '4c808aa1-98ee-4cc9-9f87-c3d77ad330cc',
      kind: 'asr',
      stdout: 'transcribed text',
    });
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    const [url, init] = fetchImpl.mock.calls[0] ?? [];
    expect(String(url)).toBe('https://kelaska.example/__kelaska/colab/jobs');
    expect(init?.signal).toBeDefined();
    expect(new Headers(init?.headers).get('x-kelaska-colab-job-token')).toBe('worker-job-token');
    expect(JSON.parse(String(init?.body))).toMatchObject({
      jobId: '4c808aa1-98ee-4cc9-9f87-c3d77ad330cc',
      kind: 'asr',
      files: [{ name: 'clip.wav', mimeType: 'audio/wav', dataBase64: 'AQIDBA==' }],
    });
  });

  it('returns bounded output bytes and content type for a file job', async () => {
    const fetchImpl = vi.fn(
      async () =>
        new Response(new Uint8Array([9, 8, 7]), {
          status: 200,
          headers: { 'content-type': 'audio/wav' },
        }),
    );

    const result = await executeColabMediaJob(
      {
        kind: 'tts',
        code: "open('speech.wav', 'wb').write(b'...')",
        outputFile: 'speech.wav',
      },
      {
        env: { KELASKA_COLAB_JOB_TOKEN: 'worker-job-token' },
        fetchImpl,
      },
    );

    expect(isColabMediaFileResult(result)).toBe(true);
    if (!isColabMediaFileResult(result)) throw new Error('expected file output');
    expect(result.contentType).toBe('audio/wav');
    expect(result.bytes).toEqual(new Uint8Array([9, 8, 7]));
    expect(result.jobId).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i,
    );
  });

  it('refuses an insecure endpoint and missing token without a request', async () => {
    const fetchImpl = vi.fn();
    const job = { kind: 'image' as const, code: 'print(1)' };

    await expect(
      executeColabMediaJob(job, {
        env: {
          KELASKA_COLAB_JOB_URL: 'http://kelaska.example/__kelaska/colab/jobs',
          KELASKA_COLAB_JOB_TOKEN: 'worker-job-token',
        },
        fetchImpl,
      }),
    ).rejects.toThrow('must use HTTPS');
    await expect(
      executeColabMediaJob(job, {
        env: { KELASKA_COLAB_JOB_URL: 'https://kelaska.example/__kelaska/colab/jobs' },
        fetchImpl,
      }),
    ).rejects.toThrow('KELASKA_COLAB_JOB_TOKEN is not configured');
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('surfaces a Worker job error without losing the server message', async () => {
    const fetchImpl = vi.fn(
      async () =>
        new Response(JSON.stringify({ success: false, error: 'No eligible T4 runtime' }), {
          status: 502,
          headers: { 'content-type': 'application/json' },
        }),
    );
    await expect(
      executeColabMediaJob(
        { kind: 'image', code: 'print(1)' },
        {
          env: { KELASKA_COLAB_JOB_TOKEN: 'worker-job-token' },
          fetchImpl,
        },
      ),
    ).rejects.toThrow('No eligible T4 runtime');
  });

  it('exposes a generated job id when the request times out', async () => {
    const fetchImpl = vi.fn(async () => {
      throw new DOMException('timed out', 'TimeoutError');
    });

    let failure: unknown;
    try {
      await executeColabMediaJob(
        { kind: 'image', code: 'print(1)' },
        {
          env: { KELASKA_COLAB_JOB_TOKEN: 'worker-job-token' },
          fetchImpl,
        },
      );
    } catch (error) {
      failure = error;
    }

    expect(failure).toBeInstanceOf(ColabMediaJobError);
    expect(failure).toMatchObject({
      retryable: true,
      jobId: expect.stringMatching(
        /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i,
      ),
    });
  });
});
