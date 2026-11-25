import { randomBytes } from 'node:crypto';

export const HANDSHAKE_VERSION = '0.1.0';
export const PROTOCOL_VERSION = 1;
export const DISCOVERY_PORT = 47821;
export const DISCOVERY_MAGIC = 'HANDSHAKE-DISCOVERY';

export interface DiscoveryMessage {
  magic: typeof DISCOVERY_MAGIC;
  version: number;
  deviceName: string;
  port: number;
}

export function encodeDiscovery(msg: Omit<DiscoveryMessage, 'magic'>): Buffer {
  return Buffer.from(JSON.stringify({ magic: DISCOVERY_MAGIC, ...msg }), 'utf8');
}

export function decodeDiscovery(buf: Buffer): DiscoveryMessage | null {
  try {
    const obj = JSON.parse(buf.toString('utf8'));
    if (obj?.magic !== DISCOVERY_MAGIC) return null;
    if (typeof obj.port !== 'number' || typeof obj.deviceName !== 'string') return null;
    return obj as DiscoveryMessage;
  } catch {
    return null;
  }
}

export interface SessionToken {
  token: string;
  issuedAt: number;
  expiresAt: number;
}

export function createSessionToken(ttlMs = 60_000, now = Date.now()): SessionToken {
  return {
    token: randomBytes(24).toString('base64url'),
    issuedAt: now,
    expiresAt: now + ttlMs
  };
}

export function isTokenValid(t: SessionToken, now = Date.now()): boolean {
  return now >= t.issuedAt && now < t.expiresAt;
}

export interface ClipboardPayload {
  id: string;
  text?: string;
  imageBase64?: string;
  mimeType?: string;
  timestamp: number;
  origin: 'local' | 'remote';
}

export function resolveClipboardConflict(local: ClipboardPayload, remote: ClipboardPayload): ClipboardPayload {
  return remote.timestamp > local.timestamp ? remote : local;
}

export interface CommandSpec {
  id: string;
  label: string;
  command: string;
  args: string[];
  requiresConfirmation: boolean;
}

export function isCommandAllowed(spec: CommandSpec, allowlist: CommandSpec[]): boolean {
  return allowlist.some((a) => a.id === spec.id && a.command === spec.command && JSON.stringify(a.args) === JSON.stringify(spec.args));
}

export interface TransferChunk {
  transferId: string;
  index: number;
  total: number;
  data: string; // base64
}

export function chunkSize(totalBytes: number, chunkBytes = 64 * 1024): number {
  return Math.max(1, Math.ceil(totalBytes / chunkBytes));
}
