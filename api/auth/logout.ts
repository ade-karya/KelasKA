/**
 * `POST /api/auth/logout` on the static Vercel deployment.
 *
 * Same origin-JSON guard and revocable session row as the Kaggle route: the
 * database row is dropped so a copied cookie stops working immediately, and
 * the browser's cookie is cleared even when the compute node is down.
 */
import type { IncomingMessage, ServerResponse } from 'node:http';

import {
  clearSessionCookieHeader,
  destroySessionFromRequest,
  functionEnv,
} from '../_lib/auth.js';
import {
  isSameOriginJsonRequest,
  isSecureRequest,
  sendApiError,
  sendJson,
  sendMethodNotAllowed,
} from '../_lib/http.js';

export const config = { api: { bodyParser: false } };

export default async function handler(req: IncomingMessage, res: ServerResponse): Promise<void> {
  if (req.method !== 'POST') {
    sendMethodNotAllowed(res, 'POST');
    return;
  }
  if (!isSameOriginJsonRequest(req)) {
    sendApiError(res, 403, 'FORBIDDEN', 'Logout must be a same-origin JSON request');
    return;
  }
  const env = functionEnv();
  await destroySessionFromRequest(req, env);
  sendJson(
    res,
    200,
    { success: true, signedOut: true },
    { 'set-cookie': clearSessionCookieHeader(isSecureRequest(req, env)) },
  );
}
