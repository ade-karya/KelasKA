/**
 * The prebuilt standalone app ships in the private Kaggle model dataset for
 * APP_MODE sessions. Kaggle's dataset processor unpacks archives by
 * extension and drops a version that expands to many files (a 191 MB
 * `app.zip` of 13.7k files was accepted on 2026-12-10 but `app/` never
 * appeared in the dataset), so the documented artifact is a single gzipped
 * tar named `app.bin` — the same form as `omniroute.bin` — which the kernel
 * extracts into a staging dir, verifies, and only then swaps live.
 */
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const ROOT = path.resolve(__dirname, '../..');
const KERNEL = 'deploy/kaggle/kelaska-gpu.py';
const PACKAGE_SCRIPT = 'deploy/scripts/package-kaggle-app.sh';

function read(relative: string): string {
  return fs.readFileSync(path.join(ROOT, relative), 'utf-8');
}

describe('Kaggle prebuilt app artifact (app.bin)', () => {
  it('extracts app.bin from the dataset instead of only copying an app/ directory', () => {
    const kernel = read(KERNEL);
    // A dataset carrying only the app archive must still be found.
    expect(kernel).toContain('"app.bin"');
    expect(kernel).toContain('KELASKA_APP_ARCHIVE');
    expect(kernel).toContain('extract_archive');
    expect(kernel).toContain('app archive:');
    // Staged, verified, then swapped: an interrupted extraction must not
    // leave a half-written app that the next boot mistakes for finished.
    expect(kernel).toContain('staging.rename(APP_DIR)');
    expect(kernel).toContain('server.js missing');
  });

  it('packages the app as a single-file tar archive', () => {
    const script = read(PACKAGE_SCRIPT);
    expect(script).toContain('--archive');
    expect(script).toContain('tar -C "$OUT" -czf "$ARCHIVE"');
  });

  it('documents app.bin as the persisted form beside app/', () => {
    const doc = read('deploy/kaggle/prepare-dataset.md');
    expect(doc).toContain('app.bin');
  });
});
