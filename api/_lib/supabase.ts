/**
 * Supabase handshake and Google identity mapping for the Vercel callback.
 *
 * Mirrors `lib/supabase/server.ts` and `lib/server/auth/supabase-identity.ts`
 * without Next.js or `@/` imports so the Vercel function traces only Node
 * dependencies. The Supabase session is discarded on purpose: the browser only
 * receives the app's own revocable `kelaska_session` cookie.
 */
import { createServerClient } from '@supabase/ssr';

import { normalizeEmail, supabasePublishableKey, supabaseUrl } from './env.js';
import { parseCookies, type NodeRequest } from './http.js';
import type { GoogleIdentity } from './auth.js';

export interface SupabaseUserLike {
  readonly id?: string | null;
  readonly email?: string | null;
  readonly email_confirmed_at?: string | null;
  readonly user_metadata?: Record<string, unknown> | null;
  readonly app_metadata?: Record<string, unknown> | null;
  readonly identities?: ReadonlyArray<{
    readonly provider?: string | null;
    readonly identity_data?: Record<string, unknown> | null;
  }> | null;
}

function nonEmptyString(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim().length > 0 ? value.trim() : undefined;
}

function booleanFlag(value: unknown): boolean {
  return value === true;
}

/**
 * Map a Supabase user onto the Google identity used to bind an account row.
 * Same checks as the app: a present e-mail, a verified e-mail, and a stable
 * subject (Google `sub` when present, else Supabase's own user id).
 */
export function googleIdentityFromSupabaseUser(
  user: SupabaseUserLike | null | undefined,
): GoogleIdentity | null {
  if (!user) return null;

  const email = nonEmptyString(user.email)?.toLowerCase();
  if (!email) return null;

  const identities = Array.isArray(user.identities) ? user.identities : [];
  const google =
    identities.find((identity) => identity?.provider === 'google') ??
    identities.find((identity) => Boolean(identity?.identity_data));
  const identityData = google?.identity_data ?? {};
  const metadata = user.user_metadata ?? {};

  const verified =
    booleanFlag(identityData.email_verified) ||
    booleanFlag(metadata.email_verified) ||
    nonEmptyString(user.email_confirmed_at) !== undefined;
  if (!verified) return null;

  const subject = nonEmptyString(identityData.sub) ?? nonEmptyString(user.id);
  if (!subject) return null;

  const name =
    nonEmptyString(metadata.full_name) ??
    nonEmptyString(metadata.name) ??
    nonEmptyString(metadata.user_name) ??
    normalizeEmail(email).split('@')[0]!;

  return { subject, email: normalizeEmail(email), name };
}

/**
 * Build the Supabase server client bound to the incoming request's cookies
 * (carrying the browser's PKCE code verifier). `setAll` is a no-op so no
 * Supabase token ever reaches the browser.
 */
export function createSupabaseHandshakeClient(
  req: NodeRequest,
  env: NodeJS.ProcessEnv = process.env,
) {
  const url = supabaseUrl(env);
  const key = supabasePublishableKey(env);
  if (!url || !key) return null;
  const requestCookies = parseCookies(req);
  return createServerClient(url, key, {
    cookies: {
      getAll() {
        return requestCookies;
      },
      setAll(_cookies) {
        // Discarded on purpose: see the file docstring.
      },
    },
  });
}
