import { NextResponse } from 'next/server';
import { getCreatorRewardsOverview } from '@/lib/creator-rewards-data';
import { getLinkedUser } from '@/lib/linked-user';
import {
  getActiveCreatorWithdrawalId,
  processCreatorWithdrawal,
  reserveCreatorWithdrawal,
  WithdrawalRequestError,
} from '@/lib/creator-withdrawals';
import {
  compareHbtAmounts,
  MINIMUM_WITHDRAWAL_HBT,
  normalizeHbtAmount,
} from '@/lib/creator-rewards';
import { getCurrentBhidWallet } from '@/lib/bhid/profile';
import {
  refreshCurrentBhidWallet,
} from '@/lib/bhid/session-tokens';
import { getHavenSocialOrigin } from '@/lib/bhid';
import { getHbtPayoutConfigurationStatus } from '@/lib/solana-payout';

export const runtime = 'nodejs';

function walletIsReady(
  wallet: {
    scopeGranted: boolean;
    verified: boolean;
    address: string | null;
    verifiedAt: Date | null;
    network: string | null;
  } | null,
): wallet is {
  scopeGranted: boolean;
  verified: boolean;
  address: string;
  verifiedAt: Date;
  network: 'mainnet-beta';
} {
  return Boolean(
    wallet?.scopeGranted &&
      wallet.verified &&
      wallet.address &&
      wallet.verifiedAt &&
      wallet.network === 'mainnet-beta',
  );
}

function withdrawalResponse(
  withdrawal: {
    withdrawal_id: string;
    status: string;
    transaction_signature: string | null;
  } | null,
) {
  if (!withdrawal) {
    return NextResponse.json(
      { message: 'The withdrawal request could not be loaded.' },
      { status: 503 },
    );
  }
  if (withdrawal.status === 'PAID') {
    return NextResponse.json(
      {
        status: withdrawal.status,
        transactionSignature: withdrawal.transaction_signature,
        message: 'The HBT withdrawal was confirmed on Solana.',
      },
      { status: 200 },
    );
  }
  if (withdrawal.status === 'FAILED') {
    return NextResponse.json(
      {
        status: withdrawal.status,
        transactionSignature: withdrawal.transaction_signature,
        message: 'The transfer failed. The reserved HBT has been returned to your available balance.',
      },
      { status: 502 },
    );
  }
  return NextResponse.json(
    {
      status: withdrawal.status,
      transactionSignature: withdrawal.transaction_signature,
      message:
        withdrawal.status === 'SUBMITTED'
          ? 'The transfer was submitted and is awaiting Solana confirmation. The reserved HBT remains unavailable until its outcome is known.'
          : 'Your withdrawal request is being processed. The requested HBT has been reserved.',
    },
    { status: 202 },
  );
}

export async function GET() {
  const user = await getLinkedUser();
  if (!user) {
    return NextResponse.json({ message: 'Please sign in.' }, { status: 401 });
  }

  const [overview, wallet] = await Promise.all([
    getCreatorRewardsOverview(user.users_id),
    getCurrentBhidWallet(user.bhid_sub),
  ]);
  return NextResponse.json(
    {
      ...overview,
      wallet,
      payoutConfiguration: getHbtPayoutConfigurationStatus(),
      minimumWithdrawalHbt: MINIMUM_WITHDRAWAL_HBT,
    },
    { headers: { 'Cache-Control': 'private, no-store' } },
  );
}

