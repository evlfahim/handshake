/* Handshake phone PWA client.
 * Talks to the desktop daemon over a TLS WebSocket (wss://) using a session
 * token issued during pairing. All data stays on the LAN. */

import jsQRModule from 'jsqr';
const jsQR = (jsQRModule as any).default ?? jsQRModule;

export const PWA_VERSION = '0.1.0';

const CLIPBOARD_MAGIC = 'HANDSHAKE-CLIPBOARD';
const TRANSFER_MAGIC = 'HANDSHAKE-TRANSFER';
const COMMAND_MAGIC = 'HANDSHAKE-COMMAND';

interface Session {
  url: string;       // wss://host:port/ws
  token: string;
  issuedAt: number;
  expiresAt: number;
}

interface CommandSpec { id: string; label: string; requiresConfirmation: boolean; }

interface TransferState {
  transferId: string;
  fileName: string;
  size: number;
  totalChunks: number;
  received: Set<number>;
  direction: 'upload' | 'download';
  status: 'idle' | 'sending' | 'receiving' | 'done' | 'error';
  error?: string;
}

const state = {
  session: loadSession(),
  ws: null as WebSocket | null,
  clipboard: null as { text?: string; imageBase64?: string; mimeType?: string; timestamp: number; origin: 'local' | 'remote' } | null,
  commands: loadCommands(),
  transfers: new Map<string, TransferState>(),
  log: [] as string[],
  tab: 'pair' as 'pair' | 'clipboard' | 'files' | 'commands' | 'privacy',
  history: [] as Array<{ id: string; text?: string; imageBase64?: string; mimeType?: string; timestamp: number; origin: 'local' | 'remote' }>
};

function loadSession(): Session | null {
  try { const raw = localStorage.getItem('handshake.session'); return raw ? JSON.parse(raw) : null; } catch { return null; }
}
function saveSession(s: Session | null) {
  if (s) localStorage.setItem('handshake.session', JSON.stringify(s));
  else localStorage.removeItem('handshake.session');
}
function loadCommands(): CommandSpec[] {
  try { const raw = localStorage.getItem('handshake.commands'); return raw ? JSON.parse(raw) : []; } catch { return []; }
}
function saveCommands(list: CommandSpec[]) { localStorage.setItem('handshake.commands', JSON.stringify(list)); }

function log(msg: string) {
  state.log.unshift(`${new Date().toLocaleTimeString()}  ${msg}`);
  if (state.log.length > 50) state.log.pop();
}

function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls?: string, text?: string): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text !== undefined) e.textContent = text;
  return e;
}

function render() {
  const app = document.getElementById('app')!;
  app.innerHTML = '';
  const shell = el('main', 'shell');
  shell.appendChild(el('h1', undefined, 'Handshake'));
  shell.appendChild(el('p', 'muted', state.session ? `Connected to ${new URL(state.session.url).host}` : 'Not paired'));

  if (!state.session) {
    shell.appendChild(renderPairScreen());
  } else {
    shell.appendChild(renderTabs());
    const body = el('div');
    if (state.tab === 'clipboard') body.appendChild(renderClipboard());
    else if (state.tab === 'files') body.appendChild(renderFiles());
    else if (state.tab === 'commands') body.appendChild(renderCommands());
    else if (state.tab === 'privacy') body.appendChild(renderPrivacy());
    shell.appendChild(body);
  }
  app.appendChild(shell);
  if (state.session) app.appendChild(renderTabBar());
}

