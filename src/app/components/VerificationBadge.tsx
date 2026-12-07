import { BadgeCheck } from 'lucide-react';

type VerificationBadgeProps = {
  level: number | null | undefined;
  tier: string | null | undefined;
  claimStatus: string | null | undefined;
};

export function hasActiveVerification({
  level,
  tier,
  claimStatus,
}: VerificationBadgeProps) {
  return (
    claimStatus === 'VALID' &&
    typeof level === 'number' &&
    Number.isInteger(level) &&
    level >= 1 &&
    level <= 4 &&
    typeof tier === 'string' &&
    tier.trim().length > 0
  );
}

export default function VerificationBadge({
  level,
  tier,
  claimStatus,
}: VerificationBadgeProps) {
  if (!hasActiveVerification({ level, tier, claimStatus })) {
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
