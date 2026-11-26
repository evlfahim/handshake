import { resolveClipboardConflict, type ClipboardPayload } from './clipboard.js';

export const CLIPBOARD_MAGIC = 'HANDSHAKE-CLIPBOARD';

export interface ClipboardSource {
  get(): Promise<ClipboardPayload | null>;
  set(payload: ClipboardPayload): Promise<void>;
}

export interface ClipboardSyncOptions {
  source: ClipboardSource;
  broadcast: (payload: ClipboardPayload) => void;
  pollIntervalMs?: number;
  onRemoteApplied?: (payload: ClipboardPayload) => void;
  onLocalChanged?: (payload: ClipboardPayload) => void;
}

export function encodeClipboardMessage(payload: ClipboardPayload): string {
  return JSON.stringify({ magic: CLIPBOARD_MAGIC, ...payload });
}

export function decodeClipboardMessage(raw: string): ClipboardPayload | null {
  try {
    const obj = JSON.parse(raw);
    if (obj?.magic !== CLIPBOARD_MAGIC) return null;
    if (typeof obj.id !== 'string' || typeof obj.timestamp !== 'number') return null;
    if (obj.origin !== 'local' && obj.origin !== 'remote') return null;
    return {
      id: obj.id,
      text: typeof obj.text === 'string' ? obj.text : undefined,
      imageBase64: typeof obj.imageBase64 === 'string' ? obj.imageBase64 : undefined,
      mimeType: typeof obj.mimeType === 'string' ? obj.mimeType : undefined,
      timestamp: obj.timestamp,
      origin: obj.origin
    };
  } catch {
    return null;
  }
}

export class ClipboardSync {
  private timer: ReturnType<typeof setInterval> | null = null;
  private lastId: string | null = null;
  private applyingRemote = false;

  constructor(private opts: ClipboardSyncOptions) {}

  start(): void {
    if (this.timer) return;
    const interval = this.opts.pollIntervalMs ?? 500;
    this.timer = setInterval(() => void this.tick(), interval);
    if (typeof this.timer.unref === 'function') this.timer.unref();
    void this.tick();
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  async tick(): Promise<void> {
    if (this.applyingRemote) return;
    const current = await this.opts.source.get();
    if (!current) return;
    if (current.id === this.lastId) return;
    this.lastId = current.id;
    const outgoing: ClipboardPayload = { ...current, origin: 'local' };
    this.opts.broadcast(outgoing);
    this.opts.onLocalChanged?.(outgoing);
  }

  async applyRemote(payload: ClipboardPayload): Promise<ClipboardPayload> {
    const local = await this.opts.source.get();
    const winner = local ? resolveClipboardConflict(local, payload) : payload;
    if (winner.id === payload.id && winner.origin !== 'local') {
      this.applyingRemote = true;
      try {
        await this.opts.source.set({ ...payload, origin: 'remote' });
        this.lastId = payload.id;
        this.opts.onRemoteApplied?.(payload);
      } finally {
        this.applyingRemote = false;
      }
    }
    return winner;
  }

  handleMessage(raw: string): Promise<ClipboardPayload | null> {
    const payload = decodeClipboardMessage(raw);
    if (!payload) return Promise.resolve(null);
    return this.applyRemote({ ...payload, origin: 'remote' });
  }
}
