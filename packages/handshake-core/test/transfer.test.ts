import { describe, it, expect, afterEach } from 'vitest';
import { mkdtempSync, rmSync, writeFileSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomBytes } from 'node:crypto';
import {
  TransferSender, TransferReceiver, encodeTransferMessage, decodeTransferMessage,
  buildResumeMessage, chunkSize, sha256Hex, sanitizeFileName, resolveTransferPath
} from '../src/transfer.js';
import { startHandshakeServer } from '../src/server.js';
import { connectHandshakeClient } from '../src/client.js';
import { createSessionToken } from '../src/tokens.js';
import type { WebSocket } from 'ws';

const dirs: string[] = [];
afterEach(() => { while (dirs.length) rmSync(dirs.pop()!, { recursive: true, force: true }); });

function tmpDir(prefix: string): string {
  const d = mkdtempSync(join(tmpdir(), prefix));
  dirs.push(d);
  return d;
}

describe('transfer chunking', () => {
  it('chunks a file and reassembles with checksum verification', async () => {
    const dir = tmpDir('hs-xfer-');
    const file = join(dir, 'sample.bin');
    const data = randomBytes(200 * 1024);
    writeFileSync(file, data);
    const sender = await TransferSender.fromFile(file, 'upload', 32 * 1024);
    expect(sender.meta.totalChunks).toBe(Math.ceil(data.length / (32 * 1024)));
    expect(chunkSize(data.length, 32 * 1024)).toBe(sender.meta.totalChunks);

    const receiver = new TransferReceiver(sender.meta);
    for (const c of sender.chunks()) {
      expect(receiver.addChunk(c.index, c.dataBase64)).toBe(true);
    }
    expect(receiver.isComplete).toBe(true);
    expect(receiver.verify()).toBe(true);
    const out = join(dir, 'out.bin');
    await receiver.writeTo(out);
    expect(readFileSync(out).equals(data)).toBe(true);
  });

  it('supports resume: sender skips already-received chunks', async () => {
    const dir = tmpDir('hs-xfer-');
    const file = join(dir, 'sample.bin');
    writeFileSync(file, randomBytes(100 * 1024));
    const sender = await TransferSender.fromFile(file, 'upload', 32 * 1024);
    const receiver = new TransferReceiver(sender.meta);
    for (const c of sender.chunks().slice(0, 2)) receiver.addChunk(c.index, c.dataBase64);
    const resumeMsg = buildResumeMessage(receiver);
    const skip = new Set(resumeMsg.received);
    const remaining = sender.chunks(skip);
    expect(remaining.length).toBe(sender.meta.totalChunks - 2);
    for (const c of remaining) receiver.addChunk(c.index, c.dataBase64);
    expect(receiver.verify()).toBe(true);
  });

  it('encodes/decodes transfer messages', () => {
    const msg = { magic: 'HANDSHAKE-TRANSFER' as const, type: 'offer' as const, transferId: 'abc' };
    const decoded = decodeTransferMessage(encodeTransferMessage(msg));
    expect(decoded?.transferId).toBe('abc');
    expect(decodeTransferMessage('not json')).toBeNull();
  });
});

describe('file transfer over localhost TLS WebSocket', () => {
  it('sends a sample file client->server with progress and resume', async () => {
    const dir = tmpDir('hs-xfer-srv-');
    const file = join(dir, 'payload.bin');
    const data = randomBytes(150 * 1024);
    writeFileSync(file, data);

    let receiver: TransferReceiver | null = null;
    const srv = await startHandshakeServer({
      certDir: join(dir, 'certs'),
      port: 0,
      host: '127.0.0.1',
      onConnection: (ws: WebSocket) => {
        ws.on('message', (raw) => {
          const msg = decodeTransferMessage(String(raw));
          if (!msg) return;
          if (msg.type === 'offer' && msg.meta) {
            receiver = new TransferReceiver(msg.meta);
            ws.send(encodeTransferMessage({ magic: 'HANDSHAKE-TRANSFER', type: 'resume', transferId: msg.transferId, received: [] }));
          } else if (msg.type === 'chunk' && msg.index !== undefined && msg.dataBase64) {
            receiver?.addChunk(msg.index, msg.dataBase64);
            ws.send(encodeTransferMessage({ magic: 'HANDSHAKE-TRANSFER', type: 'ack', transferId: msg.transferId, index: msg.index }));
          } else if (msg.type === 'complete') {
            ws.send(encodeTransferMessage({ magic: 'HANDSHAKE-TRANSFER', type: 'complete', transferId: msg.transferId, sha256: msg.sha256 }));
          }
        });
      }
    });

    try {
      const token = createSessionToken(60_000);
      const ws = await connectHandshakeClient({
        url: `wss://127.0.0.1:${srv.port}/ws`,
        token,
        caCert: srv.certs.caCert
      });

      const sender = await TransferSender.fromFile(file, 'upload', 32 * 1024);
      const progress: number[] = [];

      const done = new Promise<void>((resolve, reject) => {
        ws.on('message', (raw) => {
          const msg = decodeTransferMessage(String(raw));
          if (!msg) return;
          if (msg.type === 'resume') {
            const skip = new Set(msg.received ?? []);
            const remaining = sender.chunks(skip);
            for (const c of remaining) {
              ws.send(encodeTransferMessage({ magic: 'HANDSHAKE-TRANSFER', type: 'chunk', transferId: sender.meta.transferId, index: c.index, dataBase64: c.dataBase64 }));
            }
            ws.send(encodeTransferMessage({ magic: 'HANDSHAKE-TRANSFER', type: 'complete', transferId: sender.meta.transferId, sha256: sha256Hex(data) }));
          } else if (msg.type === 'ack') {
            progress.push((msg.index ?? 0) + 1);
          } else if (msg.type === 'complete') {
            void (async () => {
              expect(receiver!.verify()).toBe(true);
              const out = join(dir, 'received.bin');
              await receiver!.writeTo(out);
              expect(readFileSync(out).equals(data)).toBe(true);
              resolve();
            })().catch(reject);
          }
        });
        ws.on('error', reject);
      });

      ws.send(encodeTransferMessage({ magic: 'HANDSHAKE-TRANSFER', type: 'offer', transferId: sender.meta.transferId, meta: sender.meta }));
      await done;
      expect(progress.length).toBeGreaterThan(0);
      ws.close();
    } finally {
      await srv.close();
    }
  });
});

describe('path sanitization', () => {
  it('sanitizes traversal file names to basename', () => {
    expect(sanitizeFileName('../../etc/passwd')).toBe('passwd');
    expect(sanitizeFileName('..\\..\\win.ini')).toBe('win.ini');
    expect(sanitizeFileName('a/b/c.txt')).toBe('c.txt');
  });
  it('rejects empty/dot names', () => {
    expect(() => sanitizeFileName('')).toThrow();
    expect(() => sanitizeFileName('..')).toThrow();
    expect(() => sanitizeFileName('.')).toThrow();
  });
  it('resolveTransferPath confines to transferDir', () => {
    const dir = '/tmp/hs-test-dir';
    expect(resolveTransferPath(dir, '../../pwned.txt')).toBe(join(dir, 'pwned.txt'));
    expect(() => resolveTransferPath(dir, '..')).toThrow();
  });
});
