import { Badge } from 'lucide-react';

export default function MembershipBadge({
  tier,
  claimStatus,
}: {
  tier: string | null | undefined;
  claimStatus: string | null | undefined;
  expiresAt: string | null | undefined;
  verificationLevel: number | null | undefined;
  verificationTier: string | null | undefined;
  verificationClaimStatus: string | null | undefined;
}) {
  if (claimStatus !== 'VALID' || tier !== 'BASIC') {
    return null;
  }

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
