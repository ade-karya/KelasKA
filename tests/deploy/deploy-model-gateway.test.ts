/**
 * The split deployment ships five `openmaic.yml` templates: the Colab and
 * Kaggle app nodes both have a gateway manifest (llm.riau.ai) and a keyless
 * Gemini fallback, the Kaggle app node adds the OmniRoute manifest (pinned by
 * deploy-omniroute.test.ts), and the static SPA carries the same gateway
 * catalogue for its bring-your-own-key onboarding.
 *
 * The gateway's provider block is also its authorization list: only the model
 * ids named there are selectable in the classic home and the workspace agent
 * (lib/server/model-config/model-authorization.ts). Keep the three catalogues
 * identical, or one UI silently loses a model the others offer.
 */
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

import { ONBOARDING_PROVIDERS } from '@/deploy/spa/lib/api-key';
import { parseModelConfig, type ConfigEnv } from '@/lib/server/model-config/openmaic-yml';

const ROOT = path.resolve(__dirname, '../..');
const GATEWAY_HOSTS = ['deploy/kaggle/openmaic.kaggle.yml', 'deploy/colab/openmaic.colab.yml'];
const FALLBACK_HOSTS = [
  'deploy/kaggle/openmaic.kaggle.google.yml',
  'deploy/colab/openmaic.colab.google.yml',
];
const GATEWAY_SLOT = 'riau:openai/gpt-6.2-astra';
const GATEWAY_FALLBACK = 'google:gemini-3.5-flash-lite';

function read(relative: string): string {
  return fs.readFileSync(path.join(ROOT, relative), 'utf-8');
}

function parse(relative: string) {
  const text = read(relative);
  const env: Record<string, string> = {};
  for (const [, name] of text.matchAll(/\$\{([A-Za-z_][A-Za-z0-9_]*)\}/g)) env[name] = 'set';
  return parseModelConfig(text, { file: relative, env: env as ConfigEnv });
}

const gatewayProvider = parse(GATEWAY_HOSTS[0]!).providers?.riau;
const gatewayModels = gatewayProvider?.models ?? [];

describe('deployment LLM gateway (llm.riau.ai)', () => {
  it.each([...GATEWAY_HOSTS, ...FALLBACK_HOSTS])('%s parses with the schema', (relative) => {
    expect(() => parse(relative)).not.toThrow();
  });

  it.each(GATEWAY_HOSTS)('%s declares the OpenAI-compatible gateway', (relative) => {
    const config = parse(relative);
    expect(config.providers?.riau).toMatchObject({
      preset: 'openai-compatible',
      baseUrl: 'https://llm.riau.ai/v1',
    });
    expect(config.providers?.riau?.apiKey).toBe('set');
  });

  it('offers the gateway catalogue to both UIs', () => {
    const onboard = ONBOARDING_PROVIDERS.find((entry) => entry.id === 'onboarding-riau');
    expect(onboard).toBeDefined();
    expect(onboard?.baseUrl).toBe('https://llm.riau.ai/v1');
    // Same order in every file, so a diff shows which model was added/removed.
    expect(onboard?.models).toEqual(gatewayModels);
    expect(onboard?.defaultModel).toBe('openai/gpt-6.2-astra');
    for (const relative of GATEWAY_HOSTS) {
      expect(parse(relative).providers?.riau?.models).toEqual(gatewayModels);
    }
    expect(gatewayModels).toContain('openai/gpt-6.2-astra');
    expect(gatewayModels).toContain('openai/gpt-6-astra');
    expect(gatewayModels).toContain('xai/grok-4.7');
    expect(gatewayModels.length).toBe(40);
  });

  it.each(GATEWAY_HOSTS)('%s routes classic generation and the agent to it', (relative) => {
    const slots = parse(relative).slots ?? {};
    for (const slot of ['llm', 'agent', 'classroom']) {
      expect(slots[slot], slot).toMatchObject({
        model: GATEWAY_SLOT,
        fallback: GATEWAY_FALLBACK,
      });
    }
  });

  it.each(FALLBACK_HOSTS)('%s boots without the gateway key', (relative) => {
    const config = parse(relative);
    expect(config.providers?.riau).toBeUndefined();
    expect(config.slots?.llm).toMatchObject({ model: 'google:gemini-3.5-flash-lite' });
    expect(config.slots?.agent).toMatchObject({ model: 'google:gemini-3.5-flash-lite' });
  });

  it('never contains a literal key', () => {
    for (const relative of [...GATEWAY_HOSTS, ...FALLBACK_HOSTS]) {
      expect(read(relative)).not.toMatch(/\bsk-[A-Za-z0-9_-]{16,}/);
    }
  });
});
