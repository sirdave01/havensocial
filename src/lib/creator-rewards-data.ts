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

export type CreatorRewardsOverview = {
  earnedHbt: string;
  availableHbt: string;
  pendingHbt: string;
  paidHbt: string;
  withdrawals: CreatorRewardWithdrawal[];
};

export async function getCreatorRewardsOverview(
  creatorId: string | number,
): Promise<CreatorRewardsOverview> {
  const [account, withdrawals] = await Promise.all([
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
  ]);
  const totals = account.rows[0];

  return {
    earnedHbt: totals?.earned_hbt ?? '0',
    availableHbt: totals?.available_hbt ?? '0',
    pendingHbt: totals?.pending_hbt ?? '0',
    paidHbt: totals?.paid_hbt ?? '0',
    withdrawals: withdrawals.rows,
  };
}
