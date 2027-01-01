import { db, pool } from './db.js';

import {

  createMessageNotification,

  dispatchNotificationPush,

} from './notification.js';



const MAX_BIGINT = '9223372036854775807';

const DEFAULT_PAGE_SIZE = 50;



function normalizeId(value) {

  const text = String(value ?? '');

  if (!/^[1-9]\d*$/.test(text)) return null;

  if (text.length > 19 || (text.length === 19 && text > MAX_BIGINT)) return null;

  return text;

}

async function markDirectMessagesRead(client, conversationId, userId, readThroughMessageId) {
  await client.query(
    `INSERT INTO message_receipts (message_id, user_id)
     SELECT m.message_id, $2
     FROM messages m
     WHERE m.conversation_id = $1
       AND m.sender_id <> $2
       AND m.message_id <= $3::bigint
       AND m.is_deleted = FALSE
     ON CONFLICT (message_id, user_id) DO NOTHING`,
    [conversationId, userId, readThroughMessageId],
  );

  await client.query(
    `UPDATE message_receipts r
     SET delivered_at = COALESCE(r.delivered_at, statement_timestamp()),
         read_at = COALESCE(r.read_at, statement_timestamp())
     FROM messages m
     WHERE r.message_id = m.message_id
       AND r.user_id = $2
       AND m.conversation_id = $1
       AND m.sender_id <> $2
       AND m.message_id <= $3::bigint
       AND m.is_deleted = FALSE`,
    [conversationId, userId, readThroughMessageId],
  );

  await client.query(
    `UPDATE notifications
     SET read = TRUE
     WHERE user_id = $1
      AND type IN ('message', 'message_reminder')
       AND conversation_id = $2
       AND message_id <= $3::bigint
       AND read = FALSE`,
    [userId, conversationId, readThroughMessageId],
  );
}


const MAX_MESSAGE_ATTACHMENTS = 4;
const MAX_MESSAGE_MEDIA_SIZE = 15 * 1024 * 1024;
const ALLOWED_MESSAGE_MEDIA_TYPES = new Set(['IMAGE', 'VIDEO', 'GIF', 'FILE', 'AUDIO']);
const ALLOWED_MESSAGE_REACTIONS = new Set(['👍', '❤️', '😂', '😮', '😢', '🙏']);

function sanitizeMessageFileName(value) {
  const cleaned = String(value ?? '')
    .replace(/[\\/\u0000-\u001f\u007f]/g, '_')
    .trim()
    .slice(0, 180);
  return cleaned || 'attachment';
}

function normalizeMessageAttachments(conversationId, senderId, attachments) {
  if (!Array.isArray(attachments) || attachments.length > MAX_MESSAGE_ATTACHMENTS) {
    throw new Error('INVALID_MESSAGE_ATTACHMENTS');
  }

  const seen = new Set();
  return attachments.map((item) => {
    if (!item || typeof item !== 'object' || Array.isArray(item)) {
      throw new Error('INVALID_MESSAGE_ATTACHMENTS');
    }

    const key = typeof item.key === 'string' ? item.key : '';
    const match = /^(?:local\/)?messages\/([^/]+)\/([^/]+)\/([0-9a-f-]{36})\.([a-z0-9]+)$/i.exec(key);
    if (
      !match ||
      match[1] !== String(conversationId) ||
      match[2] !== String(senderId) ||
      seen.has(key)
    ) {
      throw new Error('INVALID_MESSAGE_ATTACHMENTS');
    }

    const mediaType = String(item.mediaType ?? '').toUpperCase();
    const mimeType = String(item.mimeType ?? '').trim().toLowerCase();
    const fileSize = Number(item.fileSize);
    if (
      !ALLOWED_MESSAGE_MEDIA_TYPES.has(mediaType) ||
      !mimeType || mimeType.length > 100 ||
      !Number.isSafeInteger(fileSize) ||
      fileSize < 1 || fileSize > MAX_MESSAGE_MEDIA_SIZE
    ) {
      throw new Error('INVALID_MESSAGE_ATTACHMENTS');
    }

    seen.add(key);
    return {
      key,
      mediaType,
      mimeType,
      fileSize,
      fileName: sanitizeMessageFileName(item.fileName),
    };
  });
}

function clampLimit(value, fallback = DEFAULT_PAGE_SIZE) {

  const parsed = Number(value);

  return Number.isSafeInteger(parsed)

    ? Math.min(Math.max(parsed, 1), 100)

    : fallback;

}



/** Search active HavenSocial accounts that may receive a direct message. */

export async function searchDirectMessageUsers(viewerId, rawQuery, limit = 20) {

  const query = String(rawQuery ?? '').trim().replace(/^@/, '').slice(0, 80);

  if (query.length < 2) return [];



  const safeLimit = Math.min(Math.max(Number(limit) || 20, 1), 30);
  const pattern = `%${query.replace(/[\\%_]/g, '\\$&')}%`;



  const result = await db.query(

    `SELECT

       u.users_id::text AS user_id,

       u.bhid_sub,

       COALESCE(NULLIF(BTRIM(p.name), ''), 'HavenSocial user') AS name,

       p.preferred_username,

       p.picture

     FROM users u

     LEFT JOIN bhid_profile_cache p ON p.bhid_sub = u.bhid_sub

     WHERE u.app_status = 'ACTIVE'

       AND u.users_id <> $1

       AND (

         u.bhid_sub ILIKE $2 ESCAPE '\\'

         OR COALESCE(p.preferred_username, '') ILIKE $2 ESCAPE '\\'

         OR COALESCE(p.name, '') ILIKE $2 ESCAPE '\\'

       )

       AND NOT EXISTS (

         SELECT 1

         FROM blocked_users b

         WHERE (b.blocker_id = $1 AND b.blocked_id = u.users_id)

            OR (b.blocker_id = u.users_id AND b.blocked_id = $1)

       )

     ORDER BY

       (COALESCE(p.preferred_username, '') ILIKE $3 ESCAPE '\\') DESC,

       (u.bhid_sub ILIKE $3 ESCAPE '\\') DESC,

       u.created_at DESC

     LIMIT $4`,

    [viewerId, pattern, query, safeLimit],

  );



  return result.rows;

}



/** Return the current user's direct-message inbox. */

export async function getDirectConversationInbox(userId, limit = 50, includeArchived = false) {
  const safeLimit = clampLimit(limit, 50);

  const result = await db.query(
    `SELECT
       c.conversation_id::text AS conversation_id,
       c.updated_at,
       other.users_id::text AS other_user_id,
       other.bhid_sub AS other_sub,
       COALESCE(NULLIF(BTRIM(profile.name), ''), 'HavenSocial user') AS other_name,
       profile.preferred_username AS other_username,
       profile.picture AS other_picture,
       mine.is_muted,
       mine.is_pinned,
       mine.is_archived,
       EXISTS (
         SELECT 1
         FROM blocked_users b
         WHERE b.blocker_id = mine.user_id
           AND b.blocked_id = theirs.user_id
       ) AS is_blocked_by_me,
       CASE
         WHEN latest.message_id IS NULL THEN 'Start a conversation'
         WHEN latest.is_deleted THEN 'This message was deleted.'
         WHEN latest_location.expires_at <= CURRENT_TIMESTAMP THEN '📍 Location expired'
         WHEN latest_location.location_type = 'LIVE' AND latest_location.stopped_at IS NOT NULL
           THEN '📍 Live location ended'
         WHEN latest_location.location_type = 'CURRENT' THEN '📍 Shared a location'
         WHEN latest_location.location_type = 'LIVE' THEN '📍 Live location'
         WHEN latest.is_forwarded AND NULLIF(BTRIM(latest.content), '') IS NOT NULL
           THEN '↪ ' || latest.content
         WHEN NULLIF(BTRIM(latest.content), '') IS NOT NULL THEN latest.content
         WHEN COALESCE(latest_media.media_count, 0) > 1
           THEN '📎 ' || latest_media.media_count::text || ' attachments'
         WHEN latest_media.first_media_type = 'AUDIO' THEN '🎤 Voice note'
         WHEN latest_media.first_media_type = 'IMAGE' THEN '📷 Photo'
         WHEN latest_media.first_media_type = 'GIF' THEN 'GIF'
         WHEN latest_media.first_media_type = 'VIDEO' THEN '🎬 Video'
         WHEN latest_media.first_media_type = 'FILE'
           THEN '📎 ' || COALESCE(NULLIF(latest_media.first_file_name, ''), 'Document')
         ELSE 'Start a conversation'
       END AS last_message_content,
       latest.message_id::text AS last_message_id,
       latest.is_forwarded AS last_message_is_forwarded,
       latest.created_at AS last_message_at,
       latest.sender_id::text AS last_message_sender_id,
       latest_media.first_media_type AS last_message_media_type,
       latest_media.first_file_name AS last_message_file_name,
       latest_media.first_media_url AS last_message_media_url,
       COALESCE(latest_media.media_count, 0)::int AS last_message_media_count,
       latest_location.location_type AS last_message_location_type,
       (latest_location.location_type = 'LIVE'
         AND latest_location.stopped_at IS NULL
         AND latest_location.expires_at > CURRENT_TIMESTAMP) AS last_message_location_active,
       COALESCE(unread.unread_count, 0)::int AS unread_count
     FROM conversation_participants mine
     JOIN conversations c
       ON c.conversation_id = mine.conversation_id
      AND c.conversation_type = 'DIRECT'
     JOIN conversation_participants theirs
       ON theirs.conversation_id = c.conversation_id
      AND theirs.user_id <> mine.user_id
     JOIN users other
       ON other.users_id = theirs.user_id
     LEFT JOIN bhid_profile_cache profile
       ON profile.bhid_sub = other.bhid_sub
     LEFT JOIN LATERAL (
       SELECT
         m.message_id,
         m.content,
         m.created_at,
         m.sender_id,
         m.is_deleted,
         m.is_forwarded
       FROM messages m
       WHERE m.conversation_id = c.conversation_id
       ORDER BY m.message_id DESC
       LIMIT 1
     ) latest ON TRUE
     LEFT JOIN LATERAL (
       SELECT location_type, expires_at, stopped_at
       FROM message_locations
       WHERE message_id = latest.message_id
       LIMIT 1
     ) latest_location ON TRUE
     LEFT JOIN LATERAL (
       SELECT
         COUNT(*)::int AS media_count,
         (ARRAY_AGG(mm.media_type ORDER BY mm.media_id))[1] AS first_media_type,
         (ARRAY_AGG(mm.file_name ORDER BY mm.media_id))[1] AS first_file_name,
         (ARRAY_AGG(mm.media_url ORDER BY mm.media_id))[1] AS first_media_url
       FROM message_media mm
       WHERE mm.message_id = latest.message_id
     ) latest_media ON TRUE
     LEFT JOIN LATERAL (
       SELECT COUNT(*) AS unread_count
       FROM messages m
       LEFT JOIN message_receipts receipt
         ON receipt.message_id = m.message_id
        AND receipt.user_id = mine.user_id
       WHERE m.conversation_id = c.conversation_id
         AND m.sender_id <> mine.user_id
         AND m.is_deleted = FALSE
         AND (
           (receipt.message_id IS NOT NULL AND receipt.read_at IS NULL)
           OR (
             receipt.message_id IS NULL
             AND m.created_at > COALESCE(mine.last_read_at, mine.joined_at)
           )
         )
     ) unread ON TRUE
     WHERE mine.user_id = $1
       AND mine.is_deleted = FALSE
       AND mine.is_archived = $3
       AND (SELECT COUNT(*) FROM conversation_participants all_members
            WHERE all_members.conversation_id = c.conversation_id) = 2
     ORDER BY mine.is_pinned DESC, c.updated_at DESC, c.conversation_id DESC
     LIMIT $2`,
    [userId, safeLimit, Boolean(includeArchived)],
  );

  return result.rows;
}


