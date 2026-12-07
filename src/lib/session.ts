import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { getIronSession, type SessionOptions } from 'iron-session';
import { cookies } from 'next/headers';
import {
  encryptBhidAccessToken,
  encryptBhidRefreshToken,
} from './bhid/token-vault';
import { db } from '../models/db.js';

export type OAuthTransaction = {
  state: string;
  nonce: string;
  codeVerifier: string;
  scopes?: string[];
  expectedSubject?: string;
};

export type HavenSession = {
  appSessionToken?: string;
  oauth?: OAuthTransaction;
};

export function getAppSessionTtlSeconds() {
  const configured = process.env.APP_SESSION_TTL_SECONDS;
  if (!configured) return 60 * 60 * 24 * 7;

  const seconds = Number(configured);
  if (!Number.isSafeInteger(seconds) || seconds < 60 || seconds > 60 * 60 * 24 * 30) {
    throw new Error('APP_SESSION_TTL_SECONDS must be an integer between 60 and 2592000');
  }
  return seconds;
}

const sessionOptions = (): SessionOptions => {
  const password = process.env.SESSION_SECRET;
  if (!password || password.length < 32) {
    throw new Error('SESSION_SECRET must contain at least 32 characters');
  }

  return {
    cookieName: 'haven_session',
    password,
    ttl: getAppSessionTtlSeconds(),
    cookieOptions: {
      httpOnly: true,
      secure: process.env.NODE_ENV === 'production',
      sameSite: 'lax',
      path: '/',
    },
  };
};

export async function getHavenSession() {
  return getIronSession<HavenSession>(await cookies(), sessionOptions());
}

const hashSessionToken = (token: string) =>
  createHash('sha256').update(token).digest('hex');

export async function createAppSession(
  userId: string | number,
  bhidAccessToken: string,
  bhidAccessTokenExpiresAt: Date | null,
  bhidRefreshToken: string | undefined,
  bhidGrantedScopes: string[],
) {
  const token = randomBytes(32).toString('base64url');
  const tokenHash = hashSessionToken(token);
  const sessionId = randomUUID();
  const result = await db.query(
    `INSERT INTO app_sessions (
       session_id, user_id, session_token_hash, expires_at, last_seen_at,
       bhid_access_token_enc, bhid_access_token_expires_at,
       bhid_refresh_token_enc, bhid_granted_scopes
     )
     SELECT $4, users_id, $2, NOW() + ($3 * INTERVAL '1 second'), NOW(),
            $5, $6, $7, $8::text[]
     FROM users
     WHERE users_id = $1 AND app_status = 'ACTIVE'
     RETURNING session_id`,
    [
      userId,
      tokenHash,
      getAppSessionTtlSeconds(),
      sessionId,
      encryptBhidAccessToken(bhidAccessToken, sessionId),
      bhidAccessTokenExpiresAt,
      bhidRefreshToken
        ? encryptBhidRefreshToken(bhidRefreshToken, sessionId)
        : null,
      bhidGrantedScopes,
    ],
  );

  if (!result.rows[0]) {
    throw new Error('Cannot create a HavenSocial session for an inactive or missing user');
  }
  return token;
}

export async function updateCurrentAppSessionBhidTokens(
  token: string,
  userId: string | number,
  accessToken: string,
  accessTokenExpiresAt: Date | null,
  refreshToken: string | undefined,
  grantedScopes: string[],
) {
  const sessionResult = await db.query<{ session_id: string }>(
    `SELECT session_id
     FROM app_sessions
     WHERE session_token_hash = $1
       AND user_id = $2
       AND revoked_at IS NULL
       AND expires_at > CURRENT_TIMESTAMP`,
    [
      hashSessionToken(token),
      userId,
    ],
  );

  const sessionId = sessionResult.rows[0]?.session_id;
  if (!sessionId) {
    throw new Error('Cannot update the current HavenSocial session');
  }

  const updated = await db.query(
    `UPDATE app_sessions
     SET bhid_access_token_enc = $3,
         bhid_access_token_expires_at = $4,
         bhid_refresh_token_enc = CASE WHEN $5::boolean THEN $6 ELSE bhid_refresh_token_enc END,
         bhid_granted_scopes = $7::text[]
     WHERE session_id = $1
       AND session_token_hash = $2
       AND user_id = $8
       AND revoked_at IS NULL
       AND expires_at > CURRENT_TIMESTAMP`,
    [
      sessionId,
      hashSessionToken(token),
      encryptBhidAccessToken(accessToken, sessionId),
      accessTokenExpiresAt,
      refreshToken !== undefined,
      refreshToken
        ? encryptBhidRefreshToken(refreshToken, sessionId)
        : null,
      grantedScopes,
      userId,
    ],
  );

  if (updated.rowCount !== 1) {
    throw new Error('Cannot update the current HavenSocial session');
  }
}

export async function removeCurrentBhidScope(
  token: string,
  userId: string | number,
  scope: string,
) {
  await db.query(
    `UPDATE app_sessions
     SET bhid_granted_scopes = array_remove(bhid_granted_scopes, $3)
     WHERE session_token_hash = $1
       AND user_id = $2
       AND revoked_at IS NULL
       AND expires_at > CURRENT_TIMESTAMP`,
    [hashSessionToken(token), userId, scope],
  );
}

export async function revokeAppSession(token: string | undefined) {
  if (!token) return;
  await db.query(
    `UPDATE app_sessions
     SET revoked_at = COALESCE(revoked_at, CURRENT_TIMESTAMP),
         bhid_access_token_enc = NULL,
         bhid_access_token_expires_at = NULL,
         bhid_refresh_token_enc = NULL,
         bhid_granted_scopes = '{}'
     WHERE session_token_hash = $1`,
    [hashSessionToken(token)],
  );
}

export function hashAppSessionToken(token: string) {
  return hashSessionToken(token);
}
