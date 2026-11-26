import { createServer, type Server as HttpsServer } from 'node:https';
import { WebSocketServer, WebSocket } from 'ws';
import { ensureCerts, type CertBundle } from './tls.js';
import { isTokenValid, type SessionToken } from './tokens.js';
import { assertLocalHost } from './privacy.js';

export interface HandshakeServerOptions {
  certDir: string;
  port: number;
  host?: string;
  commonName?: string;
  altNames?: string[];
  onConnection?: (ws: WebSocket, token: SessionToken) => void;
  onClose?: (ws: WebSocket) => void;
  /** If set, only connections presenting this exact token are accepted. */
  expectedToken?: string;
  /** Optional revocation check — return true to reject a token. */
  isRevoked?: (token: string) => boolean;
}

export interface HandshakeServer {
  port: number;
  certs: CertBundle;
  close: () => Promise<void>;
  wss: WebSocketServer;
}

export function startHandshakeServer(opts: HandshakeServerOptions): Promise<HandshakeServer> {
  assertLocalHost(opts.host ?? '0.0.0.0');
  const certs = ensureCerts(opts.certDir, opts.commonName ?? 'localhost', opts.altNames);
  const server: HttpsServer = createServer({
    cert: certs.serverCert,
    key: certs.serverKey,
    ca: certs.caCert
  });
  const wss = new WebSocketServer({
    server,
    path: '/ws',
    verifyClient: (info, done) => {
      try {
        const url = new URL(info.req.url ?? '/ws', 'http://localhost');
        const tokenStr = url.searchParams.get('token');
        const issuedAt = Number(url.searchParams.get('issuedAt') ?? 0);
        const expiresAt = Number(url.searchParams.get('expiresAt') ?? 0);
        const token: SessionToken = { token: tokenStr ?? '', issuedAt, expiresAt };
        if (!tokenStr || tokenStr.length < 20 || !isTokenValid(token)) return done(false, 401, 'unauthorized');
        if (opts.expectedToken && tokenStr !== opts.expectedToken) return done(false, 401, 'unauthorized');
        if (opts.isRevoked?.(tokenStr)) return done(false, 401, 'unauthorized');
        done(true);
      } catch {
        done(false, 401, 'unauthorized');
      }
    }
  });

  wss.on('connection', (ws, req) => {
    const url = new URL(req.url ?? '/ws', 'http://localhost');
    const token: SessionToken = {
      token: url.searchParams.get('token') ?? '',
      issuedAt: Number(url.searchParams.get('issuedAt') ?? 0),
      expiresAt: Number(url.searchParams.get('expiresAt') ?? 0)
    };
    opts.onConnection?.(ws, token);
    ws.on('close', () => opts.onClose?.(ws));
  });

  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(opts.port, opts.host ?? '0.0.0.0', () => {
      const addr = server.address();
      const port = typeof addr === 'object' && addr ? addr.port : opts.port;
      resolve({
        port,
        certs,
        wss,
        close: () => new Promise<void>((res) => {
          for (const c of wss.clients) c.terminate();
          wss.close(() => server.close(() => res()));
        })
      });
    });
  });
}
