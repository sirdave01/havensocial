
import * as oidc from 'openid-client';
import type { UserInfoResponse } from 'openid-client';
import { PublicKey } from '@solana/web3.js';

import { db } from '../../models/db.js';
import { BHID_WALLET_SCOPE } from './oauth.ts';

// ==================== PROFILE TYPES ====================

export type BhidProfile = {
  sub: string;
  name?: string;
  preferredUsername?: string;
  picture?: string;
  bio?: string;
  membershipTier: BhidMembershipTier | null;
  membershipExpiresAt: string | null;
  membershipClaimStatus: BhidMembershipClaimStatus;
  verificationLevel: number | null;
  verificationTier: string | null;
  verificationClaimStatus: BhidVerificationClaimStatus;
};

export function shouldShowMembershipUpgrade(
  profile: Pick<
    BhidProfile,
    'membershipTier' | 'membershipClaimStatus'
  > | null | undefined,
) {
  return !(
    profile?.membershipTier === 'DIAMOND' &&
    profile.membershipClaimStatus === 'VALID'
  );
}

export type BhidMembershipTier =
  | 'BASIC'
  | 'PREMIUM'
  | 'GOLD'
  | 'PLATINUM'
  | 'DIAMOND';

export type BhidMembershipClaimStatus =
  | 'VALID'
  | 'EXPIRED'
  | 'MISSING'
  | 'INVALID'
  | 'UNKNOWN';

export type BhidMembershipClaims = {
  tier: BhidMembershipTier | null;
  expiresAt: Date | null;
  status: BhidMembershipClaimStatus;
  scopeGranted: boolean;
};

export type BhidVerificationClaimStatus =
  | 'VALID'
  | 'MISSING'
  | 'INVALID'
  | 'UNKNOWN';

export type BhidVerificationClaims = {
  level: number | null;
  tier: string | null;
  status: BhidVerificationClaimStatus;
  scopeGranted: boolean;
};

export type BhidSolanaWalletClaims = {
  address: string | null;
  verified: boolean;
  verifiedAt: Date | null;
  network: 'mainnet-beta' | null;
  scopeGranted: boolean;
  status: 'VERIFIED' | 'MISSING' | 'INVALID' | 'NOT_GRANTED';
};

export type BhidUserInfoDiagnostic = {
  effectiveGrantedScopes: string[];
  membershipScopeGranted: boolean;
  verificationScopeGranted: boolean;
  solanaWalletScopeGranted: boolean;
  userInfoSucceeded: boolean;
  subjectMatched: boolean;
  membershipTierPresent: boolean;
  membershipExpiryPresent: boolean;
  verificationLevelPresent: boolean;
  verificationTierPresent: boolean;
  solanaWalletAddressPresent: boolean;
  solanaWalletVerifiedPresent: boolean;
  solanaWalletVerifiedAtPresent: boolean;
  walletsPresent: boolean;
  membershipCacheStatus: BhidMembershipClaimStatus | 'UNKNOWN';
  verificationCacheStatus: BhidVerificationClaimStatus | 'UNKNOWN';
  solanaWalletCacheStatus: BhidSolanaWalletClaims['status'] | 'UNKNOWN';
  cacheUpsertSucceeded?: boolean;
};

type CachedBhidProfileRow = {
  sub: string;
  name: string | null;
  preferred_username: string | null;
  picture: string | null;
  bio: string | null;
  membership_tier: BhidMembershipTier | null;
  membership_expires_at: Date | null;
  membership_claim_status: BhidMembershipClaimStatus;
  verification_level: number | null;
  verification_tier: string | null;
  verification_claim_status: BhidVerificationClaimStatus;
  solana_wallet_address: string | null;
  solana_wallet_verified: boolean;
  solana_wallet_verified_at: Date | null;
  solana_wallet_network: string | null;
  solana_wallet_scope_granted: boolean;
  solana_wallet_synced_at: Date | null;
};

// ==================== ERRORS ====================

export class BhidUserInfoError extends Error {
  readonly diagnostic: BhidUserInfoDiagnostic;

  constructor(diagnostic: BhidUserInfoDiagnostic) {
    super('BHID UserInfo request failed');
    this.name = 'BhidUserInfoError';
    this.diagnostic = diagnostic;
  }
}

