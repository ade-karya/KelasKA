import type { IncomingMessage, ServerResponse } from 'node:http';
import { createHmac, timingSafeEqual } from 'node:crypto';

import { applyVercelEnv, authEnabled } from '../_lib/env.js';
import { getCookie, sendApiSuccess, sendMethodNotAllowed } from '../_lib/http.js';

export const config = { api: { bodyParser: false } };

const MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;
const CLOCK_SKEW_MS = 5 * 60 * 1000;

function verifyAccessToken(token: string, accessCode: string): boolean {
  const dotIndex = token.indexOf('.');
  if (dotIndex === -1) return false;
  const timestamp = token.slice(0, dotIndex);
  const signature = token.slice(dotIndex + 1);
  if (!/^\d+$/.test(timestamp) || !/^[0-9a-f]{64}$/.test(signature)) return false;

  const timestampMs = Number(timestamp);
  if (!Number.isFinite(timestampMs)) return false;
  const ageMs = Date.now() - timestampMs;
  if (ageMs > MAX_AGE_MS || ageMs < -CLOCK_SKEW_MS) return false;

  const expected = createHmac('sha256', accessCode).update(timestamp).digest();
  const actual = Buffer.from(signature, 'hex');
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}

export default async function handler(req: IncomingMessage, res: ServerResponse): Promise<void> {
  if (req.method !== 'GET') {
    sendMethodNotAllowed(res, 'GET');
    return;
  }

  const env = applyVercelEnv(process.env);
  if (authEnabled(env)) {
    sendApiSuccess(res, { enabled: false, authenticated: true });
    return;
  }

  const accessCode = env.ACCESS_CODE?.trim();
  if (!accessCode) {
    sendApiSuccess(res, { enabled: false, authenticated: true });
    return;
  }

  const token = getCookie(req, 'openmaic_access');
  sendApiSuccess(res, {
    enabled: true,
    authenticated: !!token && verifyAccessToken(token, accessCode),
  });
}
