-- Migration: 20270102_06_notifications.sql
-- Feature: Notification extensions
--
-- Dependencies:
--   notifications
--   call_sessions
--   call_invitations
--   spaces
--   conversations
--   communities
--   scheduled_direct_messages
--
-- Existing notification types and deduplication indexes remain intact.

BEGIN;

ALTER TABLE notifications
    ADD COLUMN call_session_id BIGINT
        REFERENCES call_sessions(call_session_id) ON DELETE SET NULL,
    ADD COLUMN call_invitation_id BIGINT
        REFERENCES call_invitations(call_invitation_id) ON DELETE SET NULL,
    ADD COLUMN space_id UUID
        REFERENCES spaces(space_id) ON DELETE SET NULL,
    ADD COLUMN group_conversation_id BIGINT
        REFERENCES conversations(conversation_id) ON DELETE SET NULL,
    ADD COLUMN community_id BIGINT
        REFERENCES communities(community_id) ON DELETE SET NULL,
    ADD COLUMN scheduled_message_id BIGINT
        REFERENCES scheduled_direct_messages(scheduled_message_id) ON DELETE SET NULL,
    ADD COLUMN dedupe_key TEXT;

CREATE INDEX notifications_call_idx
    ON notifications (user_id, call_session_id, created_at DESC)
    WHERE call_session_id IS NOT NULL;

CREATE INDEX notifications_space_idx
    ON notifications (user_id, space_id, created_at DESC)
    WHERE space_id IS NOT NULL;

CREATE INDEX notifications_group_idx
    ON notifications (user_id, group_conversation_id, created_at DESC)
    WHERE group_conversation_id IS NOT NULL;

CREATE INDEX notifications_community_idx
    ON notifications (user_id, community_id, created_at DESC)
    WHERE community_id IS NOT NULL;

CREATE INDEX notifications_scheduled_message_idx
    ON notifications (user_id, scheduled_message_id, created_at DESC)
    WHERE scheduled_message_id IS NOT NULL;

CREATE UNIQUE INDEX notifications_dedupe_uidx
    ON notifications (dedupe_key)
    WHERE dedupe_key IS NOT NULL;

COMMIT;

-- Rollback guidance:
-- Export notification history before rollback. After application code no longer
-- uses feature-specific target columns, remove indexes and added columns.
