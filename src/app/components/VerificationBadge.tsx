import { BadgeCheck } from 'lucide-react';

type VerificationBadgeProps = {
  level: number | null | undefined;
  tier: string | null | undefined;
  claimStatus: string | null | undefined;
  membershipTier: string | null | undefined;
  membershipClaimStatus: string | null | undefined;
};

export default function VerificationBadge({
  level,
  tier,
  claimStatus,
  membershipTier,
  membershipClaimStatus,
}: VerificationBadgeProps) {
  if (
    membershipTier !== 'BASIC' ||
    membershipClaimStatus !== 'VALID' ||
    claimStatus !== 'VALID' ||
    typeof level !== 'number' ||
    !Number.isInteger(level) ||
    level < 1 ||
    level > 4 ||
    typeof tier !== 'string' ||
    tier.trim().length === 0
  ) {
    return null;
  }

  const label = `BHID verified, level ${level} (${tier})`;

  return (
    <span
      className="verification-badge"
      role="img"
      aria-label={label}
      title={label}
    >
      <BadgeCheck aria-hidden="true" size={16} />
    </span>
  );
}
