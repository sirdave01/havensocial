import { db, pool } from './db.js';
import { sendUserPushNotification } from './push-notification.js';

/**
 * Retrieve the unread notification count for a user.
 * An optional transaction client can be supplied.
 *
 * @param {number|string} userId
 * @param {import('pg').PoolClient|null} [client]
 */
const getUnreadNotificationCount = async (userId, client = null) => {
  const executor = client || db;

  const result = await executor.query(
    `SELECT COUNT(*)::int AS count
     FROM notifications
     WHERE user_id = $1
       AND read = FALSE`,
    [userId],
  );

  return Number(result.rows[0]?.count ?? 0);
};

/**
 * Dispatch Web Push for an already-persisted notification.
 *
 * @param {Record<string, unknown>|null} notification
 * @param {number|string|null} actorId
 * @param {string} type
 * @param {number|string|null} [tweetId]
 * @param {number|string|null} [conversationId]
 * @param {number|null} [badgeCount]
 * @param {string|null} [callReference]
 */
const dispatchNotificationPush = async (
  notification,
  actorId,
  type,
  tweetId = null,
  conversationId = null,
  badgeCount = null,
  callReference = null,
) => {
  if (!notification) return { delivered: 0, skipped: true };

  return sendUserPushNotification({
    userId: notification.user_id,
    actorId,
    type,
    tweetId,
    conversationId,
    notificationId: notification.notifications_id,
    badgeCount,
    callReference,
  });
};

/**
 * Create a notification for a recipient.
 * Self-notifications are ignored. An optional transaction client can be
 * supplied by callers that need the notification in the same transaction.
 *
 * @param {number|string} userId
 * @param {number|string|null} actorId
 * @param {string} type
 * @param {number|string|null} [tweetId]
 * @param {import('pg').PoolClient|null} [client]
 * @param {{deferPush?: boolean}} [options]
 */
const createNotification = async (
  userId,
  actorId,
  type,
  tweetId = null,
  client = null,
  options = {},
) => {
  if (actorId != null && String(userId) === String(actorId)) return null;

  const query = `
    INSERT INTO notifications (user_id, actor_id, type, tweet_id)
    SELECT recipient.users_id, actor.users_id, $3, $4
    FROM users recipient
    LEFT JOIN users actor ON actor.users_id = $2
    WHERE recipient.users_id = $1
      AND recipient.app_status = 'ACTIVE'
      AND ($2::bigint IS NULL OR actor.app_status = 'ACTIVE')
      AND ($2::bigint IS NULL OR recipient.users_id <> actor.users_id)
    RETURNING *;
  `;

  const executor = client || db;
  const result = await executor.query(query, [
    userId,
    actorId,
    type,
    tweetId,
  ]);

  const notification = result.rows[0] ?? null;

  if (notification && !options.deferPush) {
    // Use the same executor so an uncommitted notification is included
    // in the count when the caller supplied a transaction client.
    const badgeCount = await getUnreadNotificationCount(
      userId,
      executor === db ? null : executor,
    );

    await dispatchNotificationPush(
      notification,
      actorId,
      type,
      tweetId,
      null,
      badgeCount,
    );
  }

  return notification;
};

/**
 * Insert a message notification using the caller's message transaction.
 * Recipients receive one notification per sender/conversation while a prior
 * notified message from that sender remains unread.
 *
 * @param {import('pg').PoolClient} client
 * @param {number|string} recipientId
 * @param {number|string} actorId
 * @param {number|string} conversationId
 * @param {number|string} messageId
 */
const createMessageNotification = async (
  client,
  recipientId,
  actorId,
  conversationId,
  messageId,
) => {
  if (String(recipientId) === String(actorId)) return null;

  // Serialize this sender/recipient/conversation pair to prevent duplicate
  // notifications while concurrent messages are being committed.
  await client.query(
    `SELECT pg_advisory_xact_lock(
       hashtextextended(CONCAT_WS(':', $1::text, $2::text, $3::text), 0)
     )`,
    [recipientId, actorId, conversationId],
  );

  const result = await client.query(
    `INSERT INTO notifications (
       user_id, actor_id, type, conversation_id, message_id
     )
     SELECT recipient.users_id, actor.users_id, 'message', $3, $4
     FROM users recipient
     JOIN users actor ON actor.users_id = $2
     WHERE recipient.users_id = $1
       AND recipient.app_status = 'ACTIVE'
       AND actor.app_status = 'ACTIVE'
       AND recipient.users_id <> actor.users_id
       AND NOT EXISTS (
         SELECT 1
         FROM notifications previous
         JOIN messages previous_message
           ON previous_message.message_id = previous.message_id
         LEFT JOIN message_receipts previous_receipt
           ON previous_receipt.message_id = previous_message.message_id
          AND previous_receipt.user_id = recipient.users_id
         LEFT JOIN conversation_participants read_state
           ON read_state.conversation_id = previous.conversation_id
          AND read_state.user_id = recipient.users_id
         WHERE previous.user_id = recipient.users_id
           AND previous.actor_id = actor.users_id
           AND previous.type IN ('message', 'message_reminder')
           AND previous.conversation_id = $3
           AND previous.message_id < $4
           AND previous_message.sender_id = actor.users_id
           AND previous_message.is_deleted = FALSE
           AND (
             (previous_receipt.message_id IS NOT NULL AND previous_receipt.read_at IS NULL)
             OR (
               previous_receipt.message_id IS NULL
               AND previous_message.created_at >
                 COALESCE(read_state.last_read_at, read_state.joined_at)
             )
           )
       )
     ON CONFLICT (user_id, message_id)
       WHERE type = 'message' AND message_id IS NOT NULL
       DO NOTHING
     RETURNING *`,
    [recipientId, actorId, conversationId, messageId],
  );

  return result.rows[0] ?? null;
};

