import { NextResponse } from 'next/server';

import { getLinkedUser } from '@/lib/linked-user';
import { readJsonObject } from '@/lib/http';
import { toggleDirectMessageReaction } from '@/models/messaging.js';

type RouteContext = {
  params: Promise<{ conversationId: string; messageId: string }>;
};

const MAX_POSTGRES_BIGINT = '9223372036854775807';
const noStore = { 'Cache-Control': 'no-store' };
const ALLOWED_REACTIONS = new Set(['👍', '❤️', '😂', '😮', '😢', '🙏']);

function isValidBigintId(value: string) {
  return (
    /^[1-9]\d{0,18}$/.test(value) &&
    value.length <= 19 &&
    !(value.length === 19 && value > MAX_POSTGRES_BIGINT)
  );
}

export async function POST(request: Request, { params }: RouteContext) {
  const user = await getLinkedUser();
  if (!user) {
    return NextResponse.json(
      { message: 'Your session has expired. Please sign in again.' },
      { status: 401, headers: noStore },
    );
  }

  const { conversationId, messageId } = await params;
  if (!isValidBigintId(conversationId) || !isValidBigintId(messageId)) {
    return NextResponse.json(
      { message: 'Message not found.' },
      { status: 404, headers: noStore },
    );
  }

  const body = await readJsonObject(request);
  if (!body || typeof body.emoji !== 'string' || !ALLOWED_REACTIONS.has(body.emoji)) {
    return NextResponse.json(
      { message: 'Choose one of the available reactions.' },
      { status: 400, headers: noStore },
    );
  }

  try {
    const reactions = await toggleDirectMessageReaction(
      conversationId,
      messageId,
      user.users_id,
      body.emoji,
    );

    return NextResponse.json({ reactions }, { headers: noStore });
  } catch (error) {
    const code = error instanceof Error ? error.message : '';
    if (code === 'INVALID_MESSAGE' || code === 'MESSAGE_NOT_FOUND') {
      return NextResponse.json(
        { message: 'Message not found in this conversation.' },
        { status: 404, headers: noStore },
      );
    }
    if (code === 'INVALID_REACTION') {
      return NextResponse.json(
        { message: 'That reaction is not supported.' },
        { status: 400, headers: noStore },
      );
    }

    // Keep detailed database diagnostics on the server only. Never send SQL
    // details, schema names, or database messages to the browser.
    const databaseError = error && typeof error === 'object'
      ? error as {
          code?: unknown;
          message?: unknown;
          detail?: unknown;
          constraint?: unknown;
          table?: unknown;
          schema?: unknown;
        }
      : null;
    const databaseCode = typeof databaseError?.code === 'string'
      ? databaseError.code
      : null;
    const databaseMessage = error instanceof Error
      ? error.message
      : 'NonError thrown by message reaction handler';

    console.error('Message reaction update failed:', {
      errorName: error instanceof Error ? error.name : 'NonError',
      databaseCode,
      databaseMessage,
      databaseDetail: typeof databaseError?.detail === 'string'
        ? databaseError.detail
        : undefined,
      databaseSchema: typeof databaseError?.schema === 'string'
        ? databaseError.schema
        : undefined,
      databaseTable: typeof databaseError?.table === 'string'
        ? databaseError.table
        : undefined,
      databaseConstraint: typeof databaseError?.constraint === 'string'
        ? databaseError.constraint
        : undefined,
    });

    if (databaseCode === '42P01') {
      return NextResponse.json(
        { message: 'The message reactions database table is missing. Verify that the Phase 2 reactions migration was applied to this database.' },
        { status: 503, headers: noStore },
      );
    }

    return NextResponse.json(
      { message: 'The reaction could not be saved. Check the server log for the database error, then try again.' },
      { status: 500, headers: noStore },
    );
  }
}
