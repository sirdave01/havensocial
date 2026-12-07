import { createCipheriv, createDecipheriv, hkdfSync, randomBytes } from 'node:crypto';

type TokenPurpose = 'access' | 'refresh';

function encryptionKey(purpose: TokenPurpose) {
  const secret = process.env.SESSION_SECRET;
  if (!secret || secret.length < 32) {
    throw new Error('SESSION_SECRET must contain at least 32 characters');
  }
  return Buffer.from(hkdfSync(
    'sha256',
    secret,
    'HavenSocial BHID token encryption v1',
    `app_sessions.bhid_${purpose}_token_enc`,
    32,
  ));
}

function encryptToken(token: string, sessionId: string, purpose: TokenPurpose) {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', encryptionKey(purpose), iv);
  cipher.setAAD(Buffer.from(sessionId));
  const ciphertext = Buffer.concat([cipher.update(token, 'utf8'), cipher.final()]);
  return [
    'v1',
    iv.toString('base64url'),
    cipher.getAuthTag().toString('base64url'),
    ciphertext.toString('base64url'),
  ].join('.');
}

function decryptToken(encryptedToken: string, sessionId: string, purpose: TokenPurpose) {
  const [version, encodedIv, encodedTag, encodedCiphertext, ...extra] = encryptedToken.split('.');
  if (version !== 'v1' || !encodedIv || !encodedTag || !encodedCiphertext || extra.length) {
    throw new Error(`Stored BHID ${purpose} token has an invalid encrypted format`);
  }

  const decipher = createDecipheriv(
    'aes-256-gcm',
    encryptionKey(purpose),
    Buffer.from(encodedIv, 'base64url'),
  );
  decipher.setAAD(Buffer.from(sessionId));
  decipher.setAuthTag(Buffer.from(encodedTag, 'base64url'));
  return Buffer.concat([
    decipher.update(Buffer.from(encodedCiphertext, 'base64url')),
    decipher.final(),
  ]).toString('utf8');
}

export function encryptBhidAccessToken(accessToken: string, sessionId: string) {
  return encryptToken(accessToken, sessionId, 'access');
}

export function decryptBhidAccessToken(encryptedToken: string, sessionId: string) {
  return decryptToken(encryptedToken, sessionId, 'access');
}

export function encryptBhidRefreshToken(refreshToken: string, sessionId: string) {
  return encryptToken(refreshToken, sessionId, 'refresh');
}

export function decryptBhidRefreshToken(encryptedToken: string, sessionId: string) {
  return decryptToken(encryptedToken, sessionId, 'refresh');
}
