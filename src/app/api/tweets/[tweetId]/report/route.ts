import { NextResponse } from 'next/server';

import { getLinkedUser } from '@/lib/linked-user';
import { readJsonObject } from '@/lib/http';
import { TWEET_REPORT_REASONS } from '@/lib/tweet-reports';
import { pool } from '@/models/db.js';

export const runtime = 'nodejs';

const MAX_POSTGRES_BIGINT = '9223372036854775807';
const MAX_DETAILS_LENGTH = 1000;
const MAX_REPORTS_PER_HOUR = 5;

function validPostgresBigint(value: string) {
  return (
    /^[1-9]\d*$/.test(value) &&
    value.length <= 19 &&
    !(value.length === 19 && value > MAX_POSTGRES_BIGINT)
  );
}

export async function POST(
  request: Request,
  { params }: { params: Promise<{ tweetId: string }> },
) {
  const user = await getLinkedUser();
  if (!user) {
    return NextResponse.json({ message: 'Please sign in.' }, { status: 401 });
  }

  const { tweetId } = await params;
  if (!validPostgresBigint(tweetId)) {
    return NextResponse.json({ message: 'A valid post ID is required.' }, { status: 400 });
  }

  const body = await readJsonObject(request);
  const reason = body?.reason;
  const rawDetails = body?.details;
  if (
    typeof reason !== 'string' ||
    !TWEET_REPORT_REASONS.some((allowedReason) => allowedReason === reason) ||
    (rawDetails !== undefined && typeof rawDetails !== 'string')
  ) {
    return NextResponse.json({ message: 'Choose a valid report reason.' }, { status: 400 });
  }

  const details = typeof rawDetails === 'string' ? rawDetails.trim() : '';
  if (Array.from(details).length > MAX_DETAILS_LENGTH) {
    return NextResponse.json(
      { message: 'The explanation must be 1,000 characters or fewer.' },
      { status: 400 },
    );
  }

  const client = await pool.connect();
  let transactionOpen = false;
  try {
    await client.query('BEGIN');
    transactionOpen = true;

    await client.query(
      'SELECT pg_advisory_xact_lock($1::bigint)',
      [user.users_id],
    );

    const rateLimit = await client.query(
      `SELECT COUNT(*)::int AS report_count
       FROM tweet_reports
       WHERE reporter_id = $1
         AND created_at > CURRENT_TIMESTAMP - INTERVAL '1 hour'`,
      [user.users_id],
    );

    if (rateLimit.rows[0].report_count >= MAX_REPORTS_PER_HOUR) {
      await client.query('ROLLBACK');
      transactionOpen = false;
      return NextResponse.json(
        { message: 'You have submitted too many reports. Please try again later.' },
        { status: 429, headers: { 'Cache-Control': 'no-store' } },
      );
    }

    const post = await client.query(
      `SELECT user_id::text AS user_id
       FROM tweets
       WHERE tweet_id = $1
         AND is_deleted = FALSE
         AND deleted_at IS NULL
       LIMIT 1`,
      [tweetId],
    );

    if (!post.rows[0]) {
      await client.query('ROLLBACK');
      transactionOpen = false;
      return NextResponse.json({ message: 'Post not found.' }, { status: 404 });
    }

    if (post.rows[0].user_id === String(user.users_id)) {
      await client.query('ROLLBACK');
      transactionOpen = false;
      return NextResponse.json(
        { message: 'You cannot report your own post.' },
        { status: 403 },
      );
    }

    const report = await client.query(
      `INSERT INTO tweet_reports (
         reporter_id,
         tweet_id,
         reason,
         details,
         status
       )
       VALUES ($1, $2, $3, $4, 'PENDING')
       ON CONFLICT (reporter_id, tweet_id) DO NOTHING
       RETURNING report_id`,
      [user.users_id, tweetId, reason, details || null],
    );

    if (!report.rows[0]) {
      await client.query('ROLLBACK');
      transactionOpen = false;
      return NextResponse.json(
        { message: 'You have already reported this post.' },
        { status: 409, headers: { 'Cache-Control': 'no-store' } },
      );
    }

    await client.query('COMMIT');
    transactionOpen = false;
    return NextResponse.json(
      { ok: true, message: 'Report submitted.' },
      { status: 201, headers: { 'Cache-Control': 'no-store' } },
    );
  } catch (error) {
    if (transactionOpen) {
      try {
        await client.query('ROLLBACK');
      } catch (rollbackError) {
        console.error('HavenSocial report transaction rollback failed:', {
          errorName: rollbackError instanceof Error ? rollbackError.name : 'NonError',
        });
      }
    }
    console.error('HavenSocial post report failed:', {
      errorName: error instanceof Error ? error.name : 'NonError',
    });
    return NextResponse.json(
      { message: 'The report could not be submitted. Please try again.' },
      { status: 500, headers: { 'Cache-Control': 'no-store' } },
    );
  } finally {
    client.release();
  }
}
