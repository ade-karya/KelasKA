/**
 * The SPA is a Next.js static export (`output: 'export'`, files in `out/`)
 * deployed on Vercel Hobby with zero functions.
 *
 * Vercel's Next.js builder expects `routes-manifest.json` in its distDir, and
 * Next writes it to `.next/routes-manifest.json` even for a static export.
 * Pinning `outputDirectory: out` makes the builder look for
 * `out/routes-manifest.json` and fail every deployment with
 * `[NEXT_NO_ROUTES_MANIFEST]`. Leaving the output directory to auto-detection
 * (explicit `null`, so a stale dashboard value is overridden) makes Vercel
 * detect `next export` and serve `out/` correctly.
 */
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const ROOT = path.resolve(__dirname, '../..');
const SPA = path.join(ROOT, 'deploy/spa');

function readJson<T>(file: string): T {
  return JSON.parse(fs.readFileSync(path.join(SPA, file), 'utf8')) as T;
}

describe('Vercel SPA deployment config', () => {
  it('keeps the Next.js framework preset but lets Vercel detect the output dir', () => {
    const vercel = readJson<{ framework?: unknown; outputDirectory?: unknown }>('vercel.json');

    expect(vercel.framework).toBe('nextjs');
    // Explicit key with null value: `vercel.json` is applied on top of the
    // project settings, so omitting it would keep a stale `out` from the
    // dashboard and reintroduce NEXT_NO_ROUTES_MANIFEST.
    expect(vercel).toHaveProperty('outputDirectory');
    expect(vercel.outputDirectory).toBeNull();
  });

  it('ships the static-export config and deterministic install inputs', () => {
    const nextConfig = fs.readFileSync(path.join(SPA, 'next.config.ts'), 'utf8');
    expect(nextConfig).toContain("output: 'export'");

    expect(fs.existsSync(path.join(SPA, 'package-lock.json'))).toBe(true);

    // Vercel's Next builder installs TypeScript types on demand when they are
    // missing, which makes the build depend on the registry mid-run. Keep them
    // explicit so `npm ci` + `next build` is reproducible.
    const pkg = readJson<{ devDependencies?: Record<string, string> }>('package.json');
    expect(pkg.devDependencies).toMatchObject({
      '@types/node': expect.any(String),
      '@types/react': expect.any(String),
      typescript: expect.any(String),
    });
  });
});
