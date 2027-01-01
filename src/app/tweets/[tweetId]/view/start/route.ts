import { createHash, randomBytes } from 'node:crypto';
import { NextResponse } from 'next/server';
import { getLinkedUser } from '@/lib/linked-user';
import { pool } from '../../../../../models/db.js';

type RouteContext = {
  params: Promise<{ tweetId: string }>;
};

const MAX_POSTGRES_BIGINT = '9223372036854775807';
const MAX_VIEW_STARTS_PER_HOUR = 120;

function isValidTweetId(tweetId: string) {
  return (
    /^[1-9]\d*$/.test(tweetId) &&
    tweetId.length <= 19 &&
    (tweetId.length !== 19 || tweetId <= MAX_POSTGRES_BIGINT)
  );
}

export async function POST(
  _request: Request,
  { params }: RouteContext,
) {
  const user = await getLinkedUser();
  if (!user) {
    return NextResponse.json(
      { message: 'Please sign in to record a post view.' },
      { status: 401 },
    );
  }

  const { tweetId } = await params;
  if (!isValidTweetId(tweetId)) {
    return NextResponse.json({ message: 'Invalid post ID.' }, { status: 400 });
  }

  const connection = await pool.connect();
  try {
    await connection.query('BEGIN');

    const post = await connection.query<{
      user_id: string | number;
      visibility: string;
    }>(
      `SELECT user_id, visibility
       FROM tweets
       WHERE tweet_id = $1
         AND is_deleted = FALSE
         AND deleted_at IS NULL`,
      [tweetId],
    );
    if (!post.rows[0] || post.rows[0].visibility !== 'PUBLIC') {
      await connection.query('ROLLBACK');
      return NextResponse.json(
        { message: 'Post not found or not public.' },
        { status: 404 },
      );
    }

    if (String(post.rows[0].user_id) === String(user.users_id)) {
      await connection.query('COMMIT');
      return NextResponse.json({
        ok: true,
        qualified: false,
        reason: 'own_post',
      });
    }

    await connection.query(
      `INSERT INTO tweet_impressions (tweet_id, viewer_id)
       VALUES ($1, $2)
       ON CONFLICT (tweet_id, viewer_id) DO NOTHING`,
      [tweetId, user.users_id],
    );

    const existingView = await connection.query(
      `SELECT 1
       FROM tweet_views
       WHERE tweet_id = $1
         AND user_id = $2
         AND qualification_status = 'QUALIFIED'`,
      [tweetId, user.users_id],
    );
    if (existingView.rows[0]) {
      await connection.query('COMMIT');
      return NextResponse.json({
        ok: true,
        qualified: true,
        alreadyCounted: true,
      });
    }

    const rateLimit = await connection.query(
      `INSERT INTO creator_reward_view_rate_limits (
         viewer_id, window_start, request_count
       )
       VALUES ($1, date_trunc('hour', CURRENT_TIMESTAMP), 1)
       ON CONFLICT (viewer_id, window_start)
       DO UPDATE SET request_count =
         creator_reward_view_rate_limits.request_count + 1
       WHERE creator_reward_view_rate_limits.request_count < $2
       RETURNING request_count`,
      [user.users_id, MAX_VIEW_STARTS_PER_HOUR],
    );
    if (!rateLimit.rows[0]) {
      await connection.query('COMMIT');
      return NextResponse.json(
        { message: 'Too many post-view attempts. Please try again later.' },
        { status: 429 },
      );
    }

    const challengeToken = randomBytes(32).toString('hex');
    await connection.query(
      `INSERT INTO tweet_view_challenges (
         tweet_id, viewer_id, challenge_token_hash, expires_at
       )
       VALUES ($1, $2, $3, CURRENT_TIMESTAMP + INTERVAL '10 minutes')`,
      [
        tweetId,
        user.users_id,
        createHash('sha256').update(challengeToken).digest('hex'),
      ],
    );

    await connection.query('COMMIT');
    return NextResponse.json({ ok: true, challengeToken });
  } catch (error) {
    await connection.query('ROLLBACK');
    console.error('Could not start qualified post view:', error);
    return NextResponse.json(
      { message: 'Could not start this post view.' },
      { status: 500 },
    );
  } finally {
    connection.release();
  }
}
