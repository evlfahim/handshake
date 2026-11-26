import { createHash, randomBytes } from 'node:crypto';
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { dirname, join, resolve, sep } from 'node:path';

export const TRANSFER_MAGIC = 'HANDSHAKE-TRANSFER';

export interface TransferMeta {
  transferId: string;
  fileName: string;
  size: number;
  chunkBytes: number;
  totalChunks: number;
  sha256: string;
  direction: 'upload' | 'download';
  createdAt: number;
}

export interface TransferChunkMessage {
  magic: typeof TRANSFER_MAGIC;
  type: 'offer' | 'chunk' | 'ack' | 'complete' | 'resume';
  transferId: string;
  meta?: TransferMeta;
  index?: number;
  dataBase64?: string;
  received?: number[]; // resume: indices already received
  sha256?: string;
}

export function chunkSize(totalBytes: number, chunkBytes = 64 * 1024): number {
  return Math.max(1, Math.ceil(totalBytes / chunkBytes));
}

export function sha256Hex(data: Buffer | string): string {
  return createHash('sha256').update(data).digest('hex');
}

export function createTransferMeta(fileName: string, size: number, sha256: string, direction: 'upload' | 'download', chunkBytes = 64 * 1024, now = Date.now()): TransferMeta {
  return {
    transferId: randomBytes(12).toString('base64url'),
    fileName,
    size,
    chunkBytes,
    totalChunks: chunkSize(size, chunkBytes),
    sha256,
    direction,
    createdAt: now
  };
}

export function encodeTransferMessage(msg: TransferChunkMessage): string {
  return JSON.stringify({ ...msg, magic: TRANSFER_MAGIC });
}

export function decodeTransferMessage(raw: string): TransferChunkMessage | null {
  try {
    const obj = JSON.parse(raw);
    if (obj?.magic !== TRANSFER_MAGIC) return null;
    if (typeof obj.transferId !== 'string' || typeof obj.type !== 'string') return null;
    return obj as TransferChunkMessage;
  } catch {
    return null;
  }
}

/** Sender-side chunk iterator with resume support. */
export class TransferSender {
  constructor(
    public readonly meta: TransferMeta,
    private data: Buffer
  ) {}

  static async fromFile(filePath: string, direction: 'upload' | 'download' = 'upload', chunkBytes = 64 * 1024): Promise<TransferSender> {
    const data = await readFile(filePath);
    const meta = createTransferMeta(filePath.split(/[\\/]/).pop() ?? 'file', data.length, sha256Hex(data), direction, chunkBytes);
    return new TransferSender(meta, data);
  }

  /** Returns chunks to send, skipping indices in `skip` (resume). */
  chunks(skip: Set<number> = new Set()): Array<{ index: number; dataBase64: string }> {
    const out: Array<{ index: number; dataBase64: string }> = [];
    for (let i = 0; i < this.meta.totalChunks; i++) {
      if (skip.has(i)) continue;
      const start = i * this.meta.chunkBytes;
      const end = Math.min(start + this.meta.chunkBytes, this.data.length);
      out.push({ index: i, dataBase64: this.data.subarray(start, end).toString('base64') });
    }
    return out;
  }
}

/** Receiver-side reassembly with resume support. */
export class TransferReceiver {
  private chunks = new Map<number, Buffer>();
  private receivedBytes = 0;

  constructor(public readonly meta: TransferMeta) {}

  get receivedCount(): number {
    return this.chunks.size;
  }

  get progress(): number {
    return this.meta.totalChunks === 0 ? 1 : this.chunks.size / this.meta.totalChunks;
  }

  get receivedIndices(): number[] {
    return [...this.chunks.keys()].sort((a, b) => a - b);
  }

  get isComplete(): boolean {
    return this.chunks.size >= this.meta.totalChunks;
  }

  addChunk(index: number, dataBase64: string): boolean {
    if (index < 0 || index >= this.meta.totalChunks) return false;
    if (this.chunks.has(index)) return true; // duplicate, idempotent
    const buf = Buffer.from(dataBase64, 'base64');
    const start = index * this.meta.chunkBytes;
    const end = Math.min(start + this.meta.chunkBytes, this.meta.size);
    if (buf.length !== end - start) return false;
    this.chunks.set(index, buf);
    this.receivedBytes += buf.length;
    return true;
  }

  assemble(): Buffer {
    if (!this.isComplete) throw new Error(`transfer incomplete: ${this.chunks.size}/${this.meta.totalChunks} chunks`);
    const out = Buffer.alloc(this.meta.size);
    for (let i = 0; i < this.meta.totalChunks; i++) {
      const buf = this.chunks.get(i)!;
      buf.copy(out, i * this.meta.chunkBytes);
    }
    return out;
  }

  verify(): boolean {
    if (!this.isComplete) return false;
    return sha256Hex(this.assemble()) === this.meta.sha256;
  }

  async writeTo(filePath: string): Promise<void> {
    const data = this.assemble();
    if (sha256Hex(data) !== this.meta.sha256) throw new Error('checksum mismatch');
    await mkdir(dirname(filePath), { recursive: true });
    await writeFile(filePath, data);
  }
}

/** Resume helper: given a receiver, produce the resume message listing received indices. */
export function buildResumeMessage(receiver: TransferReceiver): TransferChunkMessage {
  return {
    magic: TRANSFER_MAGIC,
    type: 'resume',
    transferId: receiver.meta.transferId,
    received: receiver.receivedIndices
  };
}

/** Sanitize a remote-supplied file name to a safe basename (no path components). */
export function sanitizeFileName(name: string): string {
  if (typeof name !== 'string' || name.length === 0) throw new Error('invalid file name');
  const base = name.replace(/\\/g, '/').split('/').pop() ?? '';
  const cleaned = base.replace(/[\0-\x1f<>:"|?*]/g, '_').trim();
  if (!cleaned || cleaned === '.' || cleaned === '..') throw new Error('invalid file name');
  return cleaned;
}

/** Resolve a remote-supplied file name inside transferDir; throws on traversal. */
export function resolveTransferPath(transferDir: string, fileName: string): string {
  const safe = sanitizeFileName(fileName);
  const dir = resolve(transferDir);
  const resolved = resolve(dir, safe);
  if (resolved !== join(dir, safe) || !resolved.startsWith(dir + sep)) {
    throw new Error('file name escapes transfer directory');
  }
  return resolved;
}