/** Create a direct conversation or return the existing one for this pair. */

export async function getOrCreateDirectConversation(userId, recipientSub) {

  const client = await pool.connect();

  try {

    await client.query('BEGIN');



    const recipientResult = await client.query(

      `SELECT users_id::text AS user_id

       FROM users

       WHERE bhid_sub = $1

         AND app_status = 'ACTIVE'

       LIMIT 1

       FOR SHARE`,

      [recipientSub],

    );

    const recipientId = recipientResult.rows[0]?.user_id;

    if (!recipientId) throw new Error('RECIPIENT_NOT_FOUND');

    if (String(recipientId) === String(userId)) throw new Error('CANNOT_MESSAGE_SELF');



    const blockResult = await client.query(

      `SELECT EXISTS (

         SELECT 1 FROM blocked_users

         WHERE (blocker_id = $1 AND blocked_id = $2)

            OR (blocker_id = $2 AND blocked_id = $1)

       ) AS blocked`,

      [userId, recipientId],

    );

    if (blockResult.rows[0]?.blocked) throw new Error('MESSAGING_BLOCKED');



    const pairKey = `direct:${[String(userId), String(recipientId)].sort().join(':')}`;

    await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [pairKey]);



    const existing = await client.query(

      `SELECT c.conversation_id::text AS conversation_id

       FROM conversations c

       JOIN conversation_participants mine

         ON mine.conversation_id = c.conversation_id

        AND mine.user_id = $1

       JOIN conversation_participants theirs

         ON theirs.conversation_id = c.conversation_id

        AND theirs.user_id = $2

       WHERE c.conversation_type = 'DIRECT'

         AND (SELECT COUNT(*) FROM conversation_participants member

              WHERE member.conversation_id = c.conversation_id) = 2

       ORDER BY c.updated_at DESC, c.conversation_id DESC

       LIMIT 1

       FOR UPDATE OF c`,

      [userId, recipientId],

    );



    if (existing.rows[0]) {

      await client.query(

        `UPDATE conversation_participants

         SET is_archived = FALSE,
             is_deleted = FALSE

         WHERE conversation_id = $1 AND user_id = $2`,

        [existing.rows[0].conversation_id, userId],

      );

      await client.query('COMMIT');

      return existing.rows[0].conversation_id;

    }



    const created = await client.query(

      `INSERT INTO conversations (conversation_type, created_by)

       VALUES ('DIRECT', $1)

       RETURNING conversation_id::text AS conversation_id`,

      [userId],

    );

    const conversationId = created.rows[0].conversation_id;



    await client.query(

      `INSERT INTO conversation_participants (conversation_id, user_id)

       VALUES ($1, $2), ($1, $3)`,

      [conversationId, userId, recipientId],

    );



    await client.query('COMMIT');

    return conversationId;

  } catch (error) {

    try { await client.query('ROLLBACK'); } catch { /* preserve original error */ }

    throw error;

  } finally {

    client.release();

  }

}



/** Check that a user belongs to a two-person direct conversation. */

export async function getDirectConversationForUser(conversationId, userId) {

  const safeConversationId = normalizeId(conversationId);

  if (!safeConversationId) return null;



  const result = await db.query(

    `SELECT

       c.conversation_id::text AS conversation_id,

       c.conversation_type,

       c.created_at,

       c.updated_at,

       other.users_id::text AS other_user_id,

       other.bhid_sub AS other_sub,

       COALESCE(NULLIF(BTRIM(profile.name), ''), 'HavenSocial user') AS other_name,
       profile.preferred_username AS other_username,
       profile.picture AS other_picture,
       mine.is_muted,
       mine.is_pinned,
       mine.is_archived,
       mine.is_deleted,
       EXISTS (
         SELECT 1
         FROM blocked_users b
         WHERE b.blocker_id = $2
           AND b.blocked_id = other.users_id
       ) AS is_blocked_by_me,
       (other.app_status = 'ACTIVE' AND NOT EXISTS (

         SELECT 1 FROM blocked_users b

         WHERE (b.blocker_id = $2 AND b.blocked_id = other.users_id)

            OR (b.blocker_id = other.users_id AND b.blocked_id = $2)

       )) AS can_send

     FROM conversations c

     JOIN conversation_participants mine

       ON mine.conversation_id = c.conversation_id

      AND mine.user_id = $2

     JOIN conversation_participants theirs

       ON theirs.conversation_id = c.conversation_id

      AND theirs.user_id <> $2

     JOIN users other

       ON other.users_id = theirs.user_id

     LEFT JOIN bhid_profile_cache profile

       ON profile.bhid_sub = other.bhid_sub

     WHERE c.conversation_id = $1

       AND c.conversation_type = 'DIRECT'

       AND (SELECT COUNT(*) FROM conversation_participants member

            WHERE member.conversation_id = c.conversation_id) = 2

     LIMIT 1`,

    [safeConversationId, userId],

  );



  return result.rows[0] ?? null;

}



/**

 * Retrieve a page of messages after verifying conversation membership.

 * @param {string | number} conversationId

 * @param {string | number} userId

 * @param {string | null} [before=null]

 * @param {number} [limit=50]

 */

