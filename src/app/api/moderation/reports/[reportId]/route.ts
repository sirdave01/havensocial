import { NextResponse } from 'next/server';

import { hasPermission } from '@/lib/authorization';
import { getLinkedUser } from '@/lib/linked-user';
import { readJsonObject } from '@/lib/http';
import { pool } from '@/models/db.js';

export const runtime = 'nodejs';

const MAX_POSTGRES_BIGINT = '9223372036854775807';
const ALLOWED_STATUSES = ['UNDER_REVIEW', 'RESOLVED', 'DISMISSED'] as const;
type ReportStatus = (typeof ALLOWED_STATUSES)[number];

function isReportStatus(value: unknown): value is ReportStatus {
  return (
    typeof value === 'string' &&
    (ALLOWED_STATUSES as readonly string[]).includes(value)
  );
}

function validPostgresBigint(value: string) {
  return (
    /^[1-9]\d*$/.test(value) &&
    value.length <= 19 &&
    !(value.length === 19 && value > MAX_POSTGRES_BIGINT)
  );
}

export async function PATCH(
  request: Request,
  { params }: { params: Promise<{ reportId: string }> },
) {
  const user = await getLinkedUser();
  if (!user) {
    return NextResponse.json({ message: 'Unauthorized.' }, { status: 401 });
  }
  if (!hasPermission(user, 'content.moderate')) {
    return NextResponse.json({ message: 'Forbidden.' }, { status: 403 });
  }

  const { reportId } = await params;
  if (!validPostgresBigint(reportId)) {
    return NextResponse.json({ message: 'Invalid report ID.' }, { status: 400 });
  }

  const body = await readJsonObject(request);
  const status = body?.status;
  if (!isReportStatus(status)) {
    return NextResponse.json({ message: 'Invalid report status.' }, { status: 400 });
  }

  const nextStatus = status;
  const client = await pool.connect();
  let transactionOpen = false;
  try {
    await client.query('BEGIN');
    transactionOpen = true;

    const updated = await client.query(
      `UPDATE tweet_reports report
       SET status = $2,
           reviewed_by = $3,
           reviewed_at = CURRENT_TIMESTAMP
       FROM tweets tweet
       WHERE report.report_id = $1
         AND tweet.tweet_id = report.tweet_id
         AND report.status IN ('PENDING', 'UNDER_REVIEW')
         AND report.status <> $2
       RETURNING report.tweet_id::text AS tweet_id,
                 tweet.user_id::text AS target_user_id`,
      [reportId, nextStatus, user.users_id],
    );

    const report = updated.rows[0];
    if (!report) {
      await client.query('ROLLBACK');
      transactionOpen = false;
      return NextResponse.json(
        { message: 'This report is no longer available for review.' },
        { status: 409, headers: { 'Cache-Control': 'no-store' } },
      );
    }

    await client.query(
      `INSERT INTO moderation_actions (
         moderator_id,
         target_user_id,
         target_tweet_id,
         action_type,
         reason
       )
       VALUES ($1, $2, $3, $4, $5)`,
      [
        user.users_id,
        report.target_user_id,
        report.tweet_id,
        `report_${nextStatus.toLowerCase()}`,
        `Report #${reportId} status changed to ${nextStatus}.`,
      ],
    );

    await client.query('COMMIT');
    transactionOpen = false;
    return NextResponse.json(
      { ok: true, status: nextStatus },
      { headers: { 'Cache-Control': 'no-store' } },
    );
  } catch (error) {
    if (transactionOpen) {
      try {
        await client.query('ROLLBACK');
      } catch (rollbackError) {
        console.error('Moderation report rollback failed:', {
          errorName: rollbackError instanceof Error ? rollbackError.name : 'NonError',
        });
      }
    }
    console.error('Moderation report update failed:', {
      errorName: error instanceof Error ? error.name : 'NonError',
    });
    return NextResponse.json(
      { message: 'The report could not be updated.' },
      { status: 500, headers: { 'Cache-Control': 'no-store' } },
    );
  } finally {
    client.release();
  }
}
