/**
 * Bring-your-own-key onboarding calls. Kept pure so the static SPA can test
 * the compare-and-swap sequence without a browser or the session app.
 *
 * The core provider list mirrors `lib/config/api-key-onboarding.ts` in the app;
 * both must stay in sync (id/preset/defaultModel are sent to /api/model-config).
 * A deployment-specific entry may be added here only: the server accepts any
 * preset it knows, and `openai-compatible` carries its own endpoint.
 */

export interface OnboardingProvider {
  id: string;
  preset: string;
  name: string;
  signupUrl: string;
  defaultModel: string;
  /** A custom endpoint (`openai-compatible` presets require one). */
  baseUrl?: string;
  /** Every chat model the endpoint serves, offered as a picker. */
  models?: readonly string[];
}

export const ONBOARDING_PROVIDERS: readonly OnboardingProvider[] = [
  {
    id: 'onboarding-google',
    preset: 'google',
    name: 'Gemini',
    signupUrl: 'https://aistudio.google.com/apikey',
    defaultModel: 'gemini-3.5-flash-lite',
  },
  {
    id: 'onboarding-openrouter',
    preset: 'openrouter',
    name: 'OpenRouter',
    signupUrl: 'https://openrouter.ai/keys',
    defaultModel: 'deepseek/deepseek-v4-flash',
  },
  {
    id: 'onboarding-coarena',
    preset: 'coarena',
    name: 'Coarena',
    signupUrl: 'https://coarena.ai',
    defaultModel: 'deepseek-v4-1-flash-1017',
  },
  {
    id: 'onboarding-crowllm',
    preset: 'crowllm',
    name: 'CrowLLM',
    signupUrl: 'https://crowllm.com',
    defaultModel: 'gpt-5.6-sol:free',
  },
  {
    id: 'onboarding-riau',
    preset: 'openai-compatible',
    name: 'Riau AI Gateway',
    signupUrl: 'https://llm.riau.ai',
    baseUrl: 'https://llm.riau.ai/v1',
    defaultModel: 'openai/gpt-6.2-astra',
    // GET https://llm.riau.ai/v1/models — the gateway's whole chat catalogue,
    // so every one of them can be assigned to llm/agent here.
    models: [
      'anthropic/claude-haiku-4-5@20251001',
      'anthropic/claude-haiku-5-5',
      'anthropic/claude-opus-4-5@20251101',
      'anthropic/claude-opus-4-6@default',
      'anthropic/claude-opus-4-7@default',
      'anthropic/claude-opus-4-8@default',
      'anthropic/claude-opus-5@default',
      'anthropic/claude-opus-5-5@default',
      'anthropic/claude-sonnet-4-6@default',
      'anthropic/claude-sonnet-5@default',
      'anthropic/claude-sonnet-5-5@default',
      'google/gemini-3-flash-preview',
      'google/gemini-3.1-flash-lite-preview',
      'google/gemini-3.1-pro-preview',
      'google/gemini-3.5-flash-lite',
      'google/gemini-3.6-flash',
      'google/gemini-3.8-flash',
      'google/gemini-4-argon',
      'google/gemini-4-hydrogen',
      'google/gemini-4-neon',
      'google/gemma-4-26b-a4b',
      'google/gemma-4-31b',
      'moonshotai/kimi-k3.1-pro',
      'openai/gpt-5.4-2026-03-05',
      'openai/gpt-5.4-mini-2026-03-17',
      'openai/gpt-5.4-nano-2026-03-17',
      'openai/gpt-5.5-2026-04-23',
      'openai/gpt-5.6-luna',
      'openai/gpt-5.6-sol',
      'openai/gpt-5.6-terra',
      'openai/gpt-6-astra',
      'openai/gpt-6-luna',
      'openai/gpt-6-sol',
      'openai/gpt-6.1-sol',
      'openai/gpt-6.2-astra',
      'openai/gpt-6.2-sol',
      'openai/gpt-oss-120b',
      'xai/grok-4.5-0708',
      'xai/grok-4.6',
      'xai/grok-4.7',
    ],
  },
  {
    // Self-hosted OmniRoute on the Kaggle app node (`npm i omniroute`,
    // packaged into the model dataset). Both the manifest provider block and
    // this list carry the same stable `auto/*` ids; a provider-only model id
    // (whatever the dashboard connected) is added to both when it should be
    // selectable. `auto` is the balanced default: it routes across the
    // connected providers and fails over inside the gateway.
    id: 'onboarding-omniroute',
    preset: 'openai-compatible',
    name: 'OmniRoute',
    signupUrl: 'https://omniroute.riau.ai',
    baseUrl: 'https://omniroute.riau.ai/v1',
    defaultModel: 'auto',
    models: [
      'auto',
      'auto/chaos',
      'auto/cheap',
      'auto/coding',
      'auto/fast',
      'auto/lkgp',
      'auto/offline',
      'auto/smart',
      'auto/subscription',
      'auto/thrifty',
    ],
  },
];