export async function getDirectConversationMessages(conversationId, userId, before = null, limit = 50) {
  const conversation = await getDirectConversationForUser(conversationId, userId);
  if (!conversation) return null;

  const safeBefore = before == null ? null : normalizeId(before);
  if (before != null && !safeBefore) throw new Error('INVALID_MESSAGE_CURSOR');
  const safeLimit = clampLimit(limit, 50);

  const pinnedResult = await db.query(
    `SELECT
       m.message_id::text AS message_id,
       m.content,
       COALESCE(NULLIF(BTRIM(profile.name), ''), 'HavenSocial user') AS sender_name,
       m.created_at
     FROM message_pins pin
     JOIN messages m ON m.message_id = pin.message_id
     JOIN users sender ON sender.users_id = m.sender_id
     LEFT JOIN bhid_profile_cache profile ON profile.bhid_sub = sender.bhid_sub
     WHERE pin.user_id = $2
       AND m.conversation_id = $1
       AND m.is_deleted = FALSE
     ORDER BY m.message_id DESC`,
    [conversation.conversation_id, userId],
  );

  const result = await db.query(
    `SELECT
       m.message_id::text AS message_id,
       m.conversation_id::text AS conversation_id,
       m.sender_id::text AS sender_id,
       sender.bhid_sub AS sender_sub,
       COALESCE(NULLIF(BTRIM(profile.name), ''), 'HavenSocial user') AS sender_name,
       profile.preferred_username AS sender_username,
       profile.picture AS sender_picture,
       m.content,
       m.reply_to_message_id::text AS reply_to_message_id,
       m.is_edited,
       m.is_deleted,
       m.is_forwarded,
       EXISTS (
         SELECT 1
         FROM message_pins pin
         WHERE pin.message_id = m.message_id
           AND pin.user_id = $4
       ) AS is_pinned,
       m.created_at,
       m.updated_at
     FROM messages m
     JOIN users sender ON sender.users_id = m.sender_id
     LEFT JOIN bhid_profile_cache profile ON profile.bhid_sub = sender.bhid_sub
     WHERE m.conversation_id = $1
       AND ($2::bigint IS NULL OR m.message_id < $2::bigint)
     ORDER BY m.message_id DESC
     LIMIT $3`,
    [conversation.conversation_id, safeBefore, safeLimit + 1, userId],
  );

  const hasMore = result.rows.length > safeLimit;
  const messages = result.rows.slice(0, safeLimit).reverse();

  if (messages.length) {
    const messageIds = messages.map((message) => message.message_id);

    // Fetching an incoming message is the delivery event. Insert a receipt
    // defensively for older messages that predate receipt creation, then set
    // delivered_at once. Existing delivery/read timestamps are never reset.
    const incomingIds = messages
      .filter((message) => String(message.sender_id) !== String(userId) && !message.is_deleted)
      .map((message) => message.message_id);
    if (incomingIds.length) {
      await db.query(
        `INSERT INTO message_receipts (message_id, user_id)
         SELECT m.message_id, $2
         FROM messages m
         WHERE m.message_id = ANY($1::bigint[])
           AND m.conversation_id = $3
           AND m.sender_id <> $2
         ON CONFLICT (message_id, user_id) DO NOTHING`,
        [incomingIds, userId, conversation.conversation_id],
      );
      await db.query(
        `UPDATE message_receipts r
         SET delivered_at = COALESCE(r.delivered_at, statement_timestamp())
         FROM messages m
         WHERE r.message_id = m.message_id
           AND r.user_id = $2
           AND m.message_id = ANY($1::bigint[])
           AND m.conversation_id = $3
           AND m.sender_id <> $2`,
        [incomingIds, userId, conversation.conversation_id],
      );
    }

    // Outgoing messages display the receipt belonging to the other participant.
    const outgoingIds = messages
      .filter((message) => String(message.sender_id) === String(userId))
      .map((message) => message.message_id);
    const receiptByMessage = new Map();
    if (outgoingIds.length) {
      const receiptResult = await db.query(
        `SELECT
           message_id::text AS message_id,
           delivered_at,
           read_at
         FROM message_receipts
         WHERE message_id = ANY($1::bigint[])
           AND user_id = $2`,
        [outgoingIds, conversation.other_user_id],
      );
      for (const receipt of receiptResult.rows) {
        receiptByMessage.set(String(receipt.message_id), receipt);
      }
    }
    for (const message of messages) {
      const receipt = receiptByMessage.get(String(message.message_id));
      message.receipt_delivered_at = receipt?.delivered_at ?? null;
      message.receipt_read_at = receipt?.read_at ?? null;
    }
    const replyIds = [...new Set(messages
      .map((message) => message.reply_to_message_id)
      .filter(Boolean))];

    const mediaResult = await db.query(
      `SELECT
         mm.media_id::text AS media_id,
         mm.message_id::text AS message_id,
         mm.media_url,
         mm.media_type,
         mm.mime_type,
         mm.file_size::text AS file_size,
         mm.file_name,
         mm.created_at
       FROM message_media mm
       JOIN messages m ON m.message_id = mm.message_id
       WHERE mm.message_id = ANY($1::bigint[])
         AND m.is_deleted = FALSE
       ORDER BY mm.message_id ASC, mm.media_id ASC`,
      [messageIds],
    );

    const mediaByMessage = new Map();
    for (const media of mediaResult.rows) {
      const id = String(media.message_id);
      const items = mediaByMessage.get(id) || [];
      items.push(media);
      mediaByMessage.set(id, items);
    }

    let replyById = new Map();
    if (replyIds.length) {
      const replyResult = await db.query(
        `SELECT
           m.message_id::text AS message_id,
           m.content,
           m.is_deleted,
           COALESCE(NULLIF(BTRIM(p.name), ''), 'HavenSocial user') AS sender_name
         FROM messages m
         JOIN users u ON u.users_id = m.sender_id
         LEFT JOIN bhid_profile_cache p ON p.bhid_sub = u.bhid_sub
         WHERE m.message_id = ANY($1::bigint[])
           AND m.conversation_id = $2`,
        [replyIds, conversation.conversation_id],
      );
      replyById = new Map(replyResult.rows.map((item) => [String(item.message_id), item]));
    }

    // Scrub expired location coordinates whenever a participant opens or refreshes
    // this conversation. The message remains visible, but the precise location does not.
    await db.query(
      `UPDATE message_locations
       SET latitude = NULL,
           longitude = NULL,
           accuracy_meters = NULL,
           stopped_at = COALESCE(stopped_at, expires_at),
           updated_at = CURRENT_TIMESTAMP
       WHERE conversation_id = $1
         AND expires_at <= CURRENT_TIMESTAMP
         AND (latitude IS NOT NULL OR longitude IS NOT NULL)`,
      [conversation.conversation_id],
    );

    // Location is more sensitive than ordinary message metadata. Do not
    // disclose coordinates or live-share state when either participant has
    // blocked the other, even though the conversation history remains readable.
    const locationResult = conversation.can_send
      ? await db.query(
          `SELECT
             location_id::text AS location_id,
             message_id::text AS message_id,
             location_type,
             CASE WHEN expires_at > CURRENT_TIMESTAMP THEN latitude ELSE NULL END AS latitude,
             CASE WHEN expires_at > CURRENT_TIMESTAMP THEN longitude ELSE NULL END AS longitude,
             CASE WHEN expires_at > CURRENT_TIMESTAMP THEN accuracy_meters ELSE NULL END AS accuracy_meters,
             expires_at,
             stopped_at,
             updated_at,
             (location_type = 'LIVE'
               AND stopped_at IS NULL
               AND expires_at > CURRENT_TIMESTAMP
               AND latitude IS NOT NULL
               AND longitude IS NOT NULL) AS is_active
           FROM message_locations
           WHERE message_id = ANY($1::bigint[])
             AND conversation_id = $2`,
          [messageIds, conversation.conversation_id],
        )
      : { rows: [] };
    const locationsByMessage = new Map(
      locationResult.rows.map((item) => [String(item.message_id), item]),
    );

    const reactionsResult = await db.query(
      `SELECT
         mr.message_id::text AS message_id,
         mr.emoji,
         COUNT(*)::int AS count,
         BOOL_OR(mr.user_id = $2) AS reacted_by_me
       FROM message_reactions mr
       JOIN messages m ON m.message_id = mr.message_id
       WHERE mr.message_id = ANY($1::bigint[])
         AND m.conversation_id = $3
         AND m.is_deleted = FALSE
       GROUP BY mr.message_id, mr.emoji
       ORDER BY mr.message_id ASC, COUNT(*) DESC, mr.emoji ASC`,
      [messageIds, userId, conversation.conversation_id],
    );

    const reactionsByMessage = new Map();
    for (const reaction of reactionsResult.rows) {
      const id = String(reaction.message_id);
      const items = reactionsByMessage.get(id) || [];
      items.push({
        emoji: reaction.emoji,
        count: Number(reaction.count),
        reacted_by_me: Boolean(reaction.reacted_by_me),
      });
      reactionsByMessage.set(id, items);
    }

    for (const message of messages) {
      message.media = message.is_deleted
        ? []
        : (mediaByMessage.get(String(message.message_id)) || []);
      message.reply_to = message.reply_to_message_id
        ? (replyById.get(String(message.reply_to_message_id)) || null)
        : null;
      message.reactions = message.is_deleted
        ? []
        : (reactionsByMessage.get(String(message.message_id)) || []);
      message.location = message.is_deleted
        ? null
        : (locationsByMessage.get(String(message.message_id)) || null);
    }
  } else {
    for (const message of messages) {
      message.media = [];
      message.reply_to = null;
      message.reactions = [];
      message.location = null;
    }
  }

  return {
    conversation,
    messages,
    hasMore,
    pinnedMessages: pinnedResult.rows,
  };
}

/** Search text in one direct conversation. Search results never cross membership boundaries. */
export async function searchDirectConversationMessages(conversationId, userId, rawQuery, limit = 30) {
  const conversation = await getDirectConversationForUser(conversationId, userId);
  if (!conversation) return null;

  const query = String(rawQuery ?? '').trim().slice(0, 100);
  if (query.length < 2) return [];

  const safeLimit = Math.min(Math.max(Number(limit) || 30, 1), 50);
  const escaped = query.replace(/[\\%_]/g, '\\$&');
  const pattern = `%${escaped}%`;
  const result = await db.query(
    `SELECT
       m.message_id::text AS message_id,
       m.sender_id::text AS sender_id,
       COALESCE(NULLIF(BTRIM(p.name), ''), 'HavenSocial user') AS sender_name,
       p.preferred_username AS sender_username,
       m.content,
       m.created_at,
       m.is_edited,
       m.is_forwarded,
       EXISTS (
         SELECT 1 FROM message_media mm WHERE mm.message_id = m.message_id
       ) AS has_media
     FROM messages m
     JOIN users u ON u.users_id = m.sender_id
     LEFT JOIN bhid_profile_cache p ON p.bhid_sub = u.bhid_sub
     WHERE m.conversation_id = $1
       AND m.is_deleted = FALSE
       AND m.content ILIKE $2 ESCAPE '\\'
     ORDER BY m.message_id DESC
     LIMIT $3`,
    [conversation.conversation_id, pattern, safeLimit],
  );
  return result.rows;
}

/** Load a search hit plus its preceding history so the client can jump to it. */
export async function getDirectConversationMessagesAround(conversationId, userId, rawMessageId) {
  const safeMessageId = normalizeId(rawMessageId);
  if (!safeMessageId) throw new Error('INVALID_MESSAGE_CURSOR');

  const conversation = await getDirectConversationForUser(conversationId, userId);
  if (!conversation) return null;

  const target = await db.query(
    `SELECT 1
     FROM messages
     WHERE message_id = $1
       AND conversation_id = $2
       AND is_deleted = FALSE
     LIMIT 1`,
    [safeMessageId, conversation.conversation_id],
  );
  if (!target.rows[0]) return null;

  // The existing cursor API loads rows strictly before its cursor. Adding one
  // to the selected BIGINT includes the selected message as the final row.
  // At BIGINT's maximum, NULL means the latest page and is safe.
  const maxBigint = BigInt(MAX_BIGINT);
  const nextCursor = BigInt(safeMessageId) === maxBigint
    ? null
    : String(BigInt(safeMessageId) + 1n);
  return getDirectConversationMessages(conversationId, userId, nextCursor, 50);
}

/**
 * Retrieve one non-deleted message and its private media for a permitted forward.
 * Only an existing participant in the source direct conversation can forward it.
 */
