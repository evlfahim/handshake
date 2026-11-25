import { describe, it, expect } from 'vitest';
import {
  encodeDiscovery, decodeDiscovery, createSessionToken, isTokenValid,
  resolveClipboardConflict, isCommandAllowed, chunkSize, DISCOVERY_MAGIC
} from '../src/index.js';

describe('discovery', () => {
  it('round-trips a discovery message', () => {
    const buf = encodeDiscovery({ version: 1, deviceName: 'laptop', port: 47821 });
    const decoded = decodeDiscovery(buf);
    expect(decoded?.magic).toBe(DISCOVERY_MAGIC);
    expect(decoded?.deviceName).toBe('laptop');
    expect(decoded?.port).toBe(47821);
  });
  it('rejects garbage', () => {
    expect(decodeDiscovery(Buffer.from('nope'))).toBeNull();
    expect(decodeDiscovery(Buffer.from(JSON.stringify({ magic: 'wrong' })))).toBeNull();
  });
});

describe('session tokens', () => {
  it('issues a short-lived token', () => {
    const t = createSessionToken(1000, 1000);
    expect(t.token.length).toBeGreaterThan(10);
    expect(isTokenValid(t, 1500)).toBe(true);
    expect(isTokenValid(t, 2500)).toBe(false);
  });
});

describe('clipboard conflict resolution', () => {
  it('keeps the newer payload', () => {
    const local = { id: 'a', text: 'old', timestamp: 100, origin: 'local' as const };
    const remote = { id: 'b', text: 'new', timestamp: 200, origin: 'remote' as const };
    expect(resolveClipboardConflict(local, remote).text).toBe('new');
    expect(resolveClipboardConflict(remote, local).text).toBe('new');
  });
});

describe('command allowlist', () => {
  const spec = { id: 'open', label: 'Open file', command: 'open', args: ['/tmp/x'], requiresConfirmation: true };
  it('allows exact match', () => {
    expect(isCommandAllowed(spec, [spec])).toBe(true);
  });
  it('rejects tampered args', () => {
    expect(isCommandAllowed({ ...spec, args: ['/etc/passwd'] }, [spec])).toBe(false);
  });
});

describe('chunking', () => {
  it('computes chunk count', () => {
    expect(chunkSize(0)).toBe(1);
    expect(chunkSize(100 * 1024)).toBe(2);
  });
});