export async function POST(request: Request) {
  const user = await getLinkedUser();
  if (!user) {
    return NextResponse.json({ message: 'Please sign in.' }, { status: 401 });
  }

  const origin = request.headers.get('origin');
  let validOrigin = false;
  try {
    validOrigin = Boolean(
      origin && new URL(origin).origin === getHavenSocialOrigin(),
    );
  } catch {
    validOrigin = false;
  }
  if (!validOrigin) {
    return NextResponse.json(
      { message: 'Withdrawal requests must be submitted from HavenSocial.' },
      { status: 403 },
    );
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

  const payload = body as {
    amountHbt?: unknown;
    idempotencyKey?: unknown;
  };
  const amount = normalizeHbtAmount(payload.amountHbt);
  if (!amount || amount === '0') {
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

  const idempotencyKey = payload.idempotencyKey;
  if (
    typeof idempotencyKey !== 'string' ||
    !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(idempotencyKey)
  ) {
    return NextResponse.json(
      { message: 'A valid withdrawal request ID is required.' },
      { status: 400 },
    );
  }

  let wallet;
  try {
    wallet = await refreshCurrentBhidWallet(user.users_id, user.bhid_sub);
  } catch (error) {
    console.error('BHID wallet refresh failed before withdrawal:', {
      errorName: error instanceof Error ? error.name : 'NonError',
    });
    return NextResponse.json(
      { message: 'BHID could not refresh your verified wallet. No balance was reserved; retry after signing in to BHID again.' },
      { status: 503 },
    );
  }

  if (!wallet.scopeGranted) {
    return NextResponse.json(
      {
        code: 'BHID_SOLANA_WALLET_SCOPE_MISSING',
        message: 'Your current BHID authorization does not include wallet access. HavenSocial requests it during the normal BHID sign-in; no separate wallet connection is needed.',
      },
      { status: 409 },
    );
  }
  if (!walletIsReady(wallet)) {
    return NextResponse.json(
      { message: 'BHID did not return a verified mainnet Solana wallet. No balance was reserved.' },
      { status: 409 },
    );
  }

  const payoutConfiguration = getHbtPayoutConfigurationStatus();
  if (!payoutConfiguration.enabled) {
    return NextResponse.json(
      { message: payoutConfiguration.message },
      { status: 503 },
    );
  }

  let withdrawalId: string | null = null;
  try {
    const reservation = await reserveCreatorWithdrawal(
      user.users_id,
      amount,
      wallet.address,
      idempotencyKey,
    );
    withdrawalId = reservation.withdrawal.withdrawal_id;
  } catch (error) {
    if (error instanceof WithdrawalRequestError) {
      const status = error.code === 'RATE_LIMITED' ? 429 : 422;
      if (error.code === 'ACTIVE_WITHDRAWAL') {
        withdrawalId = await getActiveCreatorWithdrawalId(user.users_id);
      } else {
        const messages: Record<WithdrawalRequestError['code'], string> = {
          INVALID_AMOUNT: 'Enter a valid positive HBT amount.',
          MINIMUM_NOT_MET: `The minimum withdrawal is ${MINIMUM_WITHDRAWAL_HBT} HBT.`,
          INSUFFICIENT_BALANCE: 'Your available HBT balance is insufficient for this withdrawal.',
          ACTIVE_WITHDRAWAL: 'A withdrawal is already in progress.',
          RATE_LIMITED: 'Too many withdrawal requests. Please try again later.',
          IDEMPOTENCY_CONFLICT: 'This request ID was already used for a different withdrawal amount.',
        };
        return NextResponse.json(
          { code: error.code, message: messages[error.code] },
          { status },
        );
      }
    } else {
      console.error('Creator withdrawal reservation failed:', {
        errorName: error instanceof Error ? error.name : 'NonError',
      });
      return NextResponse.json(
        { message: 'The withdrawal request could not be reserved. No transfer was submitted.' },
        { status: 503 },
      );
    }
  }

  if (!withdrawalId) {
    return NextResponse.json(
      { message: 'A withdrawal is already being processed. Refresh this page to check its status.' },
      { status: 409 },
    );
  }

  try {
    const withdrawal = await processCreatorWithdrawal(
      withdrawalId,
      user.users_id,
    );
    return withdrawalResponse(withdrawal);
  } catch (error) {
    console.error('Creator withdrawal processing failed:', {
      withdrawalId,
      errorName: error instanceof Error ? error.name : 'NonError',
    });
    return NextResponse.json(
      { message: 'The withdrawal outcome is being reconciled. Reserved HBT will not be released until its transfer outcome is known.' },
      { status: 202 },
    );
  }
}
