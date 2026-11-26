import { randomBytes } from 'node:crypto';
import { createSessionToken, isTokenValid, type SessionToken } from './tokens.js';

export const DISCOVERY_PORT = 47821;
export const DISCOVERY_MAGIC = 'HANDSHAKE-DISCOVERY';
export const PAIRING_MAGIC = 'HANDSHAKE-PAIRING';
export const MDNS_GROUP = '224.0.0.251';
export const MDNS_PORT = 5353;
export const MDNS_SERVICE = '_handshake._tcp.local';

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

// ---- Pairing handshake ----

export interface PairingRequest {
  magic: typeof PAIRING_MAGIC;
  kind: 'request';
  nonce: string;
  deviceName: string;
  timestamp: number;
}

export interface PairingResponse {
  magic: typeof PAIRING_MAGIC;
  kind: 'response';
  nonce: string;
  deviceName: string;
  token: string;
  issuedAt: number;
  expiresAt: number;
}

export function createPairingRequest(deviceName: string, now = Date.now()): PairingRequest {
  return { magic: PAIRING_MAGIC, kind: 'request', nonce: randomBytes(12).toString('base64url'), deviceName, timestamp: now };
}

export function createPairingResponse(req: PairingRequest, ttlMs = 60_000, now = Date.now()): PairingResponse {
  const t = createSessionToken(ttlMs, now);
  return { magic: PAIRING_MAGIC, kind: 'response', nonce: req.nonce, deviceName: 'host', token: t.token, issuedAt: t.issuedAt, expiresAt: t.expiresAt };
}

export function verifyPairingResponse(req: PairingRequest, res: PairingResponse, now = Date.now()): SessionToken | null {
  if (res?.magic !== PAIRING_MAGIC || res.kind !== 'response') return null;
  if (res.nonce !== req.nonce) return null;
  if (typeof res.token !== 'string' || res.token.length < 10) return null;
  const token: SessionToken = { token: res.token, issuedAt: res.issuedAt, expiresAt: res.expiresAt };
  if (!isTokenValid(token, now)) return null;
  return token;
}

export function encodePairing(msg: PairingRequest | PairingResponse): Buffer {
  return Buffer.from(JSON.stringify(msg), 'utf8');
}

export function decodePairing(buf: Buffer): PairingRequest | PairingResponse | null {
  try {
    const obj = JSON.parse(buf.toString('utf8'));
    if (obj?.magic !== PAIRING_MAGIC) return null;
    if (obj.kind !== 'request' && obj.kind !== 'response') return null;
    if (typeof obj.nonce !== 'string') return null;
    return obj as PairingRequest | PairingResponse;
  } catch {
    return null;
  }
}

// ---- Minimal mDNS announcement (encode/decode, no live multicast here) ----

function writeU16(buf: Buffer, off: number, v: number) { buf.writeUInt16BE(v, off); }
function writeU32(buf: Buffer, off: number, v: number) { buf.writeUInt32BE(v, off); }

function encodeName(name: string): Buffer {
  const parts = name.split('.');
  const out: number[] = [];
  for (const p of parts) {
    const b = Buffer.from(p, 'utf8');
    out.push(b.length, ...b);
  }
  out.push(0);
  return Buffer.from(out);
}

function decodeName(buf: Buffer, off: number): { name: string; next: number } {
  const labels: string[] = [];
  let i = off;
  for (let guard = 0; guard < 32; guard++) {
    const len = buf[i];
    if (len === 0) return { name: labels.join('.'), next: i + 1 };
    if (len & 0xc0) { // compression pointer
      const ptr = ((len & 0x3f) << 8) | buf[i + 1];
      const sub = decodeName(buf, ptr);
      return { name: labels.join('.') + '.' + sub.name, next: i + 2 };
    }
    labels.push(buf.toString('utf8', i + 1, i + 1 + len));
    i += 1 + len;
  }
  return { name: labels.join('.'), next: i };
}

export interface MdnsAnnouncement {
  service: string;
  host: string;
  port: number;
  deviceName: string;
}

export function encodeMdnsAnnouncement(a: MdnsAnnouncement): Buffer {
  const serviceName = encodeName(a.service);
  const hostName = encodeName(a.host);
  const txt = Buffer.from(`device=${a.deviceName}`, 'utf8');
  const txtRdata = Buffer.concat([Buffer.from([txt.length]), txt]);
  const srvRdata = Buffer.concat([
    Buffer.alloc(2), Buffer.alloc(2),
    (() => { const b = Buffer.alloc(2); b.writeUInt16BE(a.port, 0); return b; })(),
    hostName
  ]);
  const parts: Buffer[] = [];
  const header = Buffer.alloc(12);
  header.writeUInt16BE(0x8400, 2);
  header.writeUInt16BE(3, 6);
  parts.push(header);
  // PTR
  const ptr = Buffer.alloc(10);
  ptr.writeUInt16BE(12, 0); ptr.writeUInt16BE(1, 2); ptr.writeUInt32BE(120, 4); ptr.writeUInt16BE(hostName.length, 8);
  parts.push(serviceName, ptr, hostName);
  // SRV
  const srv = Buffer.alloc(10);
  srv.writeUInt16BE(33, 0); srv.writeUInt16BE(1, 2); srv.writeUInt32BE(120, 4); srv.writeUInt16BE(srvRdata.length, 8);
  parts.push(serviceName, srv, srvRdata);
  // TXT
  const txtRec = Buffer.alloc(10);
  txtRec.writeUInt16BE(16, 0); txtRec.writeUInt16BE(1, 2); txtRec.writeUInt32BE(120, 4); txtRec.writeUInt16BE(txtRdata.length, 8);
  parts.push(hostName, txtRec, txtRdata);
  return Buffer.concat(parts);
}

export function decodeMdnsAnnouncement(buf: Buffer): MdnsAnnouncement | null {
  try {
    if (buf.length < 12) return null;
    const answers = buf.readUInt16BE(6);
    let off = 12;
    let service = '';
    let host = '';
    let port = 0;
    let deviceName = '';
    for (let i = 0; i < answers; i++) {
      const { name, next } = decodeName(buf, off);
      off = next;
      const type = buf.readUInt16BE(off);
      const rdlen = buf.readUInt16BE(off + 8);
      off += 10;
      const rdata = buf.subarray(off, off + rdlen);
      off += rdlen;
      if (type === 12) { // PTR
        service = name;
        const { name: target } = decodeName(rdata, 0);
        host = target;
      } else if (type === 33) { // SRV
        const p = rdata.readUInt16BE(4);
        port = p;
      } else if (type === 16) { // TXT
        const txt = rdata.toString('utf8');
        const m = txt.match(/device=([^\0]*)/);
        if (m) deviceName = m[1];
      }
    }
    if (!service || !host) return null;
    return { service, host, port, deviceName };
  } catch {
    return null;
  }
}
