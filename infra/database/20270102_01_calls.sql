-- Migration: 20270102_01_calls.sql
-- Feature: Audio and video calls
--
-- Dependencies:
--   users
--   conversations
--   20270101_message_features.sql
--
-- This migration is additive. It introduces opaque call references and
-- preserves existing conversations and users. It does not create or connect
-- a LiveKit room and does not store LiveKit credentials.

BEGIN;

CREATE TABLE call_sessions (
    call_session_id BIGSERIAL PRIMARY KEY,
    call_reference UUID NOT NULL DEFAULT gen_random_uuid() UNIQUE,
    livekit_room_name TEXT NOT NULL UNIQUE,
    conversation_id BIGINT
        REFERENCES conversations(conversation_id) ON DELETE SET NULL,
    initiated_by BIGINT
        REFERENCES users(users_id) ON DELETE SET NULL,
    call_type VARCHAR(10) NOT NULL
        CHECK (call_type IN ('AUDIO', 'VIDEO')),
    scope VARCHAR(10) NOT NULL
        CHECK (scope IN ('DIRECT', 'GROUP')),
    status VARCHAR(20) NOT NULL DEFAULT 'RINGING'
        CHECK (
            status IN (
                'RINGING',
                'ACCEPTED',
                'ACTIVE',
                'ENDED',
                'MISSED',
                'DECLINED',
                'CANCELLED',
                'FAILED'
            )
        ),
    started_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    accepted_at TIMESTAMPTZ,
    ended_at TIMESTAMPTZ,
    cancelled_at TIMESTAMPTZ,
    duration_seconds INTEGER,
    missed_by_initiator BOOLEAN NOT NULL DEFAULT FALSE,
    failure_reason TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CHECK (ended_at IS NULL OR ended_at >= started_at),
    CHECK (accepted_at IS NULL OR accepted_at >= started_at),
    CHECK (cancelled_at IS NULL OR cancelled_at >= started_at),
    CHECK (duration_seconds IS NULL OR duration_seconds >= 0)
);

CREATE INDEX call_sessions_conversation_idx
    ON call_sessions (conversation_id, started_at DESC);

CREATE INDEX call_sessions_initiator_idx
    ON call_sessions (initiated_by, started_at DESC);

CREATE INDEX call_sessions_status_idx
    ON call_sessions (status, started_at DESC);

CREATE TABLE call_participants (
    call_session_id BIGINT NOT NULL
        REFERENCES call_sessions(call_session_id) ON DELETE CASCADE,
    user_id BIGINT NOT NULL
        REFERENCES users(users_id) ON DELETE CASCADE,
    participant_role VARCHAR(20) NOT NULL DEFAULT 'PARTICIPANT'
        CHECK (participant_role IN ('HOST', 'MODERATOR', 'PARTICIPANT')),
    participant_status VARCHAR(20) NOT NULL DEFAULT 'INVITED'
        CHECK (
            participant_status IN (
                'INVITED',
                'RINGING',
                'JOINED',
                'LEFT',
                'REMOVED',
                'DECLINED',
                'MISSED',
                'CANCELLED',
                'FAILED'
            )
        ),
    invited_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    accepted_at TIMESTAMPTZ,
    joined_at TIMESTAMPTZ,
    left_at TIMESTAMPTZ,
    removed_at TIMESTAMPTZ,
    missed_at TIMESTAMPTZ,
    PRIMARY KEY (call_session_id, user_id),
    CHECK (accepted_at IS NULL OR accepted_at >= invited_at),
    CHECK (joined_at IS NULL OR joined_at >= invited_at),
    CHECK (left_at IS NULL OR left_at >= invited_at),
    CHECK (removed_at IS NULL OR removed_at >= invited_at),
    CHECK (missed_at IS NULL OR missed_at >= invited_at)
);

CREATE INDEX call_participants_user_idx
    ON call_participants (user_id, invited_at DESC);

CREATE INDEX call_participants_status_idx
    ON call_participants (call_session_id, participant_status);

CREATE TABLE call_invitations (
    call_invitation_id BIGSERIAL PRIMARY KEY,
    call_session_id BIGINT NOT NULL
        REFERENCES call_sessions(call_session_id) ON DELETE CASCADE,
    invited_user_id BIGINT NOT NULL
        REFERENCES users(users_id) ON DELETE CASCADE,
    invited_by BIGINT
        REFERENCES users(users_id) ON DELETE SET NULL,
    invitation_status VARCHAR(20) NOT NULL DEFAULT 'PENDING'
        CHECK (
            invitation_status IN (
                'PENDING',
                'ACCEPTED',
                'DECLINED',
                'EXPIRED',
                'CANCELLED'
            )
        ),
    invited_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    responded_at TIMESTAMPTZ,
    expires_at TIMESTAMPTZ,
    UNIQUE (call_session_id, invited_user_id),
    CHECK (expires_at IS NULL OR expires_at >= invited_at),
    CHECK (responded_at IS NULL OR responded_at >= invited_at)
);

CREATE INDEX call_invitations_user_idx
    ON call_invitations (invited_user_id, invitation_status, invited_at DESC);

ALTER TABLE call_participants
    ADD COLUMN call_invitation_id BIGINT UNIQUE
        REFERENCES call_invitations(call_invitation_id) ON DELETE SET NULL;

