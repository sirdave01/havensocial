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
        <p>Earn HBT for qualified views of your public posts and replies.</p>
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
            Reward wallet: <strong>{wallet?.scopeGranted ? 'Connected' : 'Not connected'}</strong>
          </p>
          {error === 'bhid_scope_unavailable' && (
            <p role="alert" className="creator-rewards-notice">
              We couldn't connect your wallet. Please try again later.
            </p>
          )}
          {error === 'bhid_account_mismatch' && (
            <p role="alert" className="creator-rewards-notice">
              Please sign in with the BHID account linked to HavenSocial. Your
              wallet was not changed.
            </p>
          )}
          {wallet?.scopeGranted && wallet.address && (
            <p>
              Address: <code>{wallet.address.slice(0, 4)}…{wallet.address.slice(-4)}</code>
            </p>
          )}
          <p>
            Wallet verification:{' '}
            <strong>{wallet?.verified ? 'Verified' : 'Needs verification'}</strong>
          </p>
          <p>
            Wallet ready for withdrawals: <strong>{walletReady ? 'Yes' : 'No'}</strong>
          </p>
          {!wallet?.scopeGranted && (
            <p role="status" className="creator-rewards-notice">
              To receive rewards, sign out of BHID, choose Connect wallet, then
              sign in again and approve the connection.
            </p>
          )}
          {wallet?.scopeGranted && !walletReady && (
            <p role="status" className="creator-rewards-notice">
              Your wallet isn't ready for rewards yet. Verify your primary Solana
              wallet with BHID, then connect it again.
            </p>
          )}
          {wallet?.syncedAt && (
            <p>Last wallet sync: {displayDate(wallet.syncedAt)}</p>
          )}
          {payoutConfiguration.enabled ? null : (
            <p role="status" className="creator-rewards-notice">
              Withdrawals are temporarily unavailable. Please check back later.
            </p>
          )}
          {!availableMeetsMinimum && (
            <p>Your available balance must be at least {MINIMUM_WITHDRAWAL_HBT} HBT.</p>
          )}
          <p>
            <a href="/auth/bhid?reauthorize=wallet">
              {wallet?.scopeGranted ? 'Refresh connected wallet' : 'Connect wallet'}
            </a>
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
        <h2>Content earnings</h2>
        {rewards.earnings.length ? (
          <div className="creator-rewards-history">
            {rewards.earnings.map((earning) => (
              <article
                className="creator-rewards-history-item"
                key={earning.reward_id}
              >
                <div>
                  <strong>+{formatHbtAmount(earning.reward_amount_hbt)} HBT</strong>
                  <span>
                    Public post #{earning.tweet_id}
                    {earning.creator_verification_tier && (
                      <>
                        {' · '}{earning.creator_verification_tier} verification
                        {earning.creator_verification_level !== null &&
                          `, level ${earning.creator_verification_level}`}
                      </>
                    )}
                  </span>
                  <span>{displayDate(earning.created_at)}</span>
                </div>
                <span>{formatHbtAmount(earning.reward_rate_hbt)} HBT / view</span>
              </article>
            ))}
          </div>
        ) : (
          <p className="creator-rewards-empty">
            No content earnings yet. Rewards are added when people view your public posts.
          </p>
        )}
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
