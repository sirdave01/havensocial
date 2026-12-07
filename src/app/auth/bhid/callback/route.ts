
import * as oidc from 'openid-client';
import { NextRequest, NextResponse } from 'next/server';

import {
  getBhidConfiguration,
  getBhidRedirectUri,
  getHavenSocialOrigin,
} from '@/lib/bhid';

import { findBhidUser, upsertBhidUser } from '@/lib/bhid-user';

import {
  getCachedBhidProfile,
  resolveBhidProfileWithDiagnostic,
  saveBhidProfileSnapshot,
  BhidUserInfoError,
  type BhidMembershipClaims,
  type BhidProfile,
  type BhidSolanaWalletClaims,
  type BhidUserInfoDiagnostic,
  type BhidVerificationClaims,
} from '@/lib/bhid/profile';

import {
  createAppSession,
  getHavenSession,
  updateCurrentAppSessionBhidTokens,
} from '@/lib/session';
import { clearCurrentBhidWalletAuthorization } from '@/lib/bhid/session-tokens';
import { parseBhidGrantedScopes } from '@/lib/bhid/oauth';

export const runtime = 'nodejs';

function safeProviderErrorCode(value: string) {
  return /^[a-zA-Z0-9._-]{1,64}$/.test(value)
    ? value
    : 'unrecognized';
}

function logBhidSyncDiagnostic(
  diagnostic: {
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
    solanaWalletNetworkPresent: boolean;
    membershipCacheStatus: string;
    verificationCacheStatus: string;
    solanaWalletCacheStatus: string;
    cacheUpsertSucceeded?: boolean;
  },
) {
  console.info('BHID claim sync diagnostic:', diagnostic);
}

