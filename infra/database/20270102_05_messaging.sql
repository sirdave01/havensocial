-- Migration: 20270102_05_messaging.sql
-- Feature: Conversation-wide pins and scheduled-message reliability
--
-- Dependencies:
--   conversations
--   messages
--   message_pins
--   scheduled_direct_messages
--   20270101_message_features.sql
--
-- Existing personal message pins remain in message_pins. The new shared pin
-- table is optional and never backfills personal pins automatically.

BEGIN;

CREATE TABLE conversation_message_pins (
    conversation_pin_id BIGSERIAL PRIMARY KEY,
    conversation_id BIGINT NOT NULL
        REFERENCES conversations(conversation_id) ON DELETE CASCADE,
    message_id BIGINT NOT NULL
        REFERENCES messages(message_id) ON DELETE CASCADE,
    pinned_by BIGINT
        REFERENCES users(users_id) ON DELETE SET NULL,
    position INTEGER NOT NULL DEFAULT 0,
    pinned_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    UNIQUE (conversation_id, message_id),
    CHECK (position >= 0)
);

CREATE INDEX conversation_message_pins_message_idx
    ON conversation_message_pins (message_id);

CREATE OR REPLACE FUNCTION validate_conversation_message_pin()
RETURNS TRIGGER AS $$
BEGIN
    IF NOT EXISTS (
        SELECT 1
        FROM messages m
        WHERE m.message_id = NEW.message_id
          AND m.conversation_id = NEW.conversation_id
          AND m.is_deleted = FALSE
    ) THEN
        RAISE EXCEPTION
            'Pinned message must belong to the target conversation and remain active';
    END IF;
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER conversation_message_pins_validate
BEFORE INSERT OR UPDATE ON conversation_message_pins
FOR EACH ROW
EXECUTE FUNCTION validate_conversation_message_pin();

ALTER TABLE scheduled_direct_messages
    ADD COLUMN status VARCHAR(20) NOT NULL DEFAULT 'PENDING',
    ADD COLUMN updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    ADD COLUMN processing_at TIMESTAMPTZ,
    ADD COLUMN last_attempt_at TIMESTAMPTZ,
    ADD COLUMN next_attempt_at TIMESTAMPTZ,
    ADD COLUMN attempt_count INTEGER NOT NULL DEFAULT 0,
    ADD COLUMN max_attempts INTEGER NOT NULL DEFAULT 5,
    ADD COLUMN failure_code VARCHAR(100),
    ADD COLUMN failure_message TEXT,
    ADD COLUMN idempotency_key UUID NOT NULL DEFAULT gen_random_uuid(),
    ADD COLUMN reply_to_message_id BIGINT
        REFERENCES messages(message_id) ON DELETE SET NULL;

UPDATE scheduled_direct_messages
SET status =
    CASE
        WHEN sent_at IS NOT NULL THEN 'SENT'
        WHEN cancelled_at IS NOT NULL THEN 'CANCELLED'
        WHEN scheduled_at <= CURRENT_TIMESTAMP THEN 'OVERDUE'
        ELSE 'PENDING'
    END,
    next_attempt_at =
        CASE
            WHEN sent_at IS NULL AND cancelled_at IS NULL
                THEN COALESCE(next_attempt_at, scheduled_at)
            ELSE next_attempt_at
        END;

ALTER TABLE scheduled_direct_messages
    ADD CONSTRAINT scheduled_direct_messages_status_check
    CHECK (
        status IN (
            'PENDING',
            'PROCESSING',
            'OVERDUE',
            'FAILED',
            'SENT',
            'CANCELLED'
        )
    );

ALTER TABLE scheduled_direct_messages
    ADD CONSTRAINT scheduled_direct_messages_attempt_check
    CHECK (
        attempt_count >= 0
        AND max_attempts >= 1
        AND attempt_count <= max_attempts
    );

CREATE UNIQUE INDEX scheduled_direct_messages_idempotency_uidx
    ON scheduled_direct_messages (idempotency_key);

CREATE INDEX scheduled_direct_messages_status_due_idx
    ON scheduled_direct_messages (
        status,
        next_attempt_at,
        scheduled_at,
        scheduled_message_id
    )
    WHERE sent_at IS NULL AND cancelled_at IS NULL;

CREATE INDEX scheduled_direct_messages_sender_status_idx
    ON scheduled_direct_messages (sender_id, status, scheduled_at DESC);

CREATE TABLE scheduled_direct_message_attachments (
    scheduled_attachment_id BIGSERIAL PRIMARY KEY,
    scheduled_message_id BIGINT NOT NULL
        REFERENCES scheduled_direct_messages(scheduled_message_id) ON DELETE CASCADE,
    storage_key TEXT NOT NULL,
    media_url TEXT NOT NULL,
    media_type VARCHAR(30) NOT NULL
        CHECK (
            media_type IN ('IMAGE', 'VIDEO', 'GIF', 'FILE', 'AUDIO')
        ),
    mime_type VARCHAR(100),
    file_name VARCHAR(180),
    file_size BIGINT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    UNIQUE (scheduled_message_id, storage_key),
    CHECK (file_size IS NULL OR file_size > 0)
);

CREATE INDEX scheduled_direct_message_attachments_scheduled_idx
    ON scheduled_direct_message_attachments (scheduled_message_id);

CREATE OR REPLACE FUNCTION validate_scheduled_direct_message_reply()
RETURNS TRIGGER AS $$
BEGIN
    IF NEW.reply_to_message_id IS NOT NULL AND NOT EXISTS (
        SELECT 1
        FROM messages m
        WHERE m.message_id = NEW.reply_to_message_id
          AND m.conversation_id = NEW.conversation_id
          AND m.is_deleted = FALSE
    ) THEN
        RAISE EXCEPTION
            'Scheduled direct-message reply must belong to the target conversation';
    END IF;
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER scheduled_direct_messages_validate_reply
BEFORE INSERT OR UPDATE ON scheduled_direct_messages
FOR EACH ROW
EXECUTE FUNCTION validate_scheduled_direct_message_reply();

COMMIT;

-- Rollback guidance:
-- Export scheduled message failure and attachment state before rollback.
-- Remove the attachment table, shared pin table, trigger functions and added
-- scheduled-message columns only after application code no longer depends on
-- them. Existing scheduled rows and message_pins are not removed.
