import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { dirname } from 'node:path';
import type { ClipboardSource } from 'handshake-core';
import type { ClipboardPayload } from 'handshake-core';

/** Headless clipboard source backed by a JSON file in the data dir.
 *  On a real desktop this is swapped for a native clipboard adapter;
 *  the daemon only depends on the ClipboardSource interface. */
export class FileClipboardSource implements ClipboardSource {
  constructor(private filePath: string) {}

  async get(): Promise<ClipboardPayload | null> {
    try {
      const raw = await readFile(this.filePath, 'utf8');
      const obj = JSON.parse(raw);
      if (!obj || typeof obj.id !== 'string' || typeof obj.timestamp !== 'number') return null;
      return {
        id: obj.id,
        text: typeof obj.text === 'string' ? obj.text : undefined,
        imageBase64: typeof obj.imageBase64 === 'string' ? obj.imageBase64 : undefined,
        mimeType: typeof obj.mimeType === 'string' ? obj.mimeType : undefined,
        timestamp: obj.timestamp,
        origin: obj.origin === 'remote' ? 'remote' : 'local'
      };
    } catch {
      return null;
    }
  }

  async set(payload: ClipboardPayload): Promise<void> {
    await mkdir(dirname(this.filePath), { recursive: true });
    await writeFile(this.filePath, JSON.stringify(payload), { mode: 0o600 });
  }
}
