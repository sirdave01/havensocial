import { requireLinkedUser } from '@/lib/linked-user';
import { getCreatorRewardsOverview } from '@/lib/creator-rewards-data';
import CreatorWithdrawalForm from '../components/CreatorWithdrawalForm';
import { formatHbtAmount, MINIMUM_WITHDRAWAL_HBT } from '@/lib/creator-rewards';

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

export default async function CreatorRewardsPage() {
  const user = await requireLinkedUser();
  const rewards = await getCreatorRewardsOverview(user.users_id);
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
            Requests require an eligible BHID-verified Solana wallet.
          </p>
          <p role="status" className="creator-rewards-notice">
            Withdrawals are paused because BHID does not currently provide
            HavenSocial with verified wallet information. Your available
            balance remains unchanged.
          </p>
        </div>
        <CreatorWithdrawalForm />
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
