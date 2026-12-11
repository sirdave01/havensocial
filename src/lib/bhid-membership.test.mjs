import assert from 'node:assert/strict';
import test from 'node:test';

import { getBhidMembershipUrl } from './bhid.ts';
import { shouldShowMembershipUpgrade } from './bhid/profile.ts';

test('Upgrade remains visible for all tiers below Diamond', () => {
  for (const membershipTier of [
    'BASIC',
    'PREMIUM',
    'GOLD',
    'PLATINUM',
  ]) {
    assert.equal(
      shouldShowMembershipUpgrade({
        membershipTier,
        membershipClaimStatus: 'VALID',
      }),
      true,
      `${membershipTier} should be able to upgrade`,
    );
  }
});

test('Upgrade is hidden only for a valid Diamond membership', () => {
  assert.equal(
    shouldShowMembershipUpgrade({
      membershipTier: 'DIAMOND',
      membershipClaimStatus: 'VALID',
    }),
    false,
  );
  assert.equal(
    shouldShowMembershipUpgrade({
      membershipTier: 'DIAMOND',
      membershipClaimStatus: 'EXPIRED',
    }),
    true,
  );
  assert.equal(
    shouldShowMembershipUpgrade({
      membershipTier: 'DIAMOND',
      membershipClaimStatus: 'UNKNOWN',
    }),
    true,
  );
  assert.equal(shouldShowMembershipUpgrade(null), true);
});

test('BHID membership link uses the configured issuer domain and membership route', () => {
  const previousIssuer = process.env.BHID_ISSUER;
  process.env.BHID_ISSUER = 'https://auth.bytehaven.world/';

  try {
    assert.equal(
      getBhidMembershipUrl(),
      'https://auth.bytehaven.world/membership',
    );
  } finally {
    if (previousIssuer === undefined) delete process.env.BHID_ISSUER;
    else process.env.BHID_ISSUER = previousIssuer;
  }
});
