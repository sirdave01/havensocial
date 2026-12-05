
import * as oidc from 'openid-client';
import type { UserInfoResponse } from 'openid-client';

import { db } from '../../models/db.js';

// ==================== PROFILE TYPES ====================

export type BhidProfile = {
  sub: string;
  name?: string;
  preferredUsername?: string;
  picture?: string;
  bio?: string;
  verificationLevel: number | null;
  verificationTier: string | null;
  verificationClaimStatus: BhidVerificationClaimStatus;
};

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
};

export type BhidUserInfoDiagnostic = {
  httpStatus: number;
  succeeded: boolean;
  subjectMatches: boolean;
  claimNames: string[];
  picturePresent: boolean;
  namePresent: boolean;
  preferredUsernamePresent: boolean;
  bioPresent: boolean;
  verificationPresent: boolean;
};

type CachedBhidProfileRow = {
  sub: string;
  name: string | null;
  preferred_username: string | null;
  picture: string | null;
  bio: string | null;
  verification_level: number | null;
  verification_tier: string | null;
  verification_claim_status: BhidVerificationClaimStatus;
};

// ==================== ERRORS ====================

export class BhidUserInfoError extends Error {
  constructor(readonly diagnostic: BhidUserInfoDiagnostic) {
    super('BHID UserInfo request failed');
    this.name = 'BhidUserInfoError';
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

function membershipFromUserInfo(
  claims: Record<string, unknown>,
  scopeGranted: boolean,
): BhidMembershipClaims {
  if (
    !scopeGranted ||
    !Object.hasOwn(claims, 'membership_tier') ||
    !Object.hasOwn(claims, 'membership_expires_at') ||
    claims.membership_tier === null ||
    claims.membership_expires_at === null
  ) {
    return { tier: null, expiresAt: null, status: 'MISSING' };
  }

  const rawTier = claims.membership_tier;
  const expiresAt = parseMembershipExpiry(
    claims.membership_expires_at,
  );

  if (!isBhidMembershipTier(rawTier) || !expiresAt) {
    return { tier: null, expiresAt: null, status: 'INVALID' };
  }

  const tier = rawTier;

  if (expiresAt.valueOf() <= Date.now()) {
    return { tier, expiresAt, status: 'EXPIRED' };
  }

  return { tier, expiresAt, status: 'VALID' };
}

function verificationFromUserInfo(
  claims: Record<string, unknown>,
  scopeGranted: boolean,
): BhidVerificationClaims {
  if (
    !scopeGranted ||
    !Object.hasOwn(claims, 'verification_level') ||
    !Object.hasOwn(claims, 'verification_tier')
  ) {
    return { level: null, tier: null, status: 'MISSING' };
  }

  const level = claims.verification_level;
  const tier = claims.verification_tier;

  if (
    typeof level !== 'number' ||
    !Number.isInteger(level) ||
    level < 0 ||
    level > 4 ||
    typeof tier !== 'string' ||
    tier.trim().length === 0
  ) {
    return { level: null, tier: null, status: 'INVALID' };
  }

  return { level, tier, status: 'VALID' };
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
    verificationLevel: row.verification_level,
    verificationTier: row.verification_tier,
    verificationClaimStatus: row.verification_claim_status,
  };
}

function diagnosticFor(
  status: number,
  succeeded: boolean,
  subjectMatches: boolean,
  claimNames: string[],
): BhidUserInfoDiagnostic {
  return {
    httpStatus: status,
    succeeded,
    subjectMatches,
    claimNames,
    picturePresent: claimNames.includes('picture'),
    namePresent: claimNames.includes('name'),
    preferredUsernamePresent: claimNames.includes(
      'preferred_username',
    ),
    bioPresent: claimNames.includes('bio'),
    verificationPresent: claimNames.some(
      (claim) => /verif/i.test(claim),
    ),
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
  membershipScopeGranted: boolean,
  verificationScopeGranted: boolean,
): Promise<{
  profile: BhidProfile;
  membership: BhidMembershipClaims;
  verification: BhidVerificationClaims;
  diagnostic: BhidUserInfoDiagnostic;
}> {
  const endpoint = config.serverMetadata().userinfo_endpoint;

  if (!endpoint || new URL(endpoint).protocol !== 'https:') {
    throw new Error(
      'BHID UserInfo endpoint must be advertised over HTTPS',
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
      diagnosticFor(response.status, false, false, []),
    );
  }

  let claims: unknown;

  try {
    claims = await response.json();
  } catch {
    throw new BhidUserInfoError(
      diagnosticFor(response.status, false, false, []),
    );
  }

  if (
    !claims ||
    typeof claims !== 'object' ||
    Array.isArray(claims)
  ) {
    throw new BhidUserInfoError(
      diagnosticFor(response.status, false, false, []),
    );
  }

  const claimNames = Object.keys(claims);
  const userInfo = claims as UserInfoResponse;
  const claimRecord = claims as Record<string, unknown>;

  const subjectMatches =
    typeof userInfo.sub === 'string' &&
    userInfo.sub === expectedSubject;

  const diagnostic = diagnosticFor(
    response.status,
    true,
    subjectMatches,
    claimNames,
  );

  if (!subjectMatches) {
    throw new BhidUserInfoError(diagnostic);
  }

  return {
    profile: profileFromUserInfo(userInfo),
    membership: membershipFromUserInfo(
      claimRecord,
      membershipScopeGranted,
    ),
    verification: verificationFromUserInfo(
      claimRecord,
      verificationScopeGranted,
    ),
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
      false,
      false,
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
  membership?: BhidMembershipClaims,
  verification?: BhidVerificationClaims,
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
       verification_synced_at
     )
     VALUES (
       $1, $2, $3, $4, $5, CURRENT_TIMESTAMP,
       $6, $7, $8,
       CASE WHEN $9::boolean THEN CURRENT_TIMESTAMP ELSE NULL END,
       $10, $11, $12,
       CASE WHEN $13::boolean THEN CURRENT_TIMESTAMP ELSE NULL END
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
         ELSE bhid_profile_cache.membership_tier
       END,
       membership_expires_at = CASE
         WHEN $9::boolean THEN EXCLUDED.membership_expires_at
         ELSE bhid_profile_cache.membership_expires_at
       END,
       membership_claim_status = CASE
         WHEN $9::boolean THEN EXCLUDED.membership_claim_status
         ELSE bhid_profile_cache.membership_claim_status
       END,
       membership_synced_at = CASE
         WHEN $9::boolean THEN CURRENT_TIMESTAMP
         ELSE bhid_profile_cache.membership_synced_at
       END,
       verification_level = CASE
         WHEN $13::boolean THEN EXCLUDED.verification_level
         ELSE bhid_profile_cache.verification_level
       END,
       verification_tier = CASE
         WHEN $13::boolean THEN EXCLUDED.verification_tier
         ELSE bhid_profile_cache.verification_tier
       END,
       verification_claim_status = CASE
         WHEN $13::boolean THEN EXCLUDED.verification_claim_status
         ELSE bhid_profile_cache.verification_claim_status
       END,
       verification_synced_at = CASE
         WHEN $13::boolean THEN CURRENT_TIMESTAMP
         ELSE bhid_profile_cache.verification_synced_at
       END`,
    [
      profile.sub,
      profile.name ?? null,
      profile.preferredUsername ?? null,
      safePictureUrl(profile.picture) ?? null,
      profile.bio ?? null,
      membership?.tier ?? null,
      membership?.expiresAt ?? null,
      membership?.status ?? 'UNKNOWN',
      membership !== undefined,
      verification?.level ?? null,
      verification?.tier ?? null,
      verification?.status ?? 'UNKNOWN',
      verification !== undefined,
    ],
  );
}

export async function markBhidClaimsUnknown(subject: string) {
  await db.query(
    `UPDATE bhid_profile_cache
     SET membership_tier = NULL,
         membership_expires_at = NULL,
         membership_claim_status = 'UNKNOWN',
         verification_level = NULL,
         verification_tier = NULL,
         verification_claim_status = 'UNKNOWN'
     WHERE bhid_sub = $1`,
    [subject],
  );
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
