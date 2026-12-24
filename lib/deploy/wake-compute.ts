/**
 * Ask Vercel to start the on-demand compute service.
 *
 * The account layer (login, session, admin page) is served by the Vercel
 * functions, so nothing calls this automatically: the `ade781@dinas.belajar.id`
 * admin starts the Kaggle CPU app or requests a Colab API GPU runtime manually from
 * `/admin`. The Vercel function checks `kelaska_session` (active admin
 * `ade781@dinas.belajar.id`) before dispatching either operation.
 */

/** The only account allowed to start on-demand compute. */
export const WAKE_ADMIN_EMAIL = 'ade781@dinas.belajar.id';

/** Whether an account e-mail may see the manual wake button (server re-checks). */
export function isWakeAdminEmail(email: string | null | undefined): boolean {
  return typeof email === 'string' && email.trim().toLowerCase() === WAKE_ADMIN_EMAIL;
}

export interface WakeComputeResult {
  /** The wake function answered 2xx. */
  readonly ok: boolean;
  /** HTTP status of `/api/wake` (0 when the request itself failed). */
  readonly httpStatus: number;
  /** The wake request started or queued compute. */
  readonly started: boolean;
  /** `started` / `creating` / `running` / `queued` / `cooldown` / `skipped`. */
  readonly state: string | null;
  readonly mode: string | null;
  readonly ref: string | null;
  readonly url: string | null;
  readonly message: string | null;
  readonly errorCode: string | null;
}

export interface StartKaggleComputeOptions {
  readonly timeoutMs?: number;
}

async function requestCompute(
  requestBody: Record<string, unknown>,
  timeoutMs: number,
): Promise<WakeComputeResult> {
  try {
    const response = await fetch('/api/wake', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(requestBody),
      signal: AbortSignal.timeout(timeoutMs),
    });
    let responseBody: Record<string, unknown> = {};
    try {
      responseBody = (await response.json()) as Record<string, unknown>;
    } catch {
      responseBody = {};
    }
    return {
      ok: response.ok,
      httpStatus: response.status,
      started: response.ok && responseBody.started === true,
      state: typeof responseBody.status === 'string' ? responseBody.status : null,
      mode: typeof responseBody.mode === 'string' ? responseBody.mode : null,
      ref: typeof responseBody.ref === 'string' ? responseBody.ref : null,
      url: typeof responseBody.url === 'string' ? responseBody.url : null,
      message: typeof responseBody.message === 'string' ? responseBody.message : null,
      errorCode: typeof responseBody.errorCode === 'string' ? responseBody.errorCode : null,
    };
  } catch (error) {
    return {
      ok: false,
      httpStatus: 0,
      started: false,
      state: null,
      mode: null,
      ref: null,
      url: null,
      message: error instanceof Error ? error.message : null,
      errorCode: null,
    };
  }
}

/** Manually start the Kaggle CPU app, using the browser's session cookie. */
export function startKaggleCompute(
  options: StartKaggleComputeOptions = {},
): Promise<WakeComputeResult> {
  return requestCompute({}, options.timeoutMs ?? 15_000);
}

/** Manually ask Cloudflare to create or reuse a Colab API GPU runtime. */
export function startColabGpuRuntime(timeoutMs = 15_000): Promise<WakeComputeResult> {
  return requestCompute({ gpu: true }, timeoutMs);
}

/** Whether a manual wake request was accepted (kept for simple callers/tests). */
export async function wakeComputeBackend(timeoutMs = 10_000): Promise<boolean> {
  const result = await startKaggleCompute({ timeoutMs });
  return result.ok;
}
