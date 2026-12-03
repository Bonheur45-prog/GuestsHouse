import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import { env } from '../config/env';

/**
 * Encrypts a secret a company gave us (a payment key) before it is stored, with AES-256-GCM
 * and the server's SECRETS_KEY. The stored text is "v1:" + base64(iv, tag, ciphertext).
 */
function key(): Buffer | null {
  const raw = env().SECRETS_KEY;
  if (!raw) return null;
  const k = Buffer.from(raw, 'base64');
  return k.length === 32 ? k : null;
}

export function secretsAvailable(): boolean {
  return key() !== null;
}

export function seal(plain: string): string {
  const k = key();
  if (!k) throw new Error('SECRETS_KEY is missing or not 32 bytes of base64');
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', k, iv);
  const data = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()]);
  return `v1:${Buffer.concat([iv, cipher.getAuthTag(), data]).toString('base64')}`;
}

export function open(sealed: string): string {
  const k = key();
  if (!k) throw new Error('SECRETS_KEY is missing or not 32 bytes of base64');
  if (!sealed.startsWith('v1:')) throw new Error('Unknown secret format');
  const all = Buffer.from(sealed.slice(3), 'base64');
  const decipher = createDecipheriv('aes-256-gcm', k, all.subarray(0, 12));
  decipher.setAuthTag(all.subarray(12, 28));
  return Buffer.concat([decipher.update(all.subarray(28)), decipher.final()]).toString('utf8');
}
