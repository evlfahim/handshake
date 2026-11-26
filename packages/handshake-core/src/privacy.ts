import { readFile, writeFile, mkdir, appendFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import type { ClipboardPayload } from './clipboard.js';
import type { AuditEntry } from './commands.js';

/** True if host is a loopback or private/link-local address (no public/cloud hosts). */
export function isLocalHost(host: string): boolean {
  const h = host.trim().toLowerCase();
  if (h === '0.0.0.0' || h === '::') return true;
  if (h === 'localhost' || h === '::1' || h === '[::1]') return true;
  if (h.startsWith('fe80:') || h.startsWith('fc') || h.startsWith('fd')) return true;
  const m = h.match(/^(\d+)\.(\d+)\.(\d+)\.(\d+)$/);
  if (m) {
    const [a, b] = [Number(m[1]), Number(m[2])];
    if (a === 127) return true;
    if (a === 10) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 169 && b === 254) return true;
  }
  return false;
}

/** Throws if host is not local — enforces no-cloud policy. */
export function assertLocalHost(host: string): void {
  if (!isLocalHost(host)) throw new Error(`no-cloud policy: host "${host}" is not a local/LAN address`);
}

/** Clipboard history with auto-expiry. */
export class ClipboardHistory {
  private entries: ClipboardPayload[] = [];
  constructor(private maxAgeMs = 24 * 60 * 60 * 1000, private now: () => number = Date.now) {}

  add(payload: ClipboardPayload): void {
    this.prune();
    this.entries.push({ ...payload });
    if (this.entries.length > 100) this.entries = this.entries.slice(-100);
  }

  prune(): void {
    const cutoff = this.now() - this.maxAgeMs;
    this.entries = this.entries.filter((e) => e.timestamp >= cutoff);
  }

  list(): ClipboardPayload[] {
    this.prune();
    return [...this.entries];
  }

  clear(): void { this.entries = []; }
}

/** In-memory revocation list for session tokens (optionally persisted). */
export class RevocationList {
  private revoked = new Set<string>();
  constructor(private persistPath?: string) {}

  async load(): Promise<void> {
    if (!this.persistPath) return;
    try {
      const raw = await readFile(this.persistPath, 'utf8');
      const arr = JSON.parse(raw);
      if (Array.isArray(arr)) for (const t of arr) if (typeof t === 'string') this.revoked.add(t);
    } catch { /* none yet */ }
  }

  async revoke(token: string): Promise<void> {
    this.revoked.add(token);
    await this.persist();
  }

  isRevoked(token: string): boolean { return this.revoked.has(token); }

  private async persist(): Promise<void> {
    if (!this.persistPath) return;
    try {
      await mkdir(dirname(this.persistPath), { recursive: true });
      await writeFile(this.persistPath, JSON.stringify([...this.revoked], null, 2), { mode: 0o600 });
    } catch { /* best effort */ }
  }
}

/** Read + prune the JSONL audit log. */
export async function readAuditLog(path: string): Promise<AuditEntry[]> {
  try {
    const raw = await readFile(path, 'utf8');
    return raw.split('\n').filter(Boolean).map((l) => JSON.parse(l)).filter((e) => e && typeof e.requestId === 'string');
  } catch { return []; }
}

export async function pruneAuditLog(path: string, maxAgeMs: number, now = Date.now()): Promise<number> {
  const entries = await readAuditLog(path);
  const cutoff = now - maxAgeMs;
  const kept = entries.filter((e) => e.timestamp >= cutoff);
  const removed = entries.length - kept.length;
  if (removed > 0) {
    await mkdir(dirname(path), { recursive: true });
    await writeFile(path, kept.map((e) => JSON.stringify(e)).join('\n') + (kept.length ? '\n' : ''), { mode: 0o600 });
  }
  return removed;
}

/** Append a privacy-relevant event to the audit log (e.g. revocation). */
export async function auditPrivacyEvent(path: string, event: string, detail: string): Promise<void> {
  try {
    await mkdir(dirname(path), { recursive: true });
    await appendFile(path, JSON.stringify({ requestId: 'privacy', id: event, status: 'ok', timestamp: Date.now(), durationMs: 0, exitCode: null, detail }) + '\n', { mode: 0o600 });
  } catch { /* best effort */ }
}
