import { existsSync, mkdirSync, readFileSync, writeFileSync, chmodSync } from 'node:fs';
import { join } from 'node:path';
import { randomBytes } from 'node:crypto';
import forge from 'node-forge';

export interface CertBundle { caCert: string; caKey: string; serverCert: string; serverKey: string; }

function writeSecret(path: string, data: string) {
  writeFileSync(path, data, { mode: 0o600 });
  try { chmodSync(path, 0o600); } catch { /* best effort */ }
}

function makeCa(): { cert: forge.pki.Certificate; key: forge.pki.rsa.PrivateKey } {
  const keys = forge.pki.rsa.generateKeyPair(2048);
  const cert = forge.pki.createCertificate();
  cert.publicKey = keys.publicKey;
  cert.serialNumber = randomBytes(16).toString('hex');
  cert.validity.notBefore = new Date();
  cert.validity.notAfter = new Date();
  cert.validity.notAfter.setFullYear(cert.validity.notAfter.getFullYear() + 10);
  const attrs = [
    { name: 'commonName', value: 'Handshake Local CA' },
    { name: 'organizationName', value: 'Handshake' },
    { name: 'countryName', value: 'US' }
  ];
  cert.setSubject(attrs);
  cert.setIssuer(attrs);
  cert.setExtensions([
    { name: 'basicConstraints', cA: true, critical: true },
    { name: 'keyUsage', keyCertSign: true, cRLSign: true, critical: true }
  ]);
  cert.sign(keys.privateKey, forge.md.sha256.create());
  return { cert, key: keys.privateKey };
}

function makeServerCert(ca: { cert: forge.pki.Certificate; key: forge.pki.rsa.PrivateKey }, commonName: string, altNames: string[]): { cert: string; key: string } {
  const keys = forge.pki.rsa.generateKeyPair(2048);
  const cert = forge.pki.createCertificate();
  cert.publicKey = keys.publicKey;
  cert.serialNumber = randomBytes(16).toString('hex');
  cert.validity.notBefore = new Date();
  cert.validity.notAfter = new Date();
  cert.validity.notAfter.setFullYear(cert.validity.notAfter.getFullYear() + 2);
  cert.setSubject([
    { name: 'commonName', value: commonName },
    { name: 'organizationName', value: 'Handshake' }
  ]);
  cert.setIssuer(ca.cert.subject.attributes);
  const san: Array<{ type: number; value?: string; ip?: string }> = [{ type: 2, value: commonName }]; // DNS
  for (const n of altNames) {
    if (/^\d+\.\d+\.\d+\.\d+$/.test(n)) san.push({ type: 7, ip: n });
    else san.push({ type: 2, value: n });
  }
  cert.setExtensions([
    { name: 'basicConstraints', cA: false },
    { name: 'keyUsage', digitalSignature: true, keyEncipherment: true },
    { name: 'extKeyUsage', serverAuth: true },
    { name: 'subjectAltName', altNames: san }
  ]);
  cert.sign(ca.key, forge.md.sha256.create());
  return {
    cert: forge.pki.certificateToPem(cert),
    key: forge.pki.privateKeyToPem(keys.privateKey)
  };
}

export function ensureCerts(dir: string, commonName = 'localhost', altNames: string[] = ['localhost', '127.0.0.1']): CertBundle {
  mkdirSync(dir, { recursive: true });
  const caCertPath = join(dir, 'ca.pem');
  const caKeyPath = join(dir, 'ca-key.pem');
  const srvCertPath = join(dir, 'server.pem');
  const srvKeyPath = join(dir, 'server-key.pem');

  let caCert: string, caKey: string;
  if (existsSync(caCertPath) && existsSync(caKeyPath)) {
    caCert = readFileSync(caCertPath, 'utf8');
    caKey = readFileSync(caKeyPath, 'utf8');
  } else {
    const ca = makeCa();
    caCert = forge.pki.certificateToPem(ca.cert);
    caKey = forge.pki.privateKeyToPem(ca.key);
    writeSecret(caCertPath, caCert);
    writeSecret(caKeyPath, caKey);
  }

  let serverCert: string, serverKey: string;
  if (existsSync(srvCertPath) && existsSync(srvKeyPath)) {
    serverCert = readFileSync(srvCertPath, 'utf8');
    serverKey = readFileSync(srvKeyPath, 'utf8');
  } else {
    const ca = { cert: forge.pki.certificateFromPem(caCert), key: forge.pki.privateKeyFromPem(caKey) as forge.pki.rsa.PrivateKey };
    const srv = makeServerCert(ca, commonName, altNames);
    serverCert = srv.cert;
    serverKey = srv.key;
    writeSecret(srvCertPath, serverCert);
    writeSecret(srvKeyPath, serverKey);
  }

  return { caCert, caKey, serverCert, serverKey };
}
