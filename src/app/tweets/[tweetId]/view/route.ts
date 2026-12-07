import { createHash } from 'node:crypto';
import { NextResponse } from 'next/server';
import { getCreatorRewardRate } from '@/lib/creator-rewards';
import { getLinkedUser } from '@/lib/linked-user';
import { pool } from '../../../../models/db.js';

type RouteContext = {
  params: Promise<{ tweetId: string }>;
};

const VIEW_RULE_VERSION = 'server-timed-visibility-v2';
const MAX_POSTGRES_BIGINT = '9223372036854775807';
const MINIMUM_DWELL_TIME_MS = 2_000;
const MAXIMUM_DWELL_TIME_MS = 10 * 60 * 1_000;
const MAX_VIEW_STARTS_PER_HOUR = 120;
const CHALLENGE_TOKEN_PATTERN = /^[a-f0-9]{64}$/;

function isValidTweetId(tweetId: string) {
  return (
    /^[1-9]\d*$/.test(tweetId) &&
    tweetId.length <= 19 &&
    (tweetId.length !== 19 || tweetId <= MAX_POSTGRES_BIGINT)
  );
}

function jsonError(message: string, status: number) {
  return NextResponse.json({ message }, { status });
}

export async function POST(
  request: Request,
  { params }: RouteContext,
) {
  const user = await getLinkedUser();
  if (!user) return jsonError('Please sign in to record a post view.', 401);

  const { tweetId } = await params;
  if (!isValidTweetId(tweetId)) return jsonError('Invalid post ID.', 400);

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return jsonError('Invalid view request.', 400);
  }

  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return jsonError('Invalid view request.', 400);
  }

  const challengeToken = (body as { challengeToken?: unknown }).challengeToken;
  if (
    typeof challengeToken !== 'string' ||
    !CHALLENGE_TOKEN_PATTERN.test(challengeToken)
  ) {
    return jsonError('Invalid view challenge.', 400);
  }

  const connection = await pool.connect();
  try {
    await connection.query('BEGIN');

    const challenge = await connection.query<{
      challenge_id: string;
      started_at: Date;
      expires_at: Date;
      not_expired: boolean;
      consumed_at: Date | null;
      dwell_time_ms: number | null;
    }>(
      `SELECT challenge_id, started_at, expires_at, consumed_at,
              expires_at > CURRENT_TIMESTAMP AS not_expired,
              FLOOR(EXTRACT(EPOCH FROM (CURRENT_TIMESTAMP - started_at)) * 1000)::integer
                AS dwell_time_ms
       FROM tweet_view_challenges
       WHERE tweet_id = $1
         AND viewer_id = $2
         AND challenge_token_hash = $3
       FOR UPDATE`,
      [
        tweetId,
        user.users_id,
        createHash('sha256').update(challengeToken).digest('hex'),
      ],
    );

    const ticket = challenge.rows[0];
    if (!ticket) {
      await connection.query('ROLLBACK');
      return jsonError('View challenge not found or expired.', 400);
    }

    if (ticket.consumed_at) {
      await connection.query('COMMIT');
      return NextResponse.json({
        ok: true,
        qualified: true,
        recorded: false,
        alreadyCounted: true,
      });
    }

    const dwellTimeMs = ticket.dwell_time_ms ?? 0;
    if (dwellTimeMs < MINIMUM_DWELL_TIME_MS) {
      await connection.query('ROLLBACK');
      return jsonError('The post has not been viewed long enough.', 400);
    }
    if (!ticket.not_expired || dwellTimeMs > MAXIMUM_DWELL_TIME_MS) {
      await connection.query('ROLLBACK');
      return jsonError('View challenge expired.', 400);
    }

    const postResult = await connection.query<{
      user_id: string | number;
      visibility: string;
    }>(
      `SELECT user_id, visibility
       FROM tweets
       WHERE tweet_id = $1
         AND is_deleted = FALSE
         AND deleted_at IS NULL
       FOR SHARE`,
      [tweetId],
    );
    const post = postResult.rows[0];
    if (!post || post.visibility !== 'PUBLIC') {
      await connection.query('ROLLBACK');
      return jsonError('Post not found or not public.', 404);
    }

    await connection.query(
      `UPDATE tweet_view_challenges
       SET consumed_at = CURRENT_TIMESTAMP
       WHERE challenge_id = $1`,
      [ticket.challenge_id],
    );

    if (String(post.user_id) === String(user.users_id)) {
      await connection.query('COMMIT');
      return NextResponse.json({
        ok: true,
        qualified: false,
        recorded: false,
        reason: 'own_post',
      });
    }

    const viewResult = await connection.query<{
      view_id: string;
      created_at: Date;
    }>(
      `INSERT INTO tweet_views (
         tweet_id,
         user_id,
         dwell_time_ms,
         qualification_status,
         qualification_reason,
         qualified_at,
         qualification_rule_version
       )
       VALUES ($1, $2, $3, 'QUALIFIED', NULL, CURRENT_TIMESTAMP, $4)
       ON CONFLICT (tweet_id, user_id)
       WHERE user_id IS NOT NULL
       DO UPDATE SET
         dwell_time_ms = GREATEST(
           COALESCE(tweet_views.dwell_time_ms, 0),
           EXCLUDED.dwell_time_ms
         ),
         qualification_status = 'QUALIFIED',
         qualification_reason = NULL,
         qualified_at = COALESCE(
           tweet_views.qualified_at,
           CURRENT_TIMESTAMP
         ),
         qualification_rule_version = EXCLUDED.qualification_rule_version
       WHERE tweet_views.qualification_status <> 'QUALIFIED'
       RETURNING view_id, created_at`,
      [tweetId, user.users_id, dwellTimeMs, VIEW_RULE_VERSION],
    );

    const view = viewResult.rows[0];
    if (!view) {
      await connection.query('COMMIT');
      return NextResponse.json({
        ok: true,
        qualified: true,
        recorded: false,
        alreadyCounted: true,
      });
    }

    let rewarded = false;
    let rewardTier: string | null = null;
    let rewardAmount = '0';

    const creatorResult = await connection.query<{
      creator_id: string;
      verification_tier: string;
      verification_level: number;
    }>(
      `SELECT creator.users_id::text AS creator_id,
              profile.verification_tier,
              profile.verification_level
       FROM users creator
       JOIN bhid_profile_cache profile
         ON profile.bhid_sub = creator.bhid_sub
       WHERE creator.users_id = $1
         AND creator.app_status = 'ACTIVE'
         AND profile.verification_claim_status = 'VALID'
         AND profile.verification_level BETWEEN 0 AND 4
         AND UPPER(BTRIM(profile.verification_tier))
             IN ('BASIC', 'PREMIUM', 'GOLD', 'PLATINUM', 'DIAMOND')`,
      [post.user_id],
    );

    const creator = creatorResult.rows[0];
    const configuredAllocation = process.env.CREATOR_REWARDS_ALLOCATION_HBT;
    if (configuredAllocation && !/^(?:0|[1-9]\d{0,28})(?:\.\d{1,9})?$/.test(configuredAllocation)) {
      console.error('CREATOR_REWARDS_ALLOCATION_HBT must be a non-negative decimal with at most 9 decimal places.');
    } else if (creator) {
      const rate = getCreatorRewardRate(
        creator.verification_tier,
        creator.verification_level,
      );
      if (!rate) {
        await connection.query('COMMIT');
        return NextResponse.json({
          ok: true,
          qualified: true,
          recorded: true,
          rewarded: false,
          reason: 'creator_verification_not_reward_eligible',
        });
      }

      await connection.query(
        `UPDATE creator_reward_budget
         SET allocated_hbt = GREATEST(allocated_hbt, $1::numeric),
             updated_at = CURRENT_TIMESTAMP
         WHERE budget_id = 1`,
        [configuredAllocation || '0'],
      );

      const budgetResult = await connection.query<{
        allocated_hbt: string;
        earned_hbt: string;
        rewards_enabled_at: Date;
      }>(
        `SELECT allocated_hbt::text, earned_hbt::text, rewards_enabled_at
         FROM creator_reward_budget
         WHERE budget_id = 1
         FOR UPDATE`,
      );
      const budget = budgetResult.rows[0];

      if (
        budget &&
        configuredAllocation &&
        view.created_at >= budget.rewards_enabled_at
      ) {
        await connection.query(
          `INSERT INTO creator_reward_accounts (creator_id)
           VALUES ($1)
           ON CONFLICT (creator_id) DO NOTHING`,
          [creator.creator_id],
        );
        await connection.query(
          `SELECT creator_id
           FROM creator_reward_accounts
           WHERE creator_id = $1
           FOR UPDATE`,
          [creator.creator_id],
        );

        const verificationColumns = await connection.query<{
          available: boolean;
        }>(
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
        const hasVerificationColumns =
          verificationColumns.rows[0]?.available ?? false;
        const creatorTier = creator.verification_tier.trim().toUpperCase();
        const insertedReward = hasVerificationColumns
          ? await connection.query<{ reward_id: string }>(
              `INSERT INTO creator_reward_ledger (
                 creator_id,
                 tweet_id,
                 viewer_id,
                 view_id,
                 creator_verification_tier,
                 creator_verification_level,
                 creator_membership_tier,
                 reward_rate_hbt,
                 reward_amount_hbt
               )
               SELECT $1, $2, $3, $4, $5, $6, $5, $7::numeric, $7::numeric
               WHERE $8::numeric + $7::numeric <= $9::numeric
               ON CONFLICT (tweet_id, viewer_id) DO NOTHING
               RETURNING reward_id`,
              [
                creator.creator_id,
                tweetId,
                user.users_id,
                view.view_id,
                creatorTier,
                creator.verification_level,
                rate,
                budget.earned_hbt,
                budget.allocated_hbt,
              ],
            )
          : await connection.query<{ reward_id: string }>(
              `INSERT INTO creator_reward_ledger (
                 creator_id,
                 tweet_id,
                 viewer_id,
                 view_id,
                 creator_membership_tier,
                 reward_rate_hbt,
                 reward_amount_hbt
               )
               SELECT $1, $2, $3, $4, $5, $6::numeric, $6::numeric
               WHERE $7::numeric + $6::numeric <= $8::numeric
               ON CONFLICT (tweet_id, viewer_id) DO NOTHING
               RETURNING reward_id`,
              [
                creator.creator_id,
                tweetId,
                user.users_id,
                view.view_id,
                creatorTier,
                rate,
                budget.earned_hbt,
                budget.allocated_hbt,
              ],
            );

        const reward = insertedReward.rows[0];
        if (reward) {
          await connection.query(
            `UPDATE creator_reward_budget
             SET earned_hbt = earned_hbt + $1::numeric,
                 updated_at = CURRENT_TIMESTAMP
             WHERE budget_id = 1`,
            [rate],
          );
          await connection.query(
            `UPDATE creator_reward_accounts
             SET earned_hbt = earned_hbt + $1::numeric,
                 available_hbt = available_hbt + $1::numeric,
                 updated_at = CURRENT_TIMESTAMP
             WHERE creator_id = $2`,
            [rate, creator.creator_id],
          );
          await connection.query(
            `INSERT INTO creator_reward_transactions (
               creator_id, transaction_type, amount_hbt, reward_id
             )
             VALUES ($1, 'EARNED', $2::numeric, $3)`,
            [creator.creator_id, rate, reward.reward_id],
          );
          await connection.query(
            hasVerificationColumns
              ? `UPDATE tweet_views
                 SET creator_verification_tier_snapshot = $1,
                     creator_verification_level_snapshot = $2,
                     creator_tier_snapshot = $1,
                     creator_tier_snapshot_at = CURRENT_TIMESTAMP
                 WHERE view_id = $3`
              : `UPDATE tweet_views
                 SET creator_tier_snapshot = $1,
                     creator_tier_snapshot_at = CURRENT_TIMESTAMP
                 WHERE view_id = $2`,
            hasVerificationColumns
              ? [creatorTier, creator.verification_level, view.view_id]
              : [creatorTier, view.view_id],
          );
          rewarded = true;
          rewardTier = creatorTier;
          rewardAmount = rate;
        }
      }
    }

    await connection.query('COMMIT');
    return NextResponse.json({
      ok: true,
      qualified: true,
      recorded: true,
      rewarded,
      rewardTier,
      rewardAmount,
    });
  } catch (error) {
    await connection.query('ROLLBACK');
    console.error('Could not record qualified post view:', error);
    return jsonError('Could not record this post view.', 500);
  } finally {
    connection.release();
  }
}
