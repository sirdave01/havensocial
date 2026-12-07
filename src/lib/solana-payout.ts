import bs58 from 'bs58';
import {
  createCipheriv,
  createDecipheriv,
  hkdfSync,
  randomBytes,
} from 'node:crypto';
import {
  createAssociatedTokenAccountIdempotentInstruction,
  createTransferCheckedInstruction,
  getAccount,
  getAssociatedTokenAddressSync,
  getMint,
  TOKEN_2022_PROGRAM_ID,
  TOKEN_PROGRAM_ID,
} from '@solana/spl-token';
import {
  Connection,
  Keypair,
  PublicKey,
  Transaction,
} from '@solana/web3.js';

export const HBT_REWARDS_WALLET_ADDRESS =
  'FwrJ8AN3Qx8Fe1xXFkJTbhd2iBdZXCFk7mP5PaXUNLW9';
export const HBT_TOKEN_MINT_ADDRESS =
  'EEHZAd6vwJ7nTe5RU4LhudaoXdw4SBYT1Cdx8cnEDuPQ';

type PayoutEnvironment = Record<string, string | undefined>;

export type HbtPayoutConfiguration = {
  connection: Connection;
  rewardsKeypair: Keypair;
  mint: PublicKey;
};

export type PayoutConfigurationStatus = {
  enabled: boolean;
  message: string;
};

export class HbtPayoutConfigurationError extends Error {
  constructor() {
    super('HBT payout configuration is missing or invalid');
    this.name = 'HbtPayoutConfigurationError';
  }
}

function signedTransactionEncryptionKey() {
  const secret = process.env.SESSION_SECRET;
  if (!secret || secret.length < 32) {
    throw new Error('SESSION_SECRET must contain at least 32 characters');
  }
  return Buffer.from(
    hkdfSync(
      'sha256',
      secret,
      'HavenSocial Solana transfer encryption v1',
      'creator_reward_withdrawals.signed_transaction',
      32,
    ),
  );
}

export function encryptSignedHbtTransaction(
  transaction: Uint8Array,
  withdrawalId: string,
) {
  const iv = randomBytes(12);
  const cipher = createCipheriv(
    'aes-256-gcm',
    signedTransactionEncryptionKey(),
    iv,
  );
  cipher.setAAD(Buffer.from(withdrawalId));
  const ciphertext = Buffer.concat([
    cipher.update(transaction),
    cipher.final(),
  ]);
  return Buffer.concat([iv, cipher.getAuthTag(), ciphertext]);
}

export function decryptSignedHbtTransaction(
  encryptedTransaction: Uint8Array,
  withdrawalId: string,
) {
  if (encryptedTransaction.byteLength < 29) {
    throw new Error('Stored HBT transaction has an invalid encrypted format');
  }
  const encrypted = Buffer.from(encryptedTransaction);
  const decipher = createDecipheriv(
    'aes-256-gcm',
    signedTransactionEncryptionKey(),
    encrypted.subarray(0, 12),
  );
  decipher.setAAD(Buffer.from(withdrawalId));
  decipher.setAuthTag(encrypted.subarray(12, 28));
  return Buffer.concat([
    decipher.update(encrypted.subarray(28)),
    decipher.final(),
  ]);
}

function parseRewardsKeypair(value: string) {
  let secretKey: Uint8Array;
  try {
    const trimmed = value.trim();
    if (trimmed.startsWith('[')) {
      const parsed: unknown = JSON.parse(trimmed);
      if (
        !Array.isArray(parsed) ||
        parsed.some(
          (byte) =>
            !Number.isInteger(byte) ||
            byte < 0 ||
            byte > 255,
        )
      ) {
        throw new Error('Invalid keypair bytes');
      }
      secretKey = Uint8Array.from(parsed as number[]);
    } else {
      secretKey = bs58.decode(trimmed);
    }
    return Keypair.fromSecretKey(secretKey);
  } catch {
    throw new HbtPayoutConfigurationError();
  }
}

export function getHbtPayoutConfiguration(
  env: PayoutEnvironment = process.env,
): HbtPayoutConfiguration {
  const rpcUrl = env.SOLANA_RPC_URL;
  const configuredRewardsWallet = env.HBT_REWARDS_WALLET_ADDRESS;
  const configuredMint = env.HBT_TOKEN_MINT;
  const privateKey = env.HBT_REWARDS_WALLET_PRIVATE_KEY;

  if (
    !rpcUrl ||
    !configuredRewardsWallet ||
    !configuredMint ||
    !privateKey ||
    configuredRewardsWallet !== HBT_REWARDS_WALLET_ADDRESS ||
    configuredMint !== HBT_TOKEN_MINT_ADDRESS
  ) {
    throw new HbtPayoutConfigurationError();
  }

  let rpc: URL;
  try {
    rpc = new URL(rpcUrl);
  } catch {
    throw new HbtPayoutConfigurationError();
  }
  if (rpc.protocol !== 'https:' && rpc.protocol !== 'http:') {
    throw new HbtPayoutConfigurationError();
  }
  if (process.env.NODE_ENV === 'production' && rpc.protocol !== 'https:') {
    throw new HbtPayoutConfigurationError();
  }

  const rewardsKeypair = parseRewardsKeypair(privateKey);
  if (rewardsKeypair.publicKey.toBase58() !== HBT_REWARDS_WALLET_ADDRESS) {
    throw new HbtPayoutConfigurationError();
  }

  return {
    connection: new Connection(rpc.href, 'confirmed'),
    rewardsKeypair,
    mint: new PublicKey(HBT_TOKEN_MINT_ADDRESS),
  };
}

