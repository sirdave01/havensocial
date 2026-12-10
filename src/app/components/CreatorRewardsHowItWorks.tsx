import Link from 'next/link';
import {
  CheckCircle2,
  Eye,
  Info,
  ShieldCheck,
  WalletCards,
  XCircle,
} from 'lucide-react';
import {
  CREATOR_REWARD_RATES,
  MINIMUM_WITHDRAWAL_HBT,
} from '@/lib/creator-rewards';

const tiers = [
  { name: 'Basic', key: 'BASIC' as const },
  { name: 'Premium', key: 'PREMIUM' as const },
  { name: 'Gold', key: 'GOLD' as const },
  { name: 'Platinum', key: 'PLATINUM' as const },
  { name: 'Diamond', key: 'DIAMOND' as const },
] as const;

function multiplyHbtRate(rate: string, viewCount: number) {
  const [whole, fraction = ''] = rate.split('.');
  const scale = BigInt(10) ** BigInt(fraction.length);
  const rateUnits = BigInt(whole) * scale + BigInt(fraction || '0');
  const result = rateUnits * BigInt(viewCount);
  const resultWhole = result / scale;
  const resultFraction = (result % scale)
    .toString()
    .padStart(fraction.length, '0')
    .replace(/0+$/, '');

  return resultFraction ? `${resultWhole}.${resultFraction}` : String(resultWhole);
}

