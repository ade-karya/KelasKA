/**
 * The Vercel functions' account layer: Postgres queries, signed session
 * cookies and the Google sign-in account rules.
 *
 * This deliberately does not import Next.js or the app's `@/` modules: a
 * Vercel function bundles the files it traces from `api/`, and its environment
 * is populated at runtime by `applyVercelEnv()`. The database schema matches
 * `lib/persistence/auth-accounts.ts` (tables `auth_users` / `auth_sessions`),
 * and the token and cookie formats match `lib/server/auth/session-token.ts` and
 * `lib/server/auth/session.ts` so a session minted here is accepted by the
 * Kaggle app behind the `/api/*` proxy.
 */
import { createHash, createHmac, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import { Pool, type PoolClient } from 'pg';

import {
  AUTH_COOKIE,
  OAUTH_NEXT_COOKIE,
  applyVercelEnv,
  authEnabled,
  authSecret,
  authSessionMaxAgeSeconds,
  isAuthRole,
  isBootstrapAdminEmail,
  isWakeAdminEmail,
  type AuthRole,
} from './env.js';
import { clientIp, getCookie, type NodeRequest } from './http.js';

const SESSION_ID_BYTES = 32;
const TOKEN_PREFIX = 'v1';
const CLOCK_SKEW_SECONDS = 60;

export interface AuthUser {
  readonly id: string;
  readonly email: string;
  readonly name: string;
  readonly role: AuthRole;
  readonly active: boolean;
  readonly createdAt: string;
  readonly updatedAt: string;
  readonly lastLoginAt: string | null;
  readonly apiKeyExempt: boolean;
}

export interface SessionTokenPayload {
  readonly sid: string;
  readonly sub: string;
  readonly exp: number;
}

export interface GoogleIdentity {
  readonly subject: string;
  readonly email: string;
  readonly name: string;
}

/* -------------------------------------------------------------------------- */
/* Postgres pool and schema                                                    */
/* -------------------------------------------------------------------------- */

interface PoolState {
  readonly connectionString: string;
  readonly pool: Pool;
}

const POOL_STATE_KEY = Symbol.for('kelaska.vercel.auth.pool');
const globalState = globalThis as typeof globalThis & {
  [key: symbol]: PoolState | undefined;
};

function getPool(env: NodeJS.ProcessEnv = process.env): Pool {
  const connectionString = env.DATABASE_URL?.trim();
  if (!connectionString) {
    throw new Error('DATABASE_URL is not configured');
  }
  if (globalState[POOL_STATE_KEY]?.connectionString === connectionString) {
    return globalState[POOL_STATE_KEY]!.pool;
  }
  const pool = new Pool({
    connectionString,
    max: 3,
    connectionTimeoutMillis: 10_000,
  });
  pool.on('error', (error) => {
    console.error('[vercel-auth] idle pg client failed', error);
  });
  globalState[POOL_STATE_KEY] = { connectionString, pool };
  return pool;
}

/**
 * Idempotent copy of the final accounts schema (`AUTH_MIGRATIONS` v1-v3).
 *
 * It keeps `password_hash` nullable rather than omitting the column: if this
 * runs before the Kaggle app's migration ledger has recorded the migrations,
 * the app applies v1-v3 next and v2's `ALTER COLUMN password_hash DROP NOT
 * NULL` must find the column present.
 */
const AUTH_SCHEMA_DDL = `
CREATE TABLE IF NOT EXISTS auth_users (
  id TEXT PRIMARY KEY,
  email TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('student', 'teacher', 'admin')),
  password_hash TEXT,
  active BOOLEAN NOT NULL DEFAULT true,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  last_login_at TIMESTAMPTZ,
  google_sub TEXT,
  api_key_exempt BOOLEAN NOT NULL DEFAULT false
);

CREATE INDEX IF NOT EXISTS auth_users_role_idx ON auth_users (role);
ALTER TABLE auth_users ADD COLUMN IF NOT EXISTS google_sub TEXT;
ALTER TABLE auth_users ADD COLUMN IF NOT EXISTS api_key_exempt BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE auth_users ALTER COLUMN password_hash DROP NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS auth_users_google_sub_idx
  ON auth_users (google_sub)
  WHERE google_sub IS NOT NULL;

CREATE TABLE IF NOT EXISTS auth_sessions (
  id_hash TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES auth_users(id) ON DELETE CASCADE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  expires_at TIMESTAMPTZ NOT NULL,
  user_agent TEXT,
  ip TEXT
);

CREATE INDEX IF NOT EXISTS auth_sessions_user_idx ON auth_sessions (user_id);
CREATE INDEX IF NOT EXISTS auth_sessions_expiry_idx ON auth_sessions (expires_at);
`;

const schemaPromises = new WeakMap<Pool, Promise<void>>();

async function applyAuthSchema(pool: Pool): Promise<void> {
  const client: PoolClient = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query(`SELECT pg_advisory_xact_lock(hashtext('kelaska_vercel_auth_schema'))`);
    await client.query(AUTH_SCHEMA_DDL);
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {});
    throw error;
  } finally {
    client.release();
  }
}

