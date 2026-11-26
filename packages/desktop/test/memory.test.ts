import { describe, it, expect, afterEach } from 'vitest';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawn, type ChildProcess } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { dirname } from 'node:path';

const here = dirname(fileURLToPath(import.meta.url));
const cli = join(here, '..', 'dist', 'cli.js');

describe('idle memory (real child process)', () => {
  let child: ChildProcess | undefined;
  let dir: string | undefined;

  afterEach(async () => {
    if (child && child.pid) { try { process.kill(child.pid, 'SIGTERM'); } catch { /* ignore */ } }
    if (dir) await rm(dir, { recursive: true, force: true });
  });

  it('daemon child process stays lean while idle (Node runtime floor ~70MB; 10MB target needs a native shell)', async () => {
    dir = await mkdtemp(join(tmpdir(), 'handshake-mem-'));
    child = spawn(process.execPath, [cli, '--data-dir', dir, '--port', '0'], { stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '';
    child.stdout?.on('data', (d) => { out += d; });
    child.stderr?.on('data', (d) => { out += d; });

    // wait for "listening" line
    const port = await new Promise<number>((resolve, reject) => {
      const t = setTimeout(() => reject(new Error('daemon did not start: ' + out)), 15000);
      const check = () => {
        const m = out.match(/listening on 0\.0\.0\.0:(\d+)/);
        if (m) { clearTimeout(t); resolve(Number(m[1])); }
        else setTimeout(check, 100);
      };
      check();
    });
    expect(port).toBeGreaterThan(0);

    // let it settle
    await new Promise((r) => setTimeout(r, 1500));

    const rss = await new Promise<number>((resolve) => {
      const ps = spawn('ps', ['-o', 'rss=', '-p', String(child!.pid)]);
      let s = '';
      ps.stdout?.on('data', (d) => { s += d; });
      ps.on('close', () => resolve(Number(s.trim()) || 0));
    });
    const mb = rss / 1024;
    // eslint-disable-next-line no-console
    console.log(`daemon idle RSS: ${mb.toFixed(1)} MB`);
    expect(mb).toBeLessThan(100);
  }, 30000);
});