export interface ModelSettingsView {
  revision: number | null;
}

export interface ApplyResult {
  ok: boolean;
  status: number;
  view: ModelSettingsView | null;
  message: string;
}

function failure(status: number, message: string): ApplyResult {
  return { ok: false, status, view: null, message };
}

export function safeNext(value: string | null | undefined): string {
  if (!value || !value.startsWith('/') || value.startsWith('//')) return '/';
  return value;
}

export async function fetchModelView(fetchImpl: typeof fetch = fetch): Promise<ModelSettingsView> {
  const response = await fetchImpl('/api/model-config', {
    credentials: 'include',
    cache: 'no-store',
  });
  if (!response.ok) throw new Error(`Pengaturan model gagal dimuat (${response.status}).`);
  const body = (await response.json()) as ModelSettingsView;
  return { revision: body.revision ?? null };
}

export async function applyChange(
  revision: number | null,
  change: unknown,
  fetchImpl: typeof fetch = fetch,
): Promise<ApplyResult> {
  const response = await fetchImpl('/api/model-config', {
    method: 'PUT',
    credentials: 'include',
    headers: { 'content-type': 'application/json' },
    cache: 'no-store',
    body: JSON.stringify({ revision, change }),
  });
  const data = (await response.json().catch(() => ({}))) as {
    revision?: number;
    error?: { code?: string; message?: string };
    errorCode?: string;
  };
  if (!response.ok) {
    return failure(
      response.status,
      data.error?.message ??
        data.error?.code ??
        data.errorCode ??
        `Perubahan ditolak (${response.status}).`,
    );
  }
  return {
    ok: true,
    status: response.status,
    view: { revision: data.revision ?? null },
    message: '',
  };
}

export async function verifySavedModel(
  providerId: string,
  model: string,
  fetchImpl: typeof fetch = fetch,
): Promise<{ ok: boolean; message: string }> {
  const response = await fetchImpl('/api/verify-model', {
    method: 'POST',
    credentials: 'include',
    headers: { 'content-type': 'application/json' },
    cache: 'no-store',
    body: JSON.stringify({ provider: providerId, model }),
  });
  if (!response.ok) {
    const data = (await response.json().catch(() => ({}))) as { error?: string; message?: string };
    return {
      ok: false,
      message: data.error ?? data.message ?? `Verifikasi gagal (${response.status}).`,
    };
  }
  return { ok: true, message: '' };
}

/** The full wizard sequence: CAS provider → verify → assign llm/agent slots. */
export async function onboardKey(
  provider: OnboardingProvider,
  apiKey: string,
  model: string,
  fetchImpl: typeof fetch = fetch,
): Promise<{ ok: boolean; message: string }> {
  const view = await fetchModelView(fetchImpl);
  const saved = await applyChange(
    view.revision,
    {
      kind: 'provider',
      id: provider.id,
      preset: provider.preset,
      apiKey,
      // A custom endpoint and its catalogue travel with the first save: a
      // `openai-compatible` provider without a base URL cannot be verified.
      ...(provider.baseUrl ? { baseUrl: provider.baseUrl } : {}),
      ...(provider.models ? { models: [...provider.models] } : {}),
    },
    fetchImpl,
  );
  if (!saved.ok) return { ok: false, message: saved.message };
  const verified = await verifySavedModel(provider.id, model, fetchImpl);
  if (!verified.ok) return { ok: false, message: verified.message };
  const ref = `${provider.id}:${model}`;
  // A slot assignment failure is not fatal: the verified key already opens
  // the gate; the deployment's own slots remain in place otherwise.
  await applyChange(
    saved.view?.revision ?? null,
    { kind: 'slots', set: { llm: ref, agent: ref } },
    fetchImpl,
  );
  return { ok: true, message: '' };
}