function renderPrivacy(): HTMLElement {
  const wrap = el('div');
  wrap.appendChild(el('h2', undefined, 'Privacy'));
  wrap.appendChild(el('p', 'muted', 'Clipboard history (auto-expires) and pairing revocation.'));

  const histCard = el('div', 'card');
  const refresh = el('button', 'btn secondary', 'Refresh history') as HTMLButtonElement;
  refresh.addEventListener('click', () => send({ magic: 'HANDSHAKE-PRIVACY', type: 'history' }));
  histCard.appendChild(refresh);
  wrap.appendChild(histCard);

  if (state.history.length === 0) wrap.appendChild(el('div', 'empty', 'No history yet.'));
  for (const h of state.history.slice().reverse()) {
    const c = el('div', 'card');
    c.appendChild(el('div', 'muted', `${h.origin} · ${new Date(h.timestamp).toLocaleString()}`));
    if (h.text) c.appendChild(el('div', 'clip-text', h.text.slice(0, 500)));
    else if (h.imageBase64) c.appendChild(el('div', 'muted', '(image)'));
    wrap.appendChild(c);
  }

  wrap.appendChild(el('h2', undefined, 'Revoke pairing'));
  const revokeCard = el('div', 'card');
  revokeCard.appendChild(el('p', 'muted', 'Revokes this session token on the laptop and disconnects.'));
  const revokeBtn = el('button', 'btn danger', 'Revoke pairing') as HTMLButtonElement;
  revokeBtn.addEventListener('click', () => {
    if (!confirm('Revoke this pairing? The laptop will no longer accept this phone.')) return;
    send({ magic: 'HANDSHAKE-PRIVACY', type: 'revoke' });
  });
  revokeCard.appendChild(revokeBtn);
  wrap.appendChild(revokeCard);
  return wrap;
}

function renderPairScreen(): HTMLElement {
  const wrap = el('div');
  wrap.appendChild(el('h2', undefined, 'Pair with your laptop'));
  wrap.appendChild(el('p', 'muted', 'Scan the QR code shown by the Handshake desktop app, or enter the host and token manually.'));

  const scanCard = el('div', 'card');
  const video = el('video') as HTMLVideoElement;
  video.setAttribute('playsinline', 'true');
  video.style.width = '100%';
  video.style.borderRadius = '8px';
  const canvas = el('canvas') as HTMLCanvasElement;
  const scanBtn = el('button', 'btn', 'Scan QR') as HTMLButtonElement;
  const scanErr = el('div', 'error');
  let stream: MediaStream | null = null;
  let scanning = false;
  const stopScan = () => { scanning = false; if (stream) { for (const t of stream.getTracks()) t.stop(); stream = null; } };
  scanBtn.addEventListener('click', async () => {
    if (scanning) { stopScan(); scanBtn.textContent = 'Scan QR'; return; }
    try {
      stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' } });
      video.srcObject = stream;
      await video.play();
      scanning = true;
      scanBtn.textContent = 'Stop scan';
      scanErr.textContent = '';
      const ctx = canvas.getContext('2d')!;
      const tick = () => {
        if (!scanning) return;
        if (video.videoWidth && video.videoHeight) {
          canvas.width = video.videoWidth; canvas.height = video.videoHeight;
          ctx.drawImage(video, 0, 0);
          const img = ctx.getImageData(0, 0, canvas.width, canvas.height);
          const code = jsQR(img.data, img.width, img.height);
          if (code?.data) {
            stopScan();
            scanBtn.textContent = 'Scan QR';
            applyPairingUrl(code.data);
            return;
          }
        }
        requestAnimationFrame(tick);
      };
      requestAnimationFrame(tick);
    } catch (e) {
      scanErr.textContent = `Camera unavailable: ${e}`;
      stopScan();
      scanBtn.textContent = 'Scan QR';
    }
  });
  scanCard.appendChild(video); scanCard.appendChild(scanBtn); scanCard.appendChild(scanErr);
  wrap.appendChild(scanCard);

  wrap.appendChild(el('h2', undefined, 'Manual pairing'));
  const host = el('input') as HTMLInputElement;
  host.placeholder = 'host:port  (e.g. 192.168.1.10:47822)';
  host.value = state.session?.url ? new URL(state.session.url).host : '';
  const token = el('textarea') as HTMLTextAreaElement;
  token.placeholder = 'session token (paste from desktop)';
  token.value = state.session?.token ?? '';
  const issuedAt = el('input') as HTMLInputElement;
  issuedAt.placeholder = 'issuedAt (ms)';
  issuedAt.type = 'number';
  issuedAt.value = state.session ? String(state.session.issuedAt) : String(Date.now());
  const expiresAt = el('input') as HTMLInputElement;
  expiresAt.placeholder = 'expiresAt (ms)';
  expiresAt.type = 'number';
  expiresAt.value = state.session ? String(state.session.expiresAt) : String(Date.now() + 60_000);
  const err = el('div', 'error');
  const btn = el('button', 'btn', 'Connect') as HTMLButtonElement;
  btn.addEventListener('click', () => {
    const hostVal = host.value.trim();
    const tok = token.value.trim();
    if (!hostVal || !tok) { err.textContent = 'Host and token are required.'; return; }
    const url = `wss://${hostVal}/ws`;
    const session: Session = { url, token: tok, issuedAt: Number(issuedAt.value) || Date.now(), expiresAt: Number(expiresAt.value) || Date.now() + 60_000 };
    connect(session);
  });
  wrap.appendChild(host); wrap.appendChild(token); wrap.appendChild(issuedAt); wrap.appendChild(expiresAt);
  wrap.appendChild(btn); wrap.appendChild(err);
  wrap.appendChild(el('p', 'muted', 'Tip: install the Handshake CA certificate on this phone first (see README).'));
  return wrap;
}