/** Guarantee the account tables exist once per pool (concurrent calls share it). */
export function ensureAuthSchema(pool: Pool): Promise<void> {
  let pending = schemaPromises.get(pool);
  if (!pending) {
    pending = applyAuthSchema(pool).catch((error) => {
      schemaPromises.delete(pool);
      throw error;
    });
    schemaPromises.set(pool, pending);
  }
  return pending;
}

/* -------------------------------------------------------------------------- */
/* Rows                                                                        */
/* -------------------------------------------------------------------------- */

interface AuthUserRow extends Record<string, unknown> {
  id: string;
  email: string;
  name: string;
  role: string;
  active: boolean;
  created_at: Date | string;
  updated_at: Date | string;
  last_login_at: Date | string | null;
  api_key_exempt?: boolean;
}

interface AuthUserWithGoogleRow extends AuthUserRow {
  google_sub: string | null;
}

const USER_COLUMNS =
  'id, email, name, role, active, created_at, updated_at, last_login_at, api_key_exempt';

function iso(value: Date | string | null): string | null {
  if (value === null) return null;
  return value instanceof Date ? value.toISOString() : new Date(value).toISOString();
}

function mapUser(row: AuthUserRow): AuthUser {
  return {
    id: row.id,
    email: row.email,
    name: row.name,
    role: row.role as AuthRole,
    active: row.active,
    createdAt: iso(row.created_at) ?? new Date(0).toISOString(),
    updatedAt: iso(row.updated_at) ?? new Date(0).toISOString(),
    lastLoginAt: iso(row.last_login_at),
    apiKeyExempt: row.api_key_exempt ?? false,
  };
}

export class AuthEmailTakenError extends Error {
  constructor(readonly email: string) {
    super(`an account with the e-mail ${email} already exists`);
    this.name = 'AuthEmailTakenError';
  }
}

function isUniqueViolation(error: unknown): boolean {
  return (
    typeof error === 'object' && error !== null && (error as { code?: unknown }).code === '23505'
  );
}

function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}

/* -------------------------------------------------------------------------- */
/* Account queries                                                             */
/* -------------------------------------------------------------------------- */

interface AuthUserWithGoogle extends AuthUser {
  readonly googleSub: string | null;
}

export async function findAuthUserByGoogleSub(
  pool: Pool,
  googleSub: string,
): Promise<AuthUser | null> {
  const result = await pool.query<AuthUserRow>(
    `SELECT ${USER_COLUMNS}` + ` FROM auth_users WHERE google_sub = $1`,
    [googleSub],
  );
  const row = result.rows[0];
  return row ? mapUser(row) : null;
}

export async function findAuthUserByEmail(
  pool: Pool,
  email: string,
): Promise<AuthUserWithGoogle | null> {
  const result = await pool.query<AuthUserWithGoogleRow>(
    `SELECT ${USER_COLUMNS}, google_sub FROM auth_users WHERE email = $1`,
    [normalizeEmail(email)],
  );
  const row = result.rows[0];
  if (!row) return null;
  return { ...mapUser(row), googleSub: row.google_sub };
}

export async function findAuthUserById(pool: Pool, id: string): Promise<AuthUser | null> {
  const result = await pool.query<AuthUserRow>(`SELECT ${USER_COLUMNS} FROM auth_users WHERE id = $1`, [
    id,
  ]);
  const row = result.rows[0];
  return row ? mapUser(row) : null;
}

export interface CreateAuthUserInput {
  readonly email: string;
  readonly name: string;
  readonly role: AuthRole;
  readonly active?: boolean;
  readonly googleSub?: string;
}

export async function createAuthUser(pool: Pool, input: CreateAuthUserInput): Promise<AuthUser> {
  const id = randomUUID();
  try {
    const result = await pool.query<AuthUserRow>(
      `INSERT INTO auth_users (id, email, name, role, active, google_sub)
       VALUES ($1, $2, $3, $4, $5, $6)
       RETURNING ${USER_COLUMNS}`,
      [
        id,
        normalizeEmail(input.email),
        input.name.trim(),
        input.role,
        input.active ?? false,
        input.googleSub ?? null,
      ],
    );
    return mapUser(result.rows[0]!);
  } catch (error) {
    if (isUniqueViolation(error)) {
      throw new AuthEmailTakenError(normalizeEmail(input.email));
    }
    throw error;
  }
}

