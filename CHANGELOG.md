# Changelog

## 0.1.0

Initial release.

- handshake-core: LAN discovery (UDP broadcast + mDNS), pairing handshake with short-lived session tokens, self-signed CA/cert generation, TLS WebSocket transport, clipboard sync (text + images, conflict resolution), chunked file transfer with progress and resume, allowlisted quick-command runner with confirmation and audit log, clipboard history with auto-expiry, revocation list.
- Desktop daemon: CLI shell wrapping handshake-core; prints pairing URL + terminal QR code; path-traversal-safe transfer handling.
- Phone PWA: pairing screen (QR scan + manual entry), clipboard view/paste, file send/receive, command triggers with confirmation, Privacy tab (clipboard history + pairing revocation).
- Privacy: no cloud, no accounts, no telemetry; local-only data dir; TLS everywhere; allowlist + audit log; clipboard auto-expiry; pairing revocation.
