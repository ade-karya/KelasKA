import type { NextConfig } from 'next';
import { PHASE_PRODUCTION_BUILD } from 'next/constants';

import { isServerlessDeploy } from './lib/config/deploy-target';

/**
 * The Vercel branch builds the UI as a static export (`STATIC_UI=1`): the
 * browser gets plain HTML/JS, and every `/api/*` call is rewritten to the
 * compute gateway. The Kaggle branch keeps the normal standalone build.
 */
const staticUi = process.env.STATIC_UI === '1';

const nextConfig: NextConfig = {
  // Keep Next dev from creating or rewriting repository agent instructions.
  agentRules: false,
  // `export` is for the static Vercel UI. A serverless host that still runs
  // functions uses its own runtime; self-hosted, Kaggle, Colab and Cloudflare
  // Containers keep the standalone output their Dockerfile/PM2 expects.
  output: staticUi ? 'export' : isServerlessDeploy() ? undefined : 'standalone',
  // A static export cannot run the Image Optimization API.
  ...(staticUi ? { images: { unoptimized: true } } : {}),
  // The app used to ship `X-Powered-By: Next.js`, which only helps fingerprint
  // the stack. There is no consumer of the header.
  poweredByHeader: false,
  // The browser's OAuth callback carries a single-use code and state in its query.
  logging: { incomingRequests: { ignore: [/^\/auth\/callback(?:[/?]|$)/] } },
  env: {
    INTERACTIVE_ASSET_BASE_URL:
      process.env.INTERACTIVE_ASSET_BASE_URL?.trim() || '/vendor/interactive',
  },
  outputFileTracingIncludes: {
    '/*': [
      // Vercel builds write openmaic.yml from a base64 secret (or the tracked
      // deploy/vercel template). The loader reads it by a computed path, so
      // the tracer cannot see it and the function would start without any
      // provider/slot configuration.
      'openmaic.yml',
      'skills/pbl/*/SKILL.md',
      'lib/server/agent-runtime/import-pptx-worker.mjs',
      // The Antigravity bridge is spawned by path at run time
      // (lib/ai/antigravity-sdk.ts), so the tracer never sees it. Without this,
      // standalone builds ship without the script and every Antigravity turn
      // fails with "bridge script not found".
      'lib/ai/antigravity_bridge.py',
      // @openmaic/generation reads these Markdown prompts at runtime via
      // readFileSync with a computed path (packages' prompts-pbl/loader.ts),
      // so the tracer never sees them. Without this, standalone builds ship
      // without PBL planner prompts and EVERY PBL scene fails with ENOENT
      // (2026-10-08: run run-nEW-x01TrGcMu6yD paused 9x on scene:4:content).
      // templates/ + snippets/ are traced today, but keep them listed here
      // too so a tracer change cannot silently break slide generation either.
      'packages/@openmaic/generation/prompts-pbl/**',
      'packages/@openmaic/generation/templates/**',
      'packages/@openmaic/generation/snippets/**',
      // Started as a process of its own, so nothing imports it.
      'lib/document/local-parser/dist/process.mjs',
      'skills/openmaic/**',
      'skills/agent-runtime/**',
      'skills/classroom/**',
      // Loaded through a runtime-only `import('undici')` (see the LLM
      // dispatcher in lib/ai/providers.ts and the Google proxy transport), so
      // the output tracer never sees it and standalone builds ship without it.
      'node_modules/undici/**',
      // sharp's native libvips libraries are loaded via dlopen and are not
      // statically analyzable, so Next.js standalone tracing omits them. Two
      // sharp versions resolve in the tree (0.34.5 transitive -> libvips
      // 1.2.4, 0.35.4 direct -> libvips 1.3.3); tracing picked the wrong one
      // and the runtime dlopen of sharp 0.35.4 failed with
      // "libvips-cpp.so.8.18.6: No such file or directory" on self-hosted
      // Docker (Alpine/musl) deployments. Force-include every sharp-libvips
      // native lib dir.
      'node_modules/.pnpm/@img+sharp-libvips-*/node_modules/@img/sharp-libvips-*/lib/**',
    ],
  },
  typescript: {
    tsconfigPath: process.env.NODE_ENV === 'production' ? 'tsconfig.build.json' : 'tsconfig.json',
    // Installer/Colab builds are dominated by the TypeScript pass (~2.5 min on a
    // 2-vCPU runtime). Set OPENMAIC_SKIP_TYPECHECK=1 to skip it for throwaway
    // deployments; CI and release builds keep the check (the default).
    ignoreBuildErrors: process.env.OPENMAIC_SKIP_TYPECHECK === '1',
  },
  transpilePackages: ['mathml2omml', 'pptxgenjs', '@openmaic/importer'],
  // These agent packages do a runtime `import(specifier)` with a computed
  // specifier (to lazily load node:fs/os/path without breaking browser/Vite
  // builds). webpack can't statically analyze that and bundling it throws
  // "Cannot find module as expression is too dynamic" at runtime on the server
  // (the "Edit with AI" Pro-mode path), which broke the #619 keep-alive e2e.
  // Mark them server-external so Next loads them natively and the dynamic
  // import resolves as a real Node call.
  serverExternalPackages: [
    '@earendil-works/pi-ai',
    '@earendil-works/pi-agent-core',
    '@openmaic/generation',
    // Optional peers of @openmaic/storage, reached through deliberately
    // untraced dynamic imports. Externalizing keeps them out of the bundle,
    // and the static anchor in lib/persistence/asset-byte-store.ts gets them
    // traced into the standalone image -- without it, S3 mode and redirect
    // egress cannot resolve their SDK in the shipped deployment.
    '@aws-sdk/client-s3',
    '@aws-sdk/s3-request-presigner',
    // Native canvas backend for server-side PDF page rendering (DeepSeek OCR
    // figure crops). Its platform binary is a `.node` file that cannot be
    // bundled; it is loaded natively from node_modules instead.
    '@napi-rs/canvas',
  ],
  // Testing the app on a phone over the LAN: Next serves dev resources only to
  // the origins listed here, and a page from another host renders but cannot
  // hydrate — it looks like a page whose buttons do nothing. Set
  // `OPENMAIC_DEV_ORIGINS=192.168.1.5,dev.example.com` for those sessions;
  // unset in a normal `pnpm dev`, where the default (localhost) is right.
  // The local names stay on the list: setting the variable must ADD a phone's
  // address, never take the developer's own away.
  allowedDevOrigins: [
    'localhost',
    '127.0.0.1',
    // The fork's production domain, kept from its own dev-origins entry.
    'kelaska.riau.ai',
    ...[
      ...(process.env.OPENMAIC_DEV_ORIGINS ?? '').split(',').map((origin) => origin.trim()),
    ].filter(Boolean),
  ],
  experimental: {
    proxyClientMaxBodySize: '200mb',
    // Loading every route at the start blocks the process, on a slow disk for
    // longer than the 10 s a database connection has to open. A route loads
    // with its first request instead.
    preloadEntriesOnStart: false,
  },
  async headers() {
    // A static export serves files directly; the security headers are set by
    // the gateway (Cloudflare Worker) or the Vercel project instead.
    if (staticUi) return [];
    const extraAncestors = process.env.ALLOWED_FRAME_ANCESTORS?.trim();
    const frameAncestors = extraAncestors ? `'self' ${extraAncestors}` : "'self'";

    return [
      {
        source: '/vendor/interactive/:path*',
        headers: [
          { key: 'Access-Control-Allow-Origin', value: '*' },
          { key: 'Cache-Control', value: 'public, max-age=31536000, immutable' },
        ],
      },
      {
        source: '/(.*)',
        headers: [
          // X-Frame-Options only supports SAMEORIGIN (no allow-list),
          // so we omit it when custom ancestors are configured.
          ...(!extraAncestors ? [{ key: 'X-Frame-Options', value: 'SAMEORIGIN' }] : []),
          {
            key: 'Content-Security-Policy',
            value: `frame-ancestors ${frameAncestors}`,
          },
          // The app did not send these; the docs static export already did its
          // own `nosniff`. Browsers only honour HSTS over HTTPS, so this is
          // inert on plain-HTTP dev and on first visit, and it pins every
          // HTTPS host that serves this config once the zone forces HTTPS.
          { key: 'X-Content-Type-Options', value: 'nosniff' },
          { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
          // The microphone is used by the voice features (ASR/TTS in the
          // classroom and settings), camera and geolocation are not.
          { key: 'Permissions-Policy', value: 'camera=(), geolocation=(), microphone=(self)' },
          { key: 'Strict-Transport-Security', value: 'max-age=31536000' },
        ],
      },
      {
        // Provider logos are drawn wherever services are listed, and each tab
        // switch mounts a fresh set of them. With Next's default `max-age=0`
        // every one is revalidated first and stays blank until the server
        // answers. Most are not content-hashed, so cache for a day, not
        // forever (deepseek carries a content hash in its filename, so a new
        // whale is a new URL on every cache layer).
        source: '/logos/:path*',
        headers: [
          { key: 'Cache-Control', value: 'public, max-age=86400, stale-while-revalidate=604800' },
        ],
      },
    ];
  },
};

// NEXT_PUBLIC_PI_CHAT_ENABLED used to opt out of Pi into the legacy
// director-graph classroom chat. That runtime is gone, so a production build
// that still carries any value which once selected it fails instead of
// silently switching the deployment to Pi. These values never did.
const PI_CHAT_FLAG_VALUES_STILL_ACCEPTED = new Set(['', 'true', '1']);

export default function config(phase: string): NextConfig {
  const piChatFlag = process.env.NEXT_PUBLIC_PI_CHAT_ENABLED;
  if (
    phase === PHASE_PRODUCTION_BUILD &&
    piChatFlag !== undefined &&
    !PI_CHAT_FLAG_VALUES_STILL_ACCEPTED.has(piChatFlag)
  ) {
    throw new Error(
      `NEXT_PUBLIC_PI_CHAT_ENABLED is set to ${JSON.stringify(piChatFlag)}, but the legacy ` +
        'director-graph classroom chat has been removed and this variable can no longer ' +
        'select it. Remove NEXT_PUBLIC_PI_CHAT_ENABLED, then select a model that supports ' +
        'tool calling for Classroom (Settings → Course Model Config, or the `classroom` ' +
        'slot in openmaic.yml and the `llm` slot it inherits from). For Gemini, use the ' +
        'native `google` preset. If the model configuration is managed by an administrator, ' +
        'ask them to make this change.',
    );
  }
  return nextConfig;
}
