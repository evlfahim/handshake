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

## Status

Step 3 (TLS) complete: handshake-core generates a self-signed CA + server cert on first run (stored under a cert dir, mode 0600) and serves a TLS WebSocket endpoint at /ws. Clients connect with a session token (issued via pairing) and the CA cert; invalid/expired tokens are rejected at the handshake. Verified by a localhost connection test in packages/handshake-core/test/tls.test.ts.