function applyPairingUrl(raw: string) {
  try {
    const url = new URL(raw);
    if (url.protocol !== 'wss:' && url.protocol !== 'ws:') { log('QR is not a wss:// URL'); return; }
    const token = url.searchParams.get('token');
    const issuedAt = Number(url.searchParams.get('issuedAt') ?? Date.now());
    const expiresAt = Number(url.searchParams.get('expiresAt') ?? (Date.now() + 60_000));
    if (!token) { log('QR missing token'); return; }
    connect({ url: `${url.protocol}//${url.host}/ws`, token, issuedAt, expiresAt });
  } catch (e) { log(`QR parse failed: ${e}`); }
}

function renderTabs(): HTMLElement {
  const wrap = el('div');
  const row = el('div', 'row');
  const disconnectBtn = el('button', 'btn secondary', 'Disconnect') as HTMLButtonElement;
  disconnectBtn.addEventListener('click', () => { disconnect(); });
  row.appendChild(disconnectBtn);
  wrap.appendChild(row);
  return wrap;
}

function renderTabBar(): HTMLElement {
  const bar = el('nav', 'tabs');
  const tabs: Array<[typeof state.tab, string]> = [['clipboard', 'Clipboard'], ['files', 'Files'], ['commands', 'Commands'], ['privacy', 'Privacy']];
  for (const [id, label] of tabs) {
    const b = el('button', state.tab === id ? 'active' : undefined, label) as HTMLButtonElement;
    b.addEventListener('click', () => { state.tab = id; render(); });
    bar.appendChild(b);
  }
  return bar;
}

