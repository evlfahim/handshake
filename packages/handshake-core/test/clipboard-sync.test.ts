import { describe, it, expect, vi } from 'vitest';
import { ClipboardSync, encodeClipboardMessage, decodeClipboardMessage, type ClipboardSource } from '../src/clipboard-sync.js';
import type { ClipboardPayload } from '../src/clipboard.js';

class MockClipboard implements ClipboardSource {
  value: ClipboardPayload | null = null;
  async get() { return this.value; }
  async set(p: ClipboardPayload) { this.value = p; }
}

function payload(id: string, ts: number, text = 'hello'): ClipboardPayload {
  return { id, text, timestamp: ts, origin: 'local' };
}

describe('clipboard sync', () => {
  it('encodes and decodes clipboard messages', () => {
    const p = payload('a', 1000);
    const decoded = decodeClipboardMessage(encodeClipboardMessage(p));
    expect(decoded).toMatchObject({ id: 'a', text: 'hello', timestamp: 1000 });
    expect(decodeClipboardMessage('not json')).toBeNull();
    expect(decodeClipboardMessage(JSON.stringify({ magic: 'WRONG' }))).toBeNull();
  });

  it('broadcasts local clipboard changes', async () => {
    const src = new MockClipboard();
    const broadcast = vi.fn();
    const sync = new ClipboardSync({ source: src, broadcast, pollIntervalMs: 10_000 });
    src.value = payload('local-1', 1000);
    await sync.tick();
    expect(broadcast).toHaveBeenCalledTimes(1);
    expect(broadcast.mock.calls[0][0]).toMatchObject({ id: 'local-1', origin: 'local' });
    // no change -> no rebroadcast
    await sync.tick();
    expect(broadcast).toHaveBeenCalledTimes(1);
  });

  it('applies remote clipboard when it wins conflict resolution', async () => {
    const src = new MockClipboard();
    src.value = payload('local-old', 1000, 'old');
    const sync = new ClipboardSync({ source: src, broadcast: vi.fn(), pollIntervalMs: 10_000 });
    const remote = { ...payload('remote-1', 2000, 'new'), origin: 'remote' as const };
    const winner = await sync.applyRemote(remote);
    expect(winner.id).toBe('remote-1');
    expect(src.value?.id).toBe('remote-1');
    expect(src.value?.text).toBe('new');
  });

  it('keeps local clipboard when local is newer', async () => {
    const src = new MockClipboard();
    src.value = payload('local-new', 3000, 'fresh');
    const sync = new ClipboardSync({ source: src, broadcast: vi.fn(), pollIntervalMs: 10_000 });
    const remote = { ...payload('remote-old', 1000, 'stale'), origin: 'remote' as const };
    const winner = await sync.applyRemote(remote);
    expect(winner.id).toBe('local-new');
    expect(src.value?.id).toBe('local-new');
  });

  it('handles incoming message via handleMessage', async () => {
    const src = new MockClipboard();
    src.value = payload('local-old', 1000);
    const sync = new ClipboardSync({ source: src, broadcast: vi.fn(), pollIntervalMs: 10_000 });
    const remote = { ...payload('remote-x', 5000, 'from phone'), origin: 'remote' as const };
    const winner = await sync.handleMessage(encodeClipboardMessage(remote));
    expect(winner?.id).toBe('remote-x');
    expect(src.value?.text).toBe('from phone');
  });
});
