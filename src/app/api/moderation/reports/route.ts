import { NextResponse } from 'next/server';

import { hasPermission } from '@/lib/authorization';
import { getLinkedUser } from '@/lib/linked-user';
import { db } from '@/models/db.js';

export const runtime = 'nodejs';

export async function GET() {
  const user = await getLinkedUser();
  if (!user) {
    return NextResponse.json({ message: 'Unauthorized.' }, { status: 401 });
  }
  if (!hasPermission(user, 'content.moderate')) {
    return NextResponse.json({ message: 'Forbidden.' }, { status: 403 });
  }

  try {
    const result = await db.query(
      `SELECT
         report.report_id::text AS report_id,
         report.tweet_id::text AS tweet_id,
         report.reason,
         report.details,
         report.status,
         report.created_at,
         author.bhid_sub AS author_sub
       FROM tweet_reports report
       JOIN tweets tweet ON tweet.tweet_id = report.tweet_id
       JOIN users author ON author.users_id = tweet.user_id
       WHERE report.status IN ('PENDING', 'UNDER_REVIEW')
       ORDER BY report.created_at ASC, report.report_id ASC
       LIMIT 200`,
    );

    return NextResponse.json(
      { reports: result.rows },
      { headers: { 'Cache-Control': 'no-store' } },
    );
  } catch (error) {
    console.error('Moderation reports retrieval failed:', {
      errorName: error instanceof Error ? error.name : 'NonError',
    });
    return NextResponse.json(
      { message: 'Reports could not be loaded.' },
      { status: 500, headers: { 'Cache-Control': 'no-store' } },
    );
  }
}