function renderClipboard(): HTMLElement {
  const wrap = el('div');
  wrap.appendChild(el('h2', undefined, 'Clipboard'));
  const card = el('div', 'card');
  if (state.clipboard?.imageBase64) {
    const img = el('img', 'clip-img') as HTMLImageElement;
    img.src = `data:${state.clipboard.mimeType ?? 'image/png'};base64,${state.clipboard.imageBase64}`;
    card.appendChild(img);
  }
  if (state.clipboard?.text) {
    const pre = el('div', 'clip-text', state.clipboard.text);
    card.appendChild(pre);
  }
  if (!state.clipboard) card.appendChild(el('div', 'empty', 'No clipboard content yet.'));
  else {
    const meta = el('div', 'muted', `${state.clipboard.origin} · ${new Date(state.clipboard.timestamp).toLocaleTimeString()}`);
    card.appendChild(meta);
    const paste = el('button', 'btn', 'Paste to phone') as HTMLButtonElement;
    paste.addEventListener('click', async () => {
      try {
        if (state.clipboard?.text) await navigator.clipboard.writeText(state.clipboard.text);
        log('pasted to phone clipboard');
        render();
      } catch (e) { log(`paste failed: ${e}`); }
    });
    card.appendChild(paste);
  }
  wrap.appendChild(card);

  wrap.appendChild(el('h2', undefined, 'Set clipboard'));
  const input = el('textarea') as HTMLTextAreaElement;
  input.placeholder = 'Type text to send to your laptop…';
  const send = el('button', 'btn', 'Send to laptop') as HTMLButtonElement;
  send.addEventListener('click', () => {
    const text = input.value;
    if (!text) return;
    sendClipboard({ text, origin: 'local' });
    input.value = '';
  });
  wrap.appendChild(input); wrap.appendChild(send);
  return wrap;
}

function renderFiles(): HTMLElement {
  const wrap = el('div');
  wrap.appendChild(el('h2', undefined, 'Files'));
  const card = el('div', 'card');
  const fileInput = el('input') as HTMLInputElement;
  fileInput.type = 'file';
  fileInput.addEventListener('change', () => {
    const f = fileInput.files?.[0];
    if (f) void sendFile(f);
  });
  card.appendChild(fileInput);
  wrap.appendChild(card);

  wrap.appendChild(el('h2', undefined, 'Transfers'));
  if (state.transfers.size === 0) wrap.appendChild(el('div', 'empty', 'No transfers yet.'));
  for (const t of state.transfers.values()) {
    const c = el('div', 'card');
    c.appendChild(el('div', 'row', undefined));
    const title = el('div', undefined, t.fileName);
    title.style.fontWeight = '600';
    c.firstChild!.appendChild(title);
    const badge = el('span', `badge ${t.status === 'done' ? 'ok' : t.status === 'error' ? 'err' : 'pending'}`, t.status);
    (c.firstChild as HTMLElement).appendChild(badge);
    const pct = t.totalChunks === 0 ? 1 : t.received.size / t.totalChunks;
    const bar = el('div', 'progress');
    const fill = el('div');
    fill.style.width = `${Math.round(pct * 100)}%`;
    bar.appendChild(fill);
    c.appendChild(bar);
    c.appendChild(el('div', 'muted', `${t.received.size}/${t.totalChunks} chunks · ${t.size} bytes`));
    if (t.status === 'receiving') {
      const dl = el('button', 'btn', 'Download') as HTMLButtonElement;
      dl.addEventListener('click', () => downloadTransfer(t.transferId));
      c.appendChild(dl);
    }
    if (t.error) c.appendChild(el('div', 'error', t.error));
    wrap.appendChild(c);
  }
  return wrap;
}

