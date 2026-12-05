import type { BhidMembershipTier } from '@/lib/bhid/profile';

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
}: {
  tier: string | null | undefined;
  claimStatus: string | null | undefined;
  expiresAt: string | null | undefined;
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
