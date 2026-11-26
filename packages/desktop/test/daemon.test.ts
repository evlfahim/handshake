import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { mkdtemp, rm, writeFile, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { startDaemon, type Daemon } from '../src/daemon.js';
import { connectHandshakeClient, encodeCommandRequest, decodeCommandResult, encodeTransferMessage, decodeTransferMessage, sha256Hex } from 'handshake-core';
import type WebSocket from 'ws';

describe('desktop daemon', () => {
  let dir: string;
  let daemon: Daemon;

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'handshake-daemon-'));
  });

  afterEach(async () => {
    if (daemon) await daemon.close();
    await rm(dir, { recursive: true, force: true });
  });

  it('starts, issues a token, and accepts a paired client', async () => {
    daemon = await startDaemon({ dataDir: dir, port: 0, onLog: () => {} });
    expect(daemon.port).toBeGreaterThan(0);
    expect(daemon.token.token.length).toBeGreaterThan(20);

    const ws = await connectHandshakeClient({
      url: `wss://127.0.0.1:${daemon.port}/ws`,
      token: daemon.token,
      caCert: daemon.certs.caCert
    });
    expect(ws.readyState).toBe(ws.OPEN);
    ws.close();
  });

  it('rejects an invalid token', async () => {
    daemon = await startDaemon({ dataDir: dir, port: 0, onLog: () => {} });
    await expect(connectHandshakeClient({
      url: `wss://127.0.0.1:${daemon.port}/ws`,
      token: { token: 'x'.repeat(40), issuedAt: Date.now(), expiresAt: Date.now() + 60_000 },
      caCert: daemon.certs.caCert
    })).rejects.toThrow();
  });

  it('runs an allowlisted command from a phone request', async () => {
    await writeFile(join(dir, 'allowlist.json'), JSON.stringify([
      { id: 'echo', label: 'Echo', command: 'echo', args: ['hello'], requiresConfirmation: false }
    ]));
    daemon = await startDaemon({ dataDir: dir, port: 0, onLog: () => {} });
    const ws = await connectHandshakeClient({
      url: `wss://127.0.0.1:${daemon.port}/ws`,
      token: daemon.token,
      caCert: daemon.certs.caCert
    });
    const result = await new Promise<any>((resolve) => {
      ws.once('message', (raw) => {
        const msg = decodeCommandResult(raw.toString());
        resolve(msg);
      });
      ws.send(encodeCommandRequest('echo', false, 'req-1'));
    });
    expect(result.status).toBe('ok');
    expect(result.stdout).toContain('hello');
    ws.close();
  });

  it('receives a file upload from a phone', async () => {
    daemon = await startDaemon({ dataDir: dir, port: 0, onLog: () => {} });
    const ws = await connectHandshakeClient({
      url: `wss://127.0.0.1:${daemon.port}/ws`,
      token: daemon.token,
      caCert: daemon.certs.caCert
    });
    const fileName = 'sample.txt';
    const data = Buffer.from('hello handshake');
    const chunkBytes = 64 * 1024;
    const totalChunks = 1;
    const meta = { transferId: 't-1', fileName, size: data.length, chunkBytes, totalChunks, sha256: sha256Hex(data), direction: 'upload' as const, createdAt: Date.now() };
    const done = new Promise<void>((resolve) => {
      ws.on('message', (raw) => {
        const msg = decodeTransferMessage(raw.toString());
        if (msg?.type === 'complete') resolve();
      });
    });
    ws.send(encodeTransferMessage({ magic: 'HANDSHAKE-TRANSFER', type: 'offer', transferId: 't-1', meta }));
    ws.send(encodeTransferMessage({ magic: 'HANDSHAKE-TRANSFER', type: 'chunk', transferId: 't-1', index: 0, dataBase64: data.toString('base64') }));
    await done;
    const written = await readFile(join(dir, 'transfers', fileName));
    expect(written.toString()).toBe('hello handshake');
    ws.close();
  });
});
