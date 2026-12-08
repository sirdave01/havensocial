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

  const normalizedTier = tier?.trim().toUpperCase() ?? '';
  const tierClass = {
    BASIC: 'verification-badge-basic',
    PREMIUM: 'verification-badge-premium',
    GOLD: 'verification-badge-gold',
    PLATINUM: 'verification-badge-platinum',
    DIAMOND: 'verification-badge-diamond',
  }[normalizedTier] ?? 'verification-badge-default';
  const label = `BHID verified, ${tier?.trim()}`;

  return (
    <span
      className={`verification-badge ${tierClass}`}
      role="img"
      aria-label={label}
    >
      <BadgeCheck aria-hidden="true" size={16} />
    </span>
  );
}
