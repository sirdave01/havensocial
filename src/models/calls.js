import { randomUUID } from 'node:crypto';
import { db, pool } from './db.js';
import { sendUserPushNotification } from './push-notification.js';

const MAX_BIGINT = '9223372036854775807';

function normalizeId(value) {
  const text = String(value ?? '');
  if (!/^[1-9]\d*$/.test(text)) return null;
  if (text.length > 19 || (text.length === 19 && text > MAX_BIGINT)) return null;
  return text;
}

function normalizeCallReference(value) {
  const text = String(value ?? '').trim();
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(text)
    ? text.toLowerCase()
    : null;
}

export function formatCallDuration(seconds) {
  const safeSeconds = Number.isFinite(Number(seconds))
    ? Math.max(0, Math.floor(Number(seconds)))
    : 0;
  const hours = Math.floor(safeSeconds / 3600);
  const minutes = Math.floor((safeSeconds % 3600) / 60);
  const remainder = safeSeconds % 60;
  return hours > 0
    ? `${hours}:${String(minutes).padStart(2, '0')}:${String(remainder).padStart(2, '0')}`
    : `${minutes}:${String(remainder).padStart(2, '0')}`;
}

async function expireMissedDirectCalls(client) {
  await client.query(
    `WITH expired AS (
       SELECT i.call_invitation_id,
              i.call_session_id,
              i.invited_user_id,
              i.invited_at
       FROM call_invitations i
       JOIN call_sessions c
         ON c.call_session_id = i.call_session_id
       WHERE i.invitation_status = 'PENDING'
         AND c.status = 'RINGING'
         AND c.scope = 'DIRECT'
         AND i.invited_at <= CURRENT_TIMESTAMP - INTERVAL '45 seconds'
       FOR UPDATE OF i, c SKIP LOCKED
     ),
     cancelled_invites AS (
       UPDATE call_invitations i
       SET invitation_status = 'EXPIRED',
           responded_at = CURRENT_TIMESTAMP
       FROM expired e
       WHERE i.call_invitation_id = e.call_invitation_id
       RETURNING i.call_invitation_id
     )
     UPDATE call_participants cp
     SET participant_status = 'MISSED',
         missed_at = CURRENT_TIMESTAMP
     FROM expired e
     WHERE cp.call_session_id = e.call_session_id
       AND cp.user_id = e.invited_user_id`,
  );

  await client.query(
    `WITH missed_calls AS (
       UPDATE call_sessions c
       SET status = 'MISSED',
           ended_at = COALESCE(ended_at, CURRENT_TIMESTAMP),
           updated_at = CURRENT_TIMESTAMP,
           missed_by_initiator = FALSE
       WHERE c.scope = 'DIRECT'
         AND c.status = 'RINGING'
         AND c.started_at <= CURRENT_TIMESTAMP - INTERVAL '45 seconds'
         AND NOT EXISTS (
           SELECT 1
           FROM call_participants cp
           WHERE cp.call_session_id = c.call_session_id
             AND cp.participant_status = 'JOINED'
             AND cp.user_id <> c.initiated_by
         )
       RETURNING c.call_session_id, c.initiated_by
     )
     INSERT INTO call_lifecycle_events (call_session_id, event_type)
     SELECT call_session_id, 'MISSED'
     FROM missed_calls`,
  );

  await client.query(
    `INSERT INTO notifications (
       user_id, actor_id, type, call_session_id
     )
     SELECT c.initiated_by, NULL, 'missed_call', c.call_session_id
     FROM call_sessions c
     WHERE c.status = 'MISSED'
       AND c.scope = 'DIRECT'
       AND c.ended_at >= CURRENT_TIMESTAMP - INTERVAL '45 seconds'
       AND NOT EXISTS (
         SELECT 1
         FROM notifications n
         WHERE n.user_id = c.initiated_by
           AND n.type = 'missed_call'
           AND n.call_session_id = c.call_session_id
       )`,
  );
}

