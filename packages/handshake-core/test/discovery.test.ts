import { describe, it, expect } from 'vitest';
import {
  createPairingRequest, createPairingResponse, verifyPairingResponse,
  encodePairing, decodePairing,
  encodeMdnsAnnouncement, decodeMdnsAnnouncement,
  encodeDiscovery, decodeDiscovery
} from '../src/index.js';

describe('pairing handshake', () => {
  it('issues a short-lived token that verifies', () => {
    const req = createPairingRequest('phone', 1000);
    const res = createPairingResponse(req, 5000, 1000);
    const tok = verifyPairingResponse(req, res, 2000);
    expect(tok).not.toBeNull();
    expect(tok!.token).toBe(res.token);
    expect(verifyPairingResponse(req, res, 7000)).toBeNull();
  });
  it('rejects mismatched nonce', () => {
    const req = createPairingRequest('phone', 1000);
    const res = createPairingResponse(req, 5000, 1000);
    const other = createPairingRequest('phone', 1000);
    expect(verifyPairingResponse(other, res, 2000)).toBeNull();
  });
  it('round-trips pairing messages', () => {
    const req = createPairingRequest('phone');
    const decoded = decodePairing(encodePairing(req));
    expect(decoded?.kind).toBe('request');
    expect(decoded?.nonce).toBe(req.nonce);
  });
});

describe('mDNS announcement', () => {
  it('encodes and decodes', () => {
    const buf = encodeMdnsAnnouncement({ service: '_handshake._tcp.local', host: 'laptop.local', port: 47821, deviceName: 'laptop' });
    const decoded = decodeMdnsAnnouncement(buf);
    expect(decoded).not.toBeNull();
    expect(decoded!.service).toBe('_handshake._tcp.local');
    expect(decoded!.host).toBe('laptop.local');
    expect(decoded!.port).toBe(47821);
    expect(decoded!.deviceName).toBe('laptop');
  });
  it('rejects garbage', () => {
    expect(decodeMdnsAnnouncement(Buffer.from('x'))).toBeNull();
  });
});

describe('discovery', () => {
  it('still round-trips', () => {
    const d = decodeDiscovery(encodeDiscovery({ version: 1, deviceName: 'a', port: 1 }));
    expect(d?.deviceName).toBe('a');
  });
});
