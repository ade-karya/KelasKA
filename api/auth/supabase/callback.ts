/**
 * `GET /api/auth/supabase/callback` on the static Vercel deployment.
 *
 * Completes Google sign-in without the Kaggle app: redeems Supabase's one-time
 * PKCE code using the browser's cookie verifier, maps the verified Google
 * identity onto `auth_users` / `auth_sessions` in Postgres, and sets the same
 * revocable `kelaska_session` cookie the Kaggle app accepts after the proxy
 * rewrite. Run on Vercel so the login page and account layer work while the
 * compute node is stopped; the wake button on `/admin` is still the only way
 * to start compute.
 */
import type { IncomingMessage, ServerResponse } from 'node:http';

import {
  clearOAuthNextCookieHeader,
  completeGoogleSignIn,
  functionEnv,
  sessionCookieHeader,
  sessionMetaFromRequest,
  type GoogleIdentity,
} from '../../_lib/auth.js';
import { OAUTH_NEXT_COOKIE, authEnabled, safeNextPath, supabaseAuthConfigured } from '../../_lib/env.js';
import {
  getCookie,
  isSecureRequest,
  requestOrigin,
  sendApiError,
  sendRedirect,
} from '../../_lib/http.js';
import {
  createSupabaseHandshakeClient,
  googleIdentityFromSupabaseUser,
} from '../../_lib/supabase.js';

export const config = { api: { bodyParser: false } };

/** Where a refused sign-in returns; the login page maps the code to a message. */
function loginError(res: ServerResponse, origin: string, code: string): void {
  sendRedirect(res, 303, new URL(`/login?error=${code}`, origin).toString());
}

export default async function handler(req: IncomingMessage, res: ServerResponse): Promise<void> {
  if (req.method !== 'GET') {
    sendApiError(res, 405, 'INVALID_REQUEST', 'Method not allowed');
    return;
  }
  const env = functionEnv();
  const origin = requestOrigin(req, env);
  if (!authEnabled(env)) {
    sendRedirect(res, 303, new URL('/', origin).toString());
    return;
  }
  if (!supabaseAuthConfigured(env)) {
    loginError(res, origin, 'google_not_configured');
    return;
  }

  const url = new URL(req.url || '/', 'http://localhost');
  const consentError = url.searchParams.get('error');
  if (consentError) {
    loginError(res, origin, consentError === 'access_denied' ? 'google_denied' : 'google_failed');
    return;
  }
  const code = url.searchParams.get('code');
  if (!code) {
    loginError(res, origin, 'google_failed');
    return;
  }

  const supabase = createSupabaseHandshakeClient(req, env);
  if (!supabase) {
    loginError(res, origin, 'google_not_configured');
    return;
  }

  let identity: GoogleIdentity | null = null;
  try {
    const { data, error } = await supabase.auth.exchangeCodeForSession(code);
    if (error) {
      console.warn('[vercel-auth] the Supabase code exchange failed', error.message ?? error);
      loginError(res, origin, 'google_failed');
      return;
    }
    identity = googleIdentityFromSupabaseUser(data.user);
  } catch (error) {
    console.warn('[vercel-auth] the Supabase code exchange failed', error);
    loginError(res, origin, 'google_failed');
    return;
  }
  if (!identity) {
    loginError(res, origin, 'google_failed');
    return;
  }

  try {
    const session = await completeGoogleSignIn(identity, sessionMetaFromRequest(req), env);
    if (!session) {
      // The pending row (if one was created) is an admin's to approve now; the
      // browser gets a neutral message, never whether the address exists.
      loginError(res, origin, 'pending');
      return;
    }

    // The deep link the login button stored before leaving for Supabase
    // (the redirect URL itself must exactly match a Redirect URLs entry).
    let next: string | null = null;
    const rawNext = getCookie(req, OAUTH_NEXT_COOKIE);
    if (rawNext) {
      try {
        next = decodeURIComponent(rawNext);
      } catch {
        next = null;
      }
    }

    const target = new URL(safeNextPath(next, session.user.role, env), origin).toString();
    const secure = isSecureRequest(req, env);
    sendRedirect(res, 303, target, [
      sessionCookieHeader(session.token, session.maxAge, secure),
      clearOAuthNextCookieHeader(secure),
    ]);
  } catch (error) {
    console.error('[vercel-auth] the Supabase sign-in could not be resolved', error);
    loginError(res, origin, 'google_failed');
  }
}
