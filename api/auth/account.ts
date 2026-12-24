/**
 * `PATCH /api/auth/account` on the static Vercel deployment — change the
 * signed-in account's display name.
 *
 * The e-mail and role stay administrative and live on the Kaggle `/api/admin/*`
 * routes; renaming yourself only needs the account row, so it can happen while
 * the compute node is stopped.
 */
import type { IncomingMessage, ServerResponse } from 'node:http';

import {
  functionEnv,
  renameAuthAccount,
  sessionUserFromRequest,
  type AuthUser,
} from '../_lib/auth.js';
import { validName } from '../_lib/env.js';
import {
  isSameOriginJsonRequest,
  readRawBody,
  sendApiError,
  sendApiSuccess,
  sendMethodNotAllowed,
} from '../_lib/http.js';

export const config = { api: { bodyParser: false } };

export default async function handler(req: IncomingMessage, res: ServerResponse): Promise<void> {
  if (req.method !== 'PATCH') {
    sendMethodNotAllowed(res, 'PATCH');
    return;
  }
  if (!isSameOriginJsonRequest(req)) {
    sendApiError(res, 403, 'FORBIDDEN', 'Account changes must be same-origin JSON requests');
    return;
  }
  const env = functionEnv();

  let user: AuthUser | null = null;
  try {
    user = await sessionUserFromRequest(req, env);
  } catch (error) {
    console.error('[vercel-auth] the session cookie could not be resolved', error);
    sendApiError(res, 503, 'INTERNAL_ERROR', 'Session lookup failed');
    return;
  }
  if (!user) {
    sendApiError(res, 401, 'UNAUTHENTICATED', 'Sign in required');
    return;
  }

  let body: unknown;
  try {
    const raw = await readRawBody(req);
    body = raw.trim() ? JSON.parse(raw) : null;
  } catch {
    sendApiError(res, 400, 'INVALID_REQUEST', 'Invalid JSON body');
    return;
  }
  const name = validName((body as { name?: unknown } | null)?.name);
  if (!name) {
    sendApiError(res, 400, 'INVALID_REQUEST', 'A name between 1 and 80 characters is required');
    return;
  }

  try {
    const updated = await renameAuthAccount(user.id, name, env);
    if (!updated) {
      sendApiError(res, 401, 'UNAUTHENTICATED', 'Sign in required');
      return;
    }
    sendApiSuccess(res, { user: updated });
  } catch (error) {
    console.error('[vercel-auth] the account could not be updated', error);
    sendApiError(res, 500, 'INTERNAL_ERROR', 'The account could not be updated');
  }
}
