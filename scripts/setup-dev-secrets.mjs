#!/usr/bin/env node
/**
 * Fills empty local auth secrets in .env with freshly generated DEVELOPMENT values.
 * Never use these for staging/production (those come from the secret manager).
 * Existing non-empty values are left untouched.
 */
import { generateKeyPairSync, randomBytes } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';

const envPath = path.resolve(process.argv[2] ?? '.env');
if (!existsSync(envPath)) {
  console.error(`${envPath} not found. Run: cp .env.example .env`);
  process.exit(1);
}

let content = readFileSync(envPath, 'utf8');
const current = (key) => content.match(new RegExp(`^${key}=(.*)$`, 'm'))?.[1]?.trim() ?? '';
const set = (key, value) => {
  const line = `${key}=${value}`;
  content = new RegExp(`^${key}=.*$`, 'm').test(content)
    ? content.replace(new RegExp(`^${key}=.*$`, 'm'), () => line)
    : `${content.trimEnd()}\n${line}\n`;
};

const generated = [];
if (!current('AUTH_JWT_PRIVATE_KEY') || !current('AUTH_JWT_PUBLIC_KEY')) {
  const { privateKey, publicKey } = generateKeyPairSync('ed25519');
  const oneLine = (pem) => `"${pem.trim().replace(/\n/g, '\\n')}"`;
  set('AUTH_JWT_PRIVATE_KEY', oneLine(privateKey.export({ type: 'pkcs8', format: 'pem' })));
  set('AUTH_JWT_PUBLIC_KEY', oneLine(publicKey.export({ type: 'spki', format: 'pem' })));
  generated.push('AUTH_JWT_PRIVATE_KEY', 'AUTH_JWT_PUBLIC_KEY');
}
if (!current('AUTH_HASH_PEPPER')) {
  set('AUTH_HASH_PEPPER', randomBytes(32).toString('base64url'));
  generated.push('AUTH_HASH_PEPPER');
}
if (!current('DATA_SEALING_KEY')) {
  set('DATA_SEALING_KEY', randomBytes(32).toString('base64'));
  generated.push('DATA_SEALING_KEY');
}

writeFileSync(envPath, content);
console.log(
  generated.length
    ? `Generated development secrets: ${generated.join(', ')}`
    : 'All development secrets already set; nothing changed.',
);
