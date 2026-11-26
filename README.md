# Handshake

A zero-config, privacy-first local Wi-Fi bridge that syncs clipboard, runs allowlisted quick commands, and transfers files between laptop and phone — no accounts, no cloud, no telemetry.

> Screenshots: none yet — the phone PWA and desktop daemon are CLI/PWA-first. Drop images into `docs/screenshots/` and reference them here.

## Why Handshake?

| Tool | What it does | Where Handshake wins |
| --- | --- | --- |
| AirDropPlus | File/clipboard sharing | No Apple Shortcuts dependency; works across Windows/macOS/Linux and Android/iOS |
| Clipsync / WindSend | Clipboard or file sync | Adds allowlisted quick-command execution and a lighter footprint |
| WindSend | File transfer | Zero-config QR/LAN pairing instead of manual secret-key entry |
| SyncBeam / Clipy | Clipboard sync | Single local-first design with no cloud mode to accidentally enable |
| Heavy remote-desktop suites | Screen mirroring | Focused and lightweight — no screen-mirroring overhead |

## Features

- Zero-config LAN discovery (UDP broadcast + mDNS) and QR/short-code pairing
- Bidirectional clipboard sync (text + images) with conflict resolution
- Quick command execution: allowlisted, user-defined commands triggered from the phone, with confirmation and audit log
- File/folder transfer with chunked progress and resume
- TLS-encrypted local transport (self-signed CA generated on first run) — no external servers
- Privacy-first: no accounts, no telemetry, no cloud fallback; all data stays on the LAN
- Lightweight daemon + minimal phone PWA (pairing, clipboard, files, commands, privacy tab)
- Clipboard history with auto-expiry, command audit log, pairing revocation

## Install

Requires Node.js >= 20.

```sh
git clone <repo-url> && cd handshake
npm install
npm run build
```

## Run

### Desktop daemon

```sh
node packages/desktop/dist/cli.js --data-dir ~/.handshake --port 47822
```

Options: `--data-dir` (default `~/.handshake`), `--port` (default 47822), `--host` (default 0.0.0.0, LAN only), `--name` (device name), `--once` (start then exit).

On startup the daemon prints the CA cert path, a short-lived session token + expiry, a pairing URL (`wss://<lan-ip>:<port>/ws?token=...`), and a terminal QR code of that URL.

### Phone PWA

```sh
npm run build -w handshake-phone-pwa
node packages/phone-pwa/scripts/serve.mjs   # serves on http://localhost:8080
```

Open the PWA on the phone (same LAN), install the CA cert, then scan the QR code ("Scan QR" button) or enter the pairing URL / token manually. The PWA provides clipboard view/paste, file send/receive (chunked, resumable), allowlisted command triggers with confirmation gating, a clipboard-history view (auto-expiring), and pairing revocation.

## Tests

```sh
npm test        # vitest (core + desktop + PWA)
npm run ci      # typecheck + tests + build
```

## Plugin wrapping (handshake-core)

handshake-core is framework-agnostic. Import it into any host (desktop app, CLI, browser extension) and register the clipboard/command/transfer handlers:

```ts
import {
  startHandshakeServer, connectHandshakeClient,
  createSessionToken, ClipboardSync, CommandRunner,
  TransferSender, TransferReceiver, ClipboardHistory, RevocationList
} from 'handshake-core';

const server = await startHandshakeServer({
  certDir: './certs',
  port: 47822,
  expectedToken: token.token,
  isRevoked: (t) => revocationList.isRevoked(t),
  onConnection: (ws, token) => { /* wire handlers */ }
});
```

Key exports: `startHandshakeServer`, `connectHandshakeClient`, `createSessionToken`/`isTokenValid`, `ClipboardSync`/`ClipboardSource`, `CommandRunner`/`CommandSpec`/`loadAllowlist`, `TransferSender`/`TransferReceiver`/`createTransferMeta`, `ClipboardHistory`, `RevocationList`, `assertLocalHost`, `ensureCerts`, discovery helpers.

## Privacy guarantees

- **No cloud**: the server refuses to bind to non-local hosts; all traffic stays on the LAN.
- **No accounts / telemetry**: nothing leaves the device.
- **TLS everywhere**: self-signed CA generated locally; clients pin the CA cert.
- **Allowlist + audit**: commands only run if present in `<data-dir>/allowlist.json`; every execution is appended to `<data-dir>/audit.log` (pruned after 30 days).
- **Clipboard auto-expiry**: history entries expire after 24h by default.
- **Revocation**: revoked tokens are rejected at the handshake and persisted; the phone PWA can revoke the current pairing from its Privacy tab.
- **Local-only data**: certs, tokens, history, allowlist, audit log all live under the data dir.

## Honest notes

- Idle RSS is ~75-80 MB under Node (the 10 MB target requires a native tray shell, e.g. Electron/Tauri; the daemon is intentionally a thin Node wrapper).
- The e2e LAN test simulates the phone as a second TLS client over the LAN address; a physical phone check remains a manual step on real hardware.

## Status

Steps 1-15 complete: scaffold, discovery/pairing, TLS, clipboard sync, file transfer, command runner, phone PWA, desktop daemon, privacy controls, e2e LAN test.
