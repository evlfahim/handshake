import { execFile } from 'node:child_process';
import { readFile, writeFile, appendFile, mkdir } from 'node:fs/promises';
import { dirname } from 'node:path';
import { randomBytes } from 'node:crypto';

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

export const COMMAND_MAGIC = 'HANDSHAKE-COMMAND';

export interface CommandRequestMessage {
  magic: typeof COMMAND_MAGIC;
  type: 'request';
  id: string;
  confirmed: boolean;
  requestId: string;
}

export interface CommandResultMessage {
  magic: typeof COMMAND_MAGIC;
  type: 'result';
  requestId: string;
  id: string;
  status: 'ok' | 'denied' | 'pending-confirmation' | 'error';
  stdout: string;
  stderr: string;
  exitCode: number | null;
  durationMs: number;
  timestamp: number;
}

export function encodeCommandRequest(id: string, confirmed: boolean, requestId = randomBytes(8).toString('base64url')): string {
  return JSON.stringify({ magic: COMMAND_MAGIC, type: 'request', id, confirmed, requestId });
}

export function decodeCommandRequest(raw: string): CommandRequestMessage | null {
  try {
    const obj = JSON.parse(raw);
    if (obj?.magic !== COMMAND_MAGIC || obj?.type !== 'request') return null;
    if (typeof obj.id !== 'string' || typeof obj.confirmed !== 'boolean' || typeof obj.requestId !== 'string') return null;
    return obj as CommandRequestMessage;
  } catch {
    return null;
  }
}

export function encodeCommandResult(r: Omit<CommandResultMessage, 'magic'>): string {
  return JSON.stringify({ ...r, magic: COMMAND_MAGIC });
}

export function decodeCommandResult(raw: string): CommandResultMessage | null {
  try {
    const obj = JSON.parse(raw);
    if (obj?.magic !== COMMAND_MAGIC || obj?.type !== 'result') return null;
    if (typeof obj.requestId !== 'string' || typeof obj.id !== 'string') return null;
    return obj as CommandResultMessage;
  } catch {
    return null;
  }
}

export interface AuditEntry {
  requestId: string;
  id: string;
  status: CommandResultMessage['status'];
  timestamp: number;
  durationMs: number;
  exitCode: number | null;
}

export async function loadAllowlist(path: string): Promise<CommandSpec[]> {
  try {
    const raw = await readFile(path, 'utf8');
    const obj = JSON.parse(raw);
    if (!Array.isArray(obj)) return [];
    return obj.filter((s) => s && typeof s.id === 'string' && typeof s.command === 'string' && Array.isArray(s.args));
  } catch {
    return [];
  }
}

export async function saveAllowlist(path: string, list: CommandSpec[]): Promise<void> {
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, JSON.stringify(list, null, 2), { mode: 0o600 });
}

export type ExecFn = (command: string, args: string[], timeoutMs: number) => Promise<{ stdout: string; stderr: string; exitCode: number | null }>;

const defaultExec: ExecFn = (command, args, timeoutMs) =>
  new Promise((resolve) => {
    execFile(command, args, { timeout: timeoutMs, maxBuffer: 1024 * 1024 }, (err, stdout, stderr) => {
      const code = err && typeof err.code === 'number' ? err.code : err ? 1 : 0;
      resolve({ stdout: String(stdout ?? ''), stderr: String(stderr ?? ''), exitCode: err ? code : 0 });
    });
  });

export interface CommandRunnerOptions {
  allowlist: CommandSpec[];
  auditLogPath?: string;
  timeoutMs?: number;
  exec?: ExecFn;
  now?: () => number;
}

export class CommandRunner {
  constructor(private opts: CommandRunnerOptions) {}

  setAllowlist(list: CommandSpec[]): void {
    this.opts.allowlist = list;
  }

  findSpec(id: string): CommandSpec | undefined {
    return this.opts.allowlist.find((s) => s.id === id);
  }

  async request(id: string, confirmed: boolean, requestId = randomBytes(8).toString('base64url')): Promise<CommandResultMessage> {
    const now = this.opts.now?.() ?? Date.now();
    const spec = this.findSpec(id);
    const base = { requestId, id, timestamp: now };
    if (!spec) {
      const r: CommandResultMessage = { ...base, magic: COMMAND_MAGIC, type: 'result', status: 'denied', stdout: '', stderr: 'command not in allowlist', exitCode: null, durationMs: 0 };
      await this.audit(r);
      return r;
    }
    if (spec.requiresConfirmation && !confirmed) {
      const r: CommandResultMessage = { ...base, magic: COMMAND_MAGIC, type: 'result', status: 'pending-confirmation', stdout: '', stderr: 'confirmation required', exitCode: null, durationMs: 0 };
      await this.audit(r);
      return r;
    }
    const start = Date.now();
    try {
      const exec = this.opts.exec ?? defaultExec;
      const { stdout, stderr, exitCode } = await exec(spec.command, spec.args, this.opts.timeoutMs ?? 30_000);
      const status = exitCode === 0 ? 'ok' : 'error';
      const r: CommandResultMessage = { ...base, magic: COMMAND_MAGIC, type: 'result', status, stdout, stderr, exitCode, durationMs: Date.now() - start };
      await this.audit(r);
      return r;
    } catch (err) {
      const r: CommandResultMessage = { ...base, magic: COMMAND_MAGIC, type: 'result', status: 'error', stdout: '', stderr: String(err), exitCode: null, durationMs: Date.now() - start };
      await this.audit(r);
      return r;
    }
  }

  private async audit(r: CommandResultMessage): Promise<void> {
    if (!this.opts.auditLogPath) return;
    const entry: AuditEntry = { requestId: r.requestId, id: r.id, status: r.status, timestamp: r.timestamp, durationMs: r.durationMs, exitCode: r.exitCode };
    try {
      await mkdir(dirname(this.opts.auditLogPath), { recursive: true });
      await appendFile(this.opts.auditLogPath, JSON.stringify(entry) + '\n', { mode: 0o600 });
    } catch {
      // audit failure must not break execution
    }
  }
}
