import { db } from '../models/db.js';

export type CreatorRewardWithdrawal = {
  withdrawal_id: string;
  amount_hbt: string;
  status: string;
  transaction_signature: string | null;
  requested_at: Date | string;
  submitted_at: Date | string | null;
  confirmed_at: Date | string | null;
  failure_reason: string | null;
};

export type CreatorRewardHistoryEntry = {
  reward_id: string;
  tweet_id: string;
  creator_verification_tier: string | null;
  creator_verification_level: number | null;
  reward_rate_hbt: string;
  reward_amount_hbt: string;
  created_at: Date | string;
};

export type CreatorRewardsOverview = {
  earnedHbt: string;
  availableHbt: string;
  pendingHbt: string;
  paidHbt: string;
  earnings: CreatorRewardHistoryEntry[];
  withdrawals: CreatorRewardWithdrawal[];
};

export async function getCreatorRewardsOverview(
  creatorId: string | number,
): Promise<CreatorRewardsOverview> {
  const verificationColumns = await db.query<{ available: boolean }>(
    `SELECT
       EXISTS (
         SELECT 1
         FROM information_schema.columns
         WHERE table_schema = current_schema()
           AND table_name = 'creator_reward_ledger'
           AND column_name = 'creator_verification_tier'
       )
       AND EXISTS (
         SELECT 1
         FROM information_schema.columns
         WHERE table_schema = current_schema()
           AND table_name = 'creator_reward_ledger'
           AND column_name = 'creator_verification_level'
       ) AS available`,
  );
  const hasVerificationColumns = verificationColumns.rows[0]?.available ?? false;

  const [account, withdrawals, earnings] = await Promise.all([
    db.query<{
      earned_hbt: string;
      available_hbt: string;
      pending_hbt: string;
      paid_hbt: string;
    }>(
      `SELECT
         COALESCE(earned_hbt, 0)::text AS earned_hbt,
         COALESCE(available_hbt, 0)::text AS available_hbt,
         COALESCE(pending_hbt, 0)::text AS pending_hbt,
         COALESCE(paid_hbt, 0)::text AS paid_hbt
       FROM creator_reward_accounts
       WHERE creator_id = $1`,
      [creatorId],
    ),
    db.query<CreatorRewardWithdrawal>(
      `SELECT withdrawal_id::text,
              amount_hbt::text,
              status,
              transaction_signature,
              requested_at,
              submitted_at,
              confirmed_at,
              failure_reason
       FROM creator_reward_withdrawals
       WHERE creator_id = $1
       ORDER BY requested_at DESC
       LIMIT 100`,
      [creatorId],
    ),
    db.query<CreatorRewardHistoryEntry>(
      `SELECT reward_id::text,
              tweet_id::text,
              ${hasVerificationColumns
                ? 'creator_verification_tier, creator_verification_level'
                : 'NULL::text AS creator_verification_tier, NULL::smallint AS creator_verification_level'},
              reward_rate_hbt::text,
              reward_amount_hbt::text,
              created_at
       FROM creator_reward_ledger
       WHERE creator_id = $1
       ORDER BY created_at DESC
       LIMIT 100`,
      [creatorId],
    ),
  ]);
  const totals = account.rows[0];

  return {
    earnedHbt: totals?.earned_hbt ?? '0',
    availableHbt: totals?.available_hbt ?? '0',
    pendingHbt: totals?.pending_hbt ?? '0',
    paidHbt: totals?.paid_hbt ?? '0',
    earnings: earnings.rows,
    withdrawals: withdrawals.rows,
  };
}
