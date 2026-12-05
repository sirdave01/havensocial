-- Add public BHID verification claims without changing the existing profile
-- cache or membership columns. Review and execute separately on Neon.
BEGIN;

ALTER TABLE bhid_profile_cache
    ADD COLUMN IF NOT EXISTS verification_level SMALLINT,
    ADD COLUMN IF NOT EXISTS verification_tier TEXT,
    ADD COLUMN IF NOT EXISTS verification_claim_status VARCHAR(20) NOT NULL DEFAULT 'UNKNOWN',
    ADD COLUMN IF NOT EXISTS verification_synced_at TIMESTAMPTZ;

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1
        FROM pg_constraint
        WHERE conrelid = 'bhid_profile_cache'::regclass
          AND conname = 'bhid_profile_cache_verification_level_check'
    ) THEN
        ALTER TABLE bhid_profile_cache
            ADD CONSTRAINT bhid_profile_cache_verification_level_check
            CHECK (
                verification_level IS NULL
                OR verification_level BETWEEN 0 AND 4
            );
    END IF;

    IF NOT EXISTS (
        SELECT 1
        FROM pg_constraint
        WHERE conrelid = 'bhid_profile_cache'::regclass
          AND conname = 'bhid_profile_cache_verification_status_check'
    ) THEN
        ALTER TABLE bhid_profile_cache
            ADD CONSTRAINT bhid_profile_cache_verification_status_check
            CHECK (
                verification_claim_status IN (
                    'VALID',
                    'MISSING',
                    'INVALID',
                    'UNKNOWN'
                )
            );
    END IF;
END
$$;

COMMIT;
