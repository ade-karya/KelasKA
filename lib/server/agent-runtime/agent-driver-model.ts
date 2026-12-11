import type { Api, Model } from '@earendil-works/pi-ai';
import { getModel, getModelInfo, getProvider, parseModelString } from '@/lib/ai/providers';
import type { ProviderId, ThinkingConfig } from '@/lib/types/provider';

import { languageModelFor, slotLanguageModel } from '@/lib/server/model-config/llm';
import { serverLanguageModelAdapter } from '@/lib/server/model-config/server-adapters';
import {
  lookupSlot,
  savedProviderTarget,
  SlotDisabledError,
  SlotUnassignedError,
} from '@/lib/server/model-config/runtime';
import type { ResolvedModel } from '@/lib/server/resolve-model';
import { ContextBudgetError } from '@/lib/agent/runtime/context-budget-error';
import {
  CODEX_PROVIDER,
  activatedDriverModelsDynamic,
  driverApiFor,
  isActivatedDriverModel,
  isHttpDriverApi,
  normalizeStoredDriverModel,
  parseDriverModelInput,
  parseHttpModelInput,
  readActiveModelOverride,
} from './opencode-models';
import { isSettingsChatModel } from './settings-chat-models';

/** The conversation's own persisted choice (agent_sessions.driver_model), if any. */
export type SessionDriverModelSelection =
  | {
      model?: unknown;
      api?: unknown;
      thinking?: unknown;
    }
  | null
  | undefined;

export const AGENT_DRIVER_STAGE = 'maic-agent-driver' as const;
export const UNKNOWN_MODEL_RESERVED_OUTPUT_TOKENS = 8_192;
// The agent slot owns the model choice. This adapter only enforces its transport
// contract: no thinking effort of its own and an OpenAI-compatible pi api/dialect. The actual HTTP transport is selected by
// lib/ai/providers.ts.
//
// CLI tier-3 transport: `opencode:*` / `opencode-go:*` models run as a local
// `opencode run` child process (lib/ai/opencode-cli.ts, pola
// nexu-io/open-design) — no HTTP, no API key. Function tools reach the model
// via the ```tool_calls envelope and the pi loop executes them, so a free Zen
// model behaves like a keyed LLM from the harness perspective (single-turn
// emit → harness executes → follow-up). Sampling batas (max tokens,
// temperature, stop) dipetakan ke instruksi prompt di opencode-cli.ts
// (paritas perilaku; hanya seed yang tetap unsupported). Usage diestimasi
// karakter/4 agar observability sama. The route declares this with
// `"api":"opencode-cli"` (aliases `"cli"`, `"opencode"`); internally the pi
// metadata still carries the `openai-completions` shim because pi's
// Model<Api> union has no CLI member — the StreamFn ignores that stub and
// routes through Kelas Kecerdasan Artifisial's resolved Vercel LanguageModel anyway
// (see lib/agent/runtime/stream-fn.ts).
const OPENAI_PI_APIS = new Set<Api>(['openai-completions', 'openai-responses']);
const DEFAULT_DRIVER_API: Api = 'openai-completions';

/** Route `api` values that select the local CLI transport instead of HTTP. */
export const OPENCODE_CLI_APIS = new Set(['opencode-cli', 'cli', 'opencode']);

/** Route `api` values that select the local Codex SDK transport instead of HTTP. */
export const CODEX_SDK_APIS = new Set(['codex-sdk', 'codex']);
/** Route `api` values that select the local Google Antigravity SDK transport. */
// `antigravity-sdk` is the documented wire name (kept for openmaic.yml / env compatibility).
export const ANTIGRAVITY_SDK_APIS = new Set(['antigravity-sdk', 'antigravity']);
// Both sets are the agent-slot view of LOCAL_AGENT_TRANSPORT_APIS in
// lib/config/model-slots.ts (which the YAML/settings validator reads).

/** Provider executed through the local Codex SDK (no key, no HTTP). */
export const CODEX_SDK_PROVIDER = 'codex';

/** Provider executed through the local Google Antigravity SDK (no HTTP). */
export const ANTIGRAVITY_SDK_PROVIDER = 'antigravity';

/**
 * How one driver turn actually reaches a model:
 * - `http` — the keyed Vercel AI SDK path (lib/ai/providers.ts);
 * - `opencode-cli` — `opencode run` child process (tier-3 free);
 * - `codex-sdk` — native `@openai/codex-sdk` turn (local Codex agent);
 * - `antigravity-sdk` — one turn through the local Antigravity CLI (`agy`).
 */