export async function GET(request: NextRequest) {
  const session = await getHavenSession();
  const transaction = session.oauth;

  delete session.oauth;

  const returnedState = request.nextUrl.searchParams.get('state');

  if (
    !transaction ||
    !returnedState ||
    returnedState !== transaction.state
  ) {
    await session.save();

    return NextResponse.redirect(
      new URL('/login?error=oauth_state', getHavenSocialOrigin()),
    );
  }

  const providerError = request.nextUrl.searchParams.get('error');

  if (providerError) {
    const errorCode = safeProviderErrorCode(providerError);

    console.warn('BHID authorization failed:', {
      code: errorCode,
    });

    await session.save();

    if (
      errorCode === 'invalid_scope' &&
      transaction.expectedSubject &&
      session.appSessionToken
    ) {
      const currentUser = await findBhidUser(transaction.expectedSubject);
      if (currentUser) {
        await clearCurrentBhidWalletAuthorization(
          currentUser.users_id,
          transaction.expectedSubject,
        );
        return NextResponse.redirect(
          new URL(
            '/creator-rewards?error=bhid_scope_unavailable',
            getHavenSocialOrigin(),
          ),
        );
      }
    }

    const loginError =
      errorCode === 'invalid_scope'
        ? 'invalid_scope'
        : errorCode === 'access_denied'
          ? 'oauth_denied'
          : 'oauth_provider_error';

    return NextResponse.redirect(
      new URL(`/login?error=${loginError}`, getHavenSocialOrigin()),
    );
  }

  let callbackStage = 'configuration';

  try {
    const config = await getBhidConfiguration();
    const callbackUrl = new URL(getBhidRedirectUri());

    request.nextUrl.searchParams.forEach((value, key) => {
      callbackUrl.searchParams.set(key, value);
    });

    // Exchange the authorization code for BHID tokens.
    callbackStage = 'token_exchange';

    const tokens = await oidc.authorizationCodeGrant(
      config,
      callbackUrl,
      {
        expectedState: transaction.state,
        expectedNonce: transaction.nonce,
        pkceCodeVerifier: transaction.codeVerifier,
        idTokenExpected: true,
      },
    );

    // Validate the ID token subject.
    callbackStage = 'id_token_validation';

    const idTokenClaims = tokens.claims();

    if (!idTokenClaims?.sub) {
      throw new Error(
        'BHID did not return a signed ID token subject',
      );
    }

    if (
      transaction.expectedSubject &&
      idTokenClaims.sub !== transaction.expectedSubject
    ) {
      await session.save();
      return NextResponse.redirect(
        new URL(
          '/creator-rewards?error=bhid_account_mismatch',
          getHavenSocialOrigin(),
        ),
      );
    }

    // Do not provision accounts until trusted UserInfo has been verified.
    const linkedUser = await findBhidUser(idTokenClaims.sub);

    if (linkedUser && linkedUser.app_status !== 'ACTIVE') {
      await session.save();

      return NextResponse.redirect(
        new URL('/login?error=account_unavailable', getHavenSocialOrigin()),
      );
    }

    // Retrieve the profile authorized by the signing-in user.
    callbackStage = 'userinfo';

    const effectiveGrantedScopes = parseBhidGrantedScopes(
      tokens.scope ?? transaction.scopes?.join(' '),
    );
    const membershipScopeGranted =
      effectiveGrantedScopes.includes('membership');
    const verificationScopeGranted =
      effectiveGrantedScopes.includes('verification');
    const solanaWalletScopeGranted =
      effectiveGrantedScopes.includes('solana_wallet');

    let profile: BhidProfile;
    let membership: BhidMembershipClaims | undefined;
    let verification: BhidVerificationClaims | undefined;
    let wallet: BhidSolanaWalletClaims | undefined;
    let profileDiagnostic: BhidUserInfoDiagnostic | undefined;
    let userInfoSucceeded = false;

    try {
      const profileResult = await resolveBhidProfileWithDiagnostic(
        config,
        tokens.access_token,
        idTokenClaims.sub,
        effectiveGrantedScopes,
      );

      profile = profileResult.profile;
      membership = profileResult.membership;
      verification = profileResult.verification;
      wallet = profileResult.wallet;
      profileDiagnostic = profileResult.diagnostic;
      userInfoSucceeded = true;
    } catch (error) {
      const diagnostic =
        error instanceof BhidUserInfoError
          ? error.diagnostic
          : {
              effectiveGrantedScopes,
              membershipScopeGranted,
              verificationScopeGranted,
              solanaWalletScopeGranted,
              userInfoSucceeded: false,
              subjectMatched: false,
              membershipTierPresent: false,
              membershipExpiryPresent: false,
              verificationLevelPresent: false,
              verificationTierPresent: false,
              solanaWalletAddressPresent: false,
              solanaWalletVerifiedPresent: false,
              solanaWalletVerifiedAtPresent: false,
              solanaWalletNetworkPresent: false,
              membershipCacheStatus: 'UNKNOWN',
              verificationCacheStatus: 'UNKNOWN',
              solanaWalletCacheStatus: 'UNKNOWN',
            };
      logBhidSyncDiagnostic(diagnostic);

      const isSubjectMismatch =
        error instanceof BhidUserInfoError &&
        error.diagnostic.userInfoSucceeded &&
        !error.diagnostic.subjectMatched;

      if (isSubjectMismatch || !linkedUser) {
        throw error;
      }

      const cachedProfile = await getCachedBhidProfile(idTokenClaims.sub);

      if (!cachedProfile) {
        throw error;
      }

      profile = cachedProfile;
    }

    // Create or retrieve the HavenSocial account.
    callbackStage = 'user_provisioning';

    const user = await upsertBhidUser(idTokenClaims.sub);

    if (user.app_status !== 'ACTIVE') {
      await session.save();

      return NextResponse.redirect(
        new URL(
          '/login?error=account_unavailable',
          getHavenSocialOrigin(),
        ),
      );
    }

    if (transaction.expectedSubject && !solanaWalletScopeGranted) {
      await clearCurrentBhidWalletAuthorization(
        user.users_id,
        idTokenClaims.sub,
      );
    }

    // Persist the user's BHID profile independently of their session.
    if (userInfoSucceeded) {
      callbackStage = 'profile_cache';

      if (!profileDiagnostic || !membership || !verification || !wallet) {
        throw new Error('BHID UserInfo synchronization data is incomplete');
      }

      try {
        await saveBhidProfileSnapshot(profile, membership, verification, wallet);
        logBhidSyncDiagnostic({
          ...profileDiagnostic,
          cacheUpsertSucceeded: true,
        });
      } catch (error) {
        logBhidSyncDiagnostic({
          ...profileDiagnostic,
          cacheUpsertSucceeded: false,
        });
        throw error;
      }
    }

    // Calculate BHID access-token expiry.
    const expiresIn = tokens.expiresIn();

    const accessTokenExpiresAt =
      expiresIn === undefined
        ? null
        : new Date(Date.now() + expiresIn * 1000);

    // Create the HavenSocial application session.
    callbackStage = 'app_session_creation';

    if (transaction.expectedSubject) {
      if (!session.appSessionToken) {
        throw new Error('Wallet reauthorization session is missing');
      }
      await updateCurrentAppSessionBhidTokens(
        session.appSessionToken,
        user.users_id,
        tokens.access_token,
        accessTokenExpiresAt,
        tokens.refresh_token,
        effectiveGrantedScopes,
      );
    } else {
      session.appSessionToken = await createAppSession(
        user.users_id,
        tokens.access_token,
        accessTokenExpiresAt,
        tokens.refresh_token,
        effectiveGrantedScopes,
      );
    }

    // Persist the authenticated session.
    callbackStage = 'session_persistence';

    await session.save();

    return NextResponse.redirect(
      new URL('/feed', getHavenSocialOrigin()),
    );
  } catch (error) {
    if (!(error instanceof BhidUserInfoError) || process.env.NODE_ENV === 'production') {
      const errorCode =
        typeof error === 'object' &&
        error !== null &&
        'code' in error &&
        typeof error.code === 'string' &&
        /^[a-zA-Z0-9._-]{1,64}$/.test(error.code)
          ? error.code
          : undefined;

      console.error('BHID callback failed:', {
        stage: callbackStage,
        errorName:
          error instanceof Error
            ? error.name
            : 'NonError',
        ...(errorCode ? { errorCode } : {}),
      });
    }

    await session.save();

    return NextResponse.redirect(
      new URL(
        '/login?error=oauth_callback',
        getHavenSocialOrigin(),
      ),
    );
  }
}