export async function createCall(conversationId, initiatorId, callType) {
  const safeConversationId = normalizeId(conversationId);
  const safeInitiatorId = normalizeId(initiatorId);
  if (!safeConversationId || !safeInitiatorId) throw new Error('INVALID_CALL_TARGET');
  if (!['AUDIO', 'VIDEO'].includes(callType)) throw new Error('INVALID_CALL_TYPE');

  const client = await pool.connect();
  try {
    await client.query('BEGIN');

    const conversation = await client.query(
      `SELECT c.conversation_id,
              c.conversation_type,
              cp.participant_role,
              cp.membership_status
       FROM conversations c
       JOIN conversation_participants cp
         ON cp.conversation_id = c.conversation_id
        AND cp.user_id = $2
       WHERE c.conversation_id = $1
         AND COALESCE(cp.is_deleted, FALSE) = FALSE
       LIMIT 1
       FOR UPDATE OF cp`,
      [safeConversationId, safeInitiatorId],
    );
    const source = conversation.rows[0];
    if (!source) throw new Error('CONVERSATION_NOT_FOUND');
    if (
      source.membership_status &&
      !['ACTIVE'].includes(source.membership_status)
    ) throw new Error('CALL_NOT_ALLOWED');

    const recipients = await client.query(
      `SELECT cp.user_id::text AS user_id,
              u.app_status,
              COALESCE(cp.participant_role, 'MEMBER') AS participant_role,
              COALESCE(cp.membership_status, 'ACTIVE') AS membership_status
       FROM conversation_participants cp
       JOIN users u ON u.users_id = cp.user_id
       WHERE cp.conversation_id = $1
         AND cp.user_id <> $2
         AND COALESCE(cp.is_deleted, FALSE) = FALSE
         AND u.app_status = 'ACTIVE'
       ORDER BY cp.joined_at`,
      [safeConversationId, safeInitiatorId],
    );

    if (source.conversation_type === 'DIRECT') {
      if (recipients.rows.length !== 1) throw new Error('INVALID_DIRECT_CALL');
      const blocked = await client.query(
        `SELECT 1
         FROM blocked_users
         WHERE (blocker_id = $1 AND blocked_id = $2)
            OR (blocker_id = $2 AND blocked_id = $1)
         LIMIT 1`,
        [safeInitiatorId, recipients.rows[0].user_id],
      );
      if (blocked.rows[0]) throw new Error('CALL_NOT_ALLOWED');
    }

    const callReference = randomUUID();
    const roomName = `haven-call-${callReference}`;
    const callResult = await client.query(
      `INSERT INTO call_sessions (
         call_reference, livekit_room_name, conversation_id, initiated_by,
         call_type, scope, status, started_at
       )
       VALUES ($1, $2, $3, $4, $5, $6, 'RINGING', CURRENT_TIMESTAMP)
       RETURNING call_session_id, call_reference::text AS call_reference,
                 livekit_room_name`,
      [
        callReference,
        roomName,
        safeConversationId,
        safeInitiatorId,
        callType,
        source.conversation_type,
      ],
    );
    const call = callResult.rows[0];

    await client.query(
      `INSERT INTO call_participants (
         call_session_id, user_id, participant_role, participant_status,
         invited_at, joined_at
       )
       VALUES ($1, $2, 'HOST', 'JOINED', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)`,
      [call.call_session_id, safeInitiatorId],
    );

    const pushRecipients = [];

    for (const recipient of recipients.rows) {
      if (
        recipient.membership_status &&
        recipient.membership_status !== 'ACTIVE'
      ) continue;

      const invitation = await client.query(
        `INSERT INTO call_invitations (
           call_session_id, invited_user_id, invited_by,
           invitation_status, invited_at, expires_at
         )
         VALUES ($1, $2, $3, 'PENDING', CURRENT_TIMESTAMP,
                 CURRENT_TIMESTAMP + INTERVAL '45 seconds')
         RETURNING call_invitation_id`,
        [call.call_session_id, recipient.user_id, safeInitiatorId],
      );

      await client.query(
        `INSERT INTO call_participants (
           call_session_id, call_invitation_id, user_id,
           participant_role, participant_status, invited_at
         )
         VALUES ($1, $2, $3,
                 $4, 'RINGING', CURRENT_TIMESTAMP)`,
        [
          call.call_session_id,
          invitation.rows[0].call_invitation_id,
          recipient.user_id,
          source.conversation_type === 'GROUP'
            ? 'PARTICIPANT'
            : 'PARTICIPANT',
        ],
      );

      const insertedNotification = await client.query(
        `INSERT INTO notifications (
           user_id, actor_id, type, conversation_id,
           call_session_id, call_invitation_id
         )
         SELECT $1, $2, 'call_invitation', $3, $4, $5
         WHERE EXISTS (
           SELECT 1 FROM users
           WHERE users_id = $1 AND app_status = 'ACTIVE'
         )
         RETURNING notifications_id`,
        [
          recipient.user_id,
          safeInitiatorId,
          safeConversationId,
          call.call_session_id,
          invitation.rows[0].call_invitation_id,
        ],
      );
      if (insertedNotification.rows[0]) {
        pushRecipients.push({
          userId: recipient.user_id,
          notificationId: insertedNotification.rows[0].notifications_id,
        });
      }
    }

    await client.query(
      `INSERT INTO call_lifecycle_events (
         call_session_id, actor_user_id, event_type
       )
       VALUES ($1, $2, 'CREATED'),
              ($1, $2, 'RINGING')`,
      [call.call_session_id, safeInitiatorId],
    );

    await client.query('COMMIT');
    await Promise.allSettled(
      pushRecipients.map((recipient) =>
        sendUserPushNotification({
          userId: recipient.userId,
          actorId: safeInitiatorId,
          type: 'call_invitation',
          conversationId: safeConversationId,
          notificationId: recipient.notificationId,
          callReference,
        }),
      ),
    );
    return call;
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
}

export async function getCallForParticipant(callReference, userId) {
  const safeReference = normalizeCallReference(callReference);
  const safeUserId = normalizeId(userId);
  if (!safeReference || !safeUserId) return null;

  const result = await db.query(
    `SELECT c.*,
            c.call_session_id::text AS call_session_id,
            c.call_reference::text AS call_reference,
            cp.participant_role,
            cp.participant_status,
            cp.call_invitation_id::text AS call_invitation_id
     FROM call_sessions c
     JOIN call_participants cp
       ON cp.call_session_id = c.call_session_id
      AND cp.user_id = $2
     WHERE c.call_reference = $1
     LIMIT 1`,
    [safeReference, safeUserId],
  );
  return result.rows[0] ?? null;
}

export async function getCallTokenData(callReference, userId) {
  const call = await getCallForParticipant(callReference, userId);
  if (!call) throw new Error('CALL_NOT_FOUND');
  if (['ENDED', 'MISSED', 'DECLINED', 'CANCELLED', 'FAILED'].includes(call.status)) {
    throw new Error('CALL_NOT_ACTIVE');
  }

  await db.query(
    `UPDATE call_participants
     SET participant_status = 'JOINED',
         joined_at = COALESCE(joined_at, CURRENT_TIMESTAMP)
     WHERE call_session_id = $1
       AND user_id = $2`,
    [call.call_session_id, userId],
  );

  await db.query(
    `UPDATE call_sessions
     SET status = CASE WHEN status = 'RINGING' THEN 'ACTIVE' ELSE status END,
         accepted_at = COALESCE(accepted_at, CURRENT_TIMESTAMP),
         updated_at = CURRENT_TIMESTAMP
     WHERE call_session_id = $1`,
    [call.call_session_id],
  );

  await db.query(
    `INSERT INTO call_lifecycle_events (
       call_session_id, actor_user_id, event_type
     )
     VALUES ($1, $2, 'JOINED')
     ON CONFLICT DO NOTHING`,
    [call.call_session_id, userId],
  );

  return call;
}

export async function acceptCall(callReference, userId) {
  const call = await getCallForParticipant(callReference, userId);
  if (!call) throw new Error('CALL_NOT_FOUND');
  if (!call.call_invitation_id) throw new Error('CALL_ACCEPT_NOT_ALLOWED');

  await db.query(
    `UPDATE call_invitations
     SET invitation_status = 'ACCEPTED',
         responded_at = CURRENT_TIMESTAMP
     WHERE call_invitation_id = $1
       AND invited_user_id = $2
       AND invitation_status = 'PENDING'`,
    [call.call_invitation_id, userId],
  );

  await db.query(
    `UPDATE call_participants
     SET participant_status = 'JOINED',
         accepted_at = COALESCE(accepted_at, CURRENT_TIMESTAMP),
         joined_at = COALESCE(joined_at, CURRENT_TIMESTAMP)
     WHERE call_session_id = $1
       AND user_id = $2`,
    [call.call_session_id, userId],
  );

  await db.query(
    `UPDATE call_sessions
     SET status = 'ACTIVE',
         accepted_at = COALESCE(accepted_at, CURRENT_TIMESTAMP),
         updated_at = CURRENT_TIMESTAMP
     WHERE call_session_id = $1`,
    [call.call_session_id],
  );

  await db.query(
    `INSERT INTO call_lifecycle_events (
       call_session_id, actor_user_id, event_type
     )
     VALUES ($1, $2, 'ACCEPTED')`,
    [call.call_session_id, userId],
  );

  return getCallForParticipant(callReference, userId);
}

export async function declineCall(callReference, userId) {
  const call = await getCallForParticipant(callReference, userId);
  if (!call) throw new Error('CALL_NOT_FOUND');

  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query(
      `UPDATE call_invitations
       SET invitation_status = 'DECLINED',
           responded_at = CURRENT_TIMESTAMP
       WHERE call_invitation_id = $1
         AND invited_user_id = $2
         AND invitation_status = 'PENDING'`,
      [call.call_invitation_id, userId],
    );
    await client.query(
      `UPDATE call_participants
       SET participant_status = 'DECLINED',
           left_at = COALESCE(left_at, CURRENT_TIMESTAMP)
       WHERE call_session_id = $1 AND user_id = $2`,
      [call.call_session_id, userId],
    );
    await client.query(
      `UPDATE call_sessions
       SET status = CASE WHEN $2 = 'DIRECT' THEN 'DECLINED' ELSE status END,
           ended_at = CASE WHEN $2 = 'DIRECT' THEN CURRENT_TIMESTAMP ELSE ended_at END,
           updated_at = CURRENT_TIMESTAMP
       WHERE call_session_id = $1`,
      [call.call_session_id, call.scope],
    );
    await client.query(
      `INSERT INTO call_lifecycle_events (
         call_session_id, actor_user_id, event_type
       )
       VALUES ($1, $2, 'DECLINED')`,
      [call.call_session_id, userId],
    );
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
}

export async function leaveCall(callReference, userId) {
  const call = await getCallForParticipant(callReference, userId);
  if (!call) throw new Error('CALL_NOT_FOUND');

  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query(
      `UPDATE call_participants
       SET participant_status = 'LEFT',
           left_at = COALESCE(left_at, CURRENT_TIMESTAMP)
       WHERE call_session_id = $1 AND user_id = $2`,
      [call.call_session_id, userId],
    );
    await client.query(
      `INSERT INTO call_lifecycle_events (
         call_session_id, actor_user_id, event_type
       )
       VALUES ($1, $2, 'LEFT')`,
      [call.call_session_id, userId],
    );

    if (call.scope === 'DIRECT') {
      await client.query(
        `UPDATE call_sessions
         SET status = 'ENDED',
             ended_at = CURRENT_TIMESTAMP,
             duration_seconds = GREATEST(
               0,
               FLOOR(EXTRACT(EPOCH FROM (CURRENT_TIMESTAMP - COALESCE(accepted_at, started_at))))
             )::integer,
             updated_at = CURRENT_TIMESTAMP
         WHERE call_session_id = $1`,
        [call.call_session_id],
      );
    } else {
      await client.query(
        `UPDATE call_sessions c
         SET status = 'ENDED',
             ended_at = CURRENT_TIMESTAMP,
             duration_seconds = GREATEST(
               0,
               FLOOR(EXTRACT(EPOCH FROM (CURRENT_TIMESTAMP - COALESCE(c.accepted_at, c.started_at))))
             )::integer,
             updated_at = CURRENT_TIMESTAMP
         WHERE c.call_session_id = $1
           AND NOT EXISTS (
             SELECT 1
             FROM call_participants cp
             WHERE cp.call_session_id = c.call_session_id
               AND cp.participant_status = 'JOINED'
               AND cp.user_id <> $2
           )`,
        [call.call_session_id, userId],
      );
    }
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
}

export async function endCall(callReference, userId) {
  const call = await getCallForParticipant(callReference, userId);
  if (!call) throw new Error('CALL_NOT_FOUND');
  if (
    String(call.initiated_by) !== String(userId) &&
    !['HOST', 'MODERATOR'].includes(call.participant_role)
  ) {
    throw new Error('CALL_END_NOT_ALLOWED');
  }

  await db.query(
    `UPDATE call_sessions
     SET status = 'ENDED',
         ended_at = CURRENT_TIMESTAMP,
         duration_seconds = GREATEST(
           0,
           FLOOR(EXTRACT(EPOCH FROM (CURRENT_TIMESTAMP - COALESCE(accepted_at, started_at))))
         )::integer,
         updated_at = CURRENT_TIMESTAMP
     WHERE call_session_id = $1`,
    [call.call_session_id],
  );
  await db.query(
    `UPDATE call_participants
     SET participant_status = CASE
           WHEN participant_status IN ('INVITED', 'RINGING') THEN 'LEFT'
           ELSE participant_status
         END,
         left_at = COALESCE(left_at, CURRENT_TIMESTAMP)
     WHERE call_session_id = $1
       AND participant_status NOT IN ('REMOVED', 'DECLINED', 'MISSED', 'FAILED')`,
    [call.call_session_id],
  );
  await db.query(
    `UPDATE call_invitations
     SET invitation_status = 'CANCELLED',
         responded_at = COALESCE(responded_at, CURRENT_TIMESTAMP)
     WHERE call_session_id = $1
       AND invitation_status = 'PENDING'`,
    [call.call_session_id],
  );
  await db.query(
    `INSERT INTO call_lifecycle_events (
       call_session_id, actor_user_id, event_type
     )
     VALUES ($1, $2, 'ENDED')`,
    [call.call_session_id, userId],
  );
}

export async function removeCallParticipant(callReference, actorId, participantId) {
  const safeParticipantId = normalizeId(participantId);
  const call = await getCallForParticipant(callReference, actorId);
  if (!call) throw new Error('CALL_NOT_FOUND');
  if (!['HOST', 'MODERATOR'].includes(call.participant_role)) {
    throw new Error('CALL_MODERATION_NOT_ALLOWED');
  }
  if (!safeParticipantId) throw new Error('INVALID_PARTICIPANT');

  await db.query(
    `UPDATE call_participants
     SET participant_status = 'REMOVED',
         removed_at = CURRENT_TIMESTAMP
     WHERE call_session_id = $1
       AND user_id = $2`,
    [call.call_session_id, safeParticipantId],
  );
  await db.query(
    `INSERT INTO call_lifecycle_events (
       call_session_id, actor_user_id, event_type
     )
     VALUES ($1, $2, 'REMOVED')`,
    [call.call_session_id, actorId],
  );
}

export async function getIncomingCalls(userId) {
  const safeUserId = normalizeId(userId);
  if (!safeUserId) return [];
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await expireMissedDirectCalls(client);
    const result = await client.query(
      `SELECT c.call_reference::text AS call_reference,
              c.call_type,
              c.scope,
              c.status,
              c.started_at,
              c.conversation_id::text AS conversation_id,
              c.initiated_by::text AS initiated_by,
              cp.participant_status,
              i.invitation_status,
              i.expires_at
       FROM call_sessions c
       JOIN call_participants cp
         ON cp.call_session_id = c.call_session_id
        AND cp.user_id = $1
       LEFT JOIN call_invitations i
         ON i.call_invitation_id = cp.call_invitation_id
       WHERE c.status IN ('RINGING', 'ACTIVE', 'ACCEPTED')
         AND cp.participant_status IN ('RINGING', 'INVITED')
       ORDER BY c.started_at DESC
       LIMIT 20`,
      [safeUserId],
    );
    await client.query('COMMIT');
    return result.rows;
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
}

export async function getCallHistory(userId, limit = 50) {
  const safeUserId = normalizeId(userId);
  if (!safeUserId) return [];
  const safeLimit = Math.min(Math.max(Number(limit) || 50, 1), 100);
  const result = await db.query(
    `SELECT c.call_reference::text AS call_reference,
            c.call_type,
            c.scope,
            c.status,
            c.started_at,
            c.accepted_at,
            c.ended_at,
            c.duration_seconds,
            c.conversation_id::text AS conversation_id,
            c.initiated_by::text AS initiated_by,
            cp.participant_role,
            cp.participant_status,
            cp.joined_at,
            cp.left_at,
            cp.missed_at
     FROM call_sessions c
     JOIN call_participants cp
       ON cp.call_session_id = c.call_session_id
      AND cp.user_id = $1
     ORDER BY c.started_at DESC
     LIMIT $2`,
    [safeUserId, safeLimit],
  );
  return result.rows;
}
