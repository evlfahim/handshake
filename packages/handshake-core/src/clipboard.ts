export interface ClipboardPayload {
  id: string;
  text?: string;
  imageBase64?: string;
  mimeType?: string;
  timestamp: number;
  origin: 'local' | 'remote';
}

export function resolveClipboardConflict(local: ClipboardPayload, remote: ClipboardPayload): ClipboardPayload {
  return remote.timestamp > local.timestamp ? remote : local;
}