function renderCommands(): HTMLElement {
  const wrap = el('div');
  wrap.appendChild(el('h2', undefined, 'Commands'));
  wrap.appendChild(el('p', 'muted', 'Commands are allowlisted on the laptop. Add an id + label here to trigger it.'));
  const add = el('div', 'card');
  const id = el('input') as HTMLInputElement; id.placeholder = 'command id';
  const label = el('input') as HTMLInputElement; label.placeholder = 'label';
  const confirm = el('input') as HTMLInputElement; confirm.type = 'checkbox'; confirm.checked = true;
  const addBtn = el('button', 'btn', 'Add') as HTMLButtonElement;
  addBtn.addEventListener('click', () => {
    const cid = id.value.trim();
    if (!cid) return;
    if (!state.commands.some((c) => c.id === cid)) {
      state.commands.push({ id: cid, label: label.value.trim() || cid, requiresConfirmation: confirm.checked });
      saveCommands(state.commands);
    }
    id.value = ''; label.value = '';
    render();
  });
  add.appendChild(id); add.appendChild(label); add.appendChild(confirm); add.appendChild(addBtn);
  wrap.appendChild(add);

  if (state.commands.length === 0) wrap.appendChild(el('div', 'empty', 'No commands added.'));
  for (const cmd of state.commands) {
    const c = el('div', 'card cmd');
    const meta = el('div', 'meta');
    meta.appendChild(el('div', 'label', cmd.label));
    meta.appendChild(el('div', 'cmd', cmd.id));
    const run = el('button', 'btn', 'Run') as HTMLButtonElement;
    run.addEventListener('click', () => runCommand(cmd, false));
    c.appendChild(meta); c.appendChild(run);
    wrap.appendChild(c);
  }
  wrap.appendChild(el('h2', undefined, 'Log'));
  const logBox = el('div', 'log');
  logBox.textContent = state.log.join('\n') || '(empty)';
  wrap.appendChild(logBox);
  return wrap;
}

function connect(session: Session) {
  disconnect();
  state.session = session;
  saveSession(session);
  const url = new URL(session.url);
  url.searchParams.set('token', session.token);
  url.searchParams.set('issuedAt', String(session.issuedAt));
  url.searchParams.set('expiresAt', String(session.expiresAt));
  try {
    const ws = new WebSocket(url.toString());
    state.ws = ws;
    ws.onopen = () => { log('connected'); render(); };
    ws.onclose = () => { log('disconnected'); state.ws = null; render(); };
    ws.onerror = () => { log('connection error'); };
    ws.onmessage = (ev) => handleMessage(String(ev.data));
  } catch (e) {
    log(`connect failed: ${e}`);
    state.session = null; saveSession(null); render();
  }
}

function disconnect() {
  if (state.ws) { try { state.ws.close(); } catch { /* ignore */ } state.ws = null; }
  state.session = null;
  saveSession(null);
  state.clipboard = null;
  state.transfers.clear();
  render();
}

function send(msg: object) {
  if (!state.ws || state.ws.readyState !== WebSocket.OPEN) { log('not connected'); return; }
  state.ws.send(JSON.stringify(msg));
}

function sendClipboard(payload: { text?: string; imageBase64?: string; mimeType?: string; origin: 'local' | 'remote' }) {
  const msg = { magic: CLIPBOARD_MAGIC, id: crypto.randomUUID(), timestamp: Date.now(), ...payload };
  send(msg);
  state.clipboard = { ...payload, timestamp: msg.timestamp, origin: 'local' };
  render();
}

function runCommand(cmd: CommandSpec, confirmed: boolean) {
  const requestId = crypto.randomUUID();
  send({ magic: COMMAND_MAGIC, type: 'request', id: cmd.id, confirmed, requestId });
  log(`command ${cmd.id} sent (confirmed=${confirmed})`);
}

async function sendFile(file: File) {
  const chunkBytes = 64 * 1024;
  const totalChunks = Math.max(1, Math.ceil(file.size / chunkBytes));
  const transferId = crypto.randomUUID();
  const meta = { transferId, fileName: file.name, size: file.size, chunkBytes, totalChunks, sha256: '', direction: 'upload', createdAt: Date.now() };
  state.transfers.set(transferId, { transferId, fileName: file.name, size: file.size, totalChunks, received: new Set(), direction: 'upload', status: 'sending' });
  render();
  send({ magic: TRANSFER_MAGIC, type: 'offer', transferId, meta });
  for (let i = 0; i < totalChunks; i++) {
    const slice = file.slice(i * chunkBytes, Math.min((i + 1) * chunkBytes, file.size));
    const buf = await slice.arrayBuffer();
    const b64 = arrayBufferToBase64(buf);
    send({ magic: TRANSFER_MAGIC, type: 'chunk', transferId, index: i, dataBase64: b64 });
    state.transfers.get(transferId)?.received.add(i);
    render();
  }
  send({ magic: TRANSFER_MAGIC, type: 'complete', transferId });
  const t = state.transfers.get(transferId);
  if (t) t.status = 'done';
  render();
}

