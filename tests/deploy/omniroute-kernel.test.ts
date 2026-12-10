/**
 * The Vercel wake function (`api/wake.ts` on `deploy/vercel`) fetches this
 * kernel from `deploy/kaggle` and runs it in a fresh Kaggle session, so this
 * file is the whole install path for a woken compute node. OmniRoute lives on
 * that node too; two failures made `https://omniroute.riau.ai` answer 502
 * while the app itself was healthy:
 *
 * 1. an interrupted extraction left `node_modules/omniroute/package.json` in
 *    place with most of the tree (e.g. `ws`) missing, so the gateway booted and
 *    died on its first request;
 * 2. the public hostname is an ingress rule on the general tunnel, and the
 *    kernel only started the `api.` connector.
 *
 * These assertions keep the kernel staging + verifying the artifact, reusing
 * the secrets stored beside the gateway database, and starting the general
 * tunnel when its token is supplied.
 */
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const ROOT = path.resolve(__dirname, '../..');
const KERNEL = 'deploy/kaggle/kelaska-vercel-kernel.py';

const read = (file: string): string => fs.readFileSync(path.join(ROOT, file), 'utf8');

describe('OmniRoute in the Vercel-woken Kaggle kernel', () => {
  it('stages the gateway tree and proves it complete before it goes live', () => {
    const kernel = read(KERNEL);
    expect(kernel).toContain('OMNIROUTE_REQUIRED_FILES');
    expect(kernel).toContain('def omniroute_tree_complete');
    expect(kernel).toContain('node_modules/ws/package.json');
    expect(kernel).toContain('staging.rename(OMNIROUTE_DIR)');

    // Both materialisation paths (copy the dataset folder, extract the .bin)
    // must write into `<dir>.new` and swap only after the check passes.
    expect(kernel.match(/OMNIROUTE_DIR\.name \+ "\.new"/g)).toHaveLength(2);
  });

  it('reuses the secrets stored beside the gateway database', () => {
    const kernel = read(KERNEL);
    // install.sh persists these next to storage.sqlite; regenerating them on
    // every wake invalidates the client keys saved in the dashboard.
    expect(kernel).toContain('def omniroute_secret_file');
    expect(kernel).toContain('omniroute_secret_file("jwt.secret"');
    expect(kernel).toContain('omniroute_secret_file("api_key.secret"');
    expect(kernel).toContain('omniroute_secret_file("admin-password"');
  });

  it('does not consume the GPU tunnel token (the Colab branch kernel owns it)', () => {
    // Tunnel-token ownership is split by branch (2026-12-10): this wake path
    // owns the app/general/api tunnel tokens; the gpu. tunnel token is read
    // only by the Colab branch kernel the Worker pushes.
    for (const file of [
      'deploy/kaggle/kelaska-gpu.py',
      'deploy/kaggle/kelaska-vercel-kernel.py',
      'deploy/kaggle/force-worker.py',
    ]) {
      expect(read(file), file).not.toContain('KELASKA_GPU_TUNNEL_TOKEN');
    }
    expect(read(KERNEL)).toContain('KELASKA_APP_TUNNEL_TOKEN');
    expect(read('deploy/kaggle/kelaska-gpu.py')).toContain('KELASKA_APP_TUNNEL_TOKEN');
  });

  it('starts the general tunnel that owns the omniroute hostname', () => {
    const kernel = read(KERNEL);
    expect(kernel).toContain('def start_general_tunnel');
    expect(kernel).toContain('KELASKA_GENERAL_TUNNEL_TOKEN');
    expect(kernel).toContain('start_general_tunnel()');
    // The app connector stays the first tunnel; the general one rides beside
    // it (registered in CHILDREN, so SIGTERM stops both).
    expect(kernel).toContain('start_tunnel()\n    start_general_tunnel()');
  });
});
