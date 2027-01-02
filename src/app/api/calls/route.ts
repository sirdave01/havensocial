import { NextResponse } from 'next/server';
import { getLinkedUser } from '@/lib/linked-user';
import { readJsonObject } from '@/lib/http';
import { createCall } from '@/models/calls.js';

export const runtime = 'nodejs';

const noStore = { 'Cache-Control': 'private, no-store, max-age=0' };

export async function POST(request: Request) {
  const user = await getLinkedUser();
  if (!user) {
    return NextResponse.json({ message: 'Unauthorized' }, { status: 401, headers: noStore });
  }

  const body = await readJsonObject(request);
  if (
    !body ||
    typeof body.conversationId !== 'string' ||
    !['AUDIO', 'VIDEO'].includes(String(body.callType))
  ) {
    return NextResponse.json(
      { message: 'A valid conversation and call type are required.' },
      { status: 400, headers: noStore },
    );
  }

  try {
    const call = await createCall(
      body.conversationId,
      user.users_id,
      String(body.callType),
    );
    return NextResponse.json(
      {
        callReference: call.call_reference,
        roomName: call.livekit_room_name,
      },
      { status: 201, headers: noStore },
    );
  } catch (error) {
    const code = error instanceof Error ? error.message : '';
    if (code === 'CONVERSATION_NOT_FOUND') {
      return NextResponse.json({ message: 'Conversation not found.' }, { status: 404, headers: noStore });
    }
    if (code === 'INVALID_DIRECT_CALL' || code === 'INVALID_CALL_TARGET') {
      return NextResponse.json({ message: 'This call target is invalid.' }, { status: 400, headers: noStore });
    }
    if (code === 'CALL_NOT_ALLOWED') {
      return NextResponse.json({ message: 'You cannot call this conversation.' }, { status: 403, headers: noStore });
    }
    console.error('Call initiation failed:', { errorName: error instanceof Error ? error.name : 'NonError' });
    return NextResponse.json({ message: 'The call could not be started.' }, { status: 500, headers: noStore });
  }
}
