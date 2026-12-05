BEGIN;

CREATE TABLE IF NOT EXISTS creator_reward_budget (
    budget_id SMALLINT PRIMARY KEY DEFAULT 1 CHECK (budget_id = 1),
    allocated_hbt NUMERIC(38, 9) NOT NULL DEFAULT 0 CHECK (allocated_hbt >= 0),
    earned_hbt NUMERIC(38, 9) NOT NULL DEFAULT 0 CHECK (earned_hbt >= 0),
    rewards_enabled_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CHECK (earned_hbt <= allocated_hbt)
);

INSERT INTO creator_reward_budget (budget_id)
VALUES (1)
ON CONFLICT (budget_id) DO NOTHING;

CREATE TABLE IF NOT EXISTS creator_reward_accounts (
    creator_id BIGINT PRIMARY KEY REFERENCES users(users_id) ON DELETE CASCADE,
    earned_hbt NUMERIC(38, 9) NOT NULL DEFAULT 0 CHECK (earned_hbt >= 0),
    available_hbt NUMERIC(38, 9) NOT NULL DEFAULT 0 CHECK (available_hbt >= 0),
    pending_hbt NUMERIC(38, 9) NOT NULL DEFAULT 0 CHECK (pending_hbt >= 0),
    paid_hbt NUMERIC(38, 9) NOT NULL DEFAULT 0 CHECK (paid_hbt >= 0),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CHECK (earned_hbt = available_hbt + pending_hbt + paid_hbt)
);

CREATE TABLE IF NOT EXISTS creator_reward_ledger (
    reward_id BIGSERIAL PRIMARY KEY,
    creator_id BIGINT NOT NULL REFERENCES users(users_id) ON DELETE CASCADE,
    tweet_id BIGINT NOT NULL REFERENCES tweets(tweet_id) ON DELETE CASCADE,
    viewer_id BIGINT NOT NULL REFERENCES users(users_id) ON DELETE CASCADE,
    view_id BIGINT NOT NULL UNIQUE REFERENCES tweet_views(view_id) ON DELETE CASCADE,
    creator_membership_tier VARCHAR(20) NOT NULL
        CHECK (creator_membership_tier IN ('BASIC', 'PREMIUM', 'GOLD', 'PLATINUM', 'DIAMOND')),
    reward_rate_hbt NUMERIC(38, 9) NOT NULL CHECK (reward_rate_hbt > 0),
    reward_amount_hbt NUMERIC(38, 9) NOT NULL CHECK (reward_amount_hbt > 0),
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    UNIQUE (tweet_id, viewer_id),
    CHECK (creator_id <> viewer_id)
);

CREATE INDEX IF NOT EXISTS idx_creator_reward_ledger_creator_time
    ON creator_reward_ledger (creator_id, created_at DESC);

CREATE TABLE IF NOT EXISTS creator_reward_withdrawals (
    withdrawal_id BIGSERIAL PRIMARY KEY,
    creator_id BIGINT NOT NULL REFERENCES users(users_id) ON DELETE CASCADE,
    amount_hbt NUMERIC(38, 9) NOT NULL CHECK (amount_hbt >= 10),
    status VARCHAR(20) NOT NULL DEFAULT 'PENDING'
        CHECK (status IN ('PENDING', 'PROCESSING', 'FAILED', 'PAID')),
    destination_wallet TEXT,
    transaction_signature TEXT UNIQUE,
    idempotency_key UUID NOT NULL,
    failure_reason TEXT,
    requested_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    submitted_at TIMESTAMPTZ,
    confirmed_at TIMESTAMPTZ,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    UNIQUE (creator_id, idempotency_key)
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_creator_reward_active_withdrawal
    ON creator_reward_withdrawals (creator_id)
    WHERE status IN ('PENDING', 'PROCESSING');

CREATE INDEX IF NOT EXISTS idx_creator_reward_withdrawals_history
    ON creator_reward_withdrawals (creator_id, requested_at DESC);

CREATE TABLE IF NOT EXISTS creator_reward_transactions (
    transaction_id BIGSERIAL PRIMARY KEY,
    creator_id BIGINT NOT NULL REFERENCES users(users_id) ON DELETE CASCADE,
    transaction_type VARCHAR(24) NOT NULL
        CHECK (transaction_type IN ('EARNED', 'WITHDRAWAL_RESERVED', 'WITHDRAWAL_FAILED', 'WITHDRAWAL_PAID')),
    amount_hbt NUMERIC(38, 9) NOT NULL CHECK (amount_hbt > 0),
    reward_id BIGINT REFERENCES creator_reward_ledger(reward_id) ON DELETE RESTRICT,
    withdrawal_id BIGINT REFERENCES creator_reward_withdrawals(withdrawal_id) ON DELETE RESTRICT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CHECK (
        (transaction_type = 'EARNED' AND reward_id IS NOT NULL AND withdrawal_id IS NULL)
        OR
        (transaction_type <> 'EARNED' AND reward_id IS NULL AND withdrawal_id IS NOT NULL)
    )
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_creator_reward_transaction_reward
    ON creator_reward_transactions (reward_id)
    WHERE reward_id IS NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS idx_creator_reward_transaction_withdrawal_type
    ON creator_reward_transactions (withdrawal_id, transaction_type)
    WHERE withdrawal_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_creator_reward_transactions_history
    ON creator_reward_transactions (creator_id, created_at DESC);

CREATE TABLE IF NOT EXISTS tweet_view_challenges (
    challenge_id BIGSERIAL PRIMARY KEY,
    tweet_id BIGINT NOT NULL REFERENCES tweets(tweet_id) ON DELETE CASCADE,
    viewer_id BIGINT NOT NULL REFERENCES users(users_id) ON DELETE CASCADE,
    challenge_token_hash TEXT NOT NULL UNIQUE,
    started_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    expires_at TIMESTAMPTZ NOT NULL,
    consumed_at TIMESTAMPTZ,
    CHECK (expires_at > started_at)
);

CREATE INDEX IF NOT EXISTS idx_tweet_view_challenges_viewer_expiry
    ON tweet_view_challenges (viewer_id, expires_at);

CREATE TABLE IF NOT EXISTS creator_reward_view_rate_limits (
    viewer_id BIGINT NOT NULL REFERENCES users(users_id) ON DELETE CASCADE,
    window_start TIMESTAMPTZ NOT NULL,
    request_count INTEGER NOT NULL CHECK (request_count > 0),
    PRIMARY KEY (viewer_id, window_start)
);

COMMIT;
