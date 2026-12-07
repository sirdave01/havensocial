import * as oidc from 'openid-client';
import { NextResponse } from 'next/server';
import { getBhidConfiguration, getBhidRedirectUri, getHavenSocialOrigin } from '@/lib/bhid';
import { getLinkedUser } from '@/lib/linked-user';
import { getHavenSession } from '@/lib/session';
import { BHID_OAUTH_SCOPES } from '@/lib/bhid/oauth';

export const runtime = 'nodejs';

export async function GET(request: Request) {
  const linkedUser = await getLinkedUser();
  const reauthorizeWallet =
    new URL(request.url).searchParams.get('reauthorize') === 'wallet';
  if (linkedUser && !reauthorizeWallet) {
    return NextResponse.redirect(new URL('/feed', getHavenSocialOrigin()));
  }

  const session = await getHavenSession();
  const config = await getBhidConfiguration();
  const codeVerifier = oidc.randomPKCECodeVerifier();
  const codeChallenge = await oidc.calculatePKCECodeChallenge(codeVerifier);
  const state = oidc.randomState();
  const nonce = oidc.randomNonce();

  session.oauth = {
    state,
    nonce,
    codeVerifier,
    ...(reauthorizeWallet && linkedUser
      ? { expectedSubject: linkedUser.bhid_sub }
      : {}),
  };
  await session.save();

  const parameters = new URLSearchParams({
    redirect_uri: getBhidRedirectUri(),
    scope: BHID_OAUTH_SCOPES.join(' '),
    response_type: 'code',
    code_challenge: codeChallenge,
    code_challenge_method: 'S256',
    state,
    nonce,
  });

  return NextResponse.redirect(oidc.buildAuthorizationUrl(config, parameters));
}
