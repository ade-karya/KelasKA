/**
 * OmniRoute is the self-hosted OpenAI-compatible gateway that runs beside the
 * app on the Kaggle app-mode kernel. It is installed once (`npm i omniroute`,
 * pinned in deploy/omniroute.version) by deploy/scripts/package-omniroute.sh
 * and shipped in the private model dataset, so a cold kernel only copies it.
 *
 * The provider block in openmaic.kaggle.omniroute.yml is also the authorization
 * list: only the model ids named there are selectable in the classic home and
 * the workspace agent, and the SPA BYOK picker must offer the same ids. These
 * tests keep the manifest, the SPA catalogue, the version pin and the kernel
 * wiring from drifting apart.
 */
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

import { ONBOARDING_PROVIDERS } from '@/deploy/spa/lib/api-key';
import { parseModelConfig, type ConfigEnv } from '@/lib/server/model-config/openmaic-yml';

const ROOT = path.resolve(__dirname, '../..');
const MANIFEST = 'deploy/kaggle/openmaic.kaggle.omniroute.yml';
const KERNEL = 'deploy/kaggle/kelaska-gpu.py';
const VERSION_FILE = 'deploy/omniroute.version';
const PACKAGE_SCRIPT = 'deploy/scripts/package-omniroute.sh';

/** Stable virtual ids from OmniRoute's auto-combo engine, in both catalogues. */
const AUTO_MODELS = [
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
];

function read(relative: string): string {
  return fs.readFileSync(path.join(ROOT, relative), 'utf-8');
}

function parse(relative: string) {
  const text = read(relative);
  const env: Record<string, string> = {};
  for (const [, name] of text.matchAll(/\$\{([A-Za-z_][A-Za-z0-9_]*)\}/g)) env[name] = 'set';
  return parseModelConfig(text, { file: relative, env: env as ConfigEnv });
}

const provider = parse(MANIFEST).providers?.omniroute;

describe('OmniRoute deployment gateway (omniroute.riau.ai)', () => {
  it('pins the latest stable npm release', () => {
    const version = read(VERSION_FILE).trim();
    expect(version).toMatch(/^\d+\.\d+\.\d+$/);
    // The packaging script installs exactly this version, not a floating tag.
    expect(read(PACKAGE_SCRIPT)).toContain('omniroute@$VERSION');
  });

  it('declares the loopback OpenAI-compatible provider', () => {
    expect(provider).toMatchObject({
      preset: 'openai-compatible',
      baseUrl: 'http://127.0.0.1:20128/v1',
    });
    expect(provider?.apiKey).toBe('set');
    expect(provider?.models).toEqual(AUTO_MODELS);
  });

  it('routes classic generation and the agent through auto, with Gemini as fallback', () => {
    const slots = parse(MANIFEST).slots ?? {};
    for (const slot of ['llm', 'agent', 'classroom']) {
      expect(slots[slot], slot).toMatchObject({
        model: 'omniroute:auto',
        fallback: 'google:gemini-3.5-flash-lite',
      });
    }
  });

  it('offers the same auto catalogue to the Vercel SPA BYOK picker', () => {
    const onboard = ONBOARDING_PROVIDERS.find((entry) => entry.id === 'onboarding-omniroute');
    expect(onboard).toBeDefined();
    expect(onboard?.preset).toBe('openai-compatible');
    expect(onboard?.baseUrl).toBe('https://omniroute.riau.ai/v1');
    expect(onboard?.defaultModel).toBe('auto');
    expect(onboard?.models).toEqual(AUTO_MODELS);
  });

  it('copies the prebuilt gateway out of the dataset instead of installing at boot', () => {
    const kernel = read(KERNEL);
    expect(kernel).toContain('openmaic.kaggle.omniroute.yml');
    expect(kernel).toContain('omniroute.riau.ai');
    expect(kernel).toContain('storage.sqlite');
    // The package tree comes from <model-dataset>/omniroute; only a copy runs
    // in the kernel, and no dedicated tunnel/token is created for it.
    expect(kernel).not.toMatch(/"npm"/);
    expect(kernel).not.toContain('KELASKA_OMNIROUTE_TUNNEL_TOKEN');
    // The dashboard is part of the deployment: a new session must expose
    // /dashboard -> /login on omniroute.riau.ai, not the headless 404.
    expect(kernel).not.toContain('"--headless"');
    expect(kernel).not.toContain('OMNIROUTE_HEADLESS');
    expect(kernel).toContain('"--no-tray"');
    expect(kernel).toContain('admin-password');
    // The dataset may contain only the gateway (kelaska-gpu-models started
    // with no weights), so a mount without comfyui/ollama must still be found.
    expect(kernel).toContain('"omniroute.bin"');
    expect(kernel).toContain('extract_omniroute_archive');
    // Kaggle's processor unpacks archives by extension and drops a .tar.gz
    // that expands to the ~150k-file node_modules tree; the documented
    // artifact is the same gzipped tar named .bin, extracted by the kernel.
    expect(read(PACKAGE_SCRIPT)).toContain('tar -czf "$ARCHIVE"');
  });

  it('stages the gateway tree and proves it complete before it goes live', () => {
    // An interrupted extraction leaves node_modules/omniroute/package.json in
    // place while most of the tree (e.g. `ws`) is still missing, which boots a
    // gateway that dies on its first request. Every path that materialises the
    // artifact must stage it, verify it, and only then replace the live tree.
    const kernel = read(KERNEL);
    expect(kernel).toContain('OMNIROUTE_REQUIRED_FILES');
    expect(kernel).toContain('omniroute_tree_complete');
    expect(kernel).toContain('staging.rename(OMNIROUTE_DIR)');

    const installer = read('install.sh');
    expect(installer).toContain('omni_tree_complete');
    expect(installer).toContain('"${OMNI_DIR}.new"');
    expect(installer).toContain('node_modules/ws/package.json');

    // The watchdog must not restart a tree that install.sh still has to stage.
    expect(read('scripts/session-watchdog.sh')).toContain('node_modules/ws/package.json');
  });

  it('starts the general tunnel that owns the gateway hostname', () => {
    // omniroute.riau.ai is an ingress on the operator's general tunnel, not on
    // the api./gpu. connector the app-mode kernel already starts. A session
    // without that connector answers 502 while the gateway itself is healthy.
    const kernel = read(KERNEL);
    expect(kernel).toContain('def start_general_tunnel');
    expect(kernel).toContain('KELASKA_GENERAL_TUNNEL_TOKEN');
    expect(kernel).toContain('start_general_tunnel()');
    expect(kernel).toContain('cloudflared-general.log');
    expect(kernel).not.toContain('SAME named Cloudflare Tunnel');
  });

  it('never contains a literal key', () => {
    expect(read(MANIFEST)).not.toMatch(/\bsk-[A-Za-z0-9_-]{16,}/);
    expect(read(KERNEL)).not.toMatch(/\bsk-[A-Za-z0-9_-]{16,}/);
  });
});
