import assert from 'node:assert/strict';
import test from 'node:test';
import {
  clearBhidWalletForSubject,
  getCurrentBhidWallet,
  resolveBhidProfileWithDiagnostic,
  BhidUserInfoError,
  parseBhidSolanaWalletClaims,
} from './bhid/profile.ts';
import { db } from '../models/db.js';
import {
  BHID_OAUTH_SCOPES,
  parseBhidGrantedScopes,
} from './bhid/oauth.ts';

const primaryWallet = 'AKnL4NNf3DGWZJS6cPknBuEGnVsV4A4m5tgebLHaRSZ9';
const changedPrimaryWallet = '9hSR6S7WPtxmTojgo6GG3k4yDPecgJY292j7xrsUGWBu';
const walletClaims = (address = primaryWallet) => ({
  solana_wallet_address: address,
  solana_wallet_verified: true,
  solana_wallet_verified_at: '2026-12-01T10:20:30.000Z',
  solana_wallet_network: 'mainnet-beta',
});

test('OAuth keeps existing scopes and adds the verified-wallet scope', () => {
  assert.deepEqual(BHID_OAUTH_SCOPES, [
    'openid',
    'profile',
    'membership',
    'verification',
    'solana_wallet',
  ]);
  assert.deepEqual(
    parseBhidGrantedScopes('openid profile membership verification solana_wallet'),
    [...BHID_OAUTH_SCOPES],
  );
  assert.deepEqual(parseBhidGrantedScopes(undefined), [...BHID_OAUTH_SCOPES]);
});

test('wallet claims are unavailable when BHID did not grant the scope', () => {
  const parsed = parseBhidSolanaWalletClaims(walletClaims(), false);
  assert.equal(parsed.status, 'NOT_GRANTED');
  assert.equal(parsed.address, null);
  assert.equal(parsed.verified, false);
});

test('an authorized UserInfo response with omitted wallet claims clears the wallet', () => {
  const parsed = parseBhidSolanaWalletClaims({ sub: 'bhid-user' }, true);
  assert.equal(parsed.status, 'MISSING');
  assert.equal(parsed.address, null);
  assert.equal(parsed.verified, false);
});

test('unverified, malformed, and wrong-network wallet claims are rejected', () => {
  assert.equal(
    parseBhidSolanaWalletClaims(
      { ...walletClaims(), solana_wallet_verified: false },
      true,
    ).status,
    'INVALID',
  );
  assert.equal(
    parseBhidSolanaWalletClaims(
      walletClaims('not-a-solana-address'),
      true,
    ).status,
    'INVALID',
  );
  assert.equal(
    parseBhidSolanaWalletClaims(
      { ...walletClaims(), solana_wallet_network: 'devnet' },
      true,
    ).status,
    'INVALID',
  );
  assert.equal(
    parseBhidSolanaWalletClaims(
      { ...walletClaims(), solana_wallet_verified_at: 'not-a-date' },
      true,
    ).status,
    'INVALID',
  );
  assert.equal(
    parseBhidSolanaWalletClaims(
      { ...walletClaims(), solana_wallet_verified_at: '2026-02-30T10:20:30Z' },
      true,
    ).status,
    'INVALID',
  );
});

test('UserInfo accepts only claims tied to the currently authenticated BHID subject', async () => {
  const previousIssuer = process.env.BHID_ISSUER;
  const previousFetch = globalThis.fetch;
  process.env.BHID_ISSUER = 'https://auth.example.test';
  globalThis.fetch = async (url, options) => {
    assert.equal(url, 'https://auth.example.test/api/oauth/userinfo');
    assert.equal(options.headers.Authorization, 'Bearer server-only-token');
    return Response.json({ sub: 'another-bhid-user', ...walletClaims() });
  };

  try {
    await assert.rejects(
      resolveBhidProfileWithDiagnostic(
        { serverMetadata: () => ({}) },
        'server-only-token',
        'current-bhid-user',
        ['openid', 'solana_wallet'],
      ),
      (error) => {
        assert.ok(error instanceof BhidUserInfoError);
        assert.equal(error.diagnostic.subjectMatched, false);
        return true;
      },
    );
  } finally {
    globalThis.fetch = previousFetch;
    if (previousIssuer === undefined) delete process.env.BHID_ISSUER;
    else process.env.BHID_ISSUER = previousIssuer;
  }
});

test('a changed BHID primary wallet is used instead of the former primary', () => {
  const first = parseBhidSolanaWalletClaims(walletClaims(), true);
  const second = parseBhidSolanaWalletClaims(
    walletClaims(changedPrimaryWallet),
    true,
  );
  assert.equal(first.address, primaryWallet);
  assert.equal(second.address, changedPrimaryWallet);
});

test('stale wallet cache clearing is subject-scoped and removes payout eligibility', async () => {
  const originalQuery = db.query;
  const queries = [];
  db.query = async (text, params) => {
    queries.push({ text, params });
    return { rows: [] };
  };
  try {
    await clearBhidWalletForSubject('current-bhid-user');
    assert.match(queries[0].text, /solana_wallet_address = NULL/);
    assert.match(queries[0].text, /solana_wallet_verified = FALSE/);
    assert.match(queries[0].text, /WHERE bhid_sub = \$1/);
    assert.deepEqual(queries[0].params, ['current-bhid-user']);

    queries.length = 0;
    db.query = async (text, params) => {
      queries.push({ text, params });
      return {
        rows: [{
          solana_wallet_address: null,
          solana_wallet_verified: false,
          solana_wallet_verified_at: null,
          solana_wallet_network: null,
          solana_wallet_scope_granted: false,
          solana_wallet_synced_at: new Date(),
        }],
      };
    };
    const wallet = await getCurrentBhidWallet('current-bhid-user');
    assert.equal(wallet.scopeGranted, false);
    assert.equal(wallet.address, null);
    assert.match(queries[0].text, /WHERE bhid_sub = \$1/);
    assert.deepEqual(queries[0].params, ['current-bhid-user']);
  } finally {
    db.query = originalQuery;
  }
});
