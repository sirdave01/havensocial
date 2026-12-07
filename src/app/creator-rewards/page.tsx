import { requireLinkedUser } from '@/lib/linked-user';
import { getCreatorRewardsOverview } from '@/lib/creator-rewards-data';
import CreatorWithdrawalForm from '../components/CreatorWithdrawalForm';
import {
  compareHbtAmounts,
  formatHbtAmount,
  MINIMUM_WITHDRAWAL_HBT,
} from '@/lib/creator-rewards';
import { getCurrentBhidWallet } from '@/lib/bhid/profile';
import { getHbtPayoutConfigurationStatus } from '@/lib/solana-payout';

function displayDate(value: Date | string | null) {
  if (!value) return '—';
  const date = value instanceof Date ? value : new Date(value);
  return Number.isNaN(date.valueOf())
    ? '—'
    : new Intl.DateTimeFormat('en', {
        dateStyle: 'medium',
        timeStyle: 'short',
      }).format(date);
}

export default async function CreatorRewardsPage({
  searchParams,
}: {
  searchParams: Promise<{ error?: string }>;
}) {
  const user = await requireLinkedUser();
  const { error } = await searchParams;
  const [rewards, wallet] = await Promise.all([
    getCreatorRewardsOverview(user.users_id),
    getCurrentBhidWallet(user.bhid_sub),
  ]);
  const payoutConfiguration = getHbtPayoutConfigurationStatus();
  const walletReady = Boolean(
    wallet?.scopeGranted &&
      wallet.verified &&
      wallet.address &&
      wallet.verifiedAt &&
      wallet.network === 'mainnet-beta',
  );
  const availableMeetsMinimum =
    compareHbtAmounts(rewards.availableHbt, MINIMUM_WITHDRAWAL_HBT) >= 0;

  const balances = [
    { label: 'Total earned', value: rewards.earnedHbt },
    { label: 'Available', value: rewards.availableHbt },
    { label: 'Pending withdrawal', value: rewards.pendingHbt },
    { label: 'Paid', value: rewards.paidHbt },
  ];

  return (
    <main className="feed-page creator-rewards-page">
      <header className="creator-rewards-header">
        <p className="creator-rewards-eyebrow">HAVENSOCIAL CREATOR PROGRAM</p>
        <h1>Creator rewards</h1>
        <p>Earn HBT when authenticated community members view your public posts.</p>
      </header>

      <section className="creator-rewards-balances" aria-label="Reward balances">
        {balances.map((balance) => (
          <article className="creator-rewards-balance" key={balance.label}>
            <p>{balance.label}</p>
            <strong>{formatHbtAmount(balance.value)} <span>HBT</span></strong>
          </article>
        ))}
      </section>

      <section className="creator-rewards-panel">
        <div>
          <h2>Withdraw your rewards</h2>
          <p>
            Minimum withdrawal: <strong>{MINIMUM_WITHDRAWAL_HBT} HBT</strong>.
            Destination is always your verified primary BHID Solana wallet.
          </p>
          <p>
            BHID wallet: <strong>{wallet?.scopeGranted ? 'Connected' : 'Not connected'}</strong>
          </p>
          {error === 'bhid_scope_unavailable' && (
            <p role="alert" className="creator-rewards-notice">
              BHID rejected the requested <code>solana_wallet</code> scope.
              The HavenSocial OAuth application must be authorized for that scope in BHID.
            </p>
          )}
          {error === 'bhid_account_mismatch' && (
            <p role="alert" className="creator-rewards-notice">
              The BHID account did not match your signed-in HavenSocial account.
              Your wallet was not changed.
            </p>
          )}
          {wallet?.scopeGranted && wallet.address && (
            <p>
              Address: <code>{wallet.address.slice(0, 4)}…{wallet.address.slice(-4)}</code>
            </p>
          )}
          <p>
            Verification: <strong>{wallet?.verified ? 'Verified' : 'Not verified'}</strong>
            {' · '}Network: <strong>{wallet?.network ?? 'Unavailable'}</strong>
          </p>
          <p>
            Wallet ready for withdrawals: <strong>{walletReady ? 'Yes' : 'No'}</strong>
          </p>
          {!wallet?.scopeGranted && (
            <p role="status" className="creator-rewards-notice">
              Connect or reauthorize BHID to grant the <code>solana_wallet</code> scope.
              BHID must authorize this permission for the HavenSocial OAuth application.
            </p>
          )}
          {wallet?.scopeGranted && !walletReady && (
            <p role="status" className="creator-rewards-notice">
              BHID has not returned a verified primary Solana wallet for this account.
              Verify a primary SOLANA wallet in BHID, then refresh it here.
            </p>
          )}
          {wallet?.syncedAt && (
            <p>Last wallet sync: {displayDate(wallet.syncedAt)}</p>
          )}
          {payoutConfiguration.enabled ? null : (
            <p role="status" className="creator-rewards-notice">
              {payoutConfiguration.message}
            </p>
          )}
          {!availableMeetsMinimum && (
            <p>Your available balance must be at least {MINIMUM_WITHDRAWAL_HBT} HBT.</p>
          )}
          <p>
            Reauthorize: <a href="/auth/bhid?reauthorize=wallet">Connect or refresh BHID wallet access</a>
          </p>
        </div>
        <CreatorWithdrawalForm
          availableHbt={rewards.availableHbt}
          walletReady={walletReady}
          payoutsEnabled={payoutConfiguration.enabled}
          availableMeetsMinimum={availableMeetsMinimum}
        />
      </section>

      <section className="creator-rewards-panel">
        <h2>Withdrawal history</h2>
        {rewards.withdrawals.length ? (
          <div className="creator-rewards-history">
            {rewards.withdrawals.map((withdrawal) => (
              <article
                className="creator-rewards-history-item"
                key={withdrawal.withdrawal_id}
              >
                <div>
                  <strong>{formatHbtAmount(withdrawal.amount_hbt)} HBT</strong>
                  <span>{displayDate(withdrawal.requested_at)}</span>
                </div>
                <span className={`creator-rewards-status status-${withdrawal.status.toLowerCase()}`}>
                  {withdrawal.status}
                </span>
                {withdrawal.transaction_signature && (
                  <code className="creator-rewards-signature">
                    {withdrawal.transaction_signature}
                  </code>
                )}
                {withdrawal.failure_reason && (
                  <p className="creator-rewards-failure">{withdrawal.failure_reason}</p>
                )}
              </article>
            ))}
          </div>
        ) : (
          <p className="creator-rewards-empty">No withdrawals yet.</p>
        )}
      </section>
    </main>
  );
}