export async function bindAuthUserGoogleSub(
  pool: Pool,
  id: string,
  googleSub: string,
): Promise<void> {
  await pool.query(`UPDATE auth_users SET google_sub = $2, updated_at = now() WHERE id = $1`, [
    id,
    googleSub,
  ]);
}

export interface UpdateAuthUserInput {
  readonly name?: string;
  readonly role?: AuthRole;
  readonly active?: boolean;
  readonly apiKeyExempt?: boolean;
}

export async function updateAuthUser(
  pool: Pool,
  id: string,
  patch: UpdateAuthUserInput,
): Promise<AuthUser | null> {
  const assignments: string[] = [];
  const values: unknown[] = [];
  const add = (column: string, value: unknown) => {
    values.push(value);
    assignments.push(`${column} = $${values.length}`);
  };
  if (patch.name !== undefined) add('name', patch.name.trim());
  if (patch.role !== undefined) add('role', patch.role);
  if (patch.active !== undefined) add('active', patch.active);
  if (patch.apiKeyExempt !== undefined) add('api_key_exempt', patch.apiKeyExempt);
  if (assignments.length === 0) return findAuthUserById(pool, id);
  assignments.push('updated_at = now()');
  values.push(id);
  const result = await pool.query<AuthUserRow>(
    `UPDATE auth_users SET ${assignments.join(', ')} WHERE id = $${values.length} RETURNING ${USER_COLUMNS}`,
    values,
  );
  const row = result.rows[0];
  return row ? mapUser(row) : null;
}

export async function listAuthUsers(pool: Pool): Promise<AuthUser[]> {
  const result = await pool.query<AuthUserRow>(
    `SELECT ${USER_COLUMNS} FROM auth_users ORDER BY created_at ASC`,
  );
  return result.rows.map(mapUser);
}

/* -------------------------------------------------------------------------- */
/* Sessions                                                                    */
/* -------------------------------------------------------------------------- */

export function hashSessionId(sid: string): string {
  return createHash('sha256').update(sid).digest('hex');
}

function base64UrlEncode(value: Buffer | string): string {
  return Buffer.from(value).toString('base64url');
}

/** Sign `{ sid, sub, exp }` in the app's `v1.<payload>.<hmac>` format. */
export function signSessionToken(payload: SessionTokenPayload, secret: string): string {
  const encodedPayload = base64UrlEncode(Buffer.from(JSON.stringify(payload), 'utf8'));
  const signature = createHmac('sha256', secret)
    .update(`${TOKEN_PREFIX}.${encodedPayload}`)
    .digest();
  return `${TOKEN_PREFIX}.${encodedPayload}.${base64UrlEncode(signature)}`;
}

/** Verify a token minted by this service or the Next.js app. */
export function verifySessionToken(
  token: string,
  secret: string,
  nowSeconds: number = Math.floor(Date.now() / 1000),
): SessionTokenPayload | null {
  const parts = token.split('.');
  if (parts.length !== 3 || parts[0] !== TOKEN_PREFIX) return null;
  const [, encodedPayload, encodedSignature] = parts;
  if (
    !encodedPayload ||
    !encodedSignature ||
    !/^[A-Za-z0-9_-]+$/.test(encodedPayload) ||
    !/^[A-Za-z0-9_-]+$/.test(encodedSignature)
  ) {
    return null;
  }
  const expected = createHmac('sha256', secret)
    .update(`${TOKEN_PREFIX}.${encodedPayload}`)
    .digest();
  const provided = Buffer.from(encodedSignature, 'base64url');
  if (provided.length !== expected.length || !timingSafeEqual(provided, expected)) return null;

  let parsed: unknown;
  try {
    parsed = JSON.parse(Buffer.from(encodedPayload, 'base64url').toString('utf8'));
  } catch {
    return null;
  }
  if (typeof parsed !== 'object' || parsed === null) return null;
  const { sid, sub, exp } = parsed as Partial<SessionTokenPayload>;
  if (typeof sid !== 'string' || sid.length < 16 || sid.length > 128) return null;
  if (typeof sub !== 'string' || sub.length === 0) return null;
  if (typeof exp !== 'number' || !Number.isFinite(exp)) return null;
  if (exp + CLOCK_SKEW_SECONDS < nowSeconds) return null;
  return { sid, sub, exp };
}