// ==================== PROFILE HELPERS ====================

function stringClaim(userInfo: UserInfoResponse, claim: string) {
  const value = userInfo[claim];

  return typeof value === 'string' && value.trim()
    ? value.trim()
    : undefined;
}

function safePictureUrl(value?: string | null): string | undefined {
  if (!value) return undefined;

  try {
    const url = new URL(value);

    if (url.protocol === 'https:') {
      return url.href;
    }
  } catch {
    // Ignore invalid picture URLs.
  }

  return undefined;
}

function profileFromUserInfo(
  userInfo: UserInfoResponse,
): BhidProfile {
  return {
    sub: userInfo.sub,
    name: stringClaim(userInfo, 'name'),
    preferredUsername: stringClaim(
      userInfo,
      'preferred_username',
    ),
    picture: safePictureUrl(
      stringClaim(userInfo, 'picture'),
    ),
    bio: stringClaim(userInfo, 'bio'),
    membershipTier: null,
    membershipExpiresAt: null,
    membershipClaimStatus: 'UNKNOWN',
    verificationLevel: null,
    verificationTier: null,
    verificationClaimStatus: 'UNKNOWN',
  };
}

const membershipTiers = new Set<string>([
  'BASIC',
  'PREMIUM',
  'GOLD',
  'PLATINUM',
  'DIAMOND',
]);

function isBhidMembershipTier(
  value: unknown,
): value is BhidMembershipTier {
  return (
    typeof value === 'string' &&
    membershipTiers.has(value)
  );
}

export function parseMembershipExpiry(value: unknown): Date | null {
  if (typeof value !== 'string') {
    return null;
  }

  const parts =
    /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.\d+)?(Z|[+-]\d{2}:\d{2})$/.exec(
      value,
    );

  if (!parts) return null;

  const year = Number(parts[1]);
  const month = Number(parts[2]);
  const day = Number(parts[3]);
  const hour = Number(parts[4]);
  const minute = Number(parts[5]);
  const second = Number(parts[6]);
  const timezone = parts[7];
  const offsetHour =
    timezone === 'Z' ? 0 : Number(timezone.slice(1, 3));
  const offsetMinute =
    timezone === 'Z' ? 0 : Number(timezone.slice(4, 6));
  const leapYear =
    year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
  const daysInMonth = [
    31,
    leapYear ? 29 : 28,
    31,
    30,
    31,
    30,
    31,
    31,
    30,
    31,
    30,
    31,
  ][month - 1];

  if (
    !daysInMonth ||
    day < 1 ||
    day > daysInMonth ||
    hour > 23 ||
    minute > 59 ||
    second > 59 ||
    offsetHour > 23 ||
    offsetMinute > 59
  ) {
    return null;
  }

  const timestamp = Date.parse(value);
  return Number.isFinite(timestamp) ? new Date(timestamp) : null;
}

export function parseMembershipClaims(
  claims: Record<string, unknown>,
  scopeGranted: boolean,
  synchronizedAt = Date.now(),
): BhidMembershipClaims {
  if (!scopeGranted || !Object.hasOwn(claims, 'membership_tier')) {
    return {
      tier: null,
      expiresAt: null,
      status: 'MISSING',
      scopeGranted,
    };
  }

  const rawTier = claims.membership_tier;

  if (!isBhidMembershipTier(rawTier)) {
    return {
      tier: null,
      expiresAt: null,
      status: 'INVALID',
      scopeGranted,
    };
  }

  const tier = rawTier;

  if (tier === 'BASIC') {
    return { tier, expiresAt: null, status: 'VALID', scopeGranted };
  }

  if (!Object.hasOwn(claims, 'membership_expires_at')) {
    return { tier, expiresAt: null, status: 'INVALID', scopeGranted };
  }

  const expiresAt = parseMembershipExpiry(
    claims.membership_expires_at,
  );

  if (!expiresAt) {
    return { tier, expiresAt: null, status: 'INVALID', scopeGranted };
  }

  if (expiresAt.valueOf() <= synchronizedAt) {
    return { tier, expiresAt, status: 'EXPIRED', scopeGranted };
  }

  return { tier, expiresAt, status: 'VALID', scopeGranted };
}

