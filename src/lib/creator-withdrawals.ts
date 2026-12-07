import type { PoolClient } from 'pg';
import { pool } from '../models/db.js';
import {
  compareHbtAmounts,
  MINIMUM_WITHDRAWAL_HBT,
  normalizeHbtAmount,
} from './creator-rewards.ts';
import {
  createSignedHbtTransfer,
  decryptSignedHbtTransaction,
  encryptSignedHbtTransaction,
  getHbtPayoutConfiguration,
} from './solana-payout.ts';

export type WithdrawalStatus =
  | 'REQUESTED'
  | 'PROCESSING'
  | 'SUBMITTED'
  | 'PAID'
  | 'FAILED';

export function classifySignatureStatus(
  status: {
    err: unknown;
    confirmationStatus?: string | null;
    confirmations?: number | null;
  } | null,
): 'PENDING' | 'CONFIRMED' | 'FAILED' {
  if (!status) return 'PENDING';
  if (status.err) return 'FAILED';
  if (
    status.confirmationStatus === 'confirmed' ||
    status.confirmationStatus === 'finalized' ||
    (status.confirmationStatus === undefined && status.confirmations === null)
  ) {
    return 'CONFIRMED';
  }
  return 'PENDING';
}

export type WithdrawalRecord = {
  withdrawal_id: string;
  creator_id: string;
  amount_hbt: string;
  status: WithdrawalStatus;
  destination_wallet: string | null;
  transaction_signature: string | null;
  signed_transaction: Buffer | null;
  transaction_blockhash: string | null;
  last_valid_block_height: string | number | null;
  idempotency_key: string;
  failure_reason: string | null;
};

export class WithdrawalRequestError extends Error {
  readonly code:
    | 'INVALID_AMOUNT'
    | 'MINIMUM_NOT_MET'
    | 'INSUFFICIENT_BALANCE'
    | 'ACTIVE_WITHDRAWAL'
    | 'RATE_LIMITED'
    | 'IDEMPOTENCY_CONFLICT';

  constructor(
    code:
      | 'INVALID_AMOUNT'
      | 'MINIMUM_NOT_MET'
      | 'INSUFFICIENT_BALANCE'
      | 'ACTIVE_WITHDRAWAL'
      | 'RATE_LIMITED'
      | 'IDEMPOTENCY_CONFLICT',
  ) {
    super(code);
    this.name = 'WithdrawalRequestError';
    this.code = code;
  }
}

type WithdrawalDatabase = Pick<typeof pool, 'connect'>;

async function withdrawalByKey(
  client: PoolClient,
  creatorId: string | number,
  idempotencyKey: string,
) {
  const result = await client.query<WithdrawalRecord>(
    `SELECT withdrawal_id::text,
            creator_id::text,
            amount_hbt::text,
            status,
            destination_wallet,
            transaction_signature,
            signed_transaction,
            transaction_blockhash,
            last_valid_block_height,
            idempotency_key::text,
            failure_reason
     FROM creator_reward_withdrawals
     WHERE creator_id = $1 AND idempotency_key = $2
     FOR UPDATE`,
    [creatorId, idempotencyKey],
  );
  return result.rows[0] ?? null;
}

