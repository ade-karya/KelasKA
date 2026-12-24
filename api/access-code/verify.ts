import type { IncomingMessage, ServerResponse } from 'node:http';
import { createHmac, timingSafeEqual } from 'node:crypto';

import {
  isSameOriginJsonRequest,
  isSecureRequest,
  readRawBody,
  sendApiError,
  sendJson,
  sendMethodNotAllowed,
} from '../_lib/http.js';

export const config = { api: { bodyParser: false } };

const ACCESS_TOKEN_MAX_AGE_SECONDS = 60 * 60 * 24 * 7;

export default async function handler(req: IncomingMessage, res: ServerResponse): Promise<void> {
  if (req.method !== 'POST') {
    sendMethodNotAllowed(res, 'POST');
    return;
  }
  if (!isSameOriginJsonRequest(req)) {
    sendApiError(res, 403, 'FORBIDDEN', 'Access-code requests must be same-origin JSON requests');
    return;
  }

  const accessCode = process.env.ACCESS_CODE?.trim();
  if (!accessCode) {
    sendJson(res, 200, { success: true, valid: true });
    return;
  }

  let body: unknown;
  try {
    body = JSON.parse(await readRawBody(req, 64 * 1024));
  } catch {
    sendApiError(res, 400, 'INVALID_REQUEST', 'Invalid JSON body');
    return;
  }

  if (typeof body !== 'object' || body === null) {
    sendApiError(res, 401, 'INVALID_REQUEST', 'Invalid access code');
    return;
  }
  const candidate = (body as { code?: unknown }).code;
  if (typeof candidate !== 'string' || candidate.length === 0) {
    sendApiError(res, 401, 'INVALID_REQUEST', 'Invalid access code');
    return;
  }

  const encoder = new TextEncoder();
  const candidateBytes = encoder.encode(candidate);
  const accessCodeBytes = encoder.encode(accessCode);
  if (
    candidateBytes.byteLength !== accessCodeBytes.byteLength ||
    !timingSafeEqual(candidateBytes, accessCodeBytes)
  ) {
    sendApiError(res, 401, 'INVALID_REQUEST', 'Invalid access code');
    return;
  }

  const timestamp = Date.now().toString();
  const signature = createHmac('sha256', accessCode).update(timestamp).digest('hex');
  const token = `${timestamp}.${signature}`;
  const secure = isSecureRequest(req, process.env);
  const attributes = [
    `openmaic_access=${encodeURIComponent(token)}`,
    'HttpOnly',
    'SameSite=Lax',
    'Path=/',
    `Max-Age=${ACCESS_TOKEN_MAX_AGE_SECONDS}`,
  ];
  if (secure) attributes.push('Secure');

  sendJson(res, 200, { success: true, valid: true }, { 'set-cookie': attributes.join('; ') });
}
