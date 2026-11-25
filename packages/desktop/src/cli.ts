#!/usr/bin/env node
import { HANDSHAKE_VERSION, PROTOCOL_VERSION } from 'handshake-core';

console.log(`handshake-desktop v${HANDSHAKE_VERSION} (protocol v${PROTOCOL_VERSION})`);
console.log('Daemon scaffold ready. Discovery/TLS/sync wiring lands in later steps.');
