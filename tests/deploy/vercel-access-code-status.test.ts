import { createHmac } from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import statusHandler from '@/api/access-code/status';

interface HandlerResult {
  readonly status: number;
  readonly body: Record<string, unknown>;
}

function invoke(method: string = 'GET', cookie?: string): Promise<HandlerResult> {
  const headers: Record<string, string> = {};
  if (cookie) headers.cookie = cookie;
  const req = { method, headers } as unknown as IncomingMessage;

  const responseHeaders = new Map<string, unknown>();
  let rawBody = '';
  const res = {
    statusCode: 0,
    setHeader(name: string, value: unknown) {
      responseHeaders.set(name.toLowerCase(), value);
    },
    end(chunk?: string) {
      rawBody = chunk ?? '';
    },
  } as unknown as ServerResponse;

  return statusHandler(req, res).then(() => ({
    status: (res as unknown as { statusCode: number }).statusCode,
    body: rawBody ? (JSON.parse(rawBody) as Record<string, unknown>) : {},
  }));
}

function accessToken(accessCode: string, timestamp = Date.now()): string {
  const signature = createHmac('sha256', accessCode).update(String(timestamp)).digest('hex');
  return `${timestamp}.${signature}`;
}

const ENV_KEYS = [
  'AUTH_ENABLED',
  'ACCESS_CODE',
  'KELASKA_ENV_B64',
  'KELASKA_ENV_B64_1',
  'KELASKA_ENV_B64_2',
] as const;

function clearEnv(): void {
  for (const key of ENV_KEYS) delete process.env[key];
}

beforeEach(clearEnv);
afterEach(clearEnv);

describe('GET /api/access-code/status (Vercel function)', () => {
  it('turns the modal off when accounts are enabled, even with an access code set', async () => {
    process.env.AUTH_ENABLED = 'true';
    process.env.ACCESS_CODE = 'demo-code';

    const result = await invoke();

    expect(result.status).toBe(200);
    expect(result.body).toEqual({ success: true, enabled: false, authenticated: true });
  });

  it('reads AUTH_ENABLED from the decoded KELASKA_ENV_B64 payload', async () => {
    process.env.KELASKA_ENV_B64 = Buffer.from(
      'AUTH_ENABLED=true\nACCESS_CODE=demo-code\n',
    ).toString('base64');

    const result = await invoke();

    expect(result.status).toBe(200);
    expect(result.body).toEqual({ success: true, enabled: false, authenticated: true });
  });

  it('asks for the code when accounts are off and ACCESS_CODE is configured', async () => {
    process.env.AUTH_ENABLED = 'false';
    process.env.ACCESS_CODE = 'demo-code';

    const result = await invoke();

    expect(result.body).toEqual({ success: true, enabled: true, authenticated: false });
  });

  it('accepts a valid access cookie and rejects an invalid one', async () => {
    process.env.ACCESS_CODE = 'demo-code';

    const valid = await invoke('GET', `openmaic_access=${accessToken('demo-code')}`);
    expect(valid.body).toEqual({ success: true, enabled: true, authenticated: true });

    const invalid = await invoke('GET', `openmaic_access=${accessToken('other-code')}`);
    expect(invalid.body).toEqual({ success: true, enabled: true, authenticated: false });
  });

  it('stays disabled when neither accounts nor an access code are configured', async () => {
    const result = await invoke();
    expect(result.body).toEqual({ success: true, enabled: false, authenticated: true });
  });
});
