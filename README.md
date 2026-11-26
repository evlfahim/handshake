# Handshake

Zero-config, privacy-first local Wi-Fi bridge: clipboard sync, allowlisted quick commands, and file transfer between laptop and phone. No accounts, no cloud, no telemetry.

## Layout

- `packages/handshake-core` — framework-agnostic core (discovery, tokens, TLS, clipboard, commands, transfer, privacy). Import it to wrap Handshake as a plugin.
- `packages/desktop` — desktop daemon shell (thin wrapper over handshake-core).
- `packages/phone-pwa` — minimal phone PWA client (pairing, clipboard, files, commands).

## Develop

```sh
npm install
npm run ci        # typecheck + tests + build
npm test          # vitest
npm run build     # build all workspaces
```

## Run

### Desktop daemon

```sh
npm run build
node packages/desktop/dist/cli.js --data-dir ~/.handshake --port 47822
```

Options: `--data-dir` (default `~/.handshake`), `--port` (default 47822), `--host` (default 0.0.0.0, LAN only), `--name` (device name), `--once` (start then exit).

On startup the daemon prints:
- the CA cert path (`<data-dir>/certs/ca.pem`, mode 0600),
- a short-lived session token + expiry,
- a pairing URL (`wss://<host>:<port>/ws?token=...&issuedAt=...&expiresAt=...`),
- a terminal QR code of that URL (scan with the phone PWA's "Scan QR" button).

### Phone PWA

```sh
npm run build -w handshake-phone-pwa
node packages/phone-pwa/scripts/serve.mjs   # serves on http://localhost:8080
```

Open the PWA on the phone (same LAN), install the CA cert, then either scan the QR code shown by the desktop daemon ("Scan QR" button) or enter the pairing URL / token manually. The PWA provides clipboard view/paste, file send/receive (chunked, resumable), allowlisted command triggers with confirmation gating, a clipboard-history view (auto-expiring), and pairing revocation.

## Pairing flow

1. Desktop daemon starts and generates a self-signed CA + server cert on first run (stored under `<data-dir>/certs`, mode 0600).
2. The daemon issues a short-lived session token (default TTL 60s) and prints the pairing URL.
3. Phone connects to `wss://<host>:<port>/ws` presenting the token; the server verifies the token (validity window + optional expected-token + revocation list) and the TLS handshake against the CA.
4. On success the phone is paired and can sync clipboard, transfer files, and trigger allowlisted commands.
5. Tokens expire; re-pair by restarting/refreshing the daemon token. Tokens can be revoked via `daemon.revokeToken(token)` (persisted to `<data-dir>/revoked.json`, audited) or from the phone PWA's Privacy tab ("Revoke pairing").

LAN discovery (UDP broadcast on port 47821 + mDNS `_handshake._tcp.local`) is available in handshake-core for auto-detecting same-network devices.

## Privacy guarantees

- **No cloud**: the server refuses to bind to non-local hosts (`assertLocalHost`); all traffic stays on the LAN.
- **No accounts / telemetry**: nothing leaves the device; no external services are contacted.
- **TLS everywhere**: self-signed CA generated locally; clients pin the CA cert.
- **Allowlist + audit**: commands only run if present in the allowlist (`<data-dir>/allowlist.json`); every execution is appended to a JSONL audit log (`<data-dir>/audit.log`), pruned after 30 days by default.
- **Clipboard auto-expiry**: clipboard history entries expire after 24h by default (`ClipboardHistory`).
- **Revocation**: revoked tokens are rejected at the handshake and persisted; the phone PWA can revoke the current pairing from its Privacy tab.
- **Clipboard history UI**: the phone PWA's Privacy tab lists recent clipboard entries (auto-expiring) fetched from the daemon.
- **Local-only data**: certs, tokens, history, allowlist, audit log all live under the data dir.

## Plugin wrapping (handshake-core)

handshake-core is framework-agnostic. To embed Handshake in your own host (desktop app, CLI, browser extension):

```ts
import {
  startHandshakeServer, connectHandshakeClient,
  createSessionToken, ClipboardSync, CommandRunner,
  TransferSender, TransferReceiver, ClipboardHistory, RevocationList
} from 'handshake-core';

// 1. Start the TLS server (host must be local — enforced)
const server = await startHandshakeServer({
  certDir: './certs',
  port: 47822,
  expectedToken: token.token,        // optional: only accept this token
  isRevoked: (t) => revocationList.isRevoked(t),
  onConnection: (ws, token) => { /* wire handlers */ }
});

// 2. Register handlers on the connection
//    - clipboard: ClipboardSync with a ClipboardSource (implement read/write)
//    - commands:  CommandRunner with an allowlist + ExecFn
//    - transfer:  TransferSender / TransferReceiver for chunked files

// 3. Client side (phone or another host)
const ws = await connectHandshakeClient({ url: 'wss://<host>:47822/ws', token, caCert });
```

Key exports: `startHandshakeServer`, `connectHandshakeClient`, `createSessionToken`/`isTokenValid`, `ClipboardSync`/`ClipboardSource`, `CommandRunner`/`CommandSpec`/`loadAllowlist`, `TransferSender`/`TransferReceiver`/`createTransferMeta`, `ClipboardHistory`, `RevocationList`, `assertLocalHost`, `ensureCerts`, discovery helpers (`encodeDiscovery`, `createPairingRequest`, `verifyPairingResponse`).

## Honest notes

- Idle RSS is ~75-80 MB under Node (the 10 MB target requires a native tray shell, e.g. Electron/Tauri; the daemon is intentionally a thin Node wrapper).
- The e2e LAN test simulates the phone as a second TLS client over the LAN address; a physical phone check remains a manual step on real hardware.

## Status

Steps 1-15 complete (scaffold, discovery/pairing, TLS, clipboard sync, file transfer, command runner, phone PWA, desktop daemon, privacy controls, e2e LAN test). Step 11 (this README) complete.
