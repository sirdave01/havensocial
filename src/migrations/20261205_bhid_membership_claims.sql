-- Extend the existing production BHID profile cache in place.
-- Do not create or replace bhid_profile_cache: its complete live schema is
-- managed separately from the fresh-database bootstrap in setup.sql.
BEGIN;

ALTER TABLE bhid_profile_cache
    ADD COLUMN IF NOT EXISTS membership_tier VARCHAR(20),
    ADD COLUMN IF NOT EXISTS membership_expires_at TIMESTAMPTZ,
    ADD COLUMN IF NOT EXISTS membership_claim_status VARCHAR(20) NOT NULL DEFAULT 'UNKNOWN',
    ADD COLUMN IF NOT EXISTS membership_synced_at TIMESTAMPTZ;

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1
        FROM pg_constraint
        WHERE conrelid = 'bhid_profile_cache'::regclass
          AND conname = 'bhid_profile_cache_membership_tier_check'
    ) THEN
        ALTER TABLE bhid_profile_cache
            ADD CONSTRAINT bhid_profile_cache_membership_tier_check
            CHECK (
                membership_tier IS NULL
                OR membership_tier IN (
                    'BASIC',
                    'PREMIUM',
                    'GOLD',
                    'PLATINUM',
                    'DIAMOND'
                )
            );
    END IF;

    IF NOT EXISTS (
        SELECT 1
        FROM pg_constraint
        WHERE conrelid = 'bhid_profile_cache'::regclass
          AND conname = 'bhid_profile_cache_membership_status_check'
    ) THEN
        ALTER TABLE bhid_profile_cache
            ADD CONSTRAINT bhid_profile_cache_membership_status_check
            CHECK (
                membership_claim_status IN (
                    'VALID',
                    'EXPIRED',
                    'MISSING',
                    'INVALID',
                    'UNKNOWN'
                )
            );
    END IF;
END
$$;

COMMIT;