export async function findAuthSessionUser(pool: Pool, idHash: string): Promise<AuthUser | null> {
  const result = await pool.query<AuthUserRow>(
    `SELECT u.id, u.email, u.name, u.role, u.active, u.created_at, u.updated_at, u.last_login_at, u.api_key_exempt
       FROM auth_sessions s
       JOIN auth_users u ON u.id = s.user_id
      WHERE s.id_hash = $1
        AND s.expires_at > now()
        AND u.active`,
    [idHash],
  );
  const row = result.rows[0];
  return row ? mapUser(row) : null;
}

export async function createAuthSessionRow(
  pool: Pool,
  input: {
    readonly idHash: string;
    readonly userId: string;
    readonly expiresAt: Date;
    readonly userAgent?: string | null;
    readonly ip?: string | null;
  },
): Promise<void> {
  await pool.query(
    `INSERT INTO auth_sessions (id_hash, user_id, expires_at, user_agent, ip)
     VALUES ($1, $2, $3, $4, $5)`,
    [
      input.idHash,
      input.userId,
      input.expiresAt.toISOString(),
      input.userAgent ?? null,
      input.ip ?? null,
    ],
  );
}

export async function deleteAuthSessionRow(pool: Pool, idHash: string): Promise<void> {
  await pool.query(`DELETE FROM auth_sessions WHERE id_hash = $1`, [idHash]);
}

export async function markAuthUserSignedIn(pool: Pool, userId: string): Promise<void> {
  await pool.query(`UPDATE auth_users SET last_login_at = now() WHERE id = $1`, [userId]);
}

/** Resolve the request's cookie to an active account, or `null`. */
export async function sessionUserFromRequest(
  req: NodeRequest,
  env: NodeJS.ProcessEnv = process.env,
): Promise<AuthUser | null> {
  if (!authEnabled(env)) return null;
  const token = getCookie(req, AUTH_COOKIE);
  if (!token) return null;
  return sessionUserFromToken(token, env);
}

export async function sessionUserFromToken(
  token: string,
  env: NodeJS.ProcessEnv = process.env,
): Promise<AuthUser | null> {
  const secret = authSecret(env);
  if (!secret) return null;
  const payload = verifySessionToken(token, secret);
  if (!payload) return null;
  const pool = getPool(env);
  await ensureAuthSchema(pool);
  const user = await findAuthSessionUser(pool, hashSessionId(payload.sid));
  if (!user || user.id !== payload.sub) return null;
  return user;
}

export interface CreatedSession {
  readonly token: string;
  readonly maxAge: number;
  readonly sessionIdHash: string;
}

/** Mint a fresh session row and its signed cookie value. */
export async function createSessionForUser(
  pool: Pool,
  env: NodeJS.ProcessEnv,
  user: AuthUser,
  meta: { userAgent?: string | null; ip?: string | null } = {},
): Promise<CreatedSession> {
  const secret = authSecret(env);
  if (!secret) {
    throw new Error('AUTH_ENABLED needs a session secret: set AUTH_SECRET or OPENMAIC_SECRET_KEY.');
  }
  const maxAge = authSessionMaxAgeSeconds(env);
  const sid = randomBytes(SESSION_ID_BYTES).toString('base64url');
  const expiresAt = new Date(Date.now() + maxAge * 1000);
  const token = signSessionToken(
    { sid, sub: user.id, exp: Math.floor(expiresAt.getTime() / 1000) },
    secret,
  );
  const sessionIdHash = hashSessionId(sid);
  await ensureAuthSchema(pool);
  await createAuthSessionRow(pool, {
    idHash: sessionIdHash,
    userId: user.id,
    expiresAt,
    userAgent: meta.userAgent ?? null,
    ip: meta.ip ?? null,
  });
  return { token, maxAge, sessionIdHash };
}

/** Drop the session a request names, if any, without failing the sign-out. */
export async function destroySessionFromRequest(
  req: NodeRequest,
  env: NodeJS.ProcessEnv = process.env,
): Promise<void> {
  const token = getCookie(req, AUTH_COOKIE);
  const secret = authSecret(env);
  if (!token || !secret) return;
  const payload = verifySessionToken(token, secret);
  if (!payload) return;
  try {
    const pool = getPool(env);
    await ensureAuthSchema(pool);
    await deleteAuthSessionRow(pool, hashSessionId(payload.sid));
  } catch (error) {
    console.error('[vercel-auth] the session row could not be deleted', error);
  }
}

export function sessionCookieHeader(
  token: string,
  maxAgeSeconds: number,
  secure: boolean,
): string {
  const secureFlag = secure ? '; Secure' : '';
  return (
    `${AUTH_COOKIE}=${token}; Path=/; HttpOnly; SameSite=Lax; ` +
    `Max-Age=${maxAgeSeconds}${secureFlag}`
  );
}

