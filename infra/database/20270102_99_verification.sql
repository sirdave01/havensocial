-- Verification script for migrations 20270102_01 through 20270102_06.
-- Read-only: run after every migration has been applied successfully.

-- 1. Required new tables
SELECT table_name
FROM information_schema.tables
WHERE table_schema = 'public'
  AND table_type = 'BASE TABLE'
  AND table_name IN (
      'call_sessions',
      'call_participants',
      'call_invitations',
      'call_lifecycle_events',
      'space_moderation_actions',
      'group_profiles',
      'group_join_requests',
      'group_invitations',
      'group_bans',
      'community_join_requests',
      'community_invitations',
      'community_pinned_posts',
      'conversation_message_pins',
      'scheduled_direct_message_attachments'
  )
ORDER BY table_name;

-- 2. Required new and corrected existing columns
SELECT table_name, column_name, data_type, is_nullable, column_default
FROM information_schema.columns
WHERE table_schema = 'public'
  AND (
      (table_name = 'call_sessions' AND column_name IN (
          'call_reference', 'livekit_room_name', 'conversation_id',
          'initiated_by', 'call_type', 'scope', 'status',
          'started_at', 'accepted_at', 'ended_at', 'cancelled_at',
          'duration_seconds', 'missed_by_initiator', 'failure_reason'
      ))
      OR (table_name = 'call_participants' AND column_name IN (
          'call_invitation_id', 'user_id', 'participant_role',
          'participant_status', 'invited_at', 'accepted_at',
          'joined_at', 'left_at', 'removed_at', 'missed_at'
      ))
      OR (table_name = 'call_invitations' AND column_name IN (
          'call_session_id', 'invited_user_id', 'invited_by',
          'invitation_status', 'invited_at', 'responded_at', 'expires_at'
      ))
      OR (table_name = 'spaces' AND column_name IN (
          'description', 'cover_image_url', 'privacy',
          'is_discoverable', 'livekit_room_name', 'capacity', 'updated_at'
      ))
      OR (table_name = 'space_participants' AND column_name IN (
          'participant_role', 'speaking_requested_at', 'raised_hand_at',
          'is_muted', 'is_removed', 'removed_at', 'removed_by',
          'moderation_reason'
      ))
      OR (table_name = 'conversation_participants' AND column_name IN (
          'participant_role', 'membership_status', 'invited_by',
          'requested_at', 'left_at', 'removed_at', 'removed_by',
          'ban_reason'
      ))
      OR (table_name = 'communities' AND column_name IN (
          'handle', 'category', 'profile_image_url', 'cover_image_url',
          'rules', 'join_approval_required', 'allow_member_posts',
          'is_discoverable'
      ))
      OR (table_name = 'community_members' AND column_name IN (
          'membership_role', 'membership_status', 'requested_at',
          'responded_at', 'responded_by', 'banned_at', 'banned_by',
          'ban_reason'
      ))
      OR (table_name = 'tweets' AND column_name IN (
          'community_id', 'group_conversation_id'
      ))
      OR (table_name = 'scheduled_direct_messages' AND column_name IN (
          'status', 'updated_at', 'processing_at', 'last_attempt_at',
          'next_attempt_at', 'attempt_count', 'max_attempts',
          'failure_code', 'failure_message', 'idempotency_key',
          'reply_to_message_id'
      ))
      OR (table_name = 'notifications' AND column_name IN (
          'call_session_id', 'call_invitation_id', 'space_id',
          'group_conversation_id', 'community_id',
          'scheduled_message_id', 'dedupe_key'
      ))
  )
ORDER BY table_name, column_name;

-- 3. Foreign keys using pg_catalog (shows actual referenced tables)
SELECT
    source_ns.nspname AS source_schema,
    source_tbl.relname AS source_table,
    con.conname AS constraint_name,
    pg_get_constraintdef(con.oid) AS constraint_definition,
    target_ns.nspname AS target_schema,
    target_tbl.relname AS target_table
FROM pg_constraint con
JOIN pg_class source_tbl ON source_tbl.oid = con.conrelid
JOIN pg_namespace source_ns ON source_ns.oid = source_tbl.relnamespace
LEFT JOIN pg_attribute target_col
       ON target_col.attrelid = con.confrelid
      AND target_col.attnum = con.confkey[1]
LEFT JOIN pg_class target_tbl ON target_tbl.oid = con.confrelid
LEFT JOIN pg_namespace target_ns ON target_ns.oid = target_tbl.relnamespace
WHERE con.contype = 'f'
  AND source_ns.nspname = 'public'
  AND source_tbl.relname IN (
      'call_sessions',
      'call_participants',
      'call_invitations',
      'call_lifecycle_events',
      'space_moderation_actions',
      'group_profiles',
      'group_join_requests',
      'group_invitations',
      'group_bans',
      'community_join_requests',
      'community_invitations',
      'community_pinned_posts',
      'conversation_message_pins',
      'scheduled_direct_messages',
      'scheduled_direct_message_attachments',
      'notifications',
      'tweet_reports',
      'moderation_actions',
      'tweets',
      'communities',
      'community_members'
  )
ORDER BY source_table, constraint_name;

-- 4. Confirm existing community foreign key was not duplicated
SELECT conname, pg_get_constraintdef(oid) AS constraint_definition
FROM pg_constraint
WHERE conrelid = 'tweets'::regclass
  AND contype = 'f'
  AND pg_get_constraintdef(oid) ILIKE '%community_id%';

-- 5. Existing constraints that must remain intact
SELECT conrelid::regclass AS table_name,
       conname,
       pg_get_constraintdef(oid) AS constraint_definition
FROM pg_constraint
WHERE conrelid::regclass::text IN (
    'communities',
    'community_members',
    'spaces',
    'space_participants',
    'tweets',
    'conversations',
    'conversation_participants',
    'scheduled_direct_messages'
)
AND conname IN (
    'communities_visibility_check',
    'community_members_membership_role_check',
    'community_members_membership_status_check',
    'spaces_status_check',
    'space_participants_participant_role_check',
    'tweets_visibility_check',
    'conversations_conversation_type_check',
    'conversation_participants_pkey',
    'scheduled_direct_messages_status_check',
    'scheduled_direct_messages_attempt_check'
)
ORDER BY table_name::text, conname;

-- 6. New named check constraints
SELECT conrelid::regclass AS table_name,
       conname,
       pg_get_constraintdef(oid) AS constraint_definition
FROM pg_constraint
WHERE contype = 'c'
  AND (
      conrelid::regclass::text LIKE 'call_%'
      OR conrelid::regclass::text LIKE 'group_%'
      OR conrelid::regclass::text LIKE 'community_%'
      OR conrelid::regclass::text LIKE 'space_%'
      OR conrelid::regclass::text IN (
          'conversation_participants',
          'community_members',
          'communities',
          'tweets',
          'scheduled_direct_messages',
          'conversation_message_pins',
          'scheduled_direct_message_attachments'
      )
  )
ORDER BY table_name::text, conname;

-- 7. Expected indexes
SELECT schemaname, tablename, indexname, indexdef
FROM pg_indexes
WHERE schemaname = 'public'
  AND (
      tablename LIKE 'call_%'
      OR tablename LIKE 'group_%'
      OR tablename LIKE 'community_%'
      OR tablename LIKE 'space_%'
      OR tablename IN (
          'conversation_message_pins',
          'scheduled_direct_messages',
          'scheduled_direct_message_attachments',
          'notifications',
          'tweets',
          'communities',
          'community_members',
          'conversation_participants'
      )
  )
ORDER BY tablename, indexname;

-- 8. Existing record preservation counts
SELECT 'users' AS object_name, COUNT(*) AS row_count FROM users
UNION ALL SELECT 'conversations', COUNT(*) FROM conversations
UNION ALL SELECT 'conversation_participants', COUNT(*) FROM conversation_participants
UNION ALL SELECT 'messages', COUNT(*) FROM messages
UNION ALL SELECT 'message_pins', COUNT(*) FROM message_pins
UNION ALL SELECT 'scheduled_direct_messages', COUNT(*) FROM scheduled_direct_messages
UNION ALL SELECT 'communities', COUNT(*) FROM communities
UNION ALL SELECT 'community_members', COUNT(*) FROM community_members
UNION ALL SELECT 'spaces', COUNT(*) FROM spaces
UNION ALL SELECT 'space_participants', COUNT(*) FROM space_participants
UNION ALL SELECT 'tweets', COUNT(*) FROM tweets
UNION ALL SELECT 'notifications', COUNT(*) FROM notifications;

-- 9. Existing conversation integrity
SELECT COUNT(*) AS missing_or_invalid_direct_participant_counts
FROM conversations c
WHERE c.conversation_type = 'DIRECT'
  AND (
      (SELECT COUNT(*)
       FROM conversation_participants cp
       WHERE cp.conversation_id = c.conversation_id) <> 2
  );

-- 10. All old group conversations must have profiles
SELECT COUNT(*) AS existing_group_conversations
FROM conversations
WHERE conversation_type = 'GROUP';

SELECT COUNT(*) AS missing_group_profiles
FROM conversations c
LEFT JOIN group_profiles gp
  ON gp.conversation_id = c.conversation_id
WHERE c.conversation_type = 'GROUP'
  AND gp.conversation_id IS NULL;

-- 11. Community handles
SELECT COUNT(*) AS communities_without_handles
FROM communities
WHERE handle IS NULL;

SELECT COUNT(*) AS duplicate_community_handles
FROM (
    SELECT handle
    FROM communities
    WHERE handle IS NOT NULL
    GROUP BY handle
    HAVING COUNT(*) > 1
) duplicates;

SELECT COUNT(*) AS invalid_community_handle_format
FROM communities
WHERE handle IS NOT NULL
  AND handle !~ '^[a-z0-9][a-z0-9_]{2,49}$';

-- 12. Space participant role validity
SELECT DISTINCT participant_role
FROM space_participants
ORDER BY participant_role;

SELECT COUNT(*) AS invalid_space_participant_roles
FROM space_participants
WHERE participant_role NOT IN (
    'HOST',
    'CO_HOST',
    'MODERATOR',
    'SPEAKER',
    'LISTENER'
);

-- 13. Scheduled-message integrity
SELECT COUNT(*) AS scheduled_messages_missing_delivery_state
FROM scheduled_direct_messages
WHERE status IS NULL;

SELECT COUNT(*) AS sent_messages_without_delivered_id
FROM scheduled_direct_messages
WHERE sent_at IS NOT NULL
  AND status = 'SENT'
  AND delivered_message_id IS NULL;

SELECT COUNT(*) AS cancelled_messages_marked_sent
FROM scheduled_direct_messages
WHERE cancelled_at IS NOT NULL
  AND status = 'SENT';

SELECT COUNT(*) AS overdue_messages_not_due_policy_ready
FROM scheduled_direct_messages
WHERE status = 'OVERDUE'
  AND sent_at IS NULL
  AND cancelled_at IS NULL
  AND scheduled_at > CURRENT_TIMESTAMP;

SELECT COUNT(*) AS invalid_scheduled_reply_references
FROM scheduled_direct_messages s
LEFT JOIN messages m
  ON m.message_id = s.reply_to_message_id
 AND m.conversation_id = s.conversation_id
WHERE s.reply_to_message_id IS NOT NULL
  AND (
      m.message_id IS NULL
      OR m.is_deleted = TRUE
  );

-- 14. Multiple personal and conversation-wide pins
SELECT COUNT(*) AS existing_personal_pins
FROM message_pins;

SELECT conversation_id,
       COUNT(*) AS shared_pin_count
FROM conversation_message_pins
GROUP BY conversation_id
HAVING COUNT(*) > 1
ORDER BY conversation_id;

SELECT COUNT(*) AS invalid_shared_pins
FROM conversation_message_pins cp
LEFT JOIN messages m
  ON m.message_id = cp.message_id
 AND m.conversation_id = cp.conversation_id
WHERE m.message_id IS NULL
   OR m.is_deleted = TRUE;

-- 15. Community pinned posts may coexist
SELECT community_id,
       COUNT(*) AS pinned_post_count
FROM community_pinned_posts
GROUP BY community_id
HAVING COUNT(*) > 1
ORDER BY community_id;

-- 16. Missing-conversation orphan check for group posts
SELECT COUNT(*) AS orphaned_group_post_references
FROM tweets t
WHERE t.group_conversation_id IS NOT NULL
  AND NOT EXISTS (
      SELECT 1
      FROM conversations c
      WHERE c.conversation_id = t.group_conversation_id
        AND c.conversation_type = 'GROUP'
  );

-- 17. Existing community tweet relationship
SELECT COUNT(*) AS orphaned_tweet_community_ids
FROM tweets t
WHERE t.community_id IS NOT NULL
  AND NOT EXISTS (
      SELECT 1
      FROM communities c
      WHERE c.community_id = t.community_id
  );

-- 18. Notification reference integrity
SELECT COUNT(*) AS invalid_notification_call_references
FROM notifications n
WHERE n.call_session_id IS NOT NULL
  AND NOT EXISTS (
      SELECT 1 FROM call_sessions c
      WHERE c.call_session_id = n.call_session_id
  );

SELECT COUNT(*) AS invalid_notification_space_references
FROM notifications n
WHERE n.space_id IS NOT NULL
  AND NOT EXISTS (
      SELECT 1 FROM spaces s
      WHERE s.space_id = n.space_id
  );

SELECT COUNT(*) AS invalid_notification_group_references
FROM notifications n
WHERE n.group_conversation_id IS NOT NULL
  AND NOT EXISTS (
      SELECT 1 FROM conversations c
      WHERE c.conversation_id = n.group_conversation_id
        AND c.conversation_type = 'GROUP'
  );

SELECT COUNT(*) AS invalid_notification_community_references
FROM notifications n
WHERE n.community_id IS NOT NULL
  AND NOT EXISTS (
      SELECT 1 FROM communities c
      WHERE c.community_id = n.community_id
  );

SELECT COUNT(*) AS invalid_notification_scheduled_references
FROM notifications n
WHERE n.scheduled_message_id IS NOT NULL
  AND NOT EXISTS (
      SELECT 1 FROM scheduled_direct_messages s
      WHERE s.scheduled_message_id = n.scheduled_message_id
  );

-- 19. Notification dedupe-key integrity
SELECT COUNT(*) AS duplicate_notification_dedupe_keys
FROM (
    SELECT dedupe_key
    FROM notifications
    WHERE dedupe_key IS NOT NULL
    GROUP BY dedupe_key
    HAVING COUNT(*) > 1
) duplicates;

-- 20. Diagnostic: exact existing constraint names
SELECT conrelid::regclass AS table_name,
       conname,
       pg_get_constraintdef(oid) AS constraint_definition
FROM pg_constraint
WHERE conrelid::regclass::text IN (
    'communities',
    'community_members',
    'spaces',
    'space_participants',
    'tweets',
    'conversations'
)
ORDER BY table_name::text, conname;
