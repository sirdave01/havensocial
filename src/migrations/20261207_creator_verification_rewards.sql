BEGIN;

ALTER TABLE creator_reward_ledger
    ALTER COLUMN creator_membership_tier DROP NOT NULL,
    ADD COLUMN IF NOT EXISTS creator_verification_tier VARCHAR(20),
    ADD COLUMN IF NOT EXISTS creator_verification_level SMALLINT;

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1
        FROM pg_constraint
        WHERE conrelid = 'creator_reward_ledger'::regclass
          AND conname = 'creator_reward_ledger_verification_tier_check'
    ) THEN
        ALTER TABLE creator_reward_ledger
            ADD CONSTRAINT creator_reward_ledger_verification_tier_check
            CHECK (
                creator_verification_tier IS NULL
                OR creator_verification_tier IN (
                    'BASIC', 'PREMIUM', 'GOLD', 'PLATINUM', 'DIAMOND'
                )
            );
    END IF;

    IF NOT EXISTS (
        SELECT 1
        FROM pg_constraint
        WHERE conrelid = 'creator_reward_ledger'::regclass
          AND conname = 'creator_reward_ledger_verification_level_check'
    ) THEN
        ALTER TABLE creator_reward_ledger
            ADD CONSTRAINT creator_reward_ledger_verification_level_check
            CHECK (
                creator_verification_level IS NULL
                OR creator_verification_level BETWEEN 0 AND 4
            );
    END IF;
END
$$;

ALTER TABLE tweet_views
    ADD COLUMN IF NOT EXISTS creator_verification_tier_snapshot VARCHAR(20),
    ADD COLUMN IF NOT EXISTS creator_verification_level_snapshot SMALLINT;

COMMIT;