export type AgentDriverTransport = 'http' | 'opencode-cli' | 'codex-sdk' | 'antigravity-sdk';

/** Providers executed locally via CLI (no key, no HTTP). */
export function isOpencodeCliProvider(providerId: string): boolean {
  return providerId === 'opencode' || providerId === 'opencode-go';
}

/** True when the route explicitly selects the CLI transport. */
export function isOpencodeCliApi(api: string | undefined): boolean {
  return !!api && OPENCODE_CLI_APIS.has(api);
}

/** True when the route explicitly selects the Codex SDK transport. */
export function isCodexSdkApi(api: string | undefined): boolean {
  return !!api && CODEX_SDK_APIS.has(api);
}

/** True when the route explicitly selects the Antigravity SDK transport. */
export function isAntigravitySdkApi(api: string | undefined): boolean {
  return !!api && ANTIGRAVITY_SDK_APIS.has(api);
}

/** True when the provider can only run through the Codex SDK transport. */
export function isCodexSdkProvider(providerId: string): boolean {
  return providerId === CODEX_SDK_PROVIDER;
}

/** True when the provider can only run through the Antigravity SDK transport. */
export function isAntigravitySdkProvider(providerId: string): boolean {
  return providerId === ANTIGRAVITY_SDK_PROVIDER;
}

/**
 * The transport a resolved route asks for. The api value wins; a codex or
 * antigravity provider reference without one still means its SDK transport,
 * because those providers have no HTTP endpoint to fall back to.
 */
export function driverTransportFor(
  api: string | undefined,
  providerId: string,
): AgentDriverTransport {
  if (isCodexSdkApi(api) || isCodexSdkProvider(providerId)) return 'codex-sdk';
  if (isAntigravitySdkApi(api) || isAntigravitySdkProvider(providerId)) return 'antigravity-sdk';
  if (isOpencodeCliApi(api) || isOpencodeCliProvider(providerId)) return 'opencode-cli';
  return 'http';
}

export function buildPiDriverModel(
  connection: ResolvedModel,
  configuredApi?: string,
  routeContextWindow?: number,
): Model<Api> {
  const cliTransport = isOpencodeCliApi(configuredApi);
  if (cliTransport && !isOpencodeCliProvider(connection.providerId)) {
    throw new Error(
      `The agent slot uses CLI api ${JSON.stringify(configuredApi)} ` +
        `but model provider is "${connection.providerId}" (expected "opencode" or "opencode-go").`,
    );
  }
  const codexTransport = isCodexSdkApi(configuredApi);
  if (codexTransport && !isCodexSdkProvider(connection.providerId)) {
    throw new Error(
      `The agent slot uses Codex api ${JSON.stringify(configuredApi)} ` +
        `but model provider is "${connection.providerId}" (expected "codex").`,
    );
  }
  const antigravityTransport = isAntigravitySdkApi(configuredApi);
  if (antigravityTransport && !isAntigravitySdkProvider(connection.providerId)) {
    throw new Error(
      `The agent slot uses Antigravity api ${JSON.stringify(configuredApi)} ` +
        `but model provider is "${connection.providerId}" (expected "antigravity").`,
    );
  }
  // Effective pi api: every local transport collapses onto the OpenAI-completions
  // shim — pi metadata only, never an HTTP transport selector here.
  const effectiveApi =
    cliTransport || codexTransport || antigravityTransport ? 'openai-completions' : configuredApi;
  if (!effectiveApi || !OPENAI_PI_APIS.has(effectiveApi)) {
    throw new Error(
      `The agent slot has unsupported pi api/dialect ` +
        `${JSON.stringify(configuredApi)} for model id ${connection.modelId}.`,
    );
  }
  return {
    id: connection.modelId,
    name: connection.modelId,
    api: effectiveApi,
    provider: connection.providerId,
    baseUrl: connection.baseUrl ?? '',
    reasoning: true,
    input: ['text', 'image'],
    cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
    // Context-window value chain: route operator pin > catalog model window >
    // conservative 128k fallback. The fallback is only an internal estimate
    // used to decide when to compact; it is not sent to the model API. It must
    // stay below the gateway's real request limit so compaction remains
    // reachable before the gateway rejects an oversized prompt.
    contextWindow: routeContextWindow ?? connection.modelInfo?.contextWindow ?? 128_000,
    // Pi requires Model.maxTokens. For known models this is the real catalog
    // output window. For unknown models 8192 is only a deterministic internal
    // compaction reservation; resolveAgentDriverModel deliberately exposes an
    // independent undefined wireMaxOutputTokens when output capacity is unknown.
    // Teaching reserves this space when preparing input too, but sends an
    // output allowance only when the connector declares a real output window.
    maxTokens: connection.modelInfo?.outputWindow ?? UNKNOWN_MODEL_RESERVED_OUTPUT_TOKENS,
  } as Model<Api>;
}

