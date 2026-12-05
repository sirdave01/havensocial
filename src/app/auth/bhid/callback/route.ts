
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
  markBhidClaimsUnknown,
  BhidUserInfoError,
} from '@/lib/bhid/profile';

import {
  createAppSession,
  getHavenSession,
} from '@/lib/session';

export const runtime = 'nodejs';

function safeProviderErrorCode(value: string) {
  return /^[a-zA-Z0-9._-]{1,64}$/.test(value)
    ? value
    : 'unrecognized';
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

    const membershipScopeGranted =
      tokens.scope === undefined ||
      tokens.scope.split(/\s+/).includes('membership');
    const verificationScopeGranted =
      tokens.scope === undefined ||
      tokens.scope.split(/\s+/).includes('verification');

    let profile;
    let membership;
    let verification;
    let userInfoSucceeded = false;

    try {
      const profileResult = await resolveBhidProfileWithDiagnostic(
        config,
        tokens.access_token,
        idTokenClaims.sub,
        membershipScopeGranted,
        verificationScopeGranted,
      );

      profile = profileResult.profile;
      membership = profileResult.membership;
      verification = profileResult.verification;
      userInfoSucceeded = true;

      if (process.env.NODE_ENV !== 'production') {
        console.info('BHID UserInfo diagnostic:', profileResult.diagnostic);
      }
    } catch (error) {
      try {
        await markBhidClaimsUnknown(idTokenClaims.sub);
      } catch (cacheError) {
        console.error('Could not invalidate BHID claim cache:', {
          errorName:
            cacheError instanceof Error
              ? cacheError.name
              : 'NonError',
        });
        throw cacheError;
      }

      const isSubjectMismatch =
        error instanceof BhidUserInfoError &&
        error.diagnostic.succeeded &&
        !error.diagnostic.subjectMatches;

      if (isSubjectMismatch || !linkedUser) {
        throw error;
      }

      const cachedProfile = await getCachedBhidProfile(idTokenClaims.sub);

      if (!cachedProfile) {
        throw error;
      }

      console.warn('BHID UserInfo failed; using cached profile for existing account:', {
        errorName:
          error instanceof Error
            ? error.name
            : 'NonError',
      });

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

    // Persist the user's BHID profile independently of their session.
    if (userInfoSucceeded) {
      callbackStage = 'profile_cache';

      await saveBhidProfileSnapshot(profile, membership, verification);
    }

    // Calculate BHID access-token expiry.
    const expiresIn = tokens.expiresIn();

    const accessTokenExpiresAt =
      expiresIn === undefined
        ? null
        : new Date(Date.now() + expiresIn * 1000);

    // Create the HavenSocial application session.
    callbackStage = 'app_session_creation';

    session.appSessionToken = await createAppSession(
      user.users_id,
      tokens.access_token,
      accessTokenExpiresAt,
    );

    // Persist the authenticated session.
    callbackStage = 'session_persistence';

    await session.save();

    return NextResponse.redirect(
      new URL('/feed', getHavenSocialOrigin()),
    );
  } catch (error) {
    if (
      error instanceof BhidUserInfoError &&
      process.env.NODE_ENV !== 'production'
    ) {
      console.warn(
        'BHID UserInfo diagnostic:',
        error.diagnostic,
      );
    } else {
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
