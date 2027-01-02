-- Migration: 20270102_03_groups.sql
-- Feature: Groups and group management
--
-- Dependencies:
--   conversations
--   conversation_participants
--   tweets
--
-- Direct conversations remain unchanged. Existing GROUP conversations receive
-- an empty-safe profile backfill; no member or message data is deleted.

BEGIN;

ALTER TABLE conversation_participants
    ADD COLUMN participant_role VARCHAR(20) NOT NULL DEFAULT 'MEMBER',
    ADD COLUMN membership_status VARCHAR(20) NOT NULL DEFAULT 'ACTIVE',
    ADD COLUMN invited_by BIGINT
        REFERENCES users(users_id) ON DELETE SET NULL,
    ADD COLUMN requested_at TIMESTAMPTZ,
    ADD COLUMN left_at TIMESTAMPTZ,
    ADD COLUMN removed_at TIMESTAMPTZ,
    ADD COLUMN removed_by BIGINT
        REFERENCES users(users_id) ON DELETE SET NULL,
    ADD COLUMN ban_reason TEXT;

ALTER TABLE conversation_participants
    ADD CONSTRAINT conversation_participants_role_check
    CHECK (
        participant_role IN ('OWNER', 'ADMIN', 'MODERATOR', 'MEMBER')
    );

ALTER TABLE conversation_participants
    ADD CONSTRAINT conversation_participants_membership_status_check
    CHECK (
        membership_status IN (
            'ACTIVE',
            'PENDING',
            'BANNED',
            'REMOVED',
            'LEFT'
        )
    );

CREATE TABLE group_profiles (
    conversation_id BIGINT PRIMARY KEY
        REFERENCES conversations(conversation_id) ON DELETE CASCADE,
    name VARCHAR(100) NOT NULL,
    description TEXT,
    profile_image_url TEXT,
    cover_image_url TEXT,
    visibility VARCHAR(20) NOT NULL DEFAULT 'PRIVATE'
        CHECK (visibility IN ('PUBLIC', 'PRIVATE')),
    join_approval_required BOOLEAN NOT NULL DEFAULT TRUE,
    is_discoverable BOOLEAN NOT NULL DEFAULT TRUE,
    settings JSONB NOT NULL DEFAULT '{}'::JSONB,
    created_by BIGINT
        REFERENCES users(users_id) ON DELETE SET NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CHECK (visibility = 'PRIVATE' OR is_discoverable = TRUE)
);

INSERT INTO group_profiles (
    conversation_id,
    name,
    created_by,
    created_at,
    updated_at
)
SELECT
    c.conversation_id,
    'Group ' || c.conversation_id::text,
    c.created_by,
    c.created_at,
    c.updated_at
FROM conversations c
WHERE c.conversation_type = 'GROUP'
ON CONFLICT (conversation_id) DO NOTHING;

UPDATE conversation_participants cp
SET participant_role = 'OWNER'
FROM conversations c
WHERE c.conversation_id = cp.conversation_id
  AND c.conversation_type = 'GROUP'
  AND c.created_by = cp.user_id
  AND cp.participant_role = 'MEMBER';

CREATE TABLE group_join_requests (
    group_join_request_id BIGSERIAL PRIMARY KEY,
    conversation_id BIGINT NOT NULL
        REFERENCES conversations(conversation_id) ON DELETE CASCADE,
    user_id BIGINT NOT NULL
        REFERENCES users(users_id) ON DELETE CASCADE,
    status VARCHAR(20) NOT NULL DEFAULT 'PENDING'
        CHECK (status IN ('PENDING', 'APPROVED', 'REJECTED', 'CANCELLED')),
    requested_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    reviewed_by BIGINT
        REFERENCES users(users_id) ON DELETE SET NULL,
    reviewed_at TIMESTAMPTZ,
    UNIQUE (conversation_id, user_id)
);

CREATE TABLE group_invitations (
    group_invitation_id BIGSERIAL PRIMARY KEY,
    conversation_id BIGINT NOT NULL
        REFERENCES conversations(conversation_id) ON DELETE CASCADE,
    invited_user_id BIGINT NOT NULL
        REFERENCES users(users_id) ON DELETE CASCADE,
    invited_by BIGINT
        REFERENCES users(users_id) ON DELETE SET NULL,
    status VARCHAR(20) NOT NULL DEFAULT 'PENDING'
        CHECK (status IN ('PENDING', 'ACCEPTED', 'DECLINED', 'EXPIRED', 'CANCELLED')),
    invited_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    responded_at TIMESTAMPTZ,
    expires_at TIMESTAMPTZ,
    UNIQUE (conversation_id, invited_user_id),
    CHECK (expires_at IS NULL OR expires_at >= invited_at),
    CHECK (responded_at IS NULL OR responded_at >= invited_at)
);

CREATE TABLE group_bans (
    conversation_id BIGINT NOT NULL
        REFERENCES conversations(conversation_id) ON DELETE CASCADE,
    user_id BIGINT NOT NULL
        REFERENCES users(users_id) ON DELETE CASCADE,
    banned_by BIGINT
        REFERENCES users(users_id) ON DELETE SET NULL,
    reason TEXT,
    banned_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    lifted_at TIMESTAMPTZ,
    lifted_by BIGINT
        REFERENCES users(users_id) ON DELETE SET NULL,
    PRIMARY KEY (conversation_id, user_id),
    CHECK (lifted_at IS NULL OR lifted_at >= banned_at)
);

CREATE INDEX conversation_participants_group_members_idx
    ON conversation_participants (
        conversation_id,
        membership_status,
        participant_role
    );

CREATE INDEX group_join_requests_status_idx
    ON group_join_requests (conversation_id, status, requested_at DESC);

CREATE INDEX group_invitations_user_idx
    ON group_invitations (invited_user_id, status, invited_at DESC);

ALTER TABLE tweets
    ADD COLUMN group_conversation_id BIGINT;

ALTER TABLE tweets
    ADD CONSTRAINT tweets_group_conversation_fk
    FOREIGN KEY (group_conversation_id)
    REFERENCES conversations(conversation_id)
    ON DELETE SET NULL;

CREATE OR REPLACE FUNCTION validate_tweet_group_conversation()
RETURNS TRIGGER AS $$
BEGIN
    IF NEW.group_conversation_id IS NOT NULL AND NOT EXISTS (
        SELECT 1
        FROM conversations c
        WHERE c.conversation_id = NEW.group_conversation_id
          AND c.conversation_type = 'GROUP'
    ) THEN
        RAISE EXCEPTION 'Group posts must reference a GROUP conversation';
    END IF;
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER tweets_validate_group_conversation
BEFORE INSERT OR UPDATE OF group_conversation_id ON tweets
FOR EACH ROW
EXECUTE FUNCTION validate_tweet_group_conversation();

COMMIT;

-- Rollback guidance:
-- Export group profiles, requests, invitations and bans before rollback.
-- After application code no longer uses group data, remove group tables,
-- group post columns/constraints, and participant extension columns.
