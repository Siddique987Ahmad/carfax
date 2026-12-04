import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';

/**
 * Encrypts small secrets for the database (admin/05: the authenticator secret), with AES-256-GCM
 * and a key from TOTP_ENCRYPTION_KEY (the secret store in production). A copy of the database
 * alone isn't enough to make someone's codes. Format: `v1.<iv>.<tag>.<ciphertext>`, base64url.
 */
const keyFrom = (secret: string) => createHash('sha256').update(secret).digest();

export function seal(plain: string, keySecret: string): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', keyFrom(keySecret), iv);
  const data = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()]);
  return ['v1', iv, cipher.getAuthTag(), data]
    .map((p) => (typeof p === 'string' ? p : p.toString('base64url')))
    .join('.');
}

export function open(sealed: string, keySecret: string): string {
  const [version, iv, tag, data] = sealed.split('.');
  if (version !== 'v1' || !iv || !tag || data === undefined)
    throw new Error('Unknown sealed format');
  const decipher = createDecipheriv(
    'aes-256-gcm',
    keyFrom(keySecret),
    Buffer.from(iv, 'base64url'),
  );
  decipher.setAuthTag(Buffer.from(tag, 'base64url'));
  return Buffer.concat([
    decipher.update(Buffer.from(data, 'base64url')),
    decipher.final(),
  ]).toString('utf8');
}
