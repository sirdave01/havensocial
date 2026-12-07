export const BHID_OAUTH_SCOPES = [
  'openid',
  'profile',
  'membership',
  'verification',
  'solana_wallet',
] as const;

export function parseBhidGrantedScopes(value: unknown): string[] {
  return typeof value === 'string'
    ? value.split(/\s+/).filter(Boolean)
    : [...BHID_OAUTH_SCOPES];
}
