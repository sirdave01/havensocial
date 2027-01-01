import { NextResponse } from 'next/server';

import { getLinkedUser } from '@/lib/linked-user';
import { readJsonObject } from '@/lib/http';
import { setDirectMessagePinned } from '@/models/messaging.js';

type RouteContext = {
  params: Promise<{ conversationId: string; messageId: string }>;
};

const noStore = { 'Cache-Control': 'private, no-store, max-age=0' };
const MAX_POSTGRES_BIGINT = '9223372036854775807';
export const runtime = 'nodejs';

function isValidId(value: string) {
  return /^[1-9]\d{0,18}$/.test(value) &&
    (value.length !== 19 || value <= MAX_POSTGRES_BIGINT);
}

export async function PATCH(request: Request, { params }: RouteContext) {
  const user = await getLinkedUser();
  if (!user) {
    return NextResponse.json({ message: 'Unauthorized' }, { status: 401, headers: noStore });
  }

  const { conversationId, messageId } = await params;
  const body = await readJsonObject(request);
  if (
    !isValidId(conversationId) ||
    !isValidId(messageId) ||
    !body ||
    typeof body.pinned !== 'boolean'
  ) {
    return NextResponse.json({ message: 'Invalid message pin request.' }, { status: 400, headers: noStore });
  }

  try {
    const pinned = await setDirectMessagePinned(
      conversationId,
      messageId,
      user.users_id,
      body.pinned,
    );
    return NextResponse.json({ pinned }, { headers: noStore });
  } catch (error) {
    const code = error instanceof Error ? error.message : '';
    if (code === 'MESSAGE_NOT_FOUND' || code === 'INVALID_MESSAGE') {
      return NextResponse.json({ message: 'Message not found.' }, { status: 404, headers: noStore });
    }
    console.error('Direct message pin update failed:', {
      errorName: error instanceof Error ? error.name : 'NonError',
    });
    return NextResponse.json({ message: 'The message pin could not be saved.' }, { status: 500, headers: noStore });
  }
}
