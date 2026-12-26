import { createCipheriv, createDecipheriv, createHash, createHmac, randomBytes } from 'node:crypto';

export function sha256Hex(value: string): string {
  return createHash('sha256').update(value, 'utf8').digest('hex');
}

/**
 * Versioned server-side keyed HMAC-SHA256 digest for private uniqueness claim keys
 * (identity emails and institution-scoped roll numbers — Section A4).
 * Never store or log raw email/roll in claim document IDs.
 */
export function keyedClaimDigest(namespace: string, canonicalValue: string, secretKey: string, version: string = 'v1'): string {
  const digest = createHmac('sha256', secretKey)
    .update(`${version}:${namespace}:${canonicalValue}`, 'utf8')
    .digest('hex');
  return `${version}_${digest}`;
}

export function randomTokenBase64Url(bytes: number = 32): string {
  return randomBytes(bytes).toString('base64url');
}

/**
 * Encrypts sensitive provider credentials (e.g., Google OAuth refresh token)
 * at rest using AES-256-GCM. Output format: `v1:<ivB64>:<tagB64>:<ctB64>`.
 */
export function encryptSecret(plaintext: string, keyB64: string): string {
  const key = Buffer.from(keyB64, 'base64');
  if (key.length !== 32) {
    throw new Error('KWIK_CREDENTIAL_KEY_B64 must decode to exactly 32 bytes.');
  }
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  const ct = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `v1:${iv.toString('base64url')}:${tag.toString('base64url')}:${ct.toString('base64url')}`;
}

export function decryptSecret(envelope: string, keyB64: string): string {
  const key = Buffer.from(keyB64, 'base64');
  if (key.length !== 32) {
    throw new Error('KWIK_CREDENTIAL_KEY_B64 must decode to exactly 32 bytes.');
  }
  const parts = envelope.split(':');
  if (parts.length !== 4 || parts[0] !== 'v1') {
    throw new Error('Invalid encrypted credential envelope format.');
  }
  const iv = Buffer.from(parts[1] ?? '', 'base64url');
  const tag = Buffer.from(parts[2] ?? '', 'base64url');
  const ct = Buffer.from(parts[3] ?? '', 'base64url');
  const decipher = createDecipheriv('aes-256-gcm', key, iv);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(ct), decipher.final()]).toString('utf8');
}

/**
 * Generates PKCE code_verifier & S256 code_challenge for Google OAuth (R12).
 */
export function generatePkcePair(): { codeVerifier: string; codeChallenge: string } {
  const codeVerifier = randomBytes(32).toString('base64url');
  const codeChallenge = createHash('sha256').update(codeVerifier).digest('base64url');
  return { codeVerifier, codeChallenge };
}