/**
 * The workbench's own driver pick (`opencode:*`, `codex:*`, `antigravity:*`)
 * as a resolved model. This is a server-internal choice, not a request field:
 * the provider registry builds the local placeholder transport and the
 * catalogue supplies its metadata, so no key or endpoint is read from a
 * request (those providers sign in through their own CLI).
 */
function localDriverConnection(
  modelString: string,
  thinkingConfig?: ThinkingConfig,
): ResolvedModel {
  const { providerId, modelId } = parseModelString(modelString);
  const { model, modelInfo } = getModel({ providerId, modelId, apiKey: '' });
  return {
    model,
    modelInfo,
    modelString,
    providerId,
    modelId,
    apiKey: '',
    baseUrl: getProvider(providerId)?.defaultBaseUrl,
    ...(thinkingConfig ? { thinkingConfig } : {}),
    serverManaged: false,
  };
}

/**
 * Resolve the driver through the `agent` slot for `workspaceId` (where an
 * older deployment's translated defaults leave the agent off). The slot requires tool calling; a model the catalogue says lacks it is
 * refused. The transport dialect defaults to openai-completions.
 *
 * `sessionDriver` is the conversation's own persisted choice; it wins over the
 * global workbench override for this run only.
 */
export async function resolveAgentDriverModel(
  workspaceId: string | null = null,
  sessionDriver?: SessionDriverModelSelection,
): Promise<{
  connection: ResolvedModel;
  piModel: Model<Api>;
  /** Catalog limit clamped to the context window; undefined omits max_tokens on the wire. */
  wireMaxOutputTokens?: number;
  /** Internal compaction output-space estimate; never used as a conversation API limit. */
  reservedOutputTokens: number;
  /** True for any non-HTTP transport (CLI or Codex SDK). */
  isCliDriver: boolean;
  /** Which transport answers the turns (see {@link AgentDriverTransport}). */
  driverTransport: AgentDriverTransport;
  /** Raw `api` value from the route (e.g. "opencode-cli", "codex-sdk"). */
  driverApi?: string;
  /** Teaching prepares one request that either configured slot target can serve. */
  teaching: { piModel: Model<Api>; wireMaxOutputTokens?: number };
}> {
  const resolution = await lookupSlot('agent', workspaceId);
  // The conversation's own choice (agent_sessions.driver_model) wins over the
  // global workbench override. Live discovery decides usability; warm it
  // before validating so a cold runner process rejects nothing it should
  // accept.
  let preferred = readActiveModelOverride();
  if (sessionDriver) {
    try {
      await activatedDriverModelsDynamic();
    } catch {
      // Discovery failure must not break an existing conversation; the
      // stored choice is then validated against whatever the process knows.
    }
    preferred = normalizeStoredDriverModel(sessionDriver) ?? preferred;
  }
  if (resolution.status === 'disabled') throw new SlotDisabledError('agent');

  // A model picked from the model settings (an HTTP provider — Gemini, Coarena,
  // Ollama, a workspace provider, …) drives the turn over the keyed HTTP path,
  // exactly like the agent slot does. It applies unless the operator locked the
  // slot; a locked subtree stays the administrator's choice. The selection is
  // re-checked against the settings every turn, so a provider removed from the
  // settings falls back to the slot instead of failing the conversation.
  if (preferred && isHttpDriverApi(preferred.api)) {
    const http = parseHttpModelInput(preferred.modelString);
    const userMayChoose =
      resolution.status === 'assigned' ? resolution.source !== 'locked' : !resolution.locked;
    if (http && userMayChoose) {
      try {
        if (await isSettingsChatModel(http.modelString, workspaceId)) {
          // Resolve through the same deployment/workspace layers the settings
          // view shows, so a provider the settings offer actually runs: the
          // key lives in the layer, never in the picker.
          const target = await savedProviderTarget(http.modelString, 'chat', workspaceId);
          const connection = await languageModelFor(target, undefined);
          const piModel = buildPiDriverModel(connection, DEFAULT_DRIVER_API, undefined);
          const outputWindow = connection.modelInfo?.outputWindow;
          return {
            connection,
            piModel,
            wireMaxOutputTokens: outputWindow,
            reservedOutputTokens: outputWindow ?? UNKNOWN_MODEL_RESERVED_OUTPUT_TOKENS,
            isCliDriver: false,
            driverTransport: 'http',
            teaching: { piModel, wireMaxOutputTokens: outputWindow },
          };
        }
      } catch {
        // An unusable settings model must not break an existing conversation;
        // fall through to the configured slot.
      }
    }
  }

  // An unassigned agent slot can still be driven by the Pro Workbench's
  // override (the model picked in the workbench picker) or, failing that, by
  // the default tier-3 model, so a workspace that never configured the agent
  // slot can still run. Both are local transports.
  if (resolution.status === 'unassigned') {
    const override = preferred;
    if (override) {
      const input = parseDriverModelInput(override.modelString);
      // The picker only offers activated models, but the runner process may not
      // have populated the in-memory discovered-codex set, so trust a codex
      // override that came from the picker instead of re-validating it here.
      const activated =
        !!input &&
        (input.provider === CODEX_PROVIDER || isActivatedDriverModel(input.provider, input.bare));
      if (input && activated) {
        const connection = localDriverConnection(override.modelString, override.thinking);
        const driverApi = override.api || driverApiFor(input.provider);
        const piModel = buildPiDriverModel(connection, driverApi, undefined);
        return {
          connection,
          piModel,
          wireMaxOutputTokens: undefined,
          reservedOutputTokens:
            connection.modelInfo?.outputWindow ?? UNKNOWN_MODEL_RESERVED_OUTPUT_TOKENS,
          isCliDriver: true,
          driverTransport: driverTransportFor(driverApi, connection.providerId),
          driverApi,
          teaching: { piModel, wireMaxOutputTokens: undefined },
        };
      }
    }
    throw new SlotUnassignedError('agent');
  }
  if (resolution.requirements.some((check) => check.status === 'unmet')) {
    throw new Error(
      `The agent model ${resolution.modelId} does not support tool calling; choose another model for the agent.`,
    );
  }
  // Transport lokal (CLI/SDK) menyalurkan thinking sebagai instruksi prompt
  // atau flag CLI (bukan wire-param reasoning), jadi thinking.effort legal di
  // sini. Untuk transport HTTP, effort + function tools tetap dilarang
  // (kontrak slot).
  const slotTransport = driverTransportFor(resolution.api, resolution.providerId);
  const slotIsLocalTransport = slotTransport !== 'http';
  if (resolution.thinking?.effort !== undefined && !slotIsLocalTransport) {
    throw new Error(
      `The agent slot must not set thinking.effort because ${resolution.modelId} ` +
        `cannot combine reasoning_effort with function tools on this transport. ` +
        `Remove the thinking effort from the agent slot.`,
    );
  }
  // Tombol pemilih model Pro Workbench (/workspace -> POST /api/agent/models)
  // menyimpan override global di data/agent-driver-model.json: model transport
  // lokal (`opencode:*`, `opencode-go:*`, `codex:*`) + varian thinking per
  // model. Override berlaku bila slot menunjuk transport lokal yang gratis
  // (provider/api lokal) ATAU bila model itu dipilih workspace sendiri:
  // pilihan pemilih model adalah pilihan user yang sama, jadi jangan tampilkan
  // DeepSeek di toolbar sementara run memakai model ber-key lain dari settings
  // workspace. Pilihan operator (deployment/locked) tetap tidak dibajak;
  // override di luar allowlist juga diabaikan.
  const override = preferred;
  if (override) {
    const input = parseDriverModelInput(override.modelString);
    const overrideMayApply = slotIsLocalTransport || resolution.source === 'workspace';
    if (input && isActivatedDriverModel(input.provider, input.bare) && overrideMayApply) {
      // Varian thinking tombol workbench menang; bila tak diset, pakai
      // thinking slot operator (bila ada) agar default operator ikut.
      const connection = localDriverConnection(
        override.modelString,
        override.thinking ?? resolution.thinking,
      );
      const driverApi = override.api || driverApiFor(input.provider);
      const piModel = buildPiDriverModel(connection, driverApi, undefined);
      return {
        connection,
        piModel,
        wireMaxOutputTokens: undefined,
        reservedOutputTokens:
          connection.modelInfo?.outputWindow ?? UNKNOWN_MODEL_RESERVED_OUTPUT_TOKENS,
        isCliDriver: true,
        driverTransport: driverTransportFor(driverApi, connection.providerId),
        driverApi,
        teaching: { piModel, wireMaxOutputTokens: undefined },
      };
    }
  }
  const connection = await slotLanguageModel(resolution);
  // Transport lokal memetakan batas sampling ke instruksi prompt/flag CLI
  // (bukan cap wire), jadi wire tidak pernah membawa max_tokens untuk mereka.
  // HTTP memakai jendela output katalog sebagai batas API.
  const isCliDriver = slotIsLocalTransport;
  const piModel = buildPiDriverModel(
    connection,
    resolution.api ?? DEFAULT_DRIVER_API,
    resolution.contextWindow,
  );
  // Reconcile the output reservation with the effective context window so the
  // conversation, its compaction summary and the context budget check agree.
  // Only a reservation that consumes the entire window is repaired (to half
  // the window, sent on the wire too); every other cap is kept as configured.
  const outputCeiling = Math.floor(piModel.contextWindow / 2);
  const requestedOutput =
    connection.modelInfo?.outputWindow ?? UNKNOWN_MODEL_RESERVED_OUTPUT_TOKENS;
  if (
    !Number.isFinite(outputCeiling) ||
    outputCeiling < 1 ||
    !Number.isFinite(requestedOutput) ||
    requestedOutput < 1
  ) {
    throw new ContextBudgetError('invalid_output_budget');
  }
  const needsOutputFallback = requestedOutput >= piModel.contextWindow;
  const reservedOutputTokens = needsOutputFallback ? outputCeiling : requestedOutput;
  const wireMaxOutputTokens = isCliDriver
    ? undefined
    : connection.modelInfo?.outputWindow !== undefined || needsOutputFallback
      ? reservedOutputTokens
      : undefined;
  piModel.maxTokens = reservedOutputTokens;
  const capacity = (value: number | undefined) =>
    value !== undefined && Number.isFinite(value) && value >= 1 ? Math.floor(value) : undefined;
  const fallback =
    serverLanguageModelAdapter(resolution.registryId) ||
    resolution.fallbackRequirements?.some((check) => check.status === 'unmet')
      ? undefined
      : resolution.fallback;
  const fallbackInfo =
    fallback?.catalogue !== false && fallback?.modelId
      ? getModelInfo(fallback.registryId as ProviderId, fallback.modelId)
      : undefined;
  // A context window declared for the fallback covers one the catalogue does
  // not describe. A fallback on an endpoint that distrusts the catalogue is
  // never looked up there, so its declaration also wins a name collision.
  const fallbackContextWindow = fallbackInfo?.contextWindow ?? fallback?.declaredContextWindow;
  const primaryOutput = capacity(wireMaxOutputTokens);
  const fallbackOutput = capacity(fallbackInfo?.outputWindow);
  // Do not copy a primary-only allowance/window to a smaller fallback. Unknown
  // metadata keeps max_tokens omitted, just as for an unknown primary. The
  // existing 128K/8192 estimates remain input-planning estimates only.
  // Local transports never carry max_tokens on the wire, so teaching for them
  // omits the wire limit too.
  const teaching = {
    piModel: fallback
      ? {
          ...piModel,
          contextWindow: Math.min(
            capacity(piModel.contextWindow) ?? 128_000,
            capacity(fallbackContextWindow) ?? 128_000,
          ),
          maxTokens: Math.min(
            primaryOutput ?? UNKNOWN_MODEL_RESERVED_OUTPUT_TOKENS,
            fallbackOutput ?? UNKNOWN_MODEL_RESERVED_OUTPUT_TOKENS,
          ),
        }
      : piModel,
    wireMaxOutputTokens: isCliDriver
      ? undefined
      : fallback
        ? primaryOutput && fallbackOutput
          ? Math.min(primaryOutput, fallbackOutput)
          : undefined
        : primaryOutput,
  };
  return {
    connection,
    piModel,
    wireMaxOutputTokens,
    reservedOutputTokens,
    isCliDriver,
    driverTransport: slotTransport,
    driverApi: resolution.api,
    teaching,
  };
}
