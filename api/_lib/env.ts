/**
 * Environment and account configuration shared by the Vercel functions.
 *
 * The static Vercel project only carries the public build variables and the
 * Kaggle wake credentials as ordinary environment variables. Everything the
 * app needs at runtime (`DATABASE_URL`, `AUTH_ENABLED`, the session secret,
 * Supabase keys, …) lives in `KELASKA_ENV_B64` / `KELASKA_ENV_B64_1.._8`,
 * the same private payload the wake function injects into the Kaggle kernel.
 * `applyVercelEnv()` decodes it once into `process.env` so the Vercel auth
 * routes read the exact configuration the Kaggle app uses.
 *
 * No framework and no database imports here: client-safe helpers in the app
 * import the same rules, and the unit tests pin the parity.
 */

/** The only account allowed to start the on-demand Kaggle session. */
export const WAKE_ADMIN_EMAIL = 'ade781@dinas.belajar.id';

/** The signed session cookie, shared with the Next.js app on the Kaggle node. */
export const AUTH_COOKIE = 'kelaska_session';

/** Short-lived post-sign-in deep link cookie set by the login form. */
export const OAUTH_NEXT_COOKIE = 'kelaska_oauth_next';

export const AUTH_ROLES = ['student', 'teacher', 'admin'] as const;
export type AuthRole = (typeof AUTH_ROLES)[number];

export const AUTH_EMAIL_MAX_LENGTH = 254;
export const AUTH_NAME_MAX_LENGTH = 80;

const SESSION_DAYS_DEFAULT = 30;
const SESSION_DAYS_MIN = 1;
const SESSION_DAYS_MAX = 365;

function readBoolean(value: string | undefined): boolean {
  return value === 'true' || value === '1';
}

/**
 * Parse a `.env.local` payload. Mirrors `parseEnvText` in `./wake` and the
 * kernel's own env reader: one `KEY=VALUE` per line, optional `export `,
 * optional matching quotes.
 */
export function parseEnvText(text: string): Record<string, string> {
  const values: Record<string, string> = {};
  for (let line of text.split(/\r?\n/)) {
    line = line.trim();
    if (!line || line.startsWith('#')) continue;
    if (line.startsWith('export ')) line = line.slice(7).trim();
    const separator = line.indexOf('=');
    if (separator < 0) continue;
    const key = line.slice(0, separator).trim();
    let value = line.slice(separator + 1).trim();
    if (value.length >= 2 && ['"', "'"].includes(value[0]!) && value.at(-1) === value[0]) {
      value = value.slice(1, -1);
    }
    if (key) values[key] = value;
  }
  return values;
}

/**
 * The base64 env payload: numbered chunks win over the legacy single value
 * (having both would double the payload and break the kernel decoder).
 */
export function encodedEnvText(env: NodeJS.ProcessEnv = process.env): string {
  const chunks = Array.from(
    { length: 8 },
    (_, index) => env[`KELASKA_ENV_B64_${index + 1}`]?.trim() ?? '',
  ).join('');
  return chunks || env.KELASKA_ENV_B64?.trim() || '';
}

/** Decode `KELASKA_ENV_B64(_1.._8)` into its key/value pairs. */
export function decodeVercelEnv(env: NodeJS.ProcessEnv = process.env): Record<string, string> {
  const encoded = encodedEnvText(env);
  if (!encoded) return {};
  return parseEnvText(Buffer.from(encoded, 'base64').toString('utf8'));
}

/**
 * Copy the decoded payload into `process.env` without replacing variables
 * the Vercel project sets explicitly, then point `AUTH_PUBLIC_URL` at the
 * Vercel origin (`KELASKA_AUTH_PUBLIC_URL`) so sign-in redirects stay on the
 * static UI instead of the Kaggle tunnel hostname.
 */
export function applyVercelEnv(env: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv {
  const decoded = decodeVercelEnv(env);
  for (const [key, value] of Object.entries(decoded)) {
    if (env[key] === undefined || env[key] === '') env[key] = value;
  }
  const publicUrl = env.KELASKA_AUTH_PUBLIC_URL?.trim();
  if (publicUrl) env.AUTH_PUBLIC_URL = publicUrl;
  return env;
}

export function authEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  return readBoolean(env.AUTH_ENABLED);
}

/** Same precedence as `lib/server/auth/config.ts#authSecret`. */
export function authSecret(env: NodeJS.ProcessEnv = process.env): string | undefined {
  const explicit = env.AUTH_SECRET?.trim();
  if (explicit) return explicit;
  const instance = env.OPENMAIC_SECRET_KEY?.trim();
  if (instance) return instance;
  const accessCode = env.ACCESS_CODE?.trim();
  return accessCode || undefined;
}

