import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { mkdtemp, rm, writeFile, readFile, mkdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { networkInterfaces } from 'node:os';
import { startDaemon, type Daemon } from '../src/daemon.js';
import {
  connectHandshakeClient,
  encodeClipboardMessage,
  decodeClipboardMessage,
  encodeCommandRequest,
  decodeCommandResult,
  encodeTransferMessage,
  decodeTransferMessage,
  sha256Hex,
  TransferReceiver,
  createTransferMeta,
  type ClipboardPayload
} from 'handshake-core';
import type WebSocket from 'ws';

/**
 * End-to-end test over the LAN interface (not just loopback):
 * pair → clipboard sync (both directions) → file transfer (both directions) → allowlisted command.
 * A real phone is not available in CI; this simulates the phone as a second client
 * connecting over the LAN address, which exercises the same TLS/token/protocol path.
 */

function lanAddress(): string | null {
  for (const ifaces of Object.values(networkInterfaces())) {
    for (const i of ifaces ?? []) {
      if (i.family === 'IPv4' && !i.internal) return i.address;
    }
  }
  return null;
}

describe('end-to-end over LAN', () => {
  let dir: string;
  let daemon: Daemon;
  let lanHost: string | null;

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'handshake-e2e-'));
    lanHost = lanAddress();
  });

  afterEach(async () => {
    if (daemon) await daemon.close();
    await rm(dir, { recursive: true, force: true });
  });

  it('pairs, syncs clipboard both ways, transfers files both ways, runs an allowlisted command', async () => {
    // allowlist a safe command
    await writeFile(join(dir, 'allowlist.json'), JSON.stringify([
      { id: 'echo', label: 'Echo', command: 'echo', args: ['e2e-ok'], requiresConfirmation: false }
    ]));

    daemon = await startDaemon({
      dataDir: dir,
      port: 0,
      host: '0.0.0.0',
      pollIntervalMs: 100,
      onLog: () => {}
    });

    // connect over the LAN address if available, else loopback
    const host = lanHost ?? '127.0.0.1';
    const ws = await connectHandshakeClient({
      url: `wss://${host}:${daemon.port}/ws`,
      token: daemon.token,
      caCert: daemon.certs.caCert
    });
    expect(ws.readyState).toBe(ws.OPEN);

    // --- clipboard: phone → laptop ---
    const phonePayload: ClipboardPayload = {
      id: 'e2e-clip-1',
      text: 'hello from phone',
      timestamp: Date.now(),
      origin: 'remote'
    };
    ws.send(encodeClipboardMessage(phonePayload));
    await new Promise((r) => setTimeout(r, 400));
    const clipFile = JSON.parse(await readFile(join(dir, 'clipboard.json'), 'utf8'));
    expect(clipFile.text).toBe('hello from phone');

    // --- clipboard: laptop → phone ---
    const localPayload: ClipboardPayload = {
      id: 'e2e-clip-2',
      text: 'hello from laptop',
      timestamp: Date.now(),
      origin: 'local'
    };
    await writeFile(join(dir, 'clipboard.json'), JSON.stringify(localPayload));
    const received = await new Promise<ClipboardPayload | null>((resolve) => {
      const timer = setTimeout(() => resolve(null), 3000);
      ws.on('message', (raw) => {
        const msg = decodeClipboardMessage(raw.toString());
        if (msg && msg.id === 'e2e-clip-2') {
          clearTimeout(timer);
          resolve(msg);
        }
      });
    });
    expect(received?.text).toBe('hello from laptop');

    // --- file transfer: phone → laptop (upload) ---
    const fileName = 'e2e-upload.txt';
    const data = Buffer.from('e2e upload payload '.repeat(50));
    const meta = createTransferMeta(fileName, data.length, sha256Hex(data), 'upload', 64 * 1024);
    const uploadDone = new Promise<void>((resolve) => {
      ws.on('message', (raw) => {
        const msg = decodeTransferMessage(raw.toString());
        if (msg?.type === 'complete' && msg.transferId === meta.transferId) resolve();
      });
    });
    ws.send(encodeTransferMessage({ magic: 'HANDSHAKE-TRANSFER', type: 'offer', transferId: meta.transferId, meta }));
    for (let i = 0; i < meta.totalChunks; i++) {
      const start = i * meta.chunkBytes;
      const end = Math.min(start + meta.chunkBytes, data.length);
      ws.send(encodeTransferMessage({
        magic: 'HANDSHAKE-TRANSFER', type: 'chunk', transferId: meta.transferId,
        index: i, dataBase64: data.subarray(start, end).toString('base64')
      }));
    }
    await uploadDone;
    const written = await readFile(join(dir, 'transfers', fileName));
    expect(written.toString()).toBe(data.toString());

    // --- file transfer: laptop → phone (download) ---
    const dlName = 'e2e-download.txt';
    const dlData = Buffer.from('e2e download payload');
    await mkdir(join(dir, 'transfers'), { recursive: true });
    await writeFile(join(dir, 'transfers', dlName), dlData);
    const dlMeta = createTransferMeta(dlName, dlData.length, sha256Hex(dlData), 'download', 64 * 1024);
    const receiver = new TransferReceiver(dlMeta);
    const downloadDone = new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('download timed out')), 5000);
      ws.on('message', (raw) => {
        const msg = decodeTransferMessage(raw.toString());
        if (!msg || msg.transferId !== dlMeta.transferId) return;
        if (msg.type === 'chunk' && typeof msg.index === 'number' && msg.dataBase64) {
          receiver.addChunk(msg.index, msg.dataBase64);
        } else if (msg.type === 'complete') {
          clearTimeout(timer);
          resolve();
        }
      });
    });
    ws.send(encodeTransferMessage({ magic: 'HANDSHAKE-TRANSFER', type: 'offer', transferId: dlMeta.transferId, meta: dlMeta }));
    // wait for daemon's offer reply, then send resume to trigger chunk stream
    await new Promise<void>((resolve) => {
      const handler = (raw: any) => {
        const msg = decodeTransferMessage(raw.toString());
        if (msg?.type === 'offer' && msg.transferId === dlMeta.transferId) {
          ws.off('message', handler);
          resolve();
        }
      };
      ws.on('message', handler);
    });
    ws.send(encodeTransferMessage({ magic: 'HANDSHAKE-TRANSFER', type: 'resume', transferId: dlMeta.transferId, received: [] }));
    await downloadDone;
    expect(receiver.isComplete).toBe(true);
    expect(receiver.verify()).toBe(true);

    // --- allowlisted command ---
    const cmdResult = await new Promise<any>((resolve) => {
      ws.once('message', (raw) => {
        const msg = decodeCommandResult(raw.toString());
        resolve(msg);
      });
      ws.send(encodeCommandRequest('echo', false, 'e2e-req-1'));
    });
    expect(cmdResult.status).toBe('ok');
    expect(cmdResult.stdout).toContain('e2e-ok');

    ws.close();
  }, 30_000);
});
