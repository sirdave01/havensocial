export const BHID_WALLET_SCOPE = 'wallet' as const;

export const BHID_OAUTH_SCOPES = [
  'openid',
  'profile',
  'membership',
  'verification',
  BHID_WALLET_SCOPE,
] as const;

export function parseBhidGrantedScopes(value: unknown): string[] {
  return typeof value === 'string'
    ? value.split(/\s+/).filter(Boolean)
    : [...BHID_OAUTH_SCOPES];
}