export function authSessionMaxAgeSeconds(env: NodeJS.ProcessEnv = process.env): number {
  const raw = env.AUTH_SESSION_DAYS?.trim();
  const parsed = raw ? Number.parseInt(raw, 10) : Number.NaN;
  const days = Number.isFinite(parsed) ? parsed : SESSION_DAYS_DEFAULT;
  const bounded = Math.min(SESSION_DAYS_MAX, Math.max(SESSION_DAYS_MIN, days));
  return bounded * 24 * 60 * 60;
}

export function supabaseUrl(env: NodeJS.ProcessEnv = process.env): string | undefined {
  const raw = (env.NEXT_PUBLIC_SUPABASE_URL ?? env.SUPABASE_URL)?.trim();
  return raw ? raw.replace(/\/+$/, '') : undefined;
}

export function supabasePublishableKey(env: NodeJS.ProcessEnv = process.env): string | undefined {
  const raw =
    env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY ??
    env.NEXT_PUBLIC_SUPABASE_ANON_KEY ??
    env.SUPABASE_PUBLISHABLE_KEY ??
    env.SUPABASE_ANON_KEY;
  const trimmed = raw?.trim();
  return trimmed || undefined;
}

export function supabaseAuthConfigured(env: NodeJS.ProcessEnv = process.env): boolean {
  return supabaseUrl(env) !== undefined && supabasePublishableKey(env) !== undefined;
}

export function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}

/** The addresses listed in `AUTH_ADMIN_EMAILS` / `AUTH_ADMIN_EMAIL`. */
export function authAdminEmails(env: NodeJS.ProcessEnv = process.env): string[] {
  const raw = env.AUTH_ADMIN_EMAILS?.trim() || env.AUTH_ADMIN_EMAIL?.trim() || '';
  const seen = new Set<string>();
  for (const entry of raw.split(',')) {
    const email = normalizeEmail(entry);
    if (email) seen.add(email);
  }
  return [...seen];
}

export function isWakeAdminEmail(email: string): boolean {
  return normalizeEmail(email) === WAKE_ADMIN_EMAIL;
}

/**
 * Addresses that become active admins on first Google sign-in: the configured
 * admin list plus the wake-button account, so the operator can sign in and
 * start a stopped Kaggle node even when no admin exists yet.
 */
export function isBootstrapAdminEmail(
  email: string,
  env: NodeJS.ProcessEnv = process.env,
): boolean {
  const normalized = normalizeEmail(email);
  if (!normalized) return false;
  return normalized === WAKE_ADMIN_EMAIL || authAdminEmails(env).includes(normalized);
}

/** Mirrors `isWorkbenchEntryEnabled()` in the app using the decoded env. */
export function workbenchEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  const publicFlag = env.NEXT_PUBLIC_WORKBENCH_ENABLED;
  const workbench =
    publicFlag !== undefined && publicFlag !== ''
      ? readBoolean(publicFlag)
      : readBoolean(env.NEXT_PUBLIC_PRO_WORKBENCH_ENABLED);
  const runtime =
    readBoolean(env.OPENMAIC_AGENT_RUNTIME_ENABLED) && Boolean(env.DATABASE_URL?.trim());
  return workbench && runtime;
}

/** Mirrors `roleHomePath(role, isWorkbenchEntryEnabled())` in the app. */
export function roleHomePath(
  role: AuthRole,
  env: NodeJS.ProcessEnv = process.env,
): string {
  if (role === 'admin') return '/admin';
  if (role === 'teacher') return workbenchEnabled(env) ? '/workspace' : '/';
  return '/';
}

/** Mirrors `safeNextPath` in `lib/server/auth/guards.ts`. */
export function safeNextPath(
  next: string | null | undefined,
  role: AuthRole,
  env: NodeJS.ProcessEnv = process.env,
): string {
  const home = roleHomePath(role, env);
  if (!next || !next.startsWith('/') || next.startsWith('//') || next.length > 2_000) {
    return home;
  }
  const path = next.split(/[?#]/, 1)[0] ?? '/';
  if (path === '/login') return home;
  if (
    role === 'student' &&
    (path === '/workspace' ||
      path.startsWith('/workspace/') ||
      path === '/admin' ||
      path.startsWith('/admin/'))
  ) {
    return home;
  }
  if (role !== 'admin' && (path === '/admin' || path.startsWith('/admin/'))) return home;
  return next;
}

export function isAuthRole(value: unknown): value is AuthRole {
  return typeof value === 'string' && (AUTH_ROLES as readonly string[]).includes(value);
}

/** Validation shared by the account route; mirrors `lib/server/auth/validation.ts`. */
export function validName(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const name = value.trim().replace(/\s+/g, ' ');
  if (name.length === 0 || name.length > AUTH_NAME_MAX_LENGTH) return undefined;
  return name;
}
