import { randomBytes } from 'node:crypto';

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