export async function getDirectMessageForForward(conversationId, messageId, userId) {
  const safeConversationId = normalizeId(conversationId);
  const safeMessageId = normalizeId(messageId);
  if (!safeConversationId || !safeMessageId) return null;

  const result = await db.query(
    `SELECT
       m.message_id::text AS message_id,
       m.conversation_id::text AS conversation_id,
       m.sender_id::text AS sender_id,
       m.content,
       m.is_deleted,
       m.is_forwarded
     FROM messages m
     JOIN conversations c
       ON c.conversation_id = m.conversation_id
      AND c.conversation_type = 'DIRECT'
     JOIN conversation_participants cp
       ON cp.conversation_id = c.conversation_id
      AND cp.user_id = $3
     WHERE m.message_id = $2
       AND m.conversation_id = $1
       AND m.is_deleted = FALSE
       AND (SELECT COUNT(*) FROM conversation_participants member
            WHERE member.conversation_id = c.conversation_id) = 2
     LIMIT 1`,
    [safeConversationId, safeMessageId, userId],
  );

  const message = result.rows[0];
  if (!message) return null;

  const mediaResult = await db.query(
    `SELECT
       storage_key,
       media_type,
       mime_type,
       file_size::text AS file_size,
       file_name
     FROM message_media
     WHERE message_id = $1
     ORDER BY media_id ASC`,
    [safeMessageId],
  );

  message.media = mediaResult.rows;
  return message;
}


/**
 * Create a one-time or live location message in a direct conversation.
 * @param {string | number} conversationId
 * @param {string | number} senderId
 * @param {string} rawType
 * @param {number} rawLatitude
 * @param {number} rawLongitude
 * @param {number | null} rawAccuracy
 * @param {number} [rawDurationMinutes=15]
 */
export async function createDirectMessageLocation(
  conversationId,
  senderId,
  rawType,
  rawLatitude,
  rawLongitude,
  rawAccuracy,
  rawDurationMinutes = 15,
) {
  const safeConversationId = normalizeId(conversationId);
  const latitude = Number(rawLatitude);
  const longitude = Number(rawLongitude);
  const accuracy = rawAccuracy == null ? null : Number(rawAccuracy);
  const locationType = String(rawType ?? '').toUpperCase();
  const durationMinutes = Number(rawDurationMinutes);

  if (!safeConversationId) throw new Error('INVALID_CONVERSATION');
  if (
    !['CURRENT', 'LIVE'].includes(locationType) ||
    !Number.isFinite(latitude) || latitude < -90 || latitude > 90 ||
    !Number.isFinite(longitude) || longitude < -180 || longitude > 180 ||
    (accuracy !== null && (!Number.isFinite(accuracy) || accuracy < 0 || accuracy > 100000))
  ) throw new Error('INVALID_LOCATION');
  if (locationType === 'LIVE' && ![15, 60, 480].includes(durationMinutes)) {
    throw new Error('INVALID_LOCATION_DURATION');
  }

  const expiryMinutes = locationType === 'CURRENT' ? 1440 : durationMinutes;
  const messageContent = locationType === 'CURRENT'
    ? 'Shared a location'
    : 'Started sharing live location';

  const client = await pool.connect();
  let messageNotification = null;
  let recipientId = null;
  try {
    await client.query('BEGIN');
    // Serialize live-share creation per sender, including when they open two
    // different conversations in separate tabs at nearly the same time.
    await client.query(
      `SELECT users_id FROM users WHERE users_id = $1 FOR UPDATE`,
      [senderId],
    );
    const access = await client.query(
      `SELECT
         recipient.user_id::text AS recipient_id,
         recipient_user.app_status AS recipient_status,
         recipient.is_muted AS recipient_muted,
         EXISTS (
           SELECT 1 FROM blocked_users b
           WHERE (b.blocker_id = $2 AND b.blocked_id = recipient.user_id)
              OR (b.blocker_id = recipient.user_id AND b.blocked_id = $2)
         ) AS blocked
       FROM conversations c
       JOIN conversation_participants mine
         ON mine.conversation_id = c.conversation_id AND mine.user_id = $2
       JOIN conversation_participants recipient
         ON recipient.conversation_id = c.conversation_id AND recipient.user_id <> $2
       JOIN users recipient_user ON recipient_user.users_id = recipient.user_id
       WHERE c.conversation_id = $1
         AND c.conversation_type = 'DIRECT'
         AND mine.is_deleted = FALSE
         AND (SELECT COUNT(*) FROM conversation_participants member
              WHERE member.conversation_id = c.conversation_id) = 2
       LIMIT 1
       FOR UPDATE OF c`,
      [safeConversationId, senderId],
    );
    const target = access.rows[0];
    if (!target) throw new Error('CONVERSATION_NOT_FOUND');
    if (target.blocked) throw new Error('MESSAGING_BLOCKED');
    if (target.recipient_status !== 'ACTIVE') throw new Error('RECIPIENT_UNAVAILABLE');
    recipientId = target.recipient_id;

    // Keep one live share active per sender. A newly started share ends the
    // sender's previous live shares before this one is created.
    if (locationType === 'LIVE') {
      await client.query(
        `UPDATE message_locations
         SET stopped_at = CURRENT_TIMESTAMP,
             updated_at = CURRENT_TIMESTAMP
         WHERE sender_id = $1
           AND location_type = 'LIVE'
           AND stopped_at IS NULL
           AND expires_at > CURRENT_TIMESTAMP`,
        [senderId],
      );
    }

    const inserted = await client.query(
      `INSERT INTO messages (conversation_id, sender_id, content)
       VALUES ($1, $2, $3)
       RETURNING message_id::text AS message_id,
                 conversation_id::text AS conversation_id,
                 sender_id::text AS sender_id,
                 content, NULL::text AS reply_to_message_id,
                 FALSE AS is_edited, FALSE AS is_deleted,
                 FALSE AS is_forwarded, created_at, updated_at`,
      [safeConversationId, senderId, messageContent],
    );
    const messageId = inserted.rows[0].message_id;

    // A receipt belongs to the recipient, never to the sender. Keep it in the
    // same transaction as the message so every committed message has a receipt.
    await client.query(
      `INSERT INTO message_receipts (message_id, user_id)
       VALUES ($1, $2)
       ON CONFLICT (message_id, user_id) DO NOTHING`,
      [messageId, recipientId],
    );
    await markDirectMessagesRead(client, safeConversationId, senderId, messageId);

    const locationResult = await client.query(
      `INSERT INTO message_locations (
         message_id, conversation_id, sender_id, location_type,
         latitude, longitude, accuracy_meters, expires_at
       )
       VALUES (
         $1, $2, $3, $4, $5, $6, $7,
         CURRENT_TIMESTAMP + ($8::int * INTERVAL '1 minute')
       )
       RETURNING location_id::text AS location_id,
                 message_id::text AS message_id,
                 location_type,
                 latitude, longitude, accuracy_meters,
                 expires_at, stopped_at, updated_at,
                 (location_type = 'LIVE') AS is_active`,
      [messageId, safeConversationId, senderId, locationType, latitude, longitude, accuracy, expiryMinutes],
    );

    await client.query(
      `UPDATE conversations SET updated_at = CURRENT_TIMESTAMP WHERE conversation_id = $1`,
      [safeConversationId],
    );
    await client.query(
      `UPDATE conversation_participants
       SET last_read_at = CURRENT_TIMESTAMP, is_archived = FALSE
       WHERE conversation_id = $1 AND user_id = $2`,
      [safeConversationId, senderId],
    );
    await client.query(
      `UPDATE conversation_participants SET is_archived = FALSE
       WHERE conversation_id = $1 AND user_id = $2`,
      [safeConversationId, recipientId],
    );

    const profile = await client.query(
      `SELECT u.bhid_sub AS sender_sub,
              COALESCE(NULLIF(BTRIM(p.name), ''), 'HavenSocial user') AS sender_name,
              p.preferred_username AS sender_username,
              p.picture AS sender_picture
       FROM users u
       LEFT JOIN bhid_profile_cache p ON p.bhid_sub = u.bhid_sub
       WHERE u.users_id = $1`,
      [senderId],
    );
    if (!target.recipient_muted) {
      messageNotification = await createMessageNotification(
        client, recipientId, senderId, safeConversationId, messageId,
      );
    }
    await client.query('COMMIT');

    if (messageNotification) {
      await dispatchNotificationPush(
        messageNotification, senderId, 'message', null, safeConversationId,
      );
    }

    return {
      ...inserted.rows[0],
      ...profile.rows[0],
      media: [],
      reply_to: null,
      reactions: [],
      receipt_delivered_at: null,
      receipt_read_at: null,
      location: locationResult.rows[0],
    };
  } catch (error) {
    try { await client.query('ROLLBACK'); } catch { /* preserve original error */ }
    throw error;
  } finally {
    client.release();
  }
}

/** Update a live location while it is active; browser clients should throttle updates. */
export async function updateDirectMessageLocation(
  conversationId, locationId, userId, rawLatitude, rawLongitude, rawAccuracy,
) {
  const safeConversationId = normalizeId(conversationId);
  const safeLocationId = normalizeId(locationId);
  const latitude = Number(rawLatitude);
  const longitude = Number(rawLongitude);
  const accuracy = rawAccuracy == null ? null : Number(rawAccuracy);
  if (!safeConversationId || !safeLocationId) throw new Error('INVALID_LOCATION');
  if (
    !Number.isFinite(latitude) || latitude < -90 || latitude > 90 ||
    !Number.isFinite(longitude) || longitude < -180 || longitude > 180 ||
    (accuracy !== null && (!Number.isFinite(accuracy) || accuracy < 0 || accuracy > 100000))
  ) throw new Error('INVALID_LOCATION');

  const conversation = await getDirectConversationForUser(safeConversationId, userId);
  if (!conversation) throw new Error('CONVERSATION_NOT_FOUND');
  if (!conversation.can_send) throw new Error('MESSAGING_BLOCKED');

  const result = await db.query(
    `UPDATE message_locations
     SET latitude = $4,
         longitude = $5,
         accuracy_meters = $6,
         updated_at = CURRENT_TIMESTAMP
     WHERE location_id = $1
       AND conversation_id = $2
       AND sender_id = $3
       AND location_type = 'LIVE'
       AND stopped_at IS NULL
       AND expires_at > CURRENT_TIMESTAMP
       AND updated_at <= CURRENT_TIMESTAMP - INTERVAL '5 seconds'
     RETURNING location_id::text AS location_id,
               message_id::text AS message_id,
               latitude, longitude, accuracy_meters,
               expires_at, updated_at`,
    [safeLocationId, safeConversationId, userId, latitude, longitude, accuracy],
  );
  if (result.rows[0]) return { updated: true, location: result.rows[0] };

  const active = await db.query(
    `SELECT 1 FROM message_locations
     WHERE location_id = $1 AND conversation_id = $2 AND sender_id = $3
       AND location_type = 'LIVE' AND stopped_at IS NULL
       AND expires_at > CURRENT_TIMESTAMP
     LIMIT 1`,
    [safeLocationId, safeConversationId, userId],
  );
  if (!active.rows[0]) throw new Error('LOCATION_SHARE_NOT_ACTIVE');
  return { updated: false, throttled: true };
}