CREATE TABLE call_lifecycle_events (
    call_event_id BIGSERIAL PRIMARY KEY,
    call_session_id BIGINT NOT NULL
        REFERENCES call_sessions(call_session_id) ON DELETE CASCADE,
    actor_user_id BIGINT
        REFERENCES users(users_id) ON DELETE SET NULL,
    event_type VARCHAR(30) NOT NULL
        CHECK (
            event_type IN (
                'CREATED',
                'RINGING',
                'INVITED',
                'ACCEPTED',
                'JOINED',
                'LEFT',
                'REMOVED',
                'DECLINED',
                'MISSED',
                'ENDED',
                'CANCELLED',
                'FAILED',
                'RECONNECTED'
            )
        ),
    details JSONB NOT NULL DEFAULT '{}'::JSONB,
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX call_lifecycle_events_call_idx
    ON call_lifecycle_events (call_session_id, created_at DESC);

CREATE OR REPLACE FUNCTION validate_call_session_scope()
RETURNS TRIGGER AS $$
BEGIN
    IF NEW.conversation_id IS NOT NULL THEN
        IF NEW.scope = 'DIRECT' AND NOT EXISTS (
            SELECT 1
            FROM conversations c
            WHERE c.conversation_id = NEW.conversation_id
              AND c.conversation_type = 'DIRECT'
        ) THEN
            RAISE EXCEPTION 'DIRECT calls must reference a DIRECT conversation';
        END IF;

        IF NEW.scope = 'GROUP' AND NOT EXISTS (
            SELECT 1
            FROM conversations c
            WHERE c.conversation_id = NEW.conversation_id
              AND c.conversation_type = 'GROUP'
        ) THEN
            RAISE EXCEPTION 'GROUP calls must reference a GROUP conversation';
        END IF;
    END IF;
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER call_sessions_validate_scope
BEFORE INSERT OR UPDATE OF conversation_id, scope ON call_sessions
FOR EACH ROW
EXECUTE FUNCTION validate_call_session_scope();

CREATE OR REPLACE FUNCTION validate_call_participant_invitation()
RETURNS TRIGGER AS $$
BEGIN
    IF NEW.call_invitation_id IS NOT NULL AND NOT EXISTS (
        SELECT 1
        FROM call_invitations i
        WHERE i.call_invitation_id = NEW.call_invitation_id
          AND i.call_session_id = NEW.call_session_id
          AND i.invited_user_id = NEW.user_id
    ) THEN
        RAISE EXCEPTION 'Call participant and invitation must refer to the same call and user';
    END IF;

    IF NEW.participant_status = 'JOINED' AND NEW.joined_at IS NULL THEN
        RAISE EXCEPTION 'JOINED call participants require joined_at';
    END IF;

    IF NEW.participant_status = 'LEFT' AND NEW.left_at IS NULL THEN
        RAISE EXCEPTION 'LEFT call participants require left_at';
    END IF;

    IF NEW.participant_status = 'REMOVED' AND NEW.removed_at IS NULL THEN
        RAISE EXCEPTION 'REMOVED call participants require removed_at';
    END IF;

    IF NEW.participant_status = 'MISSED' AND NEW.missed_at IS NULL THEN
        RAISE EXCEPTION 'MISSED call participants require missed_at';
    END IF;

    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER call_participants_validate_lifecycle
BEFORE INSERT OR UPDATE ON call_participants
FOR EACH ROW
EXECUTE FUNCTION validate_call_participant_invitation();

CREATE OR REPLACE FUNCTION synchronize_call_invitation_participant()
RETURNS TRIGGER AS $$
BEGIN
    UPDATE call_participants cp
    SET participant_status = CASE NEW.invitation_status
            WHEN 'ACCEPTED' THEN 'RINGING'
            WHEN 'DECLINED' THEN 'DECLINED'
            WHEN 'EXPIRED' THEN 'MISSED'
            WHEN 'CANCELLED' THEN 'CANCELLED'
            ELSE cp.participant_status
        END,
        accepted_at = CASE
            WHEN NEW.invitation_status = 'ACCEPTED'
                THEN COALESCE(NEW.responded_at, CURRENT_TIMESTAMP)
            ELSE cp.accepted_at
        END,
        missed_at = CASE
            WHEN NEW.invitation_status = 'EXPIRED'
                THEN COALESCE(NEW.responded_at, CURRENT_TIMESTAMP)
            ELSE cp.missed_at
        END
    WHERE cp.call_invitation_id = NEW.call_invitation_id
      AND cp.call_session_id = NEW.call_session_id
      AND cp.user_id = NEW.invited_user_id;

    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER call_invitations_synchronize_participant
AFTER INSERT OR UPDATE OF invitation_status, responded_at ON call_invitations
FOR EACH ROW
EXECUTE FUNCTION synchronize_call_invitation_participant();

COMMIT;

-- Rollback guidance:
-- Export call records before rollback. After application code no longer writes
-- these tables, run this in one transaction:
-- BEGIN;
-- DROP TABLE call_lifecycle_events;
-- DROP TABLE call_invitations;
-- DROP TABLE call_participants;
-- DROP TABLE call_sessions;
-- COMMIT;
