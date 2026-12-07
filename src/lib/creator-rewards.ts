export const CREATOR_REWARD_RATES = {
  BASIC: '0.00001',
  PREMIUM: '0.0001',
  GOLD: '0.001',
  PLATINUM: '0.01',
  DIAMOND: '0.1',
} as const;

export type CreatorVerificationTier = keyof typeof CREATOR_REWARD_RATES;

export function getCreatorRewardRate(
  verificationTier: string | null,
  verificationLevel: number | null,
): string | null {
  if (
    !verificationTier ||
    !Number.isInteger(verificationLevel) ||
    verificationLevel === null ||
    verificationLevel < 0 ||
    verificationLevel > 4
  ) {
    return null;
  }

  const tier = verificationTier.trim().toUpperCase();
  return Object.hasOwn(CREATOR_REWARD_RATES, tier)
    ? CREATOR_REWARD_RATES[tier as CreatorVerificationTier]
    : null;
}

export const MINIMUM_WITHDRAWAL_HBT = '10';

const HBT_AMOUNT_PATTERN = /^(?:0|[1-9]\d{0,28})(?:\.\d{1,9})?$/;

export function normalizeHbtAmount(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const amount = value.trim();
  if (!HBT_AMOUNT_PATTERN.test(amount)) return null;

  const [whole, fraction = ''] = amount.split('.');
  const normalizedFraction = fraction.replace(/0+$/, '');
  return normalizedFraction ? `${whole}.${normalizedFraction}` : whole;
}

export function compareHbtAmounts(left: string, right: string): number {
  const normalizedLeft = normalizeHbtAmount(left);
  const normalizedRight = normalizeHbtAmount(right);
  if (normalizedLeft === null || normalizedRight === null) {
    throw new Error('Cannot compare an invalid HBT amount');
  }

  const [leftWhole, leftFraction = ''] = normalizedLeft.split('.');
  const [rightWhole, rightFraction = ''] = normalizedRight.split('.');
  const cleanLeftWhole = leftWhole.replace(/^0+(?=\d)/, '');
  const cleanRightWhole = rightWhole.replace(/^0+(?=\d)/, '');

  if (cleanLeftWhole.length !== cleanRightWhole.length) {
    return cleanLeftWhole.length < cleanRightWhole.length ? -1 : 1;
  }
  if (cleanLeftWhole !== cleanRightWhole) {
    return cleanLeftWhole < cleanRightWhole ? -1 : 1;
  }

  const paddedLeft = leftFraction.padEnd(9, '0');
  const paddedRight = rightFraction.padEnd(9, '0');
  if (paddedLeft === paddedRight) return 0;
  return paddedLeft < paddedRight ? -1 : 1;
}

export function formatHbtAmount(value: string | null | undefined): string {
  const normalized = normalizeHbtAmount(value ?? '');
  return normalized ?? '0';
}
