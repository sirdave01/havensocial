-- Migration: 20270102_04_communities.sql
-- Feature: Communities and moderation
--
-- Dependencies:
--   communities
--   community_members
--   tweets
--   tweet_reports
--   users
--
-- Existing community records receive a non-PII generated handle. Existing
-- tweets continue to use the existing tweet table; group/community post
-- systems are not duplicated.

BEGIN;

ALTER TABLE communities
    ADD COLUMN handle VARCHAR(50),
    ADD COLUMN category VARCHAR(100),
    ADD COLUMN profile_image_url TEXT,
    ADD COLUMN cover_image_url TEXT,
    ADD COLUMN rules TEXT,
    ADD COLUMN join_approval_required BOOLEAN NOT NULL DEFAULT FALSE,
    ADD COLUMN allow_member_posts BOOLEAN NOT NULL DEFAULT TRUE,
    ADD COLUMN is_discoverable BOOLEAN NOT NULL DEFAULT TRUE;

ALTER TABLE communities
    ADD CONSTRAINT communities_handle_format_check
    CHECK (
        handle IS NULL
        OR handle ~ '^[a-z0-9][a-z0-9_]{2,49}$'
    );

UPDATE communities
SET handle = 'community_' || community_id::text
WHERE handle IS NULL;

CREATE UNIQUE INDEX communities_handle_uidx
    ON communities (handle);

ALTER TABLE communities
    ALTER COLUMN handle SET NOT NULL;

ALTER TABLE community_members
    ADD COLUMN requested_at TIMESTAMPTZ,
    ADD COLUMN responded_at TIMESTAMPTZ,
    ADD COLUMN responded_by BIGINT
        REFERENCES users(users_id) ON DELETE SET NULL,
    ADD COLUMN banned_at TIMESTAMPTZ,
    ADD COLUMN banned_by BIGINT
        REFERENCES users(users_id) ON DELETE SET NULL,
    ADD COLUMN ban_reason TEXT;

UPDATE community_members
SET banned_at = COALESCE(banned_at, CURRENT_TIMESTAMP)
WHERE membership_status = 'BANNED'
  AND banned_at IS NULL;

ALTER TABLE community_members
    ADD CONSTRAINT community_members_ban_fields_check
    CHECK (
        (
            membership_status = 'BANNED'
            AND banned_at IS NOT NULL
        )
        OR
        (
            membership_status <> 'BANNED'
            AND banned_at IS NULL
        )
    );

CREATE TABLE community_join_requests (
    community_join_request_id BIGSERIAL PRIMARY KEY,
    community_id BIGINT NOT NULL
        REFERENCES communities(community_id) ON DELETE CASCADE,
    user_id BIGINT NOT NULL
        REFERENCES users(users_id) ON DELETE CASCADE,
    status VARCHAR(20) NOT NULL DEFAULT 'PENDING'
        CHECK (status IN ('PENDING', 'APPROVED', 'REJECTED', 'CANCELLED')),
    requested_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    reviewed_by BIGINT
        REFERENCES users(users_id) ON DELETE SET NULL,
    reviewed_at TIMESTAMPTZ,
    UNIQUE (community_id, user_id)
);

CREATE TABLE community_invitations (
    community_invitation_id BIGSERIAL PRIMARY KEY,
    community_id BIGINT NOT NULL
        REFERENCES communities(community_id) ON DELETE CASCADE,
    invited_user_id BIGINT NOT NULL
        REFERENCES users(users_id) ON DELETE CASCADE,
    invited_by BIGINT
        REFERENCES users(users_id) ON DELETE SET NULL,
    status VARCHAR(20) NOT NULL DEFAULT 'PENDING'
        CHECK (status IN ('PENDING', 'ACCEPTED', 'DECLINED', 'EXPIRED', 'CANCELLED')),
    invited_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    responded_at TIMESTAMPTZ,
    expires_at TIMESTAMPTZ,
    UNIQUE (community_id, invited_user_id),
    CHECK (expires_at IS NULL OR expires_at >= invited_at),
    CHECK (responded_at IS NULL OR responded_at >= invited_at)
);

CREATE TABLE community_pinned_posts (
    community_id BIGINT NOT NULL
        REFERENCES communities(community_id) ON DELETE CASCADE,
    tweet_id BIGINT NOT NULL
        REFERENCES tweets(tweet_id) ON DELETE CASCADE,
    pinned_by BIGINT
        REFERENCES users(users_id) ON DELETE SET NULL,
    position INTEGER NOT NULL DEFAULT 0,
    pinned_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (community_id, tweet_id),
    UNIQUE (community_id, position),
    CHECK (position >= 0)
);

CREATE INDEX community_join_requests_status_idx
    ON community_join_requests (community_id, status, requested_at DESC);

CREATE INDEX community_invitations_user_idx
    ON community_invitations (invited_user_id, status, invited_at DESC);

CREATE INDEX community_members_status_idx
    ON community_members (community_id, membership_status, membership_role);

ALTER TABLE tweet_reports
    ADD COLUMN community_id BIGINT
        REFERENCES communities(community_id) ON DELETE SET NULL;

CREATE INDEX tweet_reports_community_status_idx
    ON tweet_reports (community_id, status, created_at DESC)
    WHERE community_id IS NOT NULL;

ALTER TABLE moderation_actions
    ADD COLUMN community_id BIGINT
        REFERENCES communities(community_id) ON DELETE SET NULL;

CREATE INDEX moderation_actions_community_idx
    ON moderation_actions (community_id, created_at DESC)
    WHERE community_id IS NOT NULL;

-- Reuse the existing fk_tweets_community foreign key. It is not recreated.

COMMIT;

-- Rollback guidance:
-- Export community moderation, reports, bans and pinned-post records before
-- rollback. After application code no longer requires them, remove the new
-- tables and columns and the tweets_community_fk constraint.
