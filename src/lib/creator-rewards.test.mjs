import assert from 'node:assert/strict';
import test from 'node:test';
import {
  compareHbtAmounts,
  CREATOR_REWARD_RATES,
  getCreatorRewardRate,
  MINIMUM_WITHDRAWAL_HBT,
  normalizeHbtAmount,
} from './creator-rewards.ts';

test('verification tiers use the configured exact per-view HBT rates', () => {
  assert.deepEqual(CREATOR_REWARD_RATES, {
    BASIC: '0.00001',
    PREMIUM: '0.0001',
    GOLD: '0.001',
    PLATINUM: '0.01',
    DIAMOND: '0.1',
  });
  assert.equal(getCreatorRewardRate('BASIC', 1), '0.00001');
  assert.equal(getCreatorRewardRate('BASIC', 0), '0.00001');
  assert.equal(getCreatorRewardRate('premium', 2), '0.0001');
  assert.equal(getCreatorRewardRate(' Gold ', 3), '0.001');
  assert.equal(getCreatorRewardRate('DIAMOND', 4), '0.1');
  assert.equal(getCreatorRewardRate('UNKNOWN', 2), null);
  assert.equal(getCreatorRewardRate('GOLD', 5), null);
  assert.equal(getCreatorRewardRate('GOLD', null), null);
});

test('HBT amounts normalize and compare without floating-point arithmetic', () => {
  assert.equal(normalizeHbtAmount('000'), null);
  assert.equal(normalizeHbtAmount('10.000000000'), '10');
  assert.equal(normalizeHbtAmount('0.000010001'), '0.000010001');
  assert.equal(normalizeHbtAmount('1e1'), null);
  assert.equal(normalizeHbtAmount('1'.repeat(30)), null);
  assert.equal(compareHbtAmounts('9.999999999', '10'), -1);
  assert.equal(compareHbtAmounts('10.000000001', '10'), 1);
  assert.equal(compareHbtAmounts('10.000', '10'), 0);
});

test('minimum withdrawal amount is ten HBT', () => {
  assert.equal(MINIMUM_WITHDRAWAL_HBT, '10');
  assert.equal(compareHbtAmounts('9.999999999', MINIMUM_WITHDRAWAL_HBT), -1);
  assert.equal(compareHbtAmounts('10', MINIMUM_WITHDRAWAL_HBT), 0);
});
