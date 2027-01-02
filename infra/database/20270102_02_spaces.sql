-- Migration: 20270102_02_spaces.sql
-- Feature: Live Audio Spaces enhancements
--
-- Dependencies:
--   users
--   spaces
--   space_participants
--
-- Existing spaces and participant records are preserved. New fields receive
-- safe defaults. The existing participant role constraint is recreated to
-- add MODERATOR without weakening existing role values.

BEGIN;

ALTER TABLE spaces
    ADD COLUMN cover_image_url TEXT,
    ADD COLUMN privacy VARCHAR(20) NOT NULL DEFAULT 'PUBLIC'
        CHECK (privacy IN ('PUBLIC', 'PRIVATE', 'COMMUNITY')),
    ADD COLUMN is_discoverable BOOLEAN NOT NULL DEFAULT TRUE,
    ADD COLUMN livekit_room_name TEXT,
    ADD COLUMN capacity INTEGER,
    ADD COLUMN updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP;

ALTER TABLE spaces
    ADD CONSTRAINT spaces_capacity_check
    CHECK (capacity IS NULL OR (capacity BETWEEN 2 AND 5000));

CREATE UNIQUE INDEX spaces_livekit_room_name_idx
    ON spaces (livekit_room_name)
    WHERE livekit_room_name IS NOT NULL;

ALTER TABLE space_participants
    ADD COLUMN speaking_requested_at TIMESTAMPTZ,
    ADD COLUMN raised_hand_at TIMESTAMPTZ,
    ADD COLUMN is_muted BOOLEAN NOT NULL DEFAULT FALSE,
    ADD COLUMN is_removed BOOLEAN NOT NULL DEFAULT FALSE,
    ADD COLUMN removed_at TIMESTAMPTZ,
    ADD COLUMN removed_by BIGINT
        REFERENCES users(users_id) ON DELETE SET NULL,
    ADD COLUMN moderation_reason TEXT,
    ADD COLUMN updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP;

ALTER TABLE space_participants
    ADD CONSTRAINT space_participants_removed_fields_check
    CHECK (
        (is_removed = TRUE AND removed_at IS NOT NULL)
        OR
        (is_removed = FALSE AND removed_at IS NULL)
    );

ALTER TABLE space_participants
    DROP CONSTRAINT IF EXISTS space_participants_participant_role_check;

ALTER TABLE space_participants
    ADD CONSTRAINT space_participants_participant_role_check
    CHECK (
        participant_role IN (
            'HOST',
            'CO_HOST',
            'MODERATOR',
            'SPEAKER',
            'LISTENER'
        )
    );

CREATE TABLE space_moderation_actions (
    space_moderation_id BIGSERIAL PRIMARY KEY,
    space_id UUID NOT NULL
        REFERENCES spaces(space_id) ON DELETE CASCADE,
    moderator_id BIGINT
        REFERENCES users(users_id) ON DELETE SET NULL,
    target_user_id BIGINT
        REFERENCES users(users_id) ON DELETE CASCADE,
    action_type VARCHAR(30) NOT NULL
        CHECK (
            action_type IN (
                'MUTE',
                'UNMUTE',
                'INVITE_SPEAKER',
                'REMOVE_SPEAKER',
                'REMOVE_PARTICIPANT',
                'BAN',
                'UNBAN'
            )
        ),
    reason TEXT,
    expires_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX space_moderation_actions_space_idx
    ON space_moderation_actions (space_id, created_at DESC);

CREATE INDEX space_moderation_actions_target_idx
    ON space_moderation_actions (target_user_id, created_at DESC);

CREATE INDEX spaces_status_scheduled_idx
    ON spaces (status, scheduled_at);

CREATE INDEX spaces_discovery_idx
    ON spaces (status, is_discoverable, started_at DESC);

COMMIT;

-- Rollback guidance:
-- Export any live Space moderation records before rollback. After application
-- code no longer requires these fields, remove the moderation table and added
-- columns. Do not remove existing space, description or participant records.