/** Stop an owned live-location share without disclosing future coordinates. */
export async function stopDirectMessageLocation(conversationId, locationId, userId) {
  const safeConversationId = normalizeId(conversationId);
  const safeLocationId = normalizeId(locationId);
  if (!safeConversationId || !safeLocationId) throw new Error('INVALID_LOCATION');

  // Stopping a share must remain possible even if either participant has
  // blocked the other. Blocking prevents further updates, not revocation.
  const result = await db.query(
    `UPDATE message_locations ml
     SET stopped_at = COALESCE(ml.stopped_at, CURRENT_TIMESTAMP),
         updated_at = CURRENT_TIMESTAMP
     WHERE ml.location_id = $1
       AND ml.conversation_id = $2
       AND ml.sender_id = $3
       AND ml.location_type = 'LIVE'
       AND EXISTS (
         SELECT 1 FROM conversations c
         JOIN conversation_participants cp
           ON cp.conversation_id = c.conversation_id
          AND cp.user_id = $3
         WHERE c.conversation_id = ml.conversation_id
           AND c.conversation_type = 'DIRECT'
           AND (SELECT COUNT(*) FROM conversation_participants member
                WHERE member.conversation_id = c.conversation_id) = 2
       )
     RETURNING ml.location_id::text AS location_id,
               ml.message_id::text AS message_id,
               ml.latitude, ml.longitude, ml.accuracy_meters,
               ml.expires_at, ml.stopped_at, ml.updated_at`,
    [safeLocationId, safeConversationId, userId],
  );
  if (!result.rows[0]) throw new Error('LOCATION_SHARE_NOT_FOUND');
  return result.rows[0];
}

/** Resolve an attachment only when the requesting user belongs to its direct conversation. */
export async function getDirectMessageMediaForUser(mediaId, userId) {
  const safeMediaId = normalizeId(mediaId);
  if (!safeMediaId) return null;

  const result = await db.query(
    `SELECT
       mm.media_id::text AS media_id,
       mm.message_id::text AS message_id,
       mm.storage_key,
       mm.media_url,
       mm.media_type,
       mm.mime_type,
       mm.file_size::text AS file_size,
       mm.file_name,
       m.conversation_id::text AS conversation_id
     FROM message_media mm
     JOIN messages m ON m.message_id = mm.message_id
     JOIN conversations c
       ON c.conversation_id = m.conversation_id
      AND c.conversation_type = 'DIRECT'
     JOIN conversation_participants cp
       ON cp.conversation_id = c.conversation_id
      AND cp.user_id = $2
     WHERE mm.media_id = $1
       AND m.is_deleted = FALSE
       AND (SELECT COUNT(*) FROM conversation_participants member
            WHERE member.conversation_id = c.conversation_id) = 2
     LIMIT 1`,
    [safeMediaId, userId],
  );

  return result.rows[0] ?? null;
}


/**
 * Send a text message, an attachment-only message, or a message with attachments.
 * @param {string | null} [rawReplyToMessageId=null] Optional message ID being replied to.
 * @param {boolean} [rawIsForwarded=false] Whether this message was forwarded from another conversation.
 */
export async function sendDirectMessage(conversationId, senderId, rawContent, rawAttachments = [], rawReplyToMessageId = null, rawIsForwarded = false) {
  const safeConversationId = normalizeId(conversationId);
  if (!safeConversationId) throw new Error('INVALID_CONVERSATION');

  const attachments = normalizeMessageAttachments(safeConversationId, senderId, rawAttachments);
  const content = String(rawContent ?? '').trim();
  if (!content && attachments.length === 0) throw new Error('EMPTY_MESSAGE');
  if (content.includes('\0') || Array.from(content).length > 10000) {
    throw new Error('INVALID_MESSAGE_CONTENT');
  }

  const client = await pool.connect();
  let messageNotification = null;
  let recipientId = null;

  try {
    await client.query('BEGIN');

    const access = await client.query(
      `SELECT
         recipient.user_id::text AS recipient_id,
         recipient_user.app_status AS recipient_status,
         recipient.is_muted AS recipient_muted,
         EXISTS (
           SELECT 1 FROM blocked_users b
           WHERE (b.blocker_id = $2 AND b.blocked_id = recipient.user_id)
              OR (b.blocker_id = recipient.user_id AND b.blocked_id = $2)
         ) AS blocked
       FROM conversations c
       JOIN conversation_participants mine
         ON mine.conversation_id = c.conversation_id
        AND mine.user_id = $2
       JOIN conversation_participants recipient
         ON recipient.conversation_id = c.conversation_id
        AND recipient.user_id <> $2
       JOIN users recipient_user ON recipient_user.users_id = recipient.user_id
       WHERE c.conversation_id = $1
         AND c.conversation_type = 'DIRECT'
         AND (SELECT COUNT(*) FROM conversation_participants member
              WHERE member.conversation_id = c.conversation_id) = 2
       LIMIT 1
       FOR UPDATE OF c`,
      [safeConversationId, senderId],
    );

    const target = access.rows[0];
    if (!target) throw new Error('CONVERSATION_NOT_FOUND');
    if (target.blocked) throw new Error('MESSAGING_BLOCKED');
    if (target.recipient_status !== 'ACTIVE') throw new Error('RECIPIENT_UNAVAILABLE');
    recipientId = target.recipient_id;

    let replyToMessageId = null;
    if (rawReplyToMessageId !== null && rawReplyToMessageId !== undefined && rawReplyToMessageId !== '') {
      replyToMessageId = normalizeId(rawReplyToMessageId);
      if (!replyToMessageId) throw new Error('INVALID_REPLY_TARGET');

      const replyTarget = await client.query(
        `SELECT message_id
         FROM messages
         WHERE message_id = $1
           AND conversation_id = $2
           AND is_deleted = FALSE
         LIMIT 1
         FOR SHARE`,
        [replyToMessageId, safeConversationId],
      );
      if (!replyTarget.rows[0]) throw new Error('INVALID_REPLY_TARGET');
    }

    const inserted = await client.query(
      `INSERT INTO messages (
         conversation_id, sender_id, content, reply_to_message_id, is_forwarded
       )
       VALUES ($1, $2, $3, $4, $5)
       RETURNING message_id::text AS message_id,
                 conversation_id::text AS conversation_id,
                 sender_id::text AS sender_id,
                 content, reply_to_message_id::text AS reply_to_message_id,
                 is_edited, is_deleted, is_forwarded, created_at, updated_at`,
      [safeConversationId, senderId, content, replyToMessageId, Boolean(rawIsForwarded)],
    );

    const messageId = inserted.rows[0].message_id;

    // Create the recipient's pending receipt atomically with the new message.
    // The recipient's receipt starts pending and is updated as they receive
    // and read the conversation.
    await client.query(
      `INSERT INTO message_receipts (message_id, user_id)
       VALUES ($1, $2)
       ON CONFLICT (message_id, user_id) DO NOTHING`,
      [messageId, recipientId],
    );
    await markDirectMessagesRead(client, safeConversationId, senderId, messageId);

    const savedMedia = [];

    for (const attachment of attachments) {
      const mediaInsert = await client.query(
        `INSERT INTO message_media (
           message_id, storage_key, media_url, media_type,
           mime_type, file_size, file_name
         )
         VALUES ($1, $2, $3, $4, $5, $6, $7)
         RETURNING media_id::text AS media_id`,
        [
          messageId,
          attachment.key,
          '/api/messages/media/pending',
          attachment.mediaType,
          attachment.mimeType,
          attachment.fileSize,
          attachment.fileName,
        ],
      );

      const mediaId = mediaInsert.rows[0].media_id;
      const mediaUrl = `/api/messages/media/${encodeURIComponent(mediaId)}`;
      await client.query(
        `UPDATE message_media SET media_url = $1 WHERE media_id = $2`,
        [mediaUrl, mediaId],
      );

      savedMedia.push({
        media_id: mediaId,
        message_id: messageId,
        media_url: mediaUrl,
        media_type: attachment.mediaType,
        mime_type: attachment.mimeType,
        file_size: String(attachment.fileSize),
        file_name: attachment.fileName,
      });
    }

    await client.query(
      `UPDATE conversations
       SET updated_at = CURRENT_TIMESTAMP
       WHERE conversation_id = $1`,
      [safeConversationId],
    );
    await client.query(
      `UPDATE conversation_participants
       SET last_read_at = CURRENT_TIMESTAMP,
           is_archived = FALSE,
           is_deleted = FALSE
       WHERE conversation_id = $1
         AND user_id = $2`,
      [safeConversationId, senderId],
    );
    await client.query(
      `UPDATE conversation_participants
       SET is_archived = FALSE,
           is_deleted = FALSE
       WHERE conversation_id = $1
         AND user_id = $2`,
      [safeConversationId, recipientId],
    );

    const profile = await client.query(
      `SELECT u.bhid_sub AS sender_sub,
              COALESCE(NULLIF(BTRIM(p.name), ''), 'HavenSocial user') AS sender_name,
              p.preferred_username AS sender_username,
              p.picture AS sender_picture
       FROM users u
       LEFT JOIN bhid_profile_cache p ON p.bhid_sub = u.bhid_sub
       WHERE u.users_id = $1`,
      [senderId],
    );

    // A muted conversation still receives the message and unread count, but
    // suppresses the separate in-app and Web Push notification.
    if (!target.recipient_muted) {
      messageNotification = await createMessageNotification(
        client,
        recipientId,
        senderId,
        safeConversationId,
        messageId,
      );
    }

    await client.query('COMMIT');

    // Push is dispatched only after COMMIT so a notification cannot arrive
    // for a message that was rolled back.
    if (messageNotification) {
      await dispatchNotificationPush(
        messageNotification,
        senderId,
        'message',
        null,
        safeConversationId,
      );
    }

    let replyPreview = null;
    if (replyToMessageId) {
      const replyResult = await db.query(
        `SELECT
           m.message_id::text AS message_id,
           m.content,
           m.is_deleted,
           COALESCE(NULLIF(BTRIM(p.name), ''), 'HavenSocial user') AS sender_name
         FROM messages m
         JOIN users u ON u.users_id = m.sender_id
         LEFT JOIN bhid_profile_cache p ON p.bhid_sub = u.bhid_sub
         WHERE m.message_id = $1
         LIMIT 1`,
        [replyToMessageId],
      );
      replyPreview = replyResult.rows[0] ?? null;
    }

    return {
      ...inserted.rows[0],
      ...profile.rows[0],
      media: savedMedia,
      reply_to: replyPreview,
      reactions: [],
      receipt_delivered_at: null,
      receipt_read_at: null,
    };
  } catch (error) {
    try { await client.query('ROLLBACK'); } catch { /* preserve original error */ }
    throw error;
  } finally {
    client.release();
  }
}


