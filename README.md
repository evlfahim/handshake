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

Step 1 (scaffold) complete. Discovery, TLS transport, clipboard sync, transfer, command runner, PWA and tray shell land in later steps.