/**
 * Create reminders for message notifications that have remained unread for
 * two hours. The scheduler calls this every five minutes.
 *
 * @param {number} [limit]
 * @returns {Promise<Array<Record<string, unknown>>>}
 */
const createDueMessageReminders = async (limit = 100) => {
  const safeLimit = Number.isInteger(limit)
    ? Math.min(Math.max(limit, 1), 500)
    : 100;
  const client = await pool.connect();

  try {
    await client.query('BEGIN');

    const candidates = await client.query(
      `SELECT
         n.notifications_id::text AS notification_id,
         n.user_id::text AS user_id,
         n.actor_id::text AS actor_id,
         n.conversation_id::text AS conversation_id,
         n.message_id::text AS message_id
       FROM notifications n
       JOIN messages notified_message
         ON notified_message.message_id = n.message_id
        AND notified_message.conversation_id = n.conversation_id
        AND notified_message.sender_id = n.actor_id
       JOIN conversation_participants recipient_state
         ON recipient_state.conversation_id = n.conversation_id
        AND recipient_state.user_id = n.user_id
        AND recipient_state.is_archived = FALSE
        AND recipient_state.is_deleted = FALSE
        AND recipient_state.is_muted = FALSE
       JOIN users recipient
         ON recipient.users_id = n.user_id
        AND recipient.app_status = 'ACTIVE'
       JOIN users actor
         ON actor.users_id = n.actor_id
        AND actor.app_status = 'ACTIVE'
       LEFT JOIN message_receipts notified_receipt
         ON notified_receipt.message_id = notified_message.message_id
        AND notified_receipt.user_id = n.user_id
       WHERE n.type IN ('message', 'message_reminder')
         AND n.message_id IS NOT NULL
         AND n.actor_id IS NOT NULL
         AND n.created_at <= CURRENT_TIMESTAMP - INTERVAL '2 hours'
         AND notified_message.is_deleted = FALSE
         AND (
           (notified_receipt.message_id IS NOT NULL AND notified_receipt.read_at IS NULL)
           OR (
             notified_receipt.message_id IS NULL
             AND notified_message.created_at >
               COALESCE(recipient_state.last_read_at, recipient_state.joined_at)
           )
         )
         AND NOT EXISTS (
           SELECT 1
           FROM notifications newer
           WHERE newer.user_id = n.user_id
             AND newer.actor_id = n.actor_id
             AND newer.conversation_id = n.conversation_id
             AND newer.type IN ('message', 'message_reminder')
             AND (
               newer.created_at > n.created_at
               OR (
                 newer.created_at = n.created_at
                 AND newer.notifications_id > n.notifications_id
               )
             )
         )
       ORDER BY n.created_at ASC, n.notifications_id ASC
       LIMIT $1`,
      [safeLimit],
    );

    const reminders = [];
    for (const candidate of candidates.rows) {
      await client.query(
        `SELECT pg_advisory_xact_lock(
           hashtextextended(CONCAT_WS(':', $1::text, $2::text, $3::text), 0)
         )`,
        [candidate.user_id, candidate.actor_id, candidate.conversation_id],
      );

      const stillDue = await client.query(
        `SELECT n.notifications_id
         FROM notifications n
         JOIN messages notified_message
           ON notified_message.message_id = n.message_id
          AND notified_message.conversation_id = n.conversation_id
          AND notified_message.sender_id = n.actor_id
         JOIN conversation_participants recipient_state
           ON recipient_state.conversation_id = n.conversation_id
          AND recipient_state.user_id = n.user_id
          AND recipient_state.is_archived = FALSE
          AND recipient_state.is_deleted = FALSE
          AND recipient_state.is_muted = FALSE
         JOIN users recipient
           ON recipient.users_id = n.user_id
          AND recipient.app_status = 'ACTIVE'
         JOIN users actor
           ON actor.users_id = n.actor_id
          AND actor.app_status = 'ACTIVE'
         LEFT JOIN message_receipts notified_receipt
           ON notified_receipt.message_id = notified_message.message_id
          AND notified_receipt.user_id = n.user_id
         WHERE n.notifications_id = $1
           AND n.created_at <= CURRENT_TIMESTAMP - INTERVAL '2 hours'
           AND notified_message.is_deleted = FALSE
           AND (
             (notified_receipt.message_id IS NOT NULL AND notified_receipt.read_at IS NULL)
             OR (
               notified_receipt.message_id IS NULL
               AND notified_message.created_at >
                 COALESCE(recipient_state.last_read_at, recipient_state.joined_at)
             )
           )
           AND NOT EXISTS (
             SELECT 1
             FROM notifications newer
             WHERE newer.user_id = n.user_id
               AND newer.actor_id = n.actor_id
               AND newer.conversation_id = n.conversation_id
               AND newer.type IN ('message', 'message_reminder')
               AND (
                 newer.created_at > n.created_at
                 OR (
                   newer.created_at = n.created_at
                   AND newer.notifications_id > n.notifications_id
                 )
               )
           )
         FOR UPDATE OF n`,
        [candidate.notification_id],
      );
      if (!stillDue.rows[0]) continue;

      const inserted = await client.query(
        `INSERT INTO notifications (
           user_id, actor_id, type, conversation_id, message_id
         )
         SELECT user_id, actor_id, 'message_reminder', conversation_id, message_id
         FROM notifications
         WHERE notifications_id = $1
         RETURNING *`,
        [candidate.notification_id],
      );
      if (inserted.rows[0]) reminders.push(inserted.rows[0]);
    }

    await client.query('COMMIT');
    return reminders;
  } catch (error) {
    try { await client.query('ROLLBACK'); } catch { /* preserve original error */ }
    throw error;
  } finally {
    client.release();
  }
};

