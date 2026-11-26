export interface TransferChunk {
  transferId: string;
  index: number;
  total: number;
  data: string; // base64
}

export function chunkSize(totalBytes: number, chunkBytes = 64 * 1024): number {
  return Math.max(1, Math.ceil(totalBytes / chunkBytes));
}