function arrayBufferToBase64(buf: ArrayBuffer): string {
  const bytes = new Uint8Array(buf);
  let bin = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) bin += String.fromCharCode(...bytes.subarray(i, i + chunk));
  return btoa(bin);
}

function downloadTransfer(transferId: string) {
  const t = state.transfers.get(transferId);
  if (!t) return;
  const chunks = (t as any)._chunks as Map<number, ArrayBuffer> | undefined;
  if (!chunks) return;
  const parts: BlobPart[] = [];
  for (const idx of [...t.received].sort((a, b) => a - b)) {
    const chunk = chunks.get(idx);
    if (chunk) parts.push(chunk);
  }
  const blob = new Blob(parts, { type: 'application/octet-stream' });
  const url = URL.createObjectURL(blob);
  const a = el('a') as HTMLAnchorElement;
  a.href = url; a.download = t.fileName; a.click();
  URL.revokeObjectURL(url);
}

function handleMessage(raw: string) {
  let obj: any;
  try { obj = JSON.parse(raw); } catch { return; }
  if (obj?.magic === CLIPBOARD_MAGIC) {
    state.clipboard = { text: obj.text, imageBase64: obj.imageBase64, mimeType: obj.mimeType, timestamp: obj.timestamp, origin: 'remote' };
    log('clipboard received');
    render();
    return;
  }
  if (obj?.magic === TRANSFER_MAGIC) {
    if (obj.type === 'offer' && obj.meta) {
      const t: TransferState = { transferId: obj.meta.transferId, fileName: obj.meta.fileName, size: obj.meta.size, totalChunks: obj.meta.totalChunks, received: new Set(), direction: 'download', status: 'receiving' };
      (t as any)._chunks = new Map();
      state.transfers.set(obj.meta.transferId, t);
      send({ magic: TRANSFER_MAGIC, type: 'resume', transferId: obj.meta.transferId, received: [] });
      render();
      return;
    }
    if (obj.type === 'chunk' && obj.transferId) {
      const t = state.transfers.get(obj.transferId);
      if (t) {
        const buf = base64ToArrayBuffer(obj.dataBase64);
        (t as any)._chunks?.set?.(obj.index, buf);
        t.received.add(obj.index);
        if (t.received.size >= t.totalChunks) t.status = 'done';
        render();
      }
      return;
    }
    if (obj.type === 'ack' && obj.transferId) {
      const t = state.transfers.get(obj.transferId);
      if (t && obj.index !== undefined) t.received.add(obj.index);
      render();
      return;
    }
    if (obj.type === 'complete' && obj.transferId) {
      const t = state.transfers.get(obj.transferId);
      if (t) t.status = 'done';
      render();
      return;
    }
    return;
  }
  if (obj?.magic === 'HANDSHAKE-PRIVACY') {
    if (obj.type === 'history' && Array.isArray(obj.entries)) { state.history = obj.entries; log('history loaded'); }
    if (obj.type === 'revoked') { log('pairing revoked'); disconnect(); return; }
    render();
    return;
  }
  if (obj?.magic === COMMAND_MAGIC && obj.type === 'result') {
    const status = obj.status;
    log(`command ${obj.id}: ${status}${obj.stderr ? ' — ' + obj.stderr : ''}`);
    if (status === 'pending-confirmation') {
      const cmd = state.commands.find((c) => c.id === obj.id);
      if (cmd) {
        const ok = confirm(`Confirm running "${cmd.label}"?`);
        if (ok) runCommand(cmd, true);
      }
    }
    render();
    return;
  }
}

function base64ToArrayBuffer(b64: string): ArrayBuffer {
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return bytes.buffer;
}

render();