/**
 * Create one new_post notification for each active follower of an author's
 * newly published original post. The caller must pass its transaction client.
 *
 * @param {import('pg').PoolClient} client
 * @param {number|string} actorId
 * @param {number|string} tweetId
 * @returns {Promise<Array<Record<string, unknown>>>}
 */
const createFollowedPostNotifications = async (client, actorId, tweetId) => {
  const result = await client.query(
    `INSERT INTO notifications (user_id, actor_id, type, tweet_id)
     SELECT DISTINCT
       recipient.users_id,
       author.users_id,
       'new_post',
       post.tweet_id
     FROM tweets post
     JOIN users author
       ON author.users_id = post.user_id
      AND author.app_status = 'ACTIVE'
     JOIN follows f
       ON f.followee_id = author.users_id
     JOIN users recipient
       ON recipient.users_id = f.follower_id
      AND recipient.app_status = 'ACTIVE'
     WHERE post.tweet_id = $2
       AND post.user_id = $1
       AND post.is_reply_to IS NULL
       AND post.published_at IS NOT NULL
       AND post.is_deleted = FALSE
       AND post.deleted_at IS NULL
       AND recipient.users_id <> author.users_id
     ON CONFLICT (user_id, actor_id, tweet_id)
       WHERE type = 'new_post' AND tweet_id IS NOT NULL
       DO NOTHING
     RETURNING *`,
    [actorId, tweetId],
  );

  return result.rows;
};

/**
 * Retrieve the newest notifications for a user.
 */
const getNotifications = async (userId, limit = 20) => {
  const safeLimit = Number.isInteger(limit)
    ? Math.min(Math.max(limit, 1), 100)
    : 20;

  const query = `
    SELECT
      n.*,
      u.bhid_sub AS actor_sub,
      t.content AS tweet_content,
      cs.call_reference::text AS call_reference
    FROM notifications n
    LEFT JOIN users u ON n.actor_id = u.users_id
    LEFT JOIN tweets t ON n.tweet_id = t.tweet_id
    LEFT JOIN call_sessions cs ON cs.call_session_id = n.call_session_id
    WHERE n.user_id = $1
    ORDER BY n.created_at DESC, n.notifications_id DESC
    LIMIT $2;
  `;

  const result = await db.query(query, [userId, safeLimit]);
  return result.rows;
};

/**
 * Mark one notification as read, scoped to its owner.
 */
const markAsRead = async (notificationId, userId) => {
  const result = await db.query(
    `UPDATE notifications
     SET read = TRUE
     WHERE notifications_id = $1
       AND user_id = $2
       AND read = FALSE
     RETURNING notifications_id`,
    [notificationId, userId],
  );

  return result.rows[0] ?? null;
};

/**
 * Mark all of a user's unread notifications as read.
 */
const markAllAsRead = async (userId) => {
  const result = await db.query(
    `UPDATE notifications
     SET read = TRUE
     WHERE user_id = $1
       AND read = FALSE
     RETURNING notifications_id`,
    [userId],
  );

  return result.rowCount ?? result.rows.length;
};

export {
  createNotification,
  createMessageNotification,
  createDueMessageReminders,
  createFollowedPostNotifications,
  dispatchNotificationPush,
  getNotifications,
  getUnreadNotificationCount,
  markAsRead,
  markAllAsRead,
};