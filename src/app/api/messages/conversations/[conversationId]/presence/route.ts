import { NextResponse } from 'next/server';

import { getLinkedUser } from '@/lib/linked-user';
import { readJsonObject } from '@/lib/http';
import {
  getDirectConversationForUser,
  getDirectConversationPresence,
  setDirectConversationTypingState,
} from '@/models/messaging.js';

type RouteContext = {
  params: Promise<{ conversationId: string }>;
};

export const runtime = 'nodejs';

const MAX_POSTGRES_BIGINT = '9223372036854775807';
const noStore = { 'Cache-Control': 'private, no-store, max-age=0' };

function isValidBigintId(value: string) {
  return (
    /^[1-9]\d{0,18}$/.test(value) &&
    value.length <= 19 &&
    !(value.length === 19 && value > MAX_POSTGRES_BIGINT)
  );
}

function logPresenceFailure(action: string, error: unknown) {
  const databaseError = error && typeof error === 'object'
    ? error as { code?: unknown; constraint?: unknown }
    : null;

  console.error(`Direct-message presence ${action} failed:`, {
    errorName: error instanceof Error ? error.name : 'NonError',
    ...(typeof databaseError?.code === 'string'
      ? { databaseCode: databaseError.code }
      : {}),
    ...(typeof databaseError?.constraint === 'string'
      ? { databaseConstraint: databaseError.constraint }
      : {}),
  });
}

export async function GET(_request: Request, { params }: RouteContext) {
  const user = await getLinkedUser();
  if (!user) {
    return NextResponse.json(
      { message: 'Your session has expired. Please sign in again.' },
      { status: 401, headers: noStore },
    );
  }

  const { conversationId } = await params;
  if (!isValidBigintId(conversationId)) {
    return NextResponse.json(
      { message: 'Invalid conversation ID.' },
      { status: 400, headers: noStore },
    );
  }

  try {
    const presence = await getDirectConversationPresence(conversationId, user.users_id);
    if (!presence) {
      return NextResponse.json(
        { message: 'Conversation not found.' },
        { status: 404, headers: noStore },
      );
    }

    return NextResponse.json(
      {
        isOnline: presence.is_online,
        isTyping: presence.is_typing,
        lastSeenAt: presence.last_seen_at,
      },
      { headers: noStore },
    );
  } catch (error) {
    logPresenceFailure('lookup', error);
    return NextResponse.json(
      { message: 'Presence information is temporarily unavailable.' },
      { status: 500, headers: noStore },
    );
  }
}

export async function POST(request: Request, { params }: RouteContext) {
  const user = await getLinkedUser();
  if (!user) {
    return NextResponse.json(
      { message: 'Your session has expired. Please sign in again.' },
      { status: 401, headers: noStore },
    );
  }

  const { conversationId } = await params;
  if (!isValidBigintId(conversationId)) {
    return NextResponse.json(
      { message: 'Invalid conversation ID.' },
      { status: 400, headers: noStore },
    );
  }

  const body = await readJsonObject(request);
  if (!body || typeof body.typing !== 'boolean') {
    return NextResponse.json(
      { message: 'Invalid presence update.' },
      { status: 400, headers: noStore },
    );
  }

  try {
    const conversation = await getDirectConversationForUser(conversationId, user.users_id);
    if (!conversation) {
      return NextResponse.json(
        { message: 'Conversation not found.' },
        { status: 404, headers: noStore },
      );
    }
    if (!conversation.can_send) {
      return NextResponse.json(
        { message: 'Presence is unavailable for this conversation.' },
        { status: 403, headers: noStore },
      );
    }

    await setDirectConversationTypingState(
      conversationId,
      user.users_id,
      body.typing,
    );

    return NextResponse.json({ ok: true }, { headers: noStore });
  } catch (error) {
    logPresenceFailure('update', error);
    return NextResponse.json(
      { message: 'Presence could not be updated.' },
      { status: 500, headers: noStore },
    );
  }
}