export function getHbtPayoutConfigurationStatus(
  env: PayoutEnvironment = process.env,
): PayoutConfigurationStatus {
  try {
    getHbtPayoutConfiguration(env);
    return {
      enabled: true,
      message: 'HBT payout processing is configured.',
    };
  } catch (error) {
    if (!(error instanceof HbtPayoutConfigurationError)) throw error;
    return {
      enabled: false,
      message:
        'HBT payout processing is disabled until HavenSocial configures the designated rewards wallet, token mint, RPC endpoint, and matching server-side signing key.',
    };
  }
}

export function hbtToBaseUnits(amount: string, decimals: number): bigint {
  if (!Number.isInteger(decimals) || decimals < 0 || decimals > 255) {
    throw new Error('The HBT mint has invalid decimals');
  }
  if (!/^(?:0|[1-9]\d{0,28})(?:\.\d{1,9})?$/.test(amount)) {
    throw new Error('The withdrawal amount is invalid');
  }
  const [whole, fraction = ''] = amount.split('.');
  const discardedFraction = fraction.slice(decimals);
  if (/[1-9]/.test(discardedFraction)) {
    throw new Error('The withdrawal amount exceeds the HBT mint precision');
  }
  const baseUnits = BigInt(
    `${whole}${fraction.slice(0, decimals).padEnd(decimals, '0')}`,
  );
  if (
    baseUnits <= BigInt('0') ||
    baseUnits > BigInt('18446744073709551615')
  ) {
    throw new Error('The withdrawal amount is outside SPL token limits');
  }
  return baseUnits;
}

export async function createSignedHbtTransfer(
  config: HbtPayoutConfiguration,
  destinationAddress: string,
  amountHbt: string,
) {
  const destination = new PublicKey(destinationAddress);
  if (destination.equals(config.rewardsKeypair.publicKey)) {
    throw new Error('The destination cannot be the rewards source wallet');
  }

  const mintAccount = await config.connection.getAccountInfo(
    config.mint,
    'confirmed',
  );
  if (
    !mintAccount ||
    (!mintAccount.owner.equals(TOKEN_PROGRAM_ID) &&
      !mintAccount.owner.equals(TOKEN_2022_PROGRAM_ID))
  ) {
    throw new Error('The configured HBT mint account is unavailable');
  }

  const mint = await getMint(
    config.connection,
    config.mint,
    'confirmed',
    mintAccount.owner,
  );
  const amount = hbtToBaseUnits(amountHbt, mint.decimals);
  const sourceAta = getAssociatedTokenAddressSync(
    config.mint,
    config.rewardsKeypair.publicKey,
    false,
    mintAccount.owner,
  );
  const destinationAta = getAssociatedTokenAddressSync(
    config.mint,
    destination,
    false,
    mintAccount.owner,
  );
  const sourceAccount = await getAccount(
    config.connection,
    sourceAta,
    'confirmed',
    mintAccount.owner,
  );
  if (sourceAccount.amount < amount) {
    throw new Error('The rewards wallet has insufficient HBT tokens');
  }
  const latestBlockhash =
    await config.connection.getLatestBlockhash('confirmed');
  const transaction = new Transaction({
    feePayer: config.rewardsKeypair.publicKey,
    recentBlockhash: latestBlockhash.blockhash,
  }).add(
    createAssociatedTokenAccountIdempotentInstruction(
      config.rewardsKeypair.publicKey,
      destinationAta,
      destination,
      config.mint,
      mintAccount.owner,
    ),
    createTransferCheckedInstruction(
      sourceAta,
      config.mint,
      destinationAta,
      config.rewardsKeypair.publicKey,
      amount,
      mint.decimals,
      [],
      mintAccount.owner,
    ),
  );
  transaction.sign(config.rewardsKeypair);
  const signatureBytes = transaction.signatures[0]?.signature;
  if (!signatureBytes) {
    throw new Error('Unable to sign the HBT transfer');
  }

  return {
    rawTransaction: transaction.serialize(),
    signature: bs58.encode(signatureBytes),
    blockhash: latestBlockhash.blockhash,
    lastValidBlockHeight: latestBlockhash.lastValidBlockHeight,
    tokenDecimals: mint.decimals,
  };
}
