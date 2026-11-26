import { describe, it, expect, afterEach } from 'vitest';
import { mkdtempSync, rmSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ensureCerts } from '../src/tls.js';
import { startHandshakeServer } from '../src/server.js';
import { connectHandshakeClient } from '../src/client.js';
import { createSessionToken } from '../src/tokens.js';

const dirs: string[] = [];
afterEach(() => { while (dirs.length) rmSync(dirs.pop()!, { recursive: true, force: true }); });

describe('TLS certs', () => {
  it('generates CA and server certs on first run and reuses them', () => {
    const dir = mkdtempSync(join(tmpdir(), 'hs-certs-'));
    dirs.push(dir);
    const a = ensureCerts(dir);
    expect(a.caCert).toContain('BEGIN CERTIFICATE');
    expect(a.serverCert).toContain('BEGIN CERTIFICATE');
    expect(existsSync(join(dir, 'ca.pem'))).toBe(true);
    const b = ensureCerts(dir);
    expect(b.caCert).toBe(a.caCert);
    expect(b.serverCert).toBe(a.serverCert);
  });
});

describe('TLS WebSocket transport', () => {
  it('connects over localhost with a valid token and rejects invalid tokens', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'hs-srv-'));
    dirs.push(dir);
    const srv = await startHandshakeServer({ certDir: dir, port: 0, host: '127.0.0.1' });
    try {
      const token = createSessionToken(60_000);
      const ws = await connectHandshakeClient({
        url: `wss://127.0.0.1:${srv.port}/ws`,
        token,
        caCert: srv.certs.caCert
      });
      expect(ws.readyState).toBe(ws.OPEN);
      ws.close();

      await expect(connectHandshakeClient({
        url: `wss://127.0.0.1:${srv.port}/ws`,
        token: { token: 'bogus', issuedAt: Date.now() - 10_000, expiresAt: Date.now() - 1_000 },
        caCert: srv.certs.caCert
      })).rejects.toThrow();
    } finally {
      await srv.close();
    }
  });
});
