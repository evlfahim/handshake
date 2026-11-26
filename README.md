# Handshake

Zero-config, privacy-first local Wi-Fi bridge: clipboard sync, allowlisted quick commands, and file transfer between laptop and phone. No accounts, no cloud, no telemetry.

## Layout

- `packages/handshake-core` — framework-agnostic core (discovery, tokens, clipboard, commands, transfer). Import it to wrap Handshake as a plugin.
- `packages/desktop` — desktop daemon/tray shell (thin wrapper over handshake-core).
- `packages/phone-pwa` — minimal phone PWA client.

## Develop

```sh
npm install
npm run ci        # typecheck + tests + build
npm test          # vitest
npm run build     # build all workspaces
```

## Desktop daemon

```sh
npm run build
node packages/desktop/dist/cli.js --data-dir ~/.handshake --port 47822
```

The daemon:
- starts a TLS WebSocket server (self-signed CA generated on first run, stored under `<data-dir>/certs`, mode 0600),
- issues a short-lived session token printed to stdout (pairing URL included),
- syncs clipboard via a `ClipboardSource` (file-backed headless source by default; swap in a native clipboard adapter on a real desktop),
- runs allowlisted quick commands from phone requests (confirmation gating + JSONL audit log),
- receives/sends chunked file transfers with resume and sha256 verification,
- enforces no-cloud policy: refuses to bind to non-local hosts (`assertLocalHost`),
- keeps a clipboard history with auto-expiry (default 24h),
- prunes the JSONL command audit log (default 30-day retention),
- supports pairing revocation: `daemon.revokeToken(token)` persists to `<data-dir>/revoked.json` and is audited.

Idle RSS is ~75-80 MB under Node (the 10 MB target requires a native tray shell; the daemon is intentionally a thin Node wrapper over handshake-core).

## Status

Step 9 (privacy controls) complete: no-cloud host enforcement, clipboard history auto-expiry, audit-log pruning, pairing revocation. Earlier: Step 3 (TLS) complete: handshake-core generates a self-signed CA + server cert on first run (stored under a cert dir, mode 0600) and serves a TLS WebSocket endpoint at /ws. Clients connect with a session token (issued via pairing) and the CA cert; invalid/expired tokens are rejected at the handshake. Verified by a localhost connection test in packages/handshake-core/test/tls.test.ts.