/** Toggle the current user's emoji reaction on a message in a direct conversation. */
export async function toggleDirectMessageReaction(conversationId, messageId, userId, rawEmoji) {
  const safeConversationId = normalizeId(conversationId);
  const safeMessageId = normalizeId(messageId);
  const emoji = String(rawEmoji ?? '');
  if (!safeConversationId || !safeMessageId) throw new Error('INVALID_MESSAGE');
  if (!ALLOWED_MESSAGE_REACTIONS.has(emoji)) throw new Error('INVALID_REACTION');

  const client = await pool.connect();
  try {
    await client.query('BEGIN');

    const messageResult = await client.query(
      `SELECT m.message_id
       FROM messages m
       JOIN conversations c
         ON c.conversation_id = m.conversation_id
        AND c.conversation_type = 'DIRECT'
       JOIN conversation_participants cp
         ON cp.conversation_id = c.conversation_id
        AND cp.user_id = $3
       WHERE m.message_id = $1
         AND m.conversation_id = $2
         AND m.is_deleted = FALSE
         AND (SELECT COUNT(*) FROM conversation_participants member
              WHERE member.conversation_id = c.conversation_id) = 2
       LIMIT 1
       FOR UPDATE OF m`,
      [safeMessageId, safeConversationId, userId],
    );
    if (!messageResult.rows[0]) throw new Error('MESSAGE_NOT_FOUND');

    // The live production schema uses reaction_id as its primary key and
    // UNIQUE (message_id, user_id, emoji). It does not have a unique
    // constraint on (message_id, user_id), so an ON CONFLICT target using
    // those two columns is invalid (PostgreSQL 42P10).
    // Locking the parent message above serializes reaction changes for this
    // message. Delete this user's prior reaction(s), then insert the new one.
    const currentResult = await client.query(
      `SELECT EXISTS (
         SELECT 1
         FROM message_reactions
         WHERE message_id = $1
           AND user_id = $2
           AND emoji = $3
       ) AS already_selected`,
      [safeMessageId, userId, emoji],
    );
    const alreadySelected = Boolean(currentResult.rows[0]?.already_selected);

    await client.query(
      `DELETE FROM message_reactions
       WHERE message_id = $1 AND user_id = $2`,
      [safeMessageId, userId],
    );

    // Tapping the currently selected emoji removes it. Selecting another
    // emoji replaces the prior reaction, preserving one active emoji/user.
    if (!alreadySelected) {
      await client.query(
        `INSERT INTO message_reactions (message_id, user_id, emoji)
         VALUES ($1, $2, $3)`,
        [safeMessageId, userId, emoji],
      );
    }

    await client.query('COMMIT');
  } catch (error) {
    try { await client.query('ROLLBACK'); } catch { /* preserve original error */ }
    throw error;
  } finally {
    client.release();
  }

  const result = await db.query(
    `SELECT
       emoji,
       COUNT(*)::int AS count,
       BOOL_OR(user_id = $2) AS reacted_by_me
     FROM message_reactions
     WHERE message_id = $1
     GROUP BY emoji
     ORDER BY COUNT(*) DESC, emoji ASC`,
    [safeMessageId, userId],
  );

  return result.rows.map((row) => ({
    emoji: row.emoji,
    count: Number(row.count),
    reacted_by_me: Boolean(row.reacted_by_me),
  }));
}

/**
 * Edit the text of an owned, non-deleted text-only message in a direct conversation.
 * @param {string | number} conversationId
 * @param {string | number} messageId
 * @param {string | number} userId
 * @param {string} rawContent
 */
export async function editDirectMessage(conversationId, messageId, userId, rawContent) {
  const safeConversationId = normalizeId(conversationId);
  const safeMessageId = normalizeId(messageId);
  const content = typeof rawContent === 'string' ? rawContent.trim() : '';
  if (!safeConversationId || !safeMessageId) throw new Error('INVALID_MESSAGE');
  if (!content || content.length > 10000) throw new Error('INVALID_MESSAGE_CONTENT');

  const result = await db.query(
    `UPDATE messages m
     SET content = $4,
         is_edited = TRUE,
         updated_at = CURRENT_TIMESTAMP
     WHERE m.message_id = $1
       AND m.conversation_id = $2
       AND m.sender_id = $3
       AND m.is_deleted = FALSE
       AND EXISTS (
         SELECT 1 FROM conversations c
         JOIN conversation_participants cp
           ON cp.conversation_id = c.conversation_id AND cp.user_id = $3
         WHERE c.conversation_id = m.conversation_id
           AND c.conversation_type = 'DIRECT'
           AND (SELECT COUNT(*) FROM conversation_participants member
                WHERE member.conversation_id = c.conversation_id) = 2
       )
       AND NOT EXISTS (SELECT 1 FROM message_locations ml WHERE ml.message_id = m.message_id)
     RETURNING m.message_id::text AS message_id,
               m.conversation_id::text AS conversation_id,
               m.sender_id::text AS sender_id,
               m.content, m.is_edited, m.is_deleted, m.updated_at`,
    [safeMessageId, safeConversationId, userId, content],
  );
  if (!result.rows[0]) return null;

  await db.query(
    `UPDATE conversations SET updated_at = CURRENT_TIMESTAMP WHERE conversation_id = $1`,
    [safeConversationId],
  );
  return result.rows[0];
}

/** Soft-delete a direct message for both participants. Only its sender may delete it. */
export async function deleteDirectMessage(conversationId, messageId, userId) {
  const safeConversationId = normalizeId(conversationId);
  const safeMessageId = normalizeId(messageId);
  if (!safeConversationId || !safeMessageId) throw new Error('INVALID_MESSAGE');

  const client = await pool.connect();
  try {
    await client.query('BEGIN');

    const deleted = await client.query(
      `UPDATE messages m
       SET is_deleted = TRUE,
           content = NULL,
           updated_at = CURRENT_TIMESTAMP
       WHERE m.message_id = $1
         AND m.conversation_id = $2
         AND m.sender_id = $3
         AND m.is_deleted = FALSE
         AND EXISTS (
           SELECT 1
           FROM conversations c
           JOIN conversation_participants cp
             ON cp.conversation_id = c.conversation_id
            AND cp.user_id = $3
           WHERE c.conversation_id = m.conversation_id
             AND c.conversation_type = 'DIRECT'
             AND (SELECT COUNT(*) FROM conversation_participants member
                  WHERE member.conversation_id = c.conversation_id) = 2
         )
       RETURNING m.message_id::text AS message_id`,
      [safeMessageId, safeConversationId, userId],
    );

    if (!deleted.rows[0]) {
      await client.query('ROLLBACK');
      return false;
    }

    await client.query(
      `DELETE FROM message_reactions WHERE message_id = $1`,
      [safeMessageId],
    );
    await client.query(
      `DELETE FROM message_pins WHERE message_id = $1`,
      [safeMessageId],
    );
    await client.query(
      `UPDATE conversations SET updated_at = CURRENT_TIMESTAMP WHERE conversation_id = $1`,
      [safeConversationId],
    );

    await client.query(
      `UPDATE message_locations
       SET latitude = NULL, longitude = NULL, accuracy_meters = NULL,
           stopped_at = COALESCE(stopped_at, CURRENT_TIMESTAMP),
           updated_at = CURRENT_TIMESTAMP
       WHERE message_id = $1`,
      [safeMessageId],
    );

    await client.query('COMMIT');
    return true;
  } catch (error) {
    try { await client.query('ROLLBACK'); } catch { /* preserve original error */ }
    throw error;
  } finally {
    client.release();
  }
}