export function parseVerificationClaims(
  claims: Record<string, unknown>,
  scopeGranted: boolean,
): BhidVerificationClaims {
  if (!scopeGranted) {
    return { level: null, tier: null, status: 'MISSING', scopeGranted };
  }

  const tier = claims.verification_tier;
  const tierPresent = Object.hasOwn(claims, 'verification_tier');
  if (tierPresent && (typeof tier !== 'string' || !tier.trim())) {
    return { level: null, tier: null, status: 'INVALID', scopeGranted };
  }

  if (!Object.hasOwn(claims, 'verification_level')) {
    return { level: null, tier: null, status: 'MISSING', scopeGranted };
  }

  const level = claims.verification_level;
  if (
    typeof level !== 'number' ||
    !Number.isInteger(level) ||
    level < 0 ||
    level > 4
  ) {
    return { level: null, tier: null, status: 'INVALID', scopeGranted };
  }

  return {
    level,
    tier: typeof tier === 'string' ? tier.trim() : null,
    status: 'VALID',
    scopeGranted,
  };
}

export function parseBhidSolanaWalletClaims(
  claims: Record<string, unknown>,
  scopeGranted: boolean,
): BhidSolanaWalletClaims {
  if (!scopeGranted) {
    return {
      address: null,
      verified: false,
      verifiedAt: null,
      network: null,
      scopeGranted: false,
      status: 'NOT_GRANTED',
    };
  }

  const address = claims.wallet_address;
  const verifiedAt = parseMembershipExpiry(claims.wallet_verified_at);
  let validAddress: string | null = null;
  if (typeof address === 'string') {
    try {
      const publicKey = new PublicKey(address);
      if (publicKey.toBase58() === address) validAddress = address;
    } catch {
      validAddress = null;
    }
  }

  if (
    claims.wallet_verified === true &&
    validAddress &&
    verifiedAt
  ) {
    return {
      address: validAddress,
      verified: true,
      verifiedAt,
      network: 'mainnet-beta',
      scopeGranted: true,
      status: 'VERIFIED',
    };
  }

  const hasAnyWalletClaim = [
    'wallet_address',
    'wallet_verified',
    'wallet_verified_at',
    'wallets',
  ].some((claim) => Object.hasOwn(claims, claim));

  return {
    address: null,
    verified: false,
    verifiedAt: null,
    network: null,
    scopeGranted: true,
    status: hasAnyWalletClaim ? 'INVALID' : 'MISSING',
  };
}

function profileFromCache(
  row: CachedBhidProfileRow,
): BhidProfile {
  return {
    sub: row.sub,
    name: row.name ?? undefined,
    preferredUsername: row.preferred_username ?? undefined,
    picture: safePictureUrl(row.picture),
    bio: row.bio ?? undefined,
    membershipTier: row.membership_tier,
    membershipExpiresAt: row.membership_expires_at
      ? new Date(row.membership_expires_at).toISOString()
      : null,
    membershipClaimStatus: row.membership_claim_status,
    verificationLevel: row.verification_level,
    verificationTier: row.verification_tier,
    verificationClaimStatus: row.verification_claim_status,
  };
}

function diagnosticFor(
  effectiveGrantedScopes: string[],
  userInfoSucceeded: boolean,
  subjectMatched: boolean,
  claims: Record<string, unknown> | null,
  membership: BhidMembershipClaims | null = null,
  verification: BhidVerificationClaims | null = null,
  wallet: BhidSolanaWalletClaims | null = null,
): BhidUserInfoDiagnostic {
  const claimExists = (claim: string) =>
    claims !== null && Object.hasOwn(claims, claim);

  return {
    effectiveGrantedScopes,
    membershipScopeGranted:
      effectiveGrantedScopes.includes('membership'),
    verificationScopeGranted:
      effectiveGrantedScopes.includes('verification'),
    solanaWalletScopeGranted:
      effectiveGrantedScopes.includes(BHID_WALLET_SCOPE),
    userInfoSucceeded,
    subjectMatched,
    membershipTierPresent: claimExists('membership_tier'),
    membershipExpiryPresent: claimExists('membership_expires_at'),
    verificationLevelPresent: claimExists('verification_level'),
    verificationTierPresent: claimExists('verification_tier'),
    solanaWalletAddressPresent: claimExists('wallet_address'),
    solanaWalletVerifiedPresent: claimExists('wallet_verified'),
    solanaWalletVerifiedAtPresent: claimExists('wallet_verified_at'),
    walletsPresent: claimExists('wallets'),
    membershipCacheStatus: membership?.status ?? 'UNKNOWN',
    verificationCacheStatus: verification?.status ?? 'UNKNOWN',
    solanaWalletCacheStatus: wallet?.status ?? 'UNKNOWN',
  };
}

