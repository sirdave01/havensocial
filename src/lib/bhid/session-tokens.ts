import * as oidc from 'openid-client';
import { db } from '../../models/db.js';
import { getBhidConfiguration } from '../bhid';
import {
  getHavenSession,
  hashAppSessionToken,
  removeCurrentBhidScope,
  updateCurrentAppSessionBhidTokens,
} from '../session';
import {
  decryptBhidAccessToken,
  decryptBhidRefreshToken,
} from './token-vault';
import { BHID_WALLET_SCOPE } from './oauth';
import {
  clearBhidWalletForSubject,
  resolveBhidProfileWithDiagnostic,
  saveBhidProfileSnapshot,
  type BhidProfile,
  type BhidSolanaWalletClaims,
} from './profile';

type StoredBhidSession = {
  session_id: string;
  bhid_access_token_enc: string | null;
  bhid_access_token_expires_at: Date | null;
  bhid_refresh_token_enc: string | null;
  bhid_granted_scopes: string[];
};

export type CurrentBhidAuthorization = {
  accessToken: string;
  grantedScopes: string[];
};

async function loadCurrentBhidSession(userId: string | number) {
  const session = await getHavenSession();
  if (!session.appSessionToken) return null;

  const result = await db.query<StoredBhidSession>(
    `SELECT session_id,
            bhid_access_token_enc,
            bhid_access_token_expires_at,
            bhid_refresh_token_enc,
            bhid_granted_scopes
     FROM app_sessions
     WHERE session_token_hash = $1
       AND user_id = $2
       AND revoked_at IS NULL
       AND expires_at > CURRENT_TIMESTAMP`,
    [hashAppSessionToken(session.appSessionToken), userId],
  );
  const row = result.rows[0];
  if (!row?.bhid_access_token_enc) return null;

  return {
    session,
    sessionId: row.session_id,
    accessToken: decryptBhidAccessToken(
      row.bhid_access_token_enc,
      row.session_id,
    ),
    refreshToken: row.bhid_refresh_token_enc
      ? decryptBhidRefreshToken(row.bhid_refresh_token_enc, row.session_id)
      : undefined,
    accessTokenExpiresAt: row.bhid_access_token_expires_at
      ? new Date(row.bhid_access_token_expires_at)
      : null,
    grantedScopes: row.bhid_granted_scopes ?? [],
  };
}

export async function refreshCurrentBhidAuthorization(
  userId: string | number,
): Promise<CurrentBhidAuthorization | null> {
  const stored = await loadCurrentBhidSession(userId);
  if (!stored) return null;

  const expiresAt = stored.accessTokenExpiresAt?.valueOf();
  if (expiresAt !== undefined && expiresAt > Date.now() + 30_000) {
    return {
      accessToken: stored.accessToken,
      grantedScopes: stored.grantedScopes,
    };
  }

  if (!stored.refreshToken) {
    throw new Error('BHID access token expired and no refresh token is available');
  }

  const config = await getBhidConfiguration();
  const tokens = await oidc.refreshTokenGrant(config, stored.refreshToken);
  const accessToken = tokens.access_token;
  if (!accessToken) {
    throw new Error('BHID token refresh did not return an access token');
  }

  const grantedScopes =
    typeof tokens.scope === 'string'
      ? tokens.scope.split(/\s+/).filter(Boolean)
      : stored.grantedScopes;
  const expiresIn = tokens.expiresIn();
  const accessTokenExpiresAt =
    expiresIn === undefined
      ? null
      : new Date(Date.now() + expiresIn * 1000);

  if (!stored.session.appSessionToken) {
    throw new Error('Current HavenSocial session is no longer available');
  }

  await updateCurrentAppSessionBhidTokens(
    stored.session.appSessionToken,
    userId,
    accessToken,
    accessTokenExpiresAt,
    tokens.refresh_token ?? stored.refreshToken,
    grantedScopes,
  );

  return { accessToken, grantedScopes };
}

async function synchronizeCurrentBhidProfile(
  authorization: CurrentBhidAuthorization,
  bhidSubject: string,
) {
  const config = await getBhidConfiguration();
  const synchronized = await resolveBhidProfileWithDiagnostic(
    config,
    authorization.accessToken,
    bhidSubject,
    authorization.grantedScopes,
  );
  await saveBhidProfileSnapshot(
    synchronized.profile,
    synchronized.membership,
    synchronized.verification,
    synchronized.wallet,
  );
  return synchronized;
}

export async function refreshCurrentBhidProfile(
  userId: string | number,
  bhidSubject: string,
): Promise<BhidProfile> {
  const authorization = await refreshCurrentBhidAuthorization(userId);
  if (!authorization) {
    throw new Error('Current BHID authorization is unavailable');
  }

  const synchronized = await synchronizeCurrentBhidProfile(
    authorization,
    bhidSubject,
  );
  return synchronized.profile;
}

export async function clearCurrentBhidWalletAuthorization(
  userId: string | number,
  bhidSubject: string,
) {
  const session = await getHavenSession();
  if (session.appSessionToken) {
    await removeCurrentBhidScope(
      session.appSessionToken,
      userId,
      BHID_WALLET_SCOPE,
    );
  }
  await clearBhidWalletForSubject(bhidSubject);
}

export async function refreshCurrentBhidWallet(
  userId: string | number,
  bhidSubject: string,
): Promise<BhidSolanaWalletClaims> {
  const authorization = await refreshCurrentBhidAuthorization(userId);
  if (!authorization) {
    throw new Error('Current BHID authorization is unavailable');
  }

  if (!authorization.grantedScopes.includes(BHID_WALLET_SCOPE)) {
    await clearCurrentBhidWalletAuthorization(userId, bhidSubject);
    return {
      address: null,
      verified: false,
      verifiedAt: null,
      network: null,
      scopeGranted: false,
      status: 'NOT_GRANTED',
    };
  }

  const synchronized = await synchronizeCurrentBhidProfile(
    authorization,
    bhidSubject,
  );
  return synchronized.wallet;
}