export function clearSessionCookieHeader(secure: boolean): string {
  const secureFlag = secure ? '; Secure' : '';
  return `${AUTH_COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0${secureFlag}`;
}

export function clearOAuthNextCookieHeader(secure: boolean): string {
  const secureFlag = secure ? '; Secure' : '';
  return `${OAUTH_NEXT_COOKIE}=; Path=/; SameSite=Lax; Max-Age=0${secureFlag}`;
}

/* -------------------------------------------------------------------------- */
/* Google sign-in account resolution                                           */
/* -------------------------------------------------------------------------- */

/**
 * Same rules as `resolveGoogleAccount` in `lib/server/auth/google-signin.ts`:
 * bound subject wins, a bound-to-another-subject e-mail is refused, unbound
 * e-mails are bound, configured admin addresses are promoted, and unknown
 * addresses become pending (or active admin for the admin addresses, which
 * includes the wake-button account).
 */
export async function resolveGoogleAccount(
  pool: Pool,
  identity: GoogleIdentity,
  env: NodeJS.ProcessEnv = process.env,
): Promise<AuthUser | null> {
  await ensureAuthSchema(pool);
  let user: AuthUser | null = await findAuthUserByGoogleSub(pool, identity.subject);

  if (!user) {
    const byEmail = await findAuthUserByEmail(pool, identity.email);
    if (byEmail) {
      if (byEmail.googleSub && byEmail.googleSub !== identity.subject) return null;
      if (!byEmail.googleSub) {
        await bindAuthUserGoogleSub(pool, byEmail.id, identity.subject);
      }
      user = byEmail;
    }
  }

  const isAdminAddress = isBootstrapAdminEmail(identity.email, env);
  if (!user) {
    const created = await createAuthUser(pool, {
      email: identity.email,
      name: identity.name,
      role: isAdminAddress ? 'admin' : 'student',
      active: isAdminAddress,
      googleSub: identity.subject,
    });
    return created.active ? created : null;
  }

  if (isAdminAddress && (user.role !== 'admin' || !user.active)) {
    user = (await updateAuthUser(pool, user.id, { role: 'admin', active: true })) ?? user;
  }

  return user.active ? user : null;
}

/* -------------------------------------------------------------------------- */
/* Wake authorization                                                          */
/* -------------------------------------------------------------------------- */

/**
 * Only `ade781@dinas.belajar.id`, signed in with an active admin session, may start
 * the Kaggle compute node. Everyone else (including other admins) is refused.
 */
export function canWakeCompute(user: AuthUser | null | undefined): boolean {
  return Boolean(
    user &&
      user.active &&
      isAuthRole(user.role) &&
      user.role === 'admin' &&
      isWakeAdminEmail(user.email),
  );
}

/** Session metadata for `createSessionForUser`, read from the raw request. */
export function sessionMetaFromRequest(req: NodeRequest): {
  userAgent: string | null;
  ip: string | null;
} {
  const rawUa = req.headers['user-agent'];
  const userAgent = (Array.isArray(rawUa) ? rawUa[0] : rawUa)?.slice(0, 500) ?? null;
  return { userAgent: userAgent || null, ip: clientIp(req) };
}

/** Run the account's first/next Google sign-in: map, resolve, mint a session. */
export async function completeGoogleSignIn(
  identity: GoogleIdentity,
  meta: { userAgent?: string | null; ip?: string | null },
  env: NodeJS.ProcessEnv = process.env,
): Promise<{ user: AuthUser; token: string; maxAge: number } | null> {
  const pool = getPool(env);
  await ensureAuthSchema(pool);
  const user = await resolveGoogleAccount(pool, identity, env);
  if (!user) return null;
  const session = await createSessionForUser(pool, env, user, meta);
  await markAuthUserSignedIn(pool, user.id).catch((error) => {
    console.warn('[vercel-auth] the last-login stamp could not be written', error);
  });
  return { user, token: session.token, maxAge: session.maxAge };
}

/** Change the signed-in account's display name; null when the row vanished. */
export async function renameAuthAccount(
  userId: string,
  name: string,
  env: NodeJS.ProcessEnv = process.env,
): Promise<AuthUser | null> {
  const pool = getPool(env);
  await ensureAuthSchema(pool);
  return updateAuthUser(pool, userId, { name });
}

/** Resolve the environment a function should use (decodes the Vercel chunks). */
export function functionEnv(): NodeJS.ProcessEnv {
  return applyVercelEnv(process.env);
}
