import { NextResponse } from 'next/server';

import { getLinkedUser } from '@/lib/linked-user';
import {
  deleteDirectMessage,
} from '@/models/messaging.js';

type RouteContext = {
  params: Promise<{ conversationId: string; messageId: string }>;
};

const MAX_POSTGRES_BIGINT = '9223372036854775807';
const noStore = { 'Cache-Control': 'no-store' };

function isValidBigintId(value: string) {
  return (
    /^[1-9]\d{0,18}$/.test(value) &&
    value.length <= 19 &&
    !(value.length === 19 && value > MAX_POSTGRES_BIGINT)
  );
}

export async function DELETE(_request: Request, { params }: RouteContext) {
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

  try {
    const deleted = await deleteDirectMessage(
      conversationId,
      messageId,
      user.users_id,
    );

    if (!deleted) {
      return NextResponse.json(
        { message: 'Message could not be deleted. It may not belong to you or may already be deleted.' },
        { status: 404, headers: noStore },
      );
    }

    return NextResponse.json({ ok: true, messageId }, { headers: noStore });
  } catch (error) {
    console.error('Direct message deletion failed:', {
      errorName: error instanceof Error ? error.name : 'NonError',
    });
    return NextResponse.json(
      { message: 'The message could not be deleted. Please try again.' },
      { status: 500, headers: noStore },
    );
  }
}
