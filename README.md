# HavenSocial

HavenSocial is a social application for sharing posts and connecting with a community.

## Development

Use Node.js 20.9 or newer. Install dependencies with `npm ci`, configure the local environment
using `.env.example`, then start the development server with `npm run dev`.

## Project checks

- `npm run typecheck`
- `npm run build`

## Creator rewards

Apply `src/migrations/20261205_creator_rewards.sql` to the HavenSocial Neon
database before deploying the rewards feature. Set `CREATOR_REWARDS_ALLOCATION_HBT`
to the maximum HBT allocation funded for creator rewards; reward accrual stays
disabled when the variable is unset.

Apply `src/migrations/20261207_bhid_solana_wallet.sql`,
`src/migrations/20261207_creator_reward_withdrawals.sql`, and
`src/migrations/20261208_bhid_profile_cache.sql` to Neon before deploying the
BHID verified-wallet and withdrawal integration. The profile-cache migration
is a follow-up for databases where the earlier wallet migration could not find
`bhid_profile_cache`; it creates the table if absent, then adds its membership,
verification, and private Solana-wallet columns. It is safe to apply after the
other two migrations.

Apply `src/migrations/20261207_creator_verification_rewards.sql` after
`20261205_creator_rewards.sql` to store the creator's verification tier and
level with each content reward. Qualified views of PUBLIC posts and replies
are rewarded at the author's verification-tier rate; community-only and other
non-public posts are not eligible.

BHID OAuth requires the HavenSocial OAuth application to be authorized for the
`openid`, `profile`, `membership`, `verification`, and `wallet` scopes.
HavenSocial uses the verified primary Solana wallet already on the user's BHID
profile; it does not ask users to connect a wallet in HavenSocial. BHID manages
authorization and remembers the user's granted access. If BHID rejects a
requested scope, update the application permissions in BHID; HavenSocial does
not bypass BHID consent or scope checks.

Configure these server-only payout variables using `.env.example`:

- `SOLANA_RPC_URL`: a production HTTPS Solana RPC endpoint.
- `HBT_REWARDS_WALLET_ADDRESS`: must be the designated rewards wallet
  `FwrJ8AN3Qx8Fe1xXFkJTbhd2iBdZXCFk7mP5PaXUNLW9`.
- `HBT_TOKEN_MINT`: must be the designated HBT mint
  `EEHZAd6vwJ7nTe5RU4LhudaoXdw4SBYT1Cdx8cnEDuPQ`.
- `HBT_REWARDS_WALLET_PRIVATE_KEY`: server-only base58 secret key or JSON
  byte array. Its derived address must exactly match the rewards wallet.

Payout processing stays disabled unless the RPC, mint, designated wallet, and
matching signing key validate. Never use a `NEXT_PUBLIC_` prefix for these
variables or commit the private key. Transfers use the mint's on-chain token
program and decimals. A withdrawal remains reserved while its submitted
transaction is unconfirmed; only confirmed success or a definitive failure
updates the balance.

$bytes = New-Object byte[] 32
$rng = [System.Security.Cryptography.RandomNumberGenerator]::Create()

try {
$rng.GetBytes($bytes)
$passphrase = ([BitConverter]::ToString($bytes) -replace '-', '').ToLowerInvariant()
Write-Host "Your local crypto-storage passphrase:"
Write-Host $passphrase
}
finally {
    $rng.Dispose()
$bytes = $null
}


Bob device:
Your local crypto-storage passphrase:
026a901b2fdf17113c8cf5d7fa736d9be627604d1ad4276b0067a98ea236b6d8

Alice device:
Your local crypto-storage passphrase:
2e40cae17dc6d85f1227bdce759265a6300c04f55d657be34be6707e4d4219f0
