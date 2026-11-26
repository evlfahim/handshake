import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { startDaemon, type Daemon } from '../src/daemon.js';
import { WebSocket } from 'ws';
import { readFile } from 'node:fs/promises';

let dir: string;
let daemon: Daemon | null = null;
beforeEach(async () => { dir = await mkdtemp(join(tmpdir(), 'hs-daemon-priv-')); });
afterEach(async () => { if (daemon) await daemon.close(); daemon = null; await rm(dir, { recursive: true, force: true }); });

describe('daemon privacy controls', () => {
  it('rejects revoked token', async () => {
    daemon = await startDaemon({ dataDir: dir, port: 0, host: '127.0.0.1' });
    await daemon.revokeToken(daemon.token.token);
    const ca = await readFile(join(dir, 'certs', 'ca.pem'), 'utf8');
    const ws = new WebSocket(`wss://127.0.0.1:${daemon.port}/ws?token=${daemon.token.token}&issuedAt=${daemon.token.issuedAt}&expiresAt=${daemon.token.expiresAt}`, { ca, rejectUnauthorized: true });
    const code = await new Promise<number>((res) => { ws.on('error', () => res(401)); ws.on('open', () => res(200)); });
    expect(code).toBe(401);
  });

  it('rejects non-local host', async () => {
    await expect(startDaemon({ dataDir: dir, port: 0, host: '8.8.8.8' })).rejects.toThrow(/no-cloud/);
  });

  it('records clipboard history and audits revocation', async () => {
    daemon = await startDaemon({ dataDir: dir, port: 0, host: '127.0.0.1' });
    await daemon.revokeToken('some-token');
    const audit = await readFile(join(dir, 'audit.log'), 'utf8');
    expect(audit).toContain('pairing-revoked');
    expect(daemon.history.list()).toBeDefined();
  });
});

describe('privacy WS protocol', () => {
  it('serves history and revokes via HANDSHAKE-PRIVACY', async () => {
    daemon = await startDaemon({ dataDir: dir, port: 0, host: '127.0.0.1' });
    const ca = await readFile(join(dir, 'certs', 'ca.pem'), 'utf8');
    const ws = new WebSocket(`wss://127.0.0.1:${daemon.port}/ws?token=${daemon.token.token}&issuedAt=${daemon.token.issuedAt}&expiresAt=${daemon.token.expiresAt}`, { ca, rejectUnauthorized: true });
    await new Promise<void>((res) => ws.on('open', () => res()));
    ws.send(JSON.stringify({ magic: 'HANDSHAKE-PRIVACY', type: 'history' }));
    const historyMsg = await new Promise<any>((res) => ws.on('message', (d) => res(JSON.parse(d.toString()))));
    expect(historyMsg.magic).toBe('HANDSHAKE-PRIVACY');
    expect(historyMsg.type).toBe('history');
    expect(Array.isArray(historyMsg.entries)).toBe(true);
    ws.send(JSON.stringify({ magic: 'HANDSHAKE-PRIVACY', type: 'revoke' }));
    const revoked = await new Promise<any>((res) => ws.on('message', (d) => res(JSON.parse(d.toString()))));
    expect(revoked.type).toBe('revoked');
    expect(daemon.revocations.isRevoked(daemon.token.token)).toBe(true);
    ws.close();
  });
});
