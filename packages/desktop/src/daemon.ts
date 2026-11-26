import {
  startHandshakeServer,
  ClipboardSync,
  CommandRunner,
  loadAllowlist,
  encodeClipboardMessage,
  encodeCommandResult,
  decodeCommandRequest,
  decodeTransferMessage,
  encodeTransferMessage,
  TransferSender,
  TransferReceiver,
  resolveTransferPath,
  buildResumeMessage,
  createSessionToken,
  ClipboardHistory,
  RevocationList,
  pruneAuditLog,
  auditPrivacyEvent,
  assertLocalHost,
  type SessionToken,
  type ClipboardPayload,
  type CommandSpec,
  type TransferMeta,
  type TransferChunkMessage
} from 'handshake-core';
import type { WebSocket } from 'ws';
import { FileClipboardSource } from './clipboard-source.js';
import { randomBytes } from 'node:crypto';
import { networkInterfaces } from 'node:os';
import { readFile, mkdir, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';

export interface DaemonOptions {
  dataDir: string;
  port?: number;
  host?: string;
  deviceName?: string;
  pollIntervalMs?: number;
  transferDir?: string;
  allowlistPath?: string;
  auditLogPath?: string;
  historyMaxAgeMs?: number;
  auditMaxAgeMs?: number;
  onLog?: (msg: string) => void;
}

export interface Daemon {
  port: number;
  certs: { caCert: string };
  token: SessionToken;
  history: ClipboardHistory;
  revocations: RevocationList;
  revokeToken: (token: string) => Promise<void>;
  close: () => Promise<void>;
}

interface PendingTransfer {
  receiver: TransferReceiver | null;
  sender: TransferSender | null;
  direction: 'upload' | 'download';
  filePath: string;
}

export async function startDaemon(opts: DaemonOptions): Promise<Daemon> {
  const log = opts.onLog ?? (() => {});
  const dataDir = opts.dataDir;
  const transferDir = opts.transferDir ?? join(dataDir, 'transfers');
  const allowlistPath = opts.allowlistPath ?? join(dataDir, 'allowlist.json');
  const auditLogPath = opts.auditLogPath ?? join(dataDir, 'audit.log');
  await mkdir(dataDir, { recursive: true });
  await mkdir(transferDir, { recursive: true });
  assertLocalHost(opts.host ?? '0.0.0.0');

  const history = new ClipboardHistory(opts.historyMaxAgeMs ?? 24 * 60 * 60 * 1000);
  const revocations = new RevocationList(join(dataDir, 'revoked.json'));
  await revocations.load();
  await pruneAuditLog(auditLogPath, opts.auditMaxAgeMs ?? 30 * 24 * 60 * 60 * 1000);

  const token = createSessionToken(5 * 60_000);
  const clipboardSource = new FileClipboardSource(join(dataDir, 'clipboard.json'));
  const clients = new Set<WebSocket>();

  const broadcast = (msg: string) => {
    for (const ws of clients) {
      if (ws.readyState === ws.OPEN) ws.send(msg);
    }
  };

  const clipboardSync = new ClipboardSync({
    source: clipboardSource,
    broadcast: (payload) => broadcast(encodeClipboardMessage(payload)),
    pollIntervalMs: opts.pollIntervalMs ?? 500,
    onLocalChanged: (p) => { history.add(p); log(`clipboard changed (${p.text ? p.text.length + ' chars' : 'image'})`); },
    onRemoteApplied: (p) => { history.add(p); log(`clipboard applied from phone (${p.text ? p.text.length + ' chars' : 'image'})`); }
  });

  let allowlist = await loadAllowlist(allowlistPath);
  const runner = new CommandRunner({ allowlist, auditLogPath });

  const transfers = new Map<string, PendingTransfer>();

  const lanAltNames = ['localhost', '127.0.0.1'];
  for (const ifaces of Object.values(networkInterfaces())) {
    for (const i of ifaces ?? []) {
      if (i.family === 'IPv4' && !i.internal) lanAltNames.push(i.address);
    }
  }
  const server = await startHandshakeServer({
    certDir: join(dataDir, 'certs'),
    port: opts.port ?? 47822,
    host: opts.host ?? '0.0.0.0',
    altNames: lanAltNames,
    expectedToken: token.token,
    isRevoked: (t) => revocations.isRevoked(t),
    onConnection: (ws) => {
      clients.add(ws);
      log('phone connected');
      ws.on('message', (raw) => void handleMessage(ws, raw.toString()));
      ws.on('close', () => { clients.delete(ws); log('phone disconnected'); });
      ws.on('error', () => { clients.delete(ws); });
    }
  });

  clipboardSync.start();

  async function handleMessage(ws: WebSocket, raw: string): Promise<void> {
    let obj: any;
    try { obj = JSON.parse(raw); } catch { return; }
    if (!obj || typeof obj !== 'object') return;

    if (obj.magic === 'HANDSHAKE-CLIPBOARD') {
      await clipboardSync.handleMessage(raw);
      return;
    }

    if (obj.magic === 'HANDSHAKE-COMMAND' && obj.type === 'request') {
      const req = decodeCommandRequest(raw);
      if (!req) return;
      const result = await runner.request(req.id, req.confirmed, req.requestId);
      if (ws.readyState === ws.OPEN) ws.send(encodeCommandResult(result));
      return;
    }

    if (obj.magic === 'HANDSHAKE-PRIVACY') {
      if (obj.type === 'history') {
        if (ws.readyState === ws.OPEN) ws.send(JSON.stringify({ magic: 'HANDSHAKE-PRIVACY', type: 'history', entries: history.list() }));
      } else if (obj.type === 'revoke') {
        await revokeToken(token.token);
        if (ws.readyState === ws.OPEN) ws.send(JSON.stringify({ magic: 'HANDSHAKE-PRIVACY', type: 'revoked' }));
        setTimeout(() => { try { ws.close(); } catch { /* ignore */ } }, 100);
      }
      return;
    }

    if (obj.magic === 'HANDSHAKE-TRANSFER') {
      const msg = decodeTransferMessage(raw);
      if (!msg) return;
      await handleTransfer(ws, msg);
      return;
    }
  }

  async function handleTransfer(ws: WebSocket, msg: TransferChunkMessage): Promise<void> {
    if (msg.type === 'offer' && msg.meta) {
      const meta = msg.meta as TransferMeta;
      if (meta.direction === 'upload') {
        // phone → laptop: receive chunks
        const receiver = new TransferReceiver(meta);
        let filePath: string;
        try { filePath = resolveTransferPath(transferDir, meta.fileName); }
        catch (err) { log(`rejected unsafe file name: ${err}`); return; }
        transfers.set(meta.transferId, { receiver, sender: null, direction: 'upload', filePath });
        log(`incoming file: ${meta.fileName} (${meta.size} bytes)`);
        if (ws.readyState === ws.OPEN) ws.send(encodeTransferMessage({ magic: 'HANDSHAKE-TRANSFER', type: 'resume', transferId: meta.transferId, received: [] }));
      } else {
        // laptop → phone: send chunks
        let filePath: string;
        try { filePath = resolveTransferPath(transferDir, meta.fileName); }
        catch (err) { log(`rejected unsafe file name: ${err}`); return; }
        try {
          const sender = await TransferSender.fromFile(filePath, 'download');
          transfers.set(meta.transferId, { receiver: null, sender, direction: 'download', filePath });
          if (ws.readyState === ws.OPEN) ws.send(encodeTransferMessage({ magic: 'HANDSHAKE-TRANSFER', type: 'offer', transferId: meta.transferId, meta: sender.meta }));
        } catch (err) {
          log(`download failed: ${err}`);
        }
      }
      return;
    }

    if (msg.type === 'resume') {
      const pending = transfers.get(msg.transferId);
      if (!pending) return;
      if (pending.direction === 'download' && pending.sender) {
        const skip = new Set(msg.received ?? []);
        for (const chunk of pending.sender.chunks(skip)) {
          if (ws.readyState !== ws.OPEN) return;
          ws.send(encodeTransferMessage({ magic: 'HANDSHAKE-TRANSFER', type: 'chunk', transferId: msg.transferId, index: chunk.index, dataBase64: chunk.dataBase64 }));
        }
        if (ws.readyState === ws.OPEN) ws.send(encodeTransferMessage({ magic: 'HANDSHAKE-TRANSFER', type: 'complete', transferId: msg.transferId }));
      }
      return;
    }

    if (msg.type === 'chunk' && msg.transferId && typeof msg.index === 'number' && msg.dataBase64) {
      const pending = transfers.get(msg.transferId);
      if (!pending || pending.direction !== 'upload' || !pending.receiver) return;
      const ok = pending.receiver.addChunk(msg.index, msg.dataBase64);
      if (ws.readyState === ws.OPEN) ws.send(encodeTransferMessage({ magic: 'HANDSHAKE-TRANSFER', type: 'ack', transferId: msg.transferId, index: msg.index }));
      if (pending.receiver.isComplete) {
        try {
          await pending.receiver.writeTo(pending.filePath);
          log(`received file: ${pending.filePath}`);
          if (ws.readyState === ws.OPEN) ws.send(encodeTransferMessage({ magic: 'HANDSHAKE-TRANSFER', type: 'complete', transferId: msg.transferId }));
        } catch (err) {
          log(`transfer failed: ${err}`);
        }
        transfers.delete(msg.transferId);
      }
      return;
    }

    if (msg.type === 'complete') {
      transfers.delete(msg.transferId);
      return;
    }
  }

  const revokeToken = async (t: string) => {
    await revocations.revoke(t);
    await auditPrivacyEvent(auditLogPath, 'pairing-revoked', t.slice(0, 8));
    log('pairing revoked');
  };

  return {
    port: server.port,
    certs: server.certs,
    token,
    history,
    revocations,
    revokeToken,
    close: async () => {
      clipboardSync.stop();
      await server.close();
    }
  };
}