// ==================== BHID USERINFO ====================

/**
 * Retrieves the authorized profile claims belonging to the
 * subject represented by the supplied BHID access token.
 */
export async function resolveBhidProfileWithDiagnostic(
  config: oidc.Configuration,
  accessToken: string,
  expectedSubject: string,
  effectiveGrantedScopes: string[],
): Promise<{
  profile: BhidProfile;
  membership: BhidMembershipClaims;
  verification: BhidVerificationClaims;
  wallet: BhidSolanaWalletClaims;
  diagnostic: BhidUserInfoDiagnostic;
}> {
  const issuer = process.env.BHID_ISSUER;
  if (!issuer) {
    throw new Error('BHID_ISSUER must be configured');
  }
  const issuerBase = issuer.replace(/\/+$/, '');
  const endpoint = `${issuerBase}/api/oauth/userinfo`;

  if (new URL(endpoint).protocol !== 'https:') {
    throw new Error(
      'BHID UserInfo endpoint must use HTTPS',
    );
  }

  const response = await fetch(endpoint, {
    headers: {
      Authorization: `Bearer ${accessToken}`,
      Accept: 'application/json',
    },
    cache: 'no-store',
    redirect: 'error',
  });

  if (!response.ok) {
    throw new BhidUserInfoError(
      diagnosticFor(effectiveGrantedScopes, false, false, null),
    );
  }

  let claims: unknown;

  try {
    claims = await response.json();
  } catch {
    throw new BhidUserInfoError(
      diagnosticFor(effectiveGrantedScopes, false, false, null),
    );
  }

  if (
    !claims ||
    typeof claims !== 'object' ||
    Array.isArray(claims)
  ) {
    throw new BhidUserInfoError(
      diagnosticFor(effectiveGrantedScopes, false, false, null),
    );
  }

  const userInfo = claims as UserInfoResponse;
  const claimRecord = claims as Record<string, unknown>;

  const subjectMatched =
    typeof userInfo.sub === 'string' &&
    userInfo.sub === expectedSubject;

  const membershipScopeGranted =
    effectiveGrantedScopes.includes('membership');
  const verificationScopeGranted =
    effectiveGrantedScopes.includes('verification');
  const solanaWalletScopeGranted =
    effectiveGrantedScopes.includes(BHID_WALLET_SCOPE);
  const synchronizedAt = Date.now();
  const membership = parseMembershipClaims(
    claimRecord,
    membershipScopeGranted,
    synchronizedAt,
  );
  const verification = parseVerificationClaims(
    claimRecord,
    verificationScopeGranted,
  );
  const wallet = parseBhidSolanaWalletClaims(
    claimRecord,
    solanaWalletScopeGranted,
  );
  const diagnostic = diagnosticFor(
    effectiveGrantedScopes,
    true,
    subjectMatched,
    claimRecord,
    membership,
    verification,
    wallet,
  );

  if (!subjectMatched) {
    throw new BhidUserInfoError(diagnostic);
  }

  return {
    profile: profileFromUserInfo(userInfo),
    membership,
    verification,
    wallet,
    diagnostic,
  };
}

export async function resolveBhidProfile(
  config: oidc.Configuration,
  accessToken: string,
  expectedSubject: string,
): Promise<BhidProfile> {
  const { profile } =
    await resolveBhidProfileWithDiagnostic(
      config,
      accessToken,
      expectedSubject,
      [],
    );

  return profile;
}

// ==================== PERSISTENT PROFILE CACHE ====================

/**
 * Saves or refreshes a BHID profile snapshot in HavenSocial's
 * Neon database.
 *
 * BHID remains the source of truth.
 * HavenSocial stores only the profile information needed
 * for displaying user identities.
 */
