/**
 * `GET /api/auth/me` on the static Vercel deployment.
 *
 * Served by the Vercel function itself so the account menus, the static page
 * gates and the login screen keep working while the Kaggle compute session is
 * stopped. The cookie is the same signed `kelaska_session` the Kaggle app
 * accepts after the proxy rewrite, verified against the same `auth_sessions`
 * row in Postgres. A missing/unreachable backend never triggers a wake.
 */
import type { IncomingMessage, ServerResponse } from 'node:http';

import { functionEnv, sessionUserFromRequest, type AuthUser } from '../_lib/auth.js';
import { authEnabled, roleHomePath } from '../_lib/env.js';
import { sendApiSuccess, sendMethodNotAllowed } from '../_lib/http.js';

export const config = { api: { bodyParser: false } };

export default async function handler(req: IncomingMessage, res: ServerResponse): Promise<void> {
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    sendMethodNotAllowed(res, 'GET');
    return;
  }
  const env = functionEnv();
  if (!authEnabled(env)) {
    sendApiSuccess(res, { enabled: false, user: null });
    return;
  }

  let user: AuthUser | null = null;
  try {
    user = await sessionUserFromRequest(req, env);
  } catch (error) {
    console.error('[vercel-auth] the session cookie could not be resolved', error);
  }
  sendApiSuccess(res, {
    enabled: true,
    user,
    redirectTo: user ? roleHomePath(user.role, env) : null,
  });
}