export async function reserveCreatorWithdrawal(
  creatorId: string | number,
  amountInput: unknown,
  destinationWallet: string,
  idempotencyKey: string,
  database: WithdrawalDatabase = pool,
) {
  const amount = normalizeHbtAmount(amountInput);
  if (!amount || amount === '0') {
    throw new WithdrawalRequestError('INVALID_AMOUNT');
  }
  if (compareHbtAmounts(amount, MINIMUM_WITHDRAWAL_HBT) < 0) {
    throw new WithdrawalRequestError('MINIMUM_NOT_MET');
  }

  const client = await database.connect();
  try {
    await client.query('BEGIN');

    let existing = await withdrawalByKey(client, creatorId, idempotencyKey);
    if (existing) {
      if (compareHbtAmounts(existing.amount_hbt, amount) !== 0) {
        throw new WithdrawalRequestError('IDEMPOTENCY_CONFLICT');
      }
      await client.query('COMMIT');
      return { withdrawal: existing, isNew: false };
    }

    const account = await client.query(
      `SELECT available_hbt::text
       FROM creator_reward_accounts
       WHERE creator_id = $1
       FOR UPDATE`,
      [creatorId],
    );
    if (!account.rows[0]) {
      throw new WithdrawalRequestError('INSUFFICIENT_BALANCE');
    }

    existing = await withdrawalByKey(client, creatorId, idempotencyKey);
    if (existing) {
      if (compareHbtAmounts(existing.amount_hbt, amount) !== 0) {
        throw new WithdrawalRequestError('IDEMPOTENCY_CONFLICT');
      }
      await client.query('COMMIT');
      return { withdrawal: existing, isNew: false };
    }

    const active = await client.query(
      `SELECT 1
       FROM creator_reward_withdrawals
       WHERE creator_id = $1
         AND status IN ('REQUESTED', 'PROCESSING', 'SUBMITTED')
       LIMIT 1`,
      [creatorId],
    );
    if (active.rows[0]) {
      throw new WithdrawalRequestError('ACTIVE_WITHDRAWAL');
    }

    const recent = await client.query(
      `SELECT COUNT(*)::integer AS request_count
       FROM creator_reward_withdrawals
       WHERE creator_id = $1
         AND requested_at >= CURRENT_TIMESTAMP - INTERVAL '1 hour'`,
      [creatorId],
    );
    if (recent.rows[0].request_count >= 5) {
      throw new WithdrawalRequestError('RATE_LIMITED');
    }

    const available = account.rows[0].available_hbt;
    if (compareHbtAmounts(available, amount) < 0) {
      throw new WithdrawalRequestError('INSUFFICIENT_BALANCE');
    }

    const inserted = await client.query<WithdrawalRecord>(
      `INSERT INTO creator_reward_withdrawals (
         creator_id,
         amount_hbt,
         status,
         destination_wallet,
         idempotency_key
       )
       VALUES ($1, $2::numeric, 'REQUESTED', $3, $4)
       RETURNING withdrawal_id::text,
                 creator_id::text,
                 amount_hbt::text,
                 status,
                 destination_wallet,
                 transaction_signature,
                 signed_transaction,
                 transaction_blockhash,
                 last_valid_block_height,
                 idempotency_key::text,
                 failure_reason`,
      [creatorId, amount, destinationWallet, idempotencyKey],
    );
    const withdrawal = inserted.rows[0];

    await client.query(
      `UPDATE creator_reward_accounts
       SET available_hbt = available_hbt - $2::numeric,
           pending_hbt = pending_hbt + $2::numeric,
           updated_at = CURRENT_TIMESTAMP
       WHERE creator_id = $1`,
      [creatorId, amount],
    );
    await client.query(
      `INSERT INTO creator_reward_transactions (
         creator_id, transaction_type, amount_hbt, withdrawal_id
       )
       VALUES ($1, 'WITHDRAWAL_RESERVED', $2::numeric, $3)`,
      [creatorId, amount, withdrawal.withdrawal_id],
    );
    await client.query('COMMIT');
    return {
      withdrawal,
      isNew: true,
    };
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

async function loadWithdrawal(withdrawalId: string, creatorId: string | number) {
  const result = await pool.query<WithdrawalRecord>(
    `SELECT withdrawal_id::text,
            creator_id::text,
            amount_hbt::text,
            status,
            destination_wallet,
            transaction_signature,
            signed_transaction,
            transaction_blockhash,
            last_valid_block_height,
            idempotency_key::text,
            failure_reason
     FROM creator_reward_withdrawals
     WHERE withdrawal_id = $1 AND creator_id = $2`,
    [withdrawalId, creatorId],
  );
  return result.rows[0] ?? null;
}

export async function getActiveCreatorWithdrawalId(
  creatorId: string | number,
) {
  const result = await pool.query<{ withdrawal_id: string }>(
    `SELECT withdrawal_id::text
     FROM creator_reward_withdrawals
     WHERE creator_id = $1
       AND status IN ('REQUESTED', 'PROCESSING', 'SUBMITTED')
     LIMIT 1`,
    [creatorId],
  );
  return result.rows[0]?.withdrawal_id ?? null;
}

async function withWithdrawalLock<T>(
  withdrawalId: string,
  action: () => Promise<T>,
): Promise<T | null> {
  const client = await pool.connect();
  let locked = false;
  try {
    const result = await client.query<{ locked: boolean }>(
      'SELECT pg_try_advisory_lock($1::bigint) AS locked',
      [withdrawalId],
    );
    locked = result.rows[0]?.locked === true;
    if (!locked) return null;
    return await action();
  } finally {
    if (locked) {
      await client.query('SELECT pg_advisory_unlock($1::bigint)', [withdrawalId]);
    }
    client.release();
  }
}

async function persistSubmittedTransfer(
  withdrawalId: string,
  transfer: Awaited<ReturnType<typeof createSignedHbtTransfer>>,
) {
  const result = await pool.query(
    `UPDATE creator_reward_withdrawals
     SET status = 'SUBMITTED',
         transaction_signature = $2,
         signed_transaction = $3,
         transaction_blockhash = $4,
         last_valid_block_height = $5,
         token_decimals = $6,
         submitted_at = CURRENT_TIMESTAMP,
         updated_at = CURRENT_TIMESTAMP
     WHERE withdrawal_id = $1 AND status = 'PROCESSING'
       AND transaction_signature IS NULL
     RETURNING withdrawal_id`,
    [
      withdrawalId,
      transfer.signature,
      encryptSignedHbtTransaction(transfer.rawTransaction, withdrawalId),
      transfer.blockhash,
      transfer.lastValidBlockHeight,
      transfer.tokenDecimals,
    ],
  );
  if (!result.rows[0]) {
    throw new Error('Withdrawal is no longer ready for submission');
  }
}

export async function failCreatorWithdrawal(
  withdrawal: WithdrawalRecord,
  reason: string,
  database: WithdrawalDatabase = pool,
) {
  const client = await database.connect();
  try {
    await client.query('BEGIN');
    const locked = await client.query<WithdrawalRecord>(
      `SELECT withdrawal_id::text,
              creator_id::text,
              amount_hbt::text,
              status,
              destination_wallet,
              transaction_signature,
              signed_transaction,
              transaction_blockhash,
              last_valid_block_height,
              idempotency_key::text,
              failure_reason
       FROM creator_reward_withdrawals
       WHERE withdrawal_id = $1 AND creator_id = $2
       FOR UPDATE`,
      [withdrawal.withdrawal_id, withdrawal.creator_id],
    );
    const current = locked.rows[0];
    if (
      !current ||
      !['REQUESTED', 'PROCESSING', 'SUBMITTED'].includes(current.status)
    ) {
      await client.query('COMMIT');
      return;
    }

    const account = await client.query(
      `SELECT 1 FROM creator_reward_accounts
       WHERE creator_id = $1 FOR UPDATE`,
      [current.creator_id],
    );
    if (!account.rows[0]) {
      throw new Error('Withdrawal account is missing');
    }

    const updated = await client.query(
      `UPDATE creator_reward_withdrawals
       SET status = 'FAILED',
           failure_reason = $2,
           signed_transaction = NULL,
           updated_at = CURRENT_TIMESTAMP
       WHERE withdrawal_id = $1
         AND status IN ('REQUESTED', 'PROCESSING', 'SUBMITTED')
       RETURNING withdrawal_id`,
      [current.withdrawal_id, reason],
    );
    if (!updated.rows[0]) {
      await client.query('COMMIT');
      return;
    }

    await client.query(
      `UPDATE creator_reward_accounts
       SET available_hbt = available_hbt + $2::numeric,
           pending_hbt = pending_hbt - $2::numeric,
           updated_at = CURRENT_TIMESTAMP
       WHERE creator_id = $1`,
      [current.creator_id, current.amount_hbt],
    );
    await client.query(
      `INSERT INTO creator_reward_transactions (
         creator_id, transaction_type, amount_hbt, withdrawal_id
       )
       VALUES ($1, 'WITHDRAWAL_FAILED', $2::numeric, $3)`,
      [current.creator_id, current.amount_hbt, current.withdrawal_id],
    );
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

async function markWithdrawalPaid(withdrawal: WithdrawalRecord) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const locked = await client.query<WithdrawalRecord>(
      `SELECT withdrawal_id::text,
              creator_id::text,
              amount_hbt::text,
              status,
              destination_wallet,
              transaction_signature,
              signed_transaction,
              transaction_blockhash,
              last_valid_block_height,
              idempotency_key::text,
              failure_reason
       FROM creator_reward_withdrawals
       WHERE withdrawal_id = $1 AND creator_id = $2
       FOR UPDATE`,
      [withdrawal.withdrawal_id, withdrawal.creator_id],
    );
    const current = locked.rows[0];
    if (!current || current.status === 'PAID' || current.status === 'FAILED') {
      await client.query('COMMIT');
      return;
    }

    const account = await client.query(
      `SELECT 1 FROM creator_reward_accounts
       WHERE creator_id = $1 FOR UPDATE`,
      [current.creator_id],
    );
    if (!account.rows[0]) {
      throw new Error('Withdrawal account is missing');
    }

    const updated = await client.query(
      `UPDATE creator_reward_withdrawals
       SET status = 'PAID',
           signed_transaction = NULL,
           confirmed_at = CURRENT_TIMESTAMP,
           updated_at = CURRENT_TIMESTAMP
       WHERE withdrawal_id = $1
         AND status IN ('SUBMITTED', 'PROCESSING')
       RETURNING withdrawal_id`,
      [current.withdrawal_id],
    );
    if (!updated.rows[0]) {
      await client.query('COMMIT');
      return;
    }

    await client.query(
      `UPDATE creator_reward_accounts
       SET pending_hbt = pending_hbt - $2::numeric,
           paid_hbt = paid_hbt + $2::numeric,
           updated_at = CURRENT_TIMESTAMP
       WHERE creator_id = $1`,
      [current.creator_id, current.amount_hbt],
    );
    await client.query(
      `INSERT INTO creator_reward_transactions (
         creator_id, transaction_type, amount_hbt, withdrawal_id
       )
       VALUES ($1, 'WITHDRAWAL_PAID', $2::numeric, $3)`,
      [current.creator_id, current.amount_hbt, current.withdrawal_id],
    );
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

async function updateReconciledAt(withdrawalId: string) {
  await pool.query(
    `UPDATE creator_reward_withdrawals
     SET last_reconciled_at = CURRENT_TIMESTAMP
     WHERE withdrawal_id = $1 AND status = 'SUBMITTED'`,
    [withdrawalId],
  );
}

async function reconcileSubmitted(
  withdrawal: WithdrawalRecord,
) {
  const config = getHbtPayoutConfiguration();
  const signature = withdrawal.transaction_signature;
  if (!signature) return;

  let status = (
    await config.connection.getSignatureStatuses([signature], {
      searchTransactionHistory: true,
    })
  ).value[0];

  if (classifySignatureStatus(status ?? null) === 'FAILED') {
    await failCreatorWithdrawal(withdrawal, 'ON_CHAIN_TRANSFER_FAILED');
    return;
  }
  if (classifySignatureStatus(status ?? null) === 'CONFIRMED') {
    await markWithdrawalPaid(withdrawal);
    return;
  }

  if (!status) {
    const lastValidBlockHeight = Number(withdrawal.last_valid_block_height);
    const currentBlockHeight = await config.connection.getBlockHeight('confirmed');
    if (
      withdrawal.signed_transaction &&
      Number.isSafeInteger(lastValidBlockHeight) &&
      currentBlockHeight <= lastValidBlockHeight
    ) {
      try {
        const resentSignature = await config.connection.sendRawTransaction(
          decryptSignedHbtTransaction(
            withdrawal.signed_transaction,
            withdrawal.withdrawal_id,
          ),
          { maxRetries: 3, preflightCommitment: 'confirmed' },
        );
        if (resentSignature !== signature) {
          throw new Error('Solana RPC returned a mismatched transaction signature');
        }
      } catch (error) {
        console.warn('HBT withdrawal reconciliation remains pending:', {
          withdrawalId: withdrawal.withdrawal_id,
          stage: 'rebroadcast',
          errorName: error instanceof Error ? error.name : 'NonError',
        });
      }
      status = (
        await config.connection.getSignatureStatuses([signature], {
          searchTransactionHistory: true,
        })
      ).value[0];
      if (classifySignatureStatus(status ?? null) === 'FAILED') {
        await failCreatorWithdrawal(withdrawal, 'ON_CHAIN_TRANSFER_FAILED');
        return;
      }
      if (classifySignatureStatus(status ?? null) === 'CONFIRMED') {
        await markWithdrawalPaid(withdrawal);
        return;
      }
    } else if (Number.isSafeInteger(lastValidBlockHeight)) {
      const historicalTransaction = await config.connection.getTransaction(
        signature,
        { commitment: 'confirmed', maxSupportedTransactionVersion: 0 },
      );
      if (historicalTransaction?.meta?.err) {
        await failCreatorWithdrawal(withdrawal, 'ON_CHAIN_TRANSFER_FAILED');
        return;
      }
      if (historicalTransaction?.meta && !historicalTransaction.meta.err) {
        await markWithdrawalPaid(withdrawal);
        return;
      }
    }
  } else {
    try {
      const confirmation = await config.connection.confirmTransaction(
        {
          signature,
          blockhash: withdrawal.transaction_blockhash ?? '',
          lastValidBlockHeight: Number(withdrawal.last_valid_block_height),
        },
        'confirmed',
      );
      if (confirmation.value.err) {
        await failCreatorWithdrawal(withdrawal, 'ON_CHAIN_TRANSFER_FAILED');
        return;
      }
      await markWithdrawalPaid(withdrawal);
      return;
    } catch (error) {
      console.warn('HBT withdrawal reconciliation remains pending:', {
        withdrawalId: withdrawal.withdrawal_id,
        stage: 'confirmation',
        errorName: error instanceof Error ? error.name : 'NonError',
      });
    }
  }

  const lastValidBlockHeight = Number(withdrawal.last_valid_block_height);
  if (Number.isSafeInteger(lastValidBlockHeight)) {
    const finalizedBlockHeight =
      await config.connection.getBlockHeight('finalized');
    if (finalizedBlockHeight > lastValidBlockHeight + 32) {
      const historicalTransaction = await config.connection.getTransaction(
        signature,
        { commitment: 'finalized', maxSupportedTransactionVersion: 0 },
      );
      if (historicalTransaction?.meta?.err) {
        await failCreatorWithdrawal(withdrawal, 'ON_CHAIN_TRANSFER_FAILED');
        return;
      }
      if (historicalTransaction?.meta && !historicalTransaction.meta.err) {
        await markWithdrawalPaid(withdrawal);
        return;
      }
      if (!historicalTransaction) {
        await failCreatorWithdrawal(
          withdrawal,
          'TRANSACTION_EXPIRED_UNCONFIRMED',
        );
        return;
      }
    }
  }

  await updateReconciledAt(withdrawal.withdrawal_id);
}

export async function processCreatorWithdrawal(
  withdrawalId: string,
  creatorId: string | number,
) {
  const result = await withWithdrawalLock(withdrawalId, async () => {
    let withdrawal = await loadWithdrawal(withdrawalId, creatorId);
    if (!withdrawal) return null;

    if (withdrawal.status === 'REQUESTED') {
      await pool.query(
        `UPDATE creator_reward_withdrawals
         SET status = 'PROCESSING', updated_at = CURRENT_TIMESTAMP
         WHERE withdrawal_id = $1 AND creator_id = $2 AND status = 'REQUESTED'`,
        [withdrawalId, creatorId],
      );
      withdrawal = await loadWithdrawal(withdrawalId, creatorId);
      if (!withdrawal) return null;
    }

    if (withdrawal.status === 'PROCESSING') {
      if (!withdrawal.destination_wallet) {
        await failCreatorWithdrawal(withdrawal, 'MISSING_DESTINATION_SNAPSHOT');
        return loadWithdrawal(withdrawalId, creatorId);
      }
      try {
        const config = getHbtPayoutConfiguration();
        const transfer = await createSignedHbtTransfer(
          config,
          withdrawal.destination_wallet,
          withdrawal.amount_hbt,
        );
        await persistSubmittedTransfer(withdrawalId, transfer);
      } catch {
        withdrawal = await loadWithdrawal(withdrawalId, creatorId) ?? withdrawal;
        if (withdrawal.status === 'PROCESSING') {
          await failCreatorWithdrawal(withdrawal, 'TRANSFER_PREPARATION_FAILED');
        }
        return loadWithdrawal(withdrawalId, creatorId);
      }
    }

    withdrawal = await loadWithdrawal(withdrawalId, creatorId);
    if (withdrawal?.status === 'SUBMITTED') {
      await reconcileSubmitted(withdrawal);
    }
    return loadWithdrawal(withdrawalId, creatorId);
  });

  return result ?? loadWithdrawal(withdrawalId, creatorId);
}