export async function saveBhidProfileSnapshot(
  profile: BhidProfile,
  membership: BhidMembershipClaims,
  verification: BhidVerificationClaims,
  wallet: BhidSolanaWalletClaims,
) {
  if (!profile.sub) {
    throw new Error(
      'Cannot save a BHID profile without a subject',
    );
  }

  await db.query(
    `INSERT INTO bhid_profile_cache (
       bhid_sub,
       name,
       preferred_username,
       picture,
       bio,
       synced_at,
       membership_tier,
       membership_expires_at,
       membership_claim_status,
       membership_synced_at,
       verification_level,
       verification_tier,
       verification_claim_status,
       verification_synced_at,
       solana_wallet_address,
       solana_wallet_verified,
       solana_wallet_verified_at,
       solana_wallet_network,
       solana_wallet_scope_granted,
       solana_wallet_synced_at
     )
     VALUES (
       $1, $2, $3, $4, $5, CURRENT_TIMESTAMP,
       $6, $7, $8,
       CASE WHEN $9::boolean THEN CURRENT_TIMESTAMP ELSE NULL END,
       $10, $11, $12,
       CASE WHEN $13::boolean THEN CURRENT_TIMESTAMP ELSE NULL END,
       $14, $15, $16, $17, $18,
       CASE WHEN $18::boolean THEN CURRENT_TIMESTAMP ELSE NULL END
     )
     ON CONFLICT (bhid_sub)
     DO UPDATE SET
       name = EXCLUDED.name,
       preferred_username = EXCLUDED.preferred_username,
       picture = EXCLUDED.picture,
       bio = EXCLUDED.bio,
       synced_at = CURRENT_TIMESTAMP,
       membership_tier = CASE
         WHEN $9::boolean THEN EXCLUDED.membership_tier
         ELSE NULL
       END,
       membership_expires_at = CASE
         WHEN $9::boolean THEN EXCLUDED.membership_expires_at
         ELSE NULL
       END,
       membership_claim_status = EXCLUDED.membership_claim_status,
       membership_synced_at = CASE
         WHEN $9::boolean THEN CURRENT_TIMESTAMP
         ELSE bhid_profile_cache.membership_synced_at
       END,
       verification_level = CASE
         WHEN $13::boolean THEN EXCLUDED.verification_level
         ELSE NULL
       END,
       verification_tier = CASE
         WHEN $13::boolean THEN EXCLUDED.verification_tier
         ELSE NULL
       END,
       verification_claim_status = EXCLUDED.verification_claim_status,
       verification_synced_at = CASE
         WHEN $13::boolean THEN CURRENT_TIMESTAMP
         ELSE bhid_profile_cache.verification_synced_at
       END,
       solana_wallet_address = CASE
         WHEN $18::boolean THEN EXCLUDED.solana_wallet_address
         ELSE bhid_profile_cache.solana_wallet_address
       END,
       solana_wallet_verified = CASE
         WHEN $18::boolean THEN EXCLUDED.solana_wallet_verified
         ELSE bhid_profile_cache.solana_wallet_verified
       END,
       solana_wallet_verified_at = CASE
         WHEN $18::boolean THEN EXCLUDED.solana_wallet_verified_at
         ELSE bhid_profile_cache.solana_wallet_verified_at
       END,
       solana_wallet_network = CASE
         WHEN $18::boolean THEN EXCLUDED.solana_wallet_network
         ELSE bhid_profile_cache.solana_wallet_network
       END,
       solana_wallet_scope_granted = CASE
         WHEN $18::boolean THEN TRUE
         ELSE bhid_profile_cache.solana_wallet_scope_granted
       END,
       solana_wallet_synced_at = CASE
         WHEN $18::boolean THEN CURRENT_TIMESTAMP
         ELSE bhid_profile_cache.solana_wallet_synced_at
       END`,
    [
      profile.sub,
      profile.name ?? null,
      profile.preferredUsername ?? null,
      safePictureUrl(profile.picture) ?? null,
      profile.bio ?? null,
      membership.tier,
      membership.expiresAt,
      membership.status,
      membership.scopeGranted,
      verification.level,
      verification.tier,
      verification.status,
      verification.scopeGranted,
      wallet.address,
      wallet.verified,
      wallet.verifiedAt,
      wallet.network,
      wallet.scopeGranted,
    ],
  );
}

