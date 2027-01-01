import { NextResponse } from 'next/server';

import { getLinkedUser } from '@/lib/linked-user';
import { readJsonObject } from '@/lib/http';
import { updateDirectConversationPreference } from '@/models/messaging.js';

type RouteContext = {
  params: Promise<{ conversationId: string }>;
};

const noStore = { 'Cache-Control': 'private, no-store, max-age=0' };
const allowedActions = new Set(['mute', 'pin', 'archive', 'delete', 'block']);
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

  const { conversationId } = await params;
  const body = await readJsonObject(request);
  if (
    !isValidId(conversationId) ||
    !body ||
    typeof body.action !== 'string' ||
    !allowedActions.has(body.action) ||
    typeof body.enabled !== 'boolean'
  ) {
    return NextResponse.json({ message: 'Invalid conversation setting.' }, { status: 400, headers: noStore });
  }

  try {
    await updateDirectConversationPreference(
      conversationId,
      user.users_id,
      body.action,
      body.enabled,
    );
    return NextResponse.json({ ok: true }, { headers: noStore });
  } catch (error) {
    const code = error instanceof Error ? error.message : '';
    if (code === 'CONVERSATION_NOT_FOUND') {
      return NextResponse.json({ message: 'Conversation not found.' }, { status: 404, headers: noStore });
    }
    if (code === 'INVALID_CONVERSATION_ACTION') {
      return NextResponse.json({ message: 'Invalid conversation setting.' }, { status: 400, headers: noStore });
    }
    console.error('Direct conversation setting update failed:', {
      errorName: error instanceof Error ? error.name : 'NonError',
    });
    return NextResponse.json({ message: 'The conversation setting could not be saved.' }, { status: 500, headers: noStore });
  }
}
