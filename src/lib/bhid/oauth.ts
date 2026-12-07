export const BHID_OAUTH_SCOPES = [
  'openid',
  'profile',
  'membership',
  'verification',
] as const;

export const BHID_WALLET_SCOPE = 'solana_wallet';

export function parseBhidGrantedScopes(value: unknown): string[] {
  return typeof value === 'string'
    ? value.split(/\s+/).filter(Boolean)
    : [...BHID_OAUTH_SCOPES];
}