export async function clearBhidWalletForSubject(subject: string) {
  await db.query(
    `UPDATE bhid_profile_cache
     SET solana_wallet_address = NULL,
         solana_wallet_verified = FALSE,
         solana_wallet_verified_at = NULL,
         solana_wallet_network = NULL,
         solana_wallet_scope_granted = FALSE
     WHERE bhid_sub = $1`,
    [subject],
  );
}

export type CachedBhidWallet = {
  address: string | null;
  verified: boolean;
  verifiedAt: Date | null;
  network: string | null;
  scopeGranted: boolean;
  syncedAt: Date | null;
};

export async function getCurrentBhidWallet(
  expectedSubject: string,
): Promise<CachedBhidWallet | null> {
  const result = await db.query<{
    solana_wallet_address: string | null;
    solana_wallet_verified: boolean;
    solana_wallet_verified_at: Date | null;
    solana_wallet_network: string | null;
    solana_wallet_scope_granted: boolean;
    solana_wallet_synced_at: Date | null;
  }>(
    `SELECT solana_wallet_address,
            solana_wallet_verified,
            solana_wallet_verified_at,
            solana_wallet_network,
            solana_wallet_scope_granted,
            solana_wallet_synced_at
     FROM bhid_profile_cache
     WHERE bhid_sub = $1`,
    [expectedSubject],
  );
  const row = result.rows[0];
  if (!row) return null;

  return {
    address: row.solana_wallet_address,
    verified: row.solana_wallet_verified,
    verifiedAt: row.solana_wallet_verified_at,
    network: row.solana_wallet_network,
    scopeGranted: row.solana_wallet_scope_granted,
    syncedAt: row.solana_wallet_synced_at,
  };
}

/**
 * Reads persistent profile snapshots from Neon.
 *
 * This query deliberately does not depend on app_sessions.
 * A user's expired or revoked login session therefore does
 * not remove their previously saved profile information.
 */
async function getCachedBhidProfiles(
  subjects: string[],
): Promise<Map<string, BhidProfile>> {
  const profiles = new Map<string, BhidProfile>();

  if (!subjects.length) {
    return profiles;
  }

  const result = await db.query<CachedBhidProfileRow>(
    `SELECT
       p.bhid_sub AS sub,
       p.name,
       p.preferred_username,
       p.picture,
       p.bio,
       p.membership_tier,
       p.membership_expires_at,
       p.membership_claim_status,
       p.verification_level,
       p.verification_tier,
       p.verification_claim_status
     FROM bhid_profile_cache p
     JOIN users u
       ON u.bhid_sub = p.bhid_sub
     WHERE p.bhid_sub = ANY($1::text[])
       AND u.app_status = 'ACTIVE'`,
    [subjects],
  );

  for (const row of result.rows) {
    profiles.set(
      row.sub,
      profileFromCache(row),
    );
  }

  return profiles;
}

export async function getCachedBhidProfile(
  subject: string,
): Promise<BhidProfile | null> {
  const profiles = await getCachedBhidProfiles([subject]);
  return profiles.get(subject) ?? null;
}

// ==================== CURRENT USER PROFILE ====================

/**
 * Returns the current user's profile.
 *
 * UserInfo is synchronized during the validated BHID callback.
 * Rendering reads the saved snapshot and never calls UserInfo.
 */
export async function getCurrentBhidProfile(
  expectedSubject: string,
): Promise<BhidProfile | null> {
  return getCachedBhidProfile(expectedSubject);
}

// ==================== MULTIPLE USER PROFILES ====================

/**
 * Retrieves profiles for feed authors, reply authors,
 * reshare authors, followers and following accounts.
 *
 * Reads saved profiles without calling BHID UserInfo during
 * feed, search, notification, or profile rendering.
 */
export async function getBhidProfiles(
  subjects: string[],
): Promise<Map<string, BhidProfile>> {
  const uniqueSubjects = [
    ...new Set(
      subjects
        .filter(
          (subject): subject is string =>
            typeof subject === 'string',
        )
        .map((subject) => subject.trim())
        .filter(Boolean),
    ),
  ];

  return getCachedBhidProfiles(uniqueSubjects);
}
