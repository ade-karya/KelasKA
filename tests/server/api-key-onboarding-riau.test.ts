import { describe, expect, it } from 'vitest';

import {
  ONBOARDING_PROVIDERS,
  isOnboardingPreset,
  onboardingDefaultModel,
  onboardingProvider,
} from '@/lib/config/api-key-onboarding';

describe('Riau AI Gateway onboarding entry', () => {
  const entry = ONBOARDING_PROVIDERS.find((provider) => provider.id === 'onboarding-riau');

  it('is offered with its own endpoint and default model', () => {
    expect(entry).toBeDefined();
    expect(entry).toMatchObject({
      preset: 'openai-compatible',
      baseUrl: 'https://llm.riau.ai/v1',
      defaultModel: 'openai/gpt-6.2-astra',
    });
    expect(isOnboardingPreset('openai-compatible')).toBe(true);
    expect(onboardingProvider('openai-compatible')).toBe(entry);
    expect(onboardingDefaultModel('openai-compatible')).toBe('openai/gpt-6.2-astra');
  });

  it('carries the whole gateway catalogue so every model can be verified and assigned', () => {
    expect(entry?.models).toHaveLength(40);
    expect(new Set(entry?.models).size).toBe(40);
    expect(entry?.models).toContain('openai/gpt-6.2-astra');
    expect(entry?.models).toContain('anthropic/claude-opus-5-5@default');
    expect(entry?.models).toContain('xai/grok-4.7');
  });
});
