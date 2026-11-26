#!/usr/bin/env node
import { HANDSHAKE_VERSION, PROTOCOL_VERSION } from 'handshake-core';
import { startDaemon } from './daemon.js';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { readFile } from 'node:fs/promises';

function arg(name: string, fallback?: string): string | undefined {
  const i = process.argv.indexOf(`--${name}`);
  if (i === -1) return fallback;
  return process.argv[i + 1];
}

async function main() {
  const dataDir = arg('data-dir', join(homedir(), '.handshake'))!;
  const port = Number(arg('port', '47822'));
  const host = arg('host', '0.0.0.0');
  const deviceName = arg('name', process.env.HOSTNAME ?? 'Handshake');
  const once = process.argv.includes('--once');

  console.log(`handshake-desktop v${HANDSHAKE_VERSION} (protocol v${PROTOCOL_VERSION})`);
  console.log(`data dir: ${dataDir}`);

  const daemon = await startDaemon({
    dataDir,
    port,
    host,
    deviceName,
    onLog: (m) => console.log(`[daemon] ${m}`)
  });

  const caCert = await readFile(join(dataDir, 'certs', 'ca.pem'), 'utf8');
  console.log(`listening on 0.0.0.0:${daemon.port}`);
  console.log(`CA cert (install on phone): ${join(dataDir, 'certs', 'ca.pem')}`);
  console.log(`session token: ${daemon.token.token}`);
  console.log(`issuedAt: ${daemon.token.issuedAt}  expiresAt: ${daemon.token.expiresAt}`);
  console.log(`pairing URL: wss://<host>:${daemon.port}/ws?token=${daemon.token.token}&issuedAt=${daemon.token.issuedAt}&expiresAt=${daemon.token.expiresAt}`);
  console.log('Press Ctrl+C to stop.');

  if (once) {
    console.log('--once: exiting after startup');
    await daemon.close();
    return;
  }

  const shutdown = async () => {
    console.log('\nshutting down...');
    await daemon.close();
    process.exit(0);
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

main().catch((err) => {
  console.error('fatal:', err);
  process.exit(1);
});
