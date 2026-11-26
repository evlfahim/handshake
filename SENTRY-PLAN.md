# Handshake

> A zero-config, privacy-first local Wi-Fi bridge that syncs clipboard, runs allowlisted quick commands, and transfers files between laptop and phone with no accounts, no cloud, and no heavy remote-desktop stack.

Task: Handshake: Ultra-lightweight laptop-to-phone bridge for clipboard sync, quick command execution, and file transfer over local Wi-Fi with zero config and privacy-first design, offering a focused alternative to heavy remote desktop suites. #desktop #web _(idea from Jarvis)_

## Why it is better than what exists
- AirDropPlus: no Apple Shortcuts dependency, works across Windows/macOS/Linux and Android/iOS
- Clipsync/WindSend: adds quick command execution and a lighter footprint instead of being file/clipboard only
- WindSend: zero-config QR/LAN pairing instead of manual secret-key entry
- SyncBeam/Clipy: single-binary local-first design with no cloud mode to accidentally enable
- Heavy remote desktop suites: focused, lightweight, no screen mirroring overhead

## Features
- Zero-config LAN discovery and QR/short-code pairing (auto-detects same-network devices)
- Bidirectional clipboard sync (text + images) with conflict resolution
- Quick command execution: allowlisted, user-defined commands triggered from phone (e.g. 'open file', 'run script') with confirmation
- File/folder transfer with progress, resume, and multi-threaded chunking
- TLS-encrypted local transport (self-signed CA generated on first run), no external servers
- Privacy-first: no accounts, no telemetry, no cloud fallback, all data stays on LAN
- Lightweight tray/daemon app (<10MB idle) plus a minimal phone client
- Allowlist + audit log for commands; clipboard history with auto-expiry

## Stack
TypeScript/Node (local daemon + WebSocket/TLS server), plain web/PWA phone client, QR pairing via local broadcast, SQLite for local history/allowlist, optional Electron tray shell

## Becoming a plugin
Core logic lives in a framework-agnostic 'handshake-core' package (discovery, sync, transfer, command runner) with a clean API; the desktop tray app and phone client are thin shells over it. It can be wrapped as a plugin by importing handshake-core into any host (e.g. a desktop app, browser extension, or CLI) and registering the clipboard/command/transfer handlers.

## Steps
- [x] 1. Scaffold TypeScript monorepo (handshake-core, desktop daemon, phone PWA) with Vitest and a CI test command
- [x] 2. Implement LAN discovery (UDP broadcast + mDNS) and a pairing handshake that issues a short-lived session token
- [x] 3. Generate self-signed CA/certs on first run and wire TLS WebSocket transport; verify with a localhost connection test
- [x] 4. Build clipboard sync: watch local clipboard, broadcast to paired phone, apply remote clipboard with conflict resolution; test with a headless clipboard mock
- [x] 5. Build file transfer: chunked upload/download with progress and resume; test with a sample file over LAN
- [x] 6. Build quick-command runner: allowlist config, phone-triggered execution with confirmation and audit log; test with a safe allowlisted command
- [x] 7. Build phone PWA client: pairing screen, clipboard view/paste, file send/receive, command triggers
- [x] 8. Build desktop tray/daemon shell wrapping handshake-core; verify idle memory stays under ~10MB
- [x] 9. Add privacy controls: no-cloud enforcement, clipboard history auto-expiry, command audit log, pairing revocation
- [x] 10. End-to-end test on real LAN (laptop + phone): pair, sync clipboard, transfer file, run allowlisted command
- [x] 11. Write README with run instructions, pairing flow, privacy guarantees, and plugin-wrapping guide (import handshake-core, register handlers)
- [x] 12. Sanitize file paths in transfer (reject/normalize meta.fileName and download paths, confine to transferDir) and add regression tests for ../ traversal
- [x] 13. Fix phone PWA serving: serve dist/ correctly or fix index.html asset paths so the app loads
- [x] 14. Print actual LAN host/IP in the pairing URL and fix the --host log line
- [ ] 15. Add QR pairing and clipboard-history/revocation UI (or drop those claims from the plan/README)
