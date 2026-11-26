import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { mkdtemp, rm, writeFile, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { isLocalHost, assertLocalHost, ClipboardHistory, RevocationList, readAuditLog, pruneAuditLog, auditPrivacyEvent } from '../src/privacy.js';

let dir: string;
beforeEach(async () => { dir = await mkdtemp(join(tmpdir(), 'hs-privacy-')); });
afterEach(async () => { await rm(dir, { recursive: true, force: true }); });

describe('no-cloud enforcement', () => {
  it('accepts local/LAN hosts', () => {
    for (const h of ['localhost', '127.0.0.1', '10.0.0.5', '192.168.1.10', '172.16.0.1', '0.0.0.0', '::1']) expect(isLocalHost(h)).toBe(true);
  });
  it('rejects public hosts', () => {
    for (const h of ['8.8.8.8', 'example.com', '1.1.1.1']) expect(isLocalHost(h)).toBe(false);
    expect(() => assertLocalHost('8.8.8.8')).toThrow(/no-cloud/);
  });
});

describe('clipboard history auto-expiry', () => {
  it('prunes entries older than maxAge', () => {
    let now = 1_000_000;
    const h = new ClipboardHistory(1000, () => now);
    h.add({ id: 'a', text: 'x', timestamp: now, origin: 'local' });
    now += 2000;
    h.add({ id: 'b', text: 'y', timestamp: now, origin: 'local' });
    expect(h.list().map(e => e.id)).toEqual(['b']);
  });
});

describe('revocation list', () => {
  it('persists and reloads revoked tokens', async () => {
    const p = join(dir, 'revoked.json');
    const r = new RevocationList(p);
    await r.revoke('tok123');
    const r2 = new RevocationList(p);
    await r2.load();
    expect(r2.isRevoked('tok123')).toBe(true);
    expect(r2.isRevoked('other')).toBe(false);
  });
});

describe('audit log pruning', () => {
  it('prunes old entries and keeps recent', async () => {
    const p = join(dir, 'audit.log');
    const now = Date.now();
    await writeFile(p, [
      JSON.stringify({ requestId: 'a', id: 'x', status: 'ok', timestamp: now - 40 * 24 * 3600 * 1000, durationMs: 0, exitCode: 0 }),
      JSON.stringify({ requestId: 'b', id: 'y', status: 'ok', timestamp: now, durationMs: 0, exitCode: 0 })
    ].join('\n') + '\n');
    const removed = await pruneAuditLog(p, 30 * 24 * 3600 * 1000, now);
    expect(removed).toBe(1);
    const entries = await readAuditLog(p);
    expect(entries.map(e => e.requestId)).toEqual(['b']);
  });

  it('auditPrivacyEvent appends an entry', async () => {
    const p = join(dir, 'audit.log');
    await auditPrivacyEvent(p, 'pairing-revoked', 'abc123');
    const entries = await readAuditLog(p);
    expect(entries[0].id).toBe('pairing-revoked');
  });
});
