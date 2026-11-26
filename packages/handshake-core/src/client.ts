import WebSocket from 'ws';
import type { SessionToken } from './tokens.js';

export interface HandshakeClientOptions {
  url: string; // e.g. wss://127.0.0.1:47822/ws
  token: SessionToken;
  caCert: string;
}

export function connectHandshakeClient(opts: HandshakeClientOptions): Promise<WebSocket> {
  return new Promise((resolve, reject) => {
    const url = new URL(opts.url);
    url.searchParams.set('token', opts.token.token);
    url.searchParams.set('issuedAt', String(opts.token.issuedAt));
    url.searchParams.set('expiresAt', String(opts.token.expiresAt));
    const ws = new WebSocket(url, {
      ca: opts.caCert,
      rejectUnauthorized: true
    });
    ws.once('open', () => resolve(ws));
    ws.once('error', reject);
    ws.once('close', (code) => reject(new Error(`connection closed before open (code ${code})`)));
  });
}