export default function CreatorRewardsHowItWorks() {
  return (
    <>
      <header className="rewards-how-hero">
        <p className="creator-rewards-eyebrow">HAVENSOCIAL CREATOR REWARDS</p>
        <h1>Your Content. Your Views. Your $HBT Rewards.</h1>
        <p>
          Learn how eligible public posts and replies can earn $HBT through
          qualified views.
        </p>
        <Link className="creator-rewards-link" href="/creator-rewards">
          Open my rewards dashboard
        </Link>
      </header>

      <section className="rewards-how-section" aria-labelledby="who-qualifies">
        <h2 id="who-qualifies">Who can earn Creator Rewards?</h2>
        <p>
          Rewards are for active HavenSocial creators whose BHID profile has a
          valid tier claim: Basic, Premium, Gold, Platinum, or Diamond. The
          creator must meet the program&apos;s account and tier eligibility checks.
        </p>
      </section>

      <section className="rewards-how-section" aria-labelledby="how-rewards-work">
        <div className="rewards-how-heading">
          <Eye aria-hidden="true" />
          <div>
            <p className="rewards-how-kicker">HOW IT WORKS</p>
            <h2 id="how-rewards-work">Qualified views earn rewards</h2>
          </div>
        </div>

        <ol className="rewards-how-steps">
          <li>
            <span>1</span>
            <div>
              <strong>Someone opens eligible content</strong>
              <p>The content must be a public post or public reply on the general feed.</p>
            </div>
          </li>
          <li>
            <span>2</span>
            <div>
              <strong>The person genuinely views it</strong>
              <p>
                The content stays visible while the page remains active for at
                least 2 seconds. A view also has to pass the platform&apos;s
                maximum validation window of 10 minutes.
              </p>
            </div>
          </li>
          <li>
            <span>3</span>
            <div>
              <strong>One qualified view is recorded</strong>
              <p>
                Ordinary appearances do not count, and a viewer can earn only
                one qualified view per post.
              </p>
            </div>
          </li>
        </ol>

        <div className="rewards-how-callout">
          <Info aria-hidden="true" />
          <p>
            An impression is not necessarily a qualified view. A creator also
            cannot earn by viewing their own content. The reward belongs to
            the eligible creator, not the viewer.
          </p>
        </div>
      </section>

      <section className="rewards-how-section" aria-labelledby="tier-rates">
        <div className="rewards-how-heading">
          <ShieldCheck aria-hidden="true" />
          <div>
            <p className="rewards-how-kicker">MEMBERSHIP TIERS</p>
            <h2 id="tier-rates">Your creator tier sets the rate</h2>
          </div>
        </div>

        <div className="rewards-tier-grid">
          {tiers.map((tier) => (
            <article className={`rewards-tier-card tier-${tier.key.toLowerCase()}`} key={tier.key}>
              <p>{tier.name}</p>
              <strong>{CREATOR_REWARD_RATES[tier.key]} <span>$HBT</span></strong>
              <span>per qualified view</span>
            </article>
          ))}
        </div>

        <p className="rewards-how-note">
          The rate comes from the eligible creator&apos;s membership tier.
          The viewer&apos;s membership tier does not change it. Where the
          platform records a reward, the creator tier and exact rate are
          stored with it. An upgrade does not recalculate a past reward.
        </p>
      </section>

      <section className="rewards-how-section" aria-labelledby="calculate-rewards">
        <h2 id="calculate-rewards">Calculate your potential rewards</h2>
        <div className="rewards-formula" aria-label="Reward calculation formula">
          <span>Qualified views</span>
          <b>×</b>
          <span>Your creator tier rate</span>
          <b>=</b>
          <strong>$HBT earned</strong>
        </div>

        <div className="rewards-table-wrap">
          <table className="rewards-table">
            <caption>Potential $HBT earnings</caption>
            <thead>
              <tr>
                <th scope="col">Tier</th>
                <th scope="col">1 view</th>
                <th scope="col">100 views</th>
                <th scope="col">1,000 views</th>
              </tr>
            </thead>
            <tbody>
              {tiers.map((tier) => (
                <tr key={tier.key}>
                  <th scope="row">{tier.name}</th>
                  {[1, 100, 1000].map((count) => (
                    <td key={count}>
                      {multiplyHbtRate(CREATOR_REWARD_RATES[tier.key], count)}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        <p className="rewards-how-note">
          Example: 100 qualified views on a Gold post equal
          {' '}100 × 0.001 = <strong>0.1 $HBT</strong>.
          These are examples, not guaranteed earnings; the creator and content
          must qualify, and rewards must be enabled with program budget available.
        </p>
      </section>

      <section className="rewards-how-section" aria-labelledby="where-to-earn">
        <h2 id="where-to-earn">Where Can You Earn $HBT?</h2>
        <div className="rewards-content-grid">
          <article className="rewards-content-card eligible">
            <CheckCircle2 aria-hidden="true" />
            <h3>Eligible</h3>
            <ul>
              <li>Eligible public posts on the general public feed</li>
              <li>Eligible public replies on the general public feed</li>
            </ul>
          </article>
          <article className="rewards-content-card ineligible">
            <XCircle aria-hidden="true" />
            <h3>Not eligible</h3>
            <ul>
              <li>Community posts and community-specific content</li>
              <li>Private or follower-only content</li>
              <li>Deleted content and other excluded content</li>
            </ul>
          </article>
        </div>
        <p className="rewards-how-caveat">
          Community posts are not intended to qualify. The current validator
          rejects content marked with community visibility, but does not
          separately exclude every item linked to a community.
        </p>
      </section>

      <section className="rewards-how-section" aria-labelledby="withdrawal-info">
        <div className="rewards-how-heading">
          <WalletCards aria-hidden="true" />
          <div>
            <p className="rewards-how-kicker">WITHDRAWALS</p>
            <h2 id="withdrawal-info">The minimum is {MINIMUM_WITHDRAWAL_HBT} $HBT</h2>
          </div>
        </div>
        <p>
          You need at least <strong>{MINIMUM_WITHDRAWAL_HBT} $HBT</strong> in
          your available reward balance before a withdrawal request can be
          submitted. Your BHID access and verified primary mainnet Solana
          wallet must be ready, and only one withdrawal can be in progress at
          a time. Requests go to that verified wallet.
        </p>
        <div className="rewards-balance-states">
          <p><strong>Earned</strong><span>Total rewards recorded</span></p>
          <p><strong>Available</strong><span>Ready to withdraw</span></p>
          <p><strong>Pending withdrawal</strong><span>Reserved while processing</span></p>
          <p><strong>Paid</strong><span>Successfully withdrawn</span></p>
        </div>
      </section>

      <section className="rewards-how-section" aria-labelledby="rewards-faq">
        <h2 id="rewards-faq">Frequently asked questions</h2>
        <div className="rewards-faq">
          <details>
            <summary>Does every view earn $HBT?</summary>
            <p>No. Only validated, qualified views of eligible public content count.</p>
          </details>
          <details>
            <summary>Can I earn by viewing my own post?</summary>
            <p>No. Views by the content creator are not reward-eligible.</p>
          </details>
          <details>
            <summary>Which tier determines the reward?</summary>
            <p>The eligible creator&apos;s tier determines the reward rate, not the viewer&apos;s tier.</p>
          </details>
          <details>
            <summary>If I upgrade, do older views change value?</summary>
            <p>No. A qualifying reward keeps the creator tier and reward rate recorded when the view qualified.</p>
          </details>
          <details>
            <summary>Do community posts qualify?</summary>
            <p>
              Community-specific content is not intended to qualify.
              Community-visibility content is rejected, although the current
              validator does not separately check every community link.
            </p>
          </details>
        </div>
      </section>
    </>
  );
}
