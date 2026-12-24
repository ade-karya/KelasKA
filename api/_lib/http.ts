/**
 * Node HTTP helpers for the Vercel functions.
 *
 * The functions run outside Next.js (`@vercel/node` gives a plain
 * `IncomingMessage` / `ServerResponse`), so the small bits of the app's route
 * contract — JSON envelopes, cookies, same-origin JSON checks and redirects —
 * are reproduced here with Node builtins only.
 */
import type { IncomingMessage, ServerResponse } from 'node:http';

export type NodeRequest = IncomingMessage;
export type NodeResponse = ServerResponse;

export interface RequestCookie {
  readonly name: string;
  readonly value: string;
}

/** First value of a request header (Node may hand repeated headers as arrays). */
export function headerValue(req: NodeRequest, name: string): string | undefined {
  const raw = req.headers[name.toLowerCase()];
  if (Array.isArray(raw)) return raw[0];
  return typeof raw === 'string' ? raw : undefined;
}

function firstForwarded(value: string | undefined): string | undefined {
  const first = value?.split(',', 1)[0]?.trim();
  return first || undefined;
}

/** Parse the `Cookie` header into decoded name/value pairs. */
export function parseCookies(req: NodeRequest): RequestCookie[] {
  const raw = headerValue(req, 'cookie');
  if (!raw) return [];
  const cookies: RequestCookie[] = [];
  for (const item of raw.split(';')) {
    const separator = item.indexOf('=');
    if (separator < 0) continue;
    const name = item.slice(0, separator).trim();
    if (!name) continue;
    const rawValue = item.slice(separator + 1).trim();
    let value = rawValue;
    try {
      value = decodeURIComponent(rawValue);
    } catch {
      value = rawValue;
    }
    cookies.push({ name, value });
  }
  return cookies;
}

export function getCookie(req: NodeRequest, name: string): string | undefined {
  const entry = parseCookies(req).find((cookie) => cookie.name === name);
  return entry?.value || undefined;
}

/**
 * Mirror of `isSameOriginJsonRequest` (`lib/persistence/owner-claim-http.ts`):
 * the body must be declared JSON and the browser provenance headers, when
 * present, must name this host.
 */
export function isSameOriginJsonRequest(req: NodeRequest): boolean {
  const contentType = (headerValue(req, 'content-type') ?? '')
    .split(';', 1)[0]!
    .trim()
    .toLowerCase();
  if (contentType !== 'application/json') return false;
  const site = headerValue(req, 'sec-fetch-site');
  if (site !== undefined) return site.trim().toLowerCase() === 'same-origin';
  const origin = headerValue(req, 'origin');
  if (origin === undefined) return true;
  let originHost: string;
  try {
    originHost = new URL(origin).host.toLowerCase();
  } catch {
    return false;
  }
  const hosts = [headerValue(req, 'host'), headerValue(req, 'x-forwarded-host')]
    .filter((value): value is string => typeof value === 'string' && value !== '')
    .map((value) => value.split(',', 1)[0]!.trim().toLowerCase());
  return hosts.includes(originHost);
}

/**
 * The public origin this Vercel deployment serves. `KELASKA_AUTH_PUBLIC_URL`
 * wins (set it to the stable production domain); otherwise the forwarded
 * request host is used so preview and production deployments stay on their
 * own origin instead of the Kaggle tunnel's `AUTH_PUBLIC_URL`.
 */
export function requestOrigin(req: NodeRequest, env: NodeJS.ProcessEnv = process.env): string {
  const configured = env.KELASKA_AUTH_PUBLIC_URL?.trim();
  if (configured) return configured.replace(/\/+$/, '');
  const encrypted = (req.socket as { encrypted?: boolean } | undefined)?.encrypted === true;
  const proto = firstForwarded(headerValue(req, 'x-forwarded-proto')) ?? (encrypted ? 'https' : 'http');
  const host =
    firstForwarded(headerValue(req, 'x-forwarded-host')) ?? firstForwarded(headerValue(req, 'host'));
  if (host) return `${proto}://${host}`;
  const fallback = env.AUTH_PUBLIC_URL?.trim();
  return fallback ? fallback.replace(/\/+$/, '') : 'https://localhost';
}

/** Whether cookies set by this request should carry `Secure`. */
export function isSecureRequest(req: NodeRequest, env: NodeJS.ProcessEnv = process.env): boolean {
  const configured = env.KELASKA_AUTH_PUBLIC_URL?.trim();
  if (configured) return configured.startsWith('https://');
  const encrypted = (req.socket as { encrypted?: boolean } | undefined)?.encrypted === true;
  const proto = firstForwarded(headerValue(req, 'x-forwarded-proto')) ?? (encrypted ? 'https' : 'http');
  return proto.toLowerCase() === 'https';
}

/** The caller's IP for the session audit columns (`x-forwarded-for` first hop). */
export function clientIp(req: NodeRequest): string | null {
  return (
    firstForwarded(headerValue(req, 'x-forwarded-for')) ??
    headerValue(req, 'x-real-ip')?.trim() ??
    null
  );
}

/** Read the raw request body with a byte cap. */
export async function readRawBody(req: NodeRequest, maxBytes = 64 * 1024): Promise<string> {
  const chunks: Buffer[] = [];
  let total = 0;
  for await (const chunk of req) {
    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk as Uint8Array);
    total += buffer.length;
    if (total > maxBytes) throw new Error('Request body is too large');
    chunks.push(buffer);
  }
  return Buffer.concat(chunks).toString('utf8');
}

export function sendJson(
  res: NodeResponse,
  status: number,
  body: unknown,
  headers: Record<string, string | string[]> = {},
): void {
  res.statusCode = status;
  res.setHeader('content-type', 'application/json; charset=utf-8');
  res.setHeader('cache-control', 'no-store');
  for (const [name, value] of Object.entries(headers)) res.setHeader(name, value);
  res.end(JSON.stringify(body));
}

/** Same envelope as `apiSuccess` in `lib/server/api-response.ts`. */
export function sendApiSuccess(
  res: NodeResponse,
  data: Record<string, unknown>,
  status = 200,
): void {
  sendJson(res, status, { success: true, ...data });
}

/** Same envelope as `apiError` in `lib/server/api-response.ts`. */
export function sendApiError(
  res: NodeResponse,
  status: number,
  code: string,
  error: string,
): void {
  sendJson(res, status, { success: false, errorCode: code, error });
}

export function sendRedirect(
  res: NodeResponse,
  status: number,
  location: string,
  cookies: readonly string[] = [],
): void {
  res.statusCode = status;
  res.setHeader('location', location);
  res.setHeader('cache-control', 'no-store');
  if (cookies.length > 0) res.setHeader('set-cookie', [...cookies]);
  res.end();
}

export function sendMethodNotAllowed(res: NodeResponse, allow: string): void {
  res.setHeader('allow', allow);
  sendApiError(res, 405, 'INVALID_REQUEST', 'Method not allowed');
}
