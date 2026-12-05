import { NextResponse } from 'next/server';
import { getCreatorRewardsOverview } from '@/lib/creator-rewards-data';
import { getLinkedUser } from '@/lib/linked-user';
import {
  compareHbtAmounts,
  MINIMUM_WITHDRAWAL_HBT,
  normalizeHbtAmount,
} from '@/lib/creator-rewards';
import { db } from '../../../models/db.js';

export async function GET() {
  const user = await getLinkedUser();
  if (!user) {
    return NextResponse.json({ message: 'Please sign in.' }, { status: 401 });
  }

  const overview = await getCreatorRewardsOverview(user.users_id);
  return NextResponse.json(overview, {
    headers: { 'Cache-Control': 'private, no-store' },
  });
}

export async function POST(request: Request) {
  const user = await getLinkedUser();
  if (!user) {
    return NextResponse.json({ message: 'Please sign in.' }, { status: 401 });
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ message: 'Invalid withdrawal request.' }, { status: 400 });
  }

  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return NextResponse.json({ message: 'Invalid withdrawal request.' }, { status: 400 });
  }

  const amount = normalizeHbtAmount((body as { amountHbt?: unknown }).amountHbt);
  if (amount === null) {
    return NextResponse.json(
      { message: 'Enter a positive HBT amount with at most 9 decimal places.' },
      { status: 400 },
    );
  }
  if (compareHbtAmounts(amount, MINIMUM_WITHDRAWAL_HBT) < 0) {
    return NextResponse.json(
      { message: `The minimum withdrawal is ${MINIMUM_WITHDRAWAL_HBT} HBT.` },
      { status: 422 },
    );
  }

  const idempotencyKey = (body as { idempotencyKey?: unknown }).idempotencyKey;
  if (
    typeof idempotencyKey !== 'string' ||
    !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(idempotencyKey)
  ) {
    return NextResponse.json(
      { message: 'A valid withdrawal request ID is required.' },
      { status: 400 },
    );
  }

  const available = await db.query<{ has_balance: boolean }>(
    `SELECT COALESCE(available_hbt, 0) >= $2::numeric AS has_balance
     FROM creator_reward_accounts
     WHERE creator_id = $1`,
    [user.users_id, amount],
  );
  if (!available.rows[0]?.has_balance) {
    return NextResponse.json(
      { message: 'Your available HBT balance is insufficient for this withdrawal.' },
      { status: 422 },
    );
  }

  return NextResponse.json(
    {
      code: 'VERIFIED_BHID_WALLET_UNAVAILABLE',
      message: 'Withdrawals are temporarily unavailable because BHID does not currently provide HavenSocial with a verified Solana wallet for this account. No balance was reserved or deducted.',
    },
    { status: 503 },
  );
}
