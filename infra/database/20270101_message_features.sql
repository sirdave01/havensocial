ALTER TABLE conversation_participants
  ADD COLUMN IF NOT EXISTS is_pinned BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN IF NOT EXISTS is_deleted BOOLEAN NOT NULL DEFAULT FALSE;

CREATE INDEX IF NOT EXISTS conversation_participants_inbox_order_idx
  ON conversation_participants (user_id, is_archived, is_deleted, is_pinned);

CREATE TABLE IF NOT EXISTS tweet_impressions (
  tweet_id BIGINT NOT NULL REFERENCES tweets (tweet_id) ON DELETE CASCADE,
  viewer_id BIGINT NOT NULL REFERENCES users (users_id) ON DELETE CASCADE,
  first_seen_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (tweet_id, viewer_id)
);

CREATE TABLE IF NOT EXISTS message_pins (
  message_id BIGINT NOT NULL REFERENCES messages (message_id) ON DELETE CASCADE,
  user_id BIGINT NOT NULL REFERENCES users (users_id) ON DELETE CASCADE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (message_id, user_id)
);

CREATE TABLE IF NOT EXISTS scheduled_direct_messages (
  scheduled_message_id BIGSERIAL PRIMARY KEY,
  conversation_id BIGINT NOT NULL REFERENCES conversations (conversation_id) ON DELETE CASCADE,
  sender_id BIGINT NOT NULL REFERENCES users (users_id) ON DELETE CASCADE,
  content TEXT NOT NULL,
  scheduled_at TIMESTAMPTZ NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  sent_at TIMESTAMPTZ,
  cancelled_at TIMESTAMPTZ,
  delivered_message_id BIGINT REFERENCES messages (message_id) ON DELETE SET NULL
);

CREATE INDEX IF NOT EXISTS scheduled_direct_messages_due_idx
  ON scheduled_direct_messages (scheduled_at, scheduled_message_id)
  WHERE sent_at IS NULL AND cancelled_at IS NULL;