export async function updateDirectConversationPreference(
  conversationId,
  userId,
  action,
  enabled,
) {
  const safeConversationId = normalizeId(conversationId);
  if (!safeConversationId) throw new Error('INVALID_CONVERSATION');
  const client = await pool.connect();

  try {
    await client.query('BEGIN');
    const membership = await client.query(
      `SELECT theirs.user_id::text AS other_user_id
       FROM conversations c
       JOIN conversation_participants mine
         ON mine.conversation_id = c.conversation_id
        AND mine.user_id = $2
       JOIN conversation_participants theirs
         ON theirs.conversation_id = c.conversation_id
        AND theirs.user_id <> $2
       WHERE c.conversation_id = $1
         AND c.conversation_type = 'DIRECT'
         AND (SELECT COUNT(*) FROM conversation_participants member
              WHERE member.conversation_id = c.conversation_id) = 2
       LIMIT 1
       FOR UPDATE OF mine`,
      [safeConversationId, userId],
    );
    const otherUserId = membership.rows[0]?.other_user_id;
    if (!otherUserId) throw new Error('CONVERSATION_NOT_FOUND');

    if (action === 'block') {
      if (enabled) {
        await client.query(
          `INSERT INTO blocked_users (blocker_id, blocked_id)
           SELECT $1, $2
           WHERE NOT EXISTS (
             SELECT 1 FROM blocked_users
             WHERE blocker_id = $1 AND blocked_id = $2
           )
           ON CONFLICT DO NOTHING`,
          [userId, otherUserId],
        );
      } else {
        await client.query(
          `DELETE FROM blocked_users
           WHERE blocker_id = $1 AND blocked_id = $2`,
          [userId, otherUserId],
        );
      }
    } else {
      const columns = {
        mute: 'is_muted',
        pin: 'is_pinned',
        archive: 'is_archived',
        delete: 'is_deleted',
      };
      if (!Object.prototype.hasOwnProperty.call(columns, action)) {
        throw new Error('INVALID_CONVERSATION_ACTION');
      }
      const column = columns[action];
      await client.query(
        `UPDATE conversation_participants
         SET ${column} = $1
         WHERE conversation_id = $2 AND user_id = $3`,
        [Boolean(enabled), safeConversationId, userId],
      );
    }

    await client.query('COMMIT');
    return true;
  } catch (error) {
    try { await client.query('ROLLBACK'); } catch { /* preserve original */ }
    throw error;
  } finally {
    client.release();
  }
}

export async function setDirectMessagePinned(conversationId, messageId, userId, pinned) {
  const safeConversationId = normalizeId(conversationId);
  const safeMessageId = normalizeId(messageId);
  if (!safeConversationId || !safeMessageId) throw new Error('INVALID_MESSAGE');

  if (pinned) {
    const result = await db.query(
      `INSERT INTO message_pins (message_id, user_id)
       SELECT m.message_id, $3
       FROM messages m
       JOIN conversations c
         ON c.conversation_id = m.conversation_id
        AND c.conversation_type = 'DIRECT'
       JOIN conversation_participants cp
         ON cp.conversation_id = m.conversation_id
        AND cp.user_id = $3
       WHERE m.message_id = $1
         AND m.conversation_id = $2
         AND m.is_deleted = FALSE
         AND (SELECT COUNT(*) FROM conversation_participants member
              WHERE member.conversation_id = c.conversation_id) = 2
       ON CONFLICT (message_id, user_id) DO NOTHING
       RETURNING message_id::text AS message_id`,
      [safeMessageId, safeConversationId, userId],
    );
    if (!result.rows[0]) {
      const existing = await db.query(
        `SELECT 1
         FROM messages m
        JOIN conversations c
          ON c.conversation_id = m.conversation_id
         AND c.conversation_type = 'DIRECT'
         JOIN conversation_participants cp
           ON cp.conversation_id = m.conversation_id
          AND cp.user_id = $3
         WHERE m.message_id = $1
           AND m.conversation_id = $2
           AND m.is_deleted = FALSE
           AND (SELECT COUNT(*) FROM conversation_participants member
                WHERE member.conversation_id = c.conversation_id) = 2`,
        [safeMessageId, safeConversationId, userId],
      );
      if (!existing.rows[0]) throw new Error('MESSAGE_NOT_FOUND');
    }
  } else {
    await db.query(
      `DELETE FROM message_pins pin
       USING messages m, conversation_participants cp, conversations c
       WHERE pin.message_id = m.message_id
         AND c.conversation_id = m.conversation_id
         AND c.conversation_type = 'DIRECT'
         AND cp.conversation_id = m.conversation_id
         AND cp.user_id = $3
         AND m.message_id = $1
         AND m.conversation_id = $2
         AND (SELECT COUNT(*) FROM conversation_participants member
              WHERE member.conversation_id = c.conversation_id) = 2
         AND pin.user_id = $3`,
      [safeMessageId, safeConversationId, userId],
    );
  }
  return Boolean(pinned);
}

export async function scheduleDirectMessage(conversationId, senderId, rawContent, scheduledAt) {
  const safeConversationId = normalizeId(conversationId);
  const content = String(rawContent ?? '').trim();
  const date = scheduledAt instanceof Date ? scheduledAt : new Date(scheduledAt);
  if (!safeConversationId) throw new Error('INVALID_CONVERSATION');
  if (!content) throw new Error('EMPTY_MESSAGE');
  if (content.includes('\0') || Array.from(content).length > 10000) {
    throw new Error('INVALID_MESSAGE_CONTENT');
  }
  if (Number.isNaN(date.getTime()) || date.getTime() <= Date.now()) {
    throw new Error('INVALID_SCHEDULE_TIME');
  }

  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const access = await client.query(
      `SELECT recipient.user_id::text AS recipient_id,
              sender_user.app_status AS sender_status,
              recipient_user.app_status AS recipient_status,
              EXISTS (
                SELECT 1 FROM blocked_users b
                WHERE (b.blocker_id = mine.user_id AND b.blocked_id = recipient.user_id)
                   OR (b.blocker_id = recipient.user_id AND b.blocked_id = mine.user_id)
              ) AS blocked
       FROM conversations c
       JOIN conversation_participants mine
         ON mine.conversation_id = c.conversation_id
        AND mine.user_id = $2
       JOIN conversation_participants recipient
         ON recipient.conversation_id = c.conversation_id
        AND recipient.user_id <> $2
       JOIN users sender_user
         ON sender_user.users_id = mine.user_id
       JOIN users recipient_user
         ON recipient_user.users_id = recipient.user_id
       WHERE c.conversation_id = $1
         AND c.conversation_type = 'DIRECT'
         AND (SELECT COUNT(*) FROM conversation_participants member
              WHERE member.conversation_id = c.conversation_id) = 2
       LIMIT 1
       FOR UPDATE OF c`,
      [safeConversationId, senderId],
    );
    const target = access.rows[0];
    if (!target) throw new Error('CONVERSATION_NOT_FOUND');
    if (target.blocked) throw new Error('MESSAGING_BLOCKED');
    if (target.sender_status !== 'ACTIVE' || target.recipient_status !== 'ACTIVE') {
      throw new Error('RECIPIENT_UNAVAILABLE');
    }

    const result = await client.query(
      `INSERT INTO scheduled_direct_messages (
         conversation_id, sender_id, content, scheduled_at
       )
       VALUES ($1, $2, $3, $4)
       RETURNING scheduled_message_id::text AS scheduled_message_id, scheduled_at`,
      [safeConversationId, senderId, content, date],
    );
    await client.query('COMMIT');
    return result.rows[0];
  } catch (error) {
    try { await client.query('ROLLBACK'); } catch { /* preserve original */ }
    throw error;
  } finally {
    client.release();
  }
}

/**

 * Mark all messages visible at the time of this database statement as read.

 * @param {string | number} conversationId

 * @param {string | number} userId

 * @param {string | Date | null} [_readThrough=null]

 */

export async function markDirectConversationRead(conversationId, userId, readThroughMessageId = null) {
  const safeConversationId = normalizeId(conversationId);
  const safeUserId = normalizeId(userId);
  const safeReadThrough = readThroughMessageId == null || readThroughMessageId === ''
    ? null
    : normalizeId(readThroughMessageId);
  if (!safeConversationId || !safeUserId || (readThroughMessageId != null && readThroughMessageId !== '' && !safeReadThrough)) {
    return false;
  }

  const client = await pool.connect();
  try {
    await client.query('BEGIN');

    const membership = await client.query(
      `SELECT
         cp.user_id,
         (
           SELECT other.user_id
           FROM conversation_participants other
           WHERE other.conversation_id = c.conversation_id
             AND other.user_id <> cp.user_id
           LIMIT 1
         )::text AS other_user_id
       FROM conversations c
       JOIN conversation_participants cp
         ON cp.conversation_id = c.conversation_id
        AND cp.user_id = $2
       WHERE c.conversation_id = $1
         AND c.conversation_type = 'DIRECT'
         AND (SELECT COUNT(*) FROM conversation_participants member
              WHERE member.conversation_id = c.conversation_id) = 2
       LIMIT 1
       FOR UPDATE OF cp`,
      [safeConversationId, safeUserId],
    );
    if (!membership.rows[0]) {
      await client.query('ROLLBACK');
      return false;
    }

    await client.query(
      `SELECT pg_advisory_xact_lock(
         hashtextextended(CONCAT_WS(':', $1::text, $2::text, $3::text), 0)
       )`,
      [safeUserId, membership.rows[0].other_user_id, safeConversationId],
    );

    if (safeReadThrough) {
      const target = await client.query(
        `SELECT message_id::text AS message_id, created_at
         FROM messages
         WHERE message_id = $1
           AND conversation_id = $2
         LIMIT 1
         FOR SHARE`,
        [safeReadThrough, safeConversationId],
      );
      if (!target.rows[0]) {
        await client.query('ROLLBACK');
        return false;
      }

      await markDirectMessagesRead(
        client,
        safeConversationId,
        safeUserId,
        safeReadThrough,
      );

      await client.query(
        `UPDATE conversation_participants cp
         SET last_read_at = GREATEST(
               COALESCE(cp.last_read_at, cp.joined_at),
               $3::timestamptz
             ),
             is_archived = FALSE
         WHERE cp.conversation_id = $1
           AND cp.user_id = $2`,
        [safeConversationId, safeUserId, target.rows[0].created_at],
      );
    } else {
      // An empty conversation has nothing to receipt; still unarchive it.
      await client.query(
        `UPDATE conversation_participants
         SET is_archived = FALSE
         WHERE conversation_id = $1 AND user_id = $2`,
        [safeConversationId, safeUserId],
      );
    }

    await client.query('COMMIT');
    return true;
  } catch (error) {
    try { await client.query('ROLLBACK'); } catch { /* preserve original error */ }
    throw error;
  } finally {
    client.release();
  }
}



