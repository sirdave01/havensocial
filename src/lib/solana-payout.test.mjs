import assert from 'node:assert/strict';
import test from 'node:test';
import bs58 from 'bs58';
import { Keypair } from '@solana/web3.js';
import {
  getHbtPayoutConfiguration,
  getHbtPayoutConfigurationStatus,
  decryptSignedHbtTransaction,
  encryptSignedHbtTransaction,
  HBT_REWARDS_WALLET_ADDRESS,
  HBT_TOKEN_MINT_ADDRESS,
  HbtPayoutConfigurationError,
  hbtToBaseUnits,
} from './solana-payout.ts';

const validEnv = (privateKey = '') => ({
  SOLANA_RPC_URL: 'https://rpc.example.test',
  HBT_REWARDS_WALLET_ADDRESS,
  HBT_TOKEN_MINT: HBT_TOKEN_MINT_ADDRESS,
  HBT_REWARDS_WALLET_PRIVATE_KEY: privateKey,
});

test('missing payout configuration stays disabled without accepting a payout', () => {
  assert.equal(getHbtPayoutConfigurationStatus({}).enabled, false);
  assert.throws(
    () => getHbtPayoutConfiguration({}),
    HbtPayoutConfigurationError,
  );
});

test('payout configuration rejects a different designated wallet or mint', () => {
  const wrongWallet = validEnv('unused');
  wrongWallet.HBT_REWARDS_WALLET_ADDRESS = '11111111111111111111111111111111';
  assert.throws(
    () => getHbtPayoutConfiguration(wrongWallet),
    HbtPayoutConfigurationError,
  );

  const wrongMint = validEnv('unused');
  wrongMint.HBT_TOKEN_MINT = '11111111111111111111111111111111';
  assert.throws(
    () => getHbtPayoutConfiguration(wrongMint),
    HbtPayoutConfigurationError,
  );
});

test('payout configuration rejects a private key that derives another wallet', () => {
  const differentKey = bs58.encode(Keypair.fromSeed(Buffer.alloc(32, 1)).secretKey);
  assert.throws(
    () => getHbtPayoutConfiguration(validEnv(differentKey)),
    HbtPayoutConfigurationError,
  );
});

test('HBT amounts convert to exact mint base units and reject excess precision', () => {
  assert.equal(hbtToBaseUnits('10', 6), BigInt('10000000'));
  assert.equal(hbtToBaseUnits('0.000001', 6), BigInt('1'));
  assert.equal(hbtToBaseUnits('10.0000000', 6), BigInt('10000000'));
  assert.throws(() => hbtToBaseUnits('0.0000001', 6));
});

test('persisted signed transactions are encrypted and bound to their withdrawal ID', () => {
  const previousSecret = process.env.SESSION_SECRET;
  process.env.SESSION_SECRET = 'test-session-secret-with-more-than-32-characters';
  const rawTransaction = Buffer.from('signed transaction test payload');
  try {
    const encrypted = encryptSignedHbtTransaction(rawTransaction, 'withdrawal-1');
    assert.notDeepEqual(encrypted, rawTransaction);
    assert.deepEqual(
      decryptSignedHbtTransaction(encrypted, 'withdrawal-1'),
      rawTransaction,
    );
    assert.throws(
      () => decryptSignedHbtTransaction(encrypted, 'withdrawal-2'),
    );
  } finally {
    if (previousSecret === undefined) delete process.env.SESSION_SECRET;
    else process.env.SESSION_SECRET = previousSecret;
  }
});
