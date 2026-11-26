import { describe, it, expect, afterEach } from 'vitest';
import { mkdtempSync, rmSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  CommandRunner, encodeCommandRequest, decodeCommandRequest,
  encodeCommandResult, decodeCommandResult, loadAllowlist, saveAllowlist,
  type CommandSpec
} from '../src/commands.js';

const dirs: string[] = [];
afterEach(() => { while (dirs.length) rmSync(dirs.pop()!, { recursive: true, force: true }); });
function tmpDir(): string { const d = mkdtempSync(join(tmpdir(), 'hs-cmd-')); dirs.push(d); return d; }

const spec: CommandSpec = { id: 'echo', label: 'Echo', command: 'echo', args: ['hello'], requiresConfirmation: false };
const confirmSpec: CommandSpec = { id: 'danger', label: 'Danger', command: 'echo', args: ['x'], requiresConfirmation: true };

describe('command messages', () => {
  it('round-trips request and result', () => {
    const raw = encodeCommandRequest('echo', true, 'req1');
    const req = decodeCommandRequest(raw);
    expect(req?.id).toBe('echo');
    expect(req?.confirmed).toBe(true);
    expect(decodeCommandRequest('garbage')).toBeNull();
    const res = encodeCommandResult({ type: 'result', requestId: 'req1', id: 'echo', status: 'ok', stdout: 'hi', stderr: '', exitCode: 0, durationMs: 1, timestamp: 1 });
    expect(decodeCommandResult(res)?.status).toBe('ok');
  });
});

describe('allowlist persistence', () => {
  it('saves and loads allowlist', async () => {
    const dir = tmpDir();
    const p = join(dir, 'allow.json');
    await saveAllowlist(p, [spec]);
    const loaded = await loadAllowlist(p);
    expect(loaded).toHaveLength(1);
    expect(loaded[0].id).toBe('echo');
    expect(await loadAllowlist(join(dir, 'missing.json'))).toEqual([]);
  });
});

describe('CommandRunner', () => {
  it('denies commands not in allowlist', async () => {
    const runner = new CommandRunner({ allowlist: [spec] });
    const r = await runner.request('nope', true);
    expect(r.status).toBe('denied');
  });

  it('requires confirmation before executing', async () => {
    const runner = new CommandRunner({ allowlist: [confirmSpec] });
    const r = await runner.request('danger', false);
    expect(r.status).toBe('pending-confirmation');
  });

  it('executes an allowlisted command and writes audit log', async () => {
    const dir = tmpDir();
    const audit = join(dir, 'audit.log');
    const runner = new CommandRunner({ allowlist: [spec], auditLogPath: audit });
    const r = await runner.request('echo', false);
    expect(r.status).toBe('ok');
    expect(r.stdout.trim()).toBe('hello');
    const lines = readFileSync(audit, 'utf8').trim().split('\n');
    expect(lines.length).toBe(1);
    const entry = JSON.parse(lines[0]);
    expect(entry.id).toBe('echo');
    expect(entry.status).toBe('ok');
  });

  it('audits denied and pending-confirmation requests', async () => {
    const dir = tmpDir();
    const audit = join(dir, 'audit.log');
    const runner = new CommandRunner({ allowlist: [confirmSpec], auditLogPath: audit });
    await runner.request('missing', true);
    await runner.request('danger', false);
    const entries = readFileSync(audit, 'utf8').trim().split('\n').map((l) => JSON.parse(l));
    expect(entries.map((e) => e.status)).toEqual(['denied', 'pending-confirmation']);
  });

  it('uses injected exec for deterministic tests', async () => {
    const runner = new CommandRunner({
      allowlist: [spec],
      exec: async () => ({ stdout: 'mock', stderr: '', exitCode: 0 })
    });
    const r = await runner.request('echo', false);
    expect(r.stdout).toBe('mock');
  });
});