export async function publishDueScheduledDirectMessages(limit = 100) {
  const safeLimit = Math.min(Math.max(Number(limit) || 100, 1), 100);
  const client = await pool.connect();
  const notifications = [];
  let published = 0;
  let cancelled = 0;

  try {
    await client.query('BEGIN');
    const due = await client.query(
      `SELECT
         scheduled.scheduled_message_id::text AS scheduled_message_id,
         scheduled.conversation_id::text AS conversation_id,
         scheduled.sender_id::text AS sender_id,
         scheduled.content,
         recipient.user_id::text AS recipient_id,
         recipient.is_muted AS recipient_muted,
         (sender_user.app_status = 'ACTIVE'
           AND recipient_user.app_status = 'ACTIVE'
           AND NOT EXISTS (
             SELECT 1 FROM blocked_users b
             WHERE (b.blocker_id = scheduled.sender_id AND b.blocked_id = recipient.user_id)
                OR (b.blocker_id = recipient.user_id AND b.blocked_id = scheduled.sender_id)
           )) AS can_send
       FROM scheduled_direct_messages scheduled
       JOIN conversations c
         ON c.conversation_id = scheduled.conversation_id
        AND c.conversation_type = 'DIRECT'
       JOIN conversation_participants sender_state
         ON sender_state.conversation_id = c.conversation_id
        AND sender_state.user_id = scheduled.sender_id
       JOIN users sender_user
         ON sender_user.users_id = scheduled.sender_id
       JOIN conversation_participants recipient
         ON recipient.conversation_id = c.conversation_id
        AND recipient.user_id <> scheduled.sender_id
       JOIN users recipient_user
         ON recipient_user.users_id = recipient.user_id
       WHERE scheduled.sent_at IS NULL
         AND scheduled.cancelled_at IS NULL
         AND scheduled.scheduled_at <= CURRENT_TIMESTAMP
       ORDER BY scheduled.scheduled_at, scheduled.scheduled_message_id
       LIMIT $1
       FOR UPDATE OF scheduled SKIP LOCKED`,
      [safeLimit],
    );

    for (const item of due.rows) {
      if (!item.can_send) {
        await client.query(
          `UPDATE scheduled_direct_messages
           SET cancelled_at = CURRENT_TIMESTAMP
           WHERE scheduled_message_id = $1`,
          [item.scheduled_message_id],
        );
        cancelled += 1;
        continue;
      }

      const inserted = await client.query(
        `INSERT INTO messages (conversation_id, sender_id, content)
         VALUES ($1, $2, $3)
         RETURNING message_id::text AS message_id`,
        [item.conversation_id, item.sender_id, item.content],
      );
      const messageId = inserted.rows[0].message_id;
      await client.query(
        `INSERT INTO message_receipts (message_id, user_id)
         VALUES ($1, $2)
         ON CONFLICT (message_id, user_id) DO NOTHING`,
        [messageId, item.recipient_id],
      );
      await markDirectMessagesRead(
        client,
        item.conversation_id,
        item.sender_id,
        messageId,
      );
      await client.query(
        `UPDATE conversations
         SET updated_at = CURRENT_TIMESTAMP
         WHERE conversation_id = $1`,
        [item.conversation_id],
      );
      await client.query(
        `UPDATE conversation_participants
         SET is_archived = FALSE, is_deleted = FALSE
         WHERE conversation_id = $1
           AND user_id = ANY($2::bigint[])`,
        [item.conversation_id, [item.sender_id, item.recipient_id]],
      );
      await client.query(
        `UPDATE scheduled_direct_messages
         SET sent_at = CURRENT_TIMESTAMP, delivered_message_id = $2
         WHERE scheduled_message_id = $1`,
        [item.scheduled_message_id, messageId],
      );

      if (!item.recipient_muted) {
        const notification = await createMessageNotification(
          client,
          item.recipient_id,
          item.sender_id,
          item.conversation_id,
          messageId,
        );
        if (notification) notifications.push(notification);
      }
      published += 1;
    }

    await client.query('COMMIT');
  } catch (error) {
    try { await client.query('ROLLBACK'); } catch { /* preserve original */ }
    throw error;
  } finally {
    client.release();
  }

  await Promise.allSettled(notifications.map((notification) =>
    dispatchNotificationPush(
      notification,
      String(notification.actor_id),
      'message',
      null,
      String(notification.conversation_id),
    ),
  ));
  return { published, cancelled };
}

/** Count unread direct messages for the navigation badge. */
export async function getUnreadMessageCount(userId) {
  const result = await db.query(
    `SELECT COUNT(*)::int AS count
     FROM messages m
     JOIN conversation_participants cp
       ON cp.conversation_id = m.conversation_id
      AND cp.user_id = $1
     JOIN conversations c
       ON c.conversation_id = m.conversation_id
      AND c.conversation_type = 'DIRECT'
     LEFT JOIN message_receipts receipt
       ON receipt.message_id = m.message_id
      AND receipt.user_id = cp.user_id
     WHERE m.sender_id <> $1
       AND m.is_deleted = FALSE
       AND cp.is_archived = FALSE
       AND cp.is_deleted = FALSE
       AND (
         (receipt.message_id IS NOT NULL AND receipt.read_at IS NULL)
         OR (
           receipt.message_id IS NULL
           AND m.created_at > COALESCE(cp.last_read_at, cp.joined_at)
         )
       )`,
    [userId],
  );
  return Number(result.rows[0]?.count ?? 0);
}


/** Refresh the current user's message-presence heartbeat. */
export async function touchDirectMessagePresence(userId) {
  const safeUserId = normalizeId(userId);
  if (!safeUserId) throw new Error('INVALID_USER');

  await db.query(
    `INSERT INTO message_user_presence (user_id, last_seen_at)
     VALUES ($1, CURRENT_TIMESTAMP)
     ON CONFLICT (user_id)
     DO UPDATE SET last_seen_at = EXCLUDED.last_seen_at`,
    [safeUserId],
  );
  return true;
}

/**
 * Set or clear a short-lived direct-message activity state.
 * @param {string | number} conversationId
 * @param {string | number} userId
 * @param {'TYPING' | 'RECORDING' | 'ATTACHING' | null} rawActivity
 * @param {number | null} [rawProgress=null]
 */
export async function setDirectConversationActivityState(
  conversationId, userId, rawActivity, rawProgress = null,
) {
  const safeConversationId = normalizeId(conversationId);
  const safeUserId = normalizeId(userId);
  if (!safeConversationId || !safeUserId) throw new Error('INVALID_CONVERSATION');

  const activity = rawActivity == null ? null : String(rawActivity).toUpperCase();
  const allowed = new Set(['TYPING', 'RECORDING', 'ATTACHING']);
  if (activity !== null && !allowed.has(activity)) throw new Error('INVALID_ACTIVITY');
  const progress = rawProgress == null ? null : Number(rawProgress);
  if (progress !== null && (!Number.isInteger(progress) || progress < 0 || progress > 100)) {
    throw new Error('INVALID_ACTIVITY_PROGRESS');
  }

  const conversation = await getDirectConversationForUser(safeConversationId, safeUserId);
  if (!conversation) throw new Error('CONVERSATION_NOT_FOUND');
  if (!conversation.can_send) throw new Error('MESSAGING_BLOCKED');

  if (activity === null) {
    await db.query(
      `DELETE FROM message_typing_states
       WHERE conversation_id = $1 AND user_id = $2`,
      [safeConversationId, safeUserId],
    );
  } else {
    await db.query(
      `INSERT INTO message_typing_states (
         conversation_id, user_id, expires_at, updated_at, activity_type, progress
       )
       VALUES ($1, $2, CURRENT_TIMESTAMP + INTERVAL '8 seconds', CURRENT_TIMESTAMP, $3, $4)
       ON CONFLICT (conversation_id, user_id)
       DO UPDATE SET
         expires_at = EXCLUDED.expires_at,
         updated_at = CURRENT_TIMESTAMP,
         activity_type = EXCLUDED.activity_type,
         progress = EXCLUDED.progress`,
      [safeConversationId, safeUserId, activity, progress],
    );
  }
  return true;
}

/** Compatibility wrapper for existing typing-only callers. */
export async function setDirectConversationTypingState(conversationId, userId, isTyping) {
  return setDirectConversationActivityState(
    conversationId, userId, isTyping ? 'TYPING' : null, null,
  );
}

/** Read the other participant's message presence and non-expired typing state. */
export async function getDirectConversationPresence(conversationId, userId) {
  const safeConversationId = normalizeId(conversationId);
  const safeUserId = normalizeId(userId);
  if (!safeConversationId || !safeUserId) return null;

  const conversation = await getDirectConversationForUser(safeConversationId, safeUserId);
  if (!conversation) return null;

  // Do not expose presence details when either participant has blocked the other.
  if (!conversation.can_send) {
    return {
      is_online: false,
      is_typing: false,
      activity: null,
      progress: null,
      last_seen_at: null,
    };
  }

  const result = await db.query(
    `SELECT
       presence.last_seen_at,
       COALESCE(
         presence.last_seen_at >= CURRENT_TIMESTAMP - INTERVAL '75 seconds',
         FALSE
       ) AS is_online,
       COALESCE(activity.activity_type = 'TYPING', FALSE) AS is_typing,
       activity.activity_type,
       activity.progress
     FROM conversation_participants other
     LEFT JOIN message_user_presence presence
       ON presence.user_id = other.user_id
     LEFT JOIN message_typing_states activity
       ON activity.conversation_id = $1
      AND activity.user_id = other.user_id
      AND activity.expires_at > CURRENT_TIMESTAMP
     WHERE other.conversation_id = $1
       AND other.user_id <> $2
     LIMIT 1`,
    [safeConversationId, safeUserId],
  );

  const row = result.rows[0];
  if (!row) return null;

  return {
    is_online: Boolean(row.is_online),
    is_typing: Boolean(row.is_typing),
    activity: row.activity_type ?? null,
    progress: row.progress == null ? null : Number(row.progress),
    last_seen_at: row.last_seen_at ?? null,
  };
}
