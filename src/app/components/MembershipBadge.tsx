import type { BhidMembershipTier } from '@/lib/bhid/profile';
import { Badge } from 'lucide-react';
import { hasActiveVerification } from './VerificationBadge';

const membershipClasses: Record<BhidMembershipTier, string> = {
  BASIC: 'text-slate-400',
  PREMIUM: 'text-sky-400',
  GOLD: 'text-amber-400',
  PLATINUM: 'text-violet-400',
  DIAMOND: 'text-emerald-500',
};

export default function MembershipBadge({
  tier,
  claimStatus,
  expiresAt,
  verificationLevel,
  verificationTier,
  verificationClaimStatus,
}: {
  tier: string | null | undefined;
  claimStatus: string | null | undefined;
  expiresAt: string | null | undefined;
  verificationLevel: number | null | undefined;
  verificationTier: string | null | undefined;
  verificationClaimStatus: string | null | undefined;
}) {
  if (
    claimStatus !== 'VALID' ||
    typeof tier !== 'string' ||
    !Object.hasOwn(membershipClasses, tier)
  ) {
    return null;
  }

  if (tier !== 'BASIC') {
    const expiresAtMs = expiresAt ? Date.parse(expiresAt) : Number.NaN;
    if (!Number.isFinite(expiresAtMs) || expiresAtMs <= Date.now()) {
      return null;
    }
  }

  const isActivelyVerified = hasActiveVerification({
    level: verificationLevel,
    tier: verificationTier,
    claimStatus: verificationClaimStatus,
  });

  if (tier === 'BASIC' && isActivelyVerified) {
    return null;
  }

  if (tier === 'BASIC') {
    return (
      <span
        className="membership-badge membership-badge-basic"
        role="img"
        aria-label="Standard account"
        title="Standard account"
      >
        <Badge aria-hidden="true" size={16} />
      </span>
    );
  }

  const membershipTier = tier as BhidMembershipTier;
  return (
    <span
      className={`membership-badge ${membershipClasses[membershipTier]}`}
      aria-label={`${membershipTier} membership`}
      title={`${membershipTier} membership`}
    >
      {membershipTier}
    </span>
  );
}
