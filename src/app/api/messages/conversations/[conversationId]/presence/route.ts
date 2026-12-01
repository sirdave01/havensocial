import { NextResponse } from 'next/server';

import { getLinkedUser } from '@/lib/linked-user';
import { readJsonObject } from '@/lib/http';
import {
  getDirectConversationPresence,
  setDirectConversationActivityState,
} from '@/models/messaging.js';

type RouteContext = { params: Promise<{ conversationId: string }> };
const noStore = { 'Cache-Control': 'private, no-store, max-age=0' };

export async function GET(_request: Request, { params }: RouteContext) {
  const user = await getLinkedUser();
  if (!user) return NextResponse.json({ message: 'Unauthorized' }, { status: 401, headers: noStore });
  const { conversationId } = await params;

  try {
    const presence = await getDirectConversationPresence(conversationId, user.users_id);
    if (!presence) return NextResponse.json({ message: 'Conversation not found.' }, { status: 404, headers: noStore });
    return NextResponse.json({
      isOnline: presence.is_online,
      isTyping: presence.is_typing,
      activity: presence.activity,
      progress: presence.progress,
      lastSeenAt: presence.last_seen_at,
    }, { headers: noStore });
  } catch (error) {
    console.error('Could not load conversation presence:', error);
    return NextResponse.json({ message: 'Presence is temporarily unavailable.' }, { status: 500, headers: noStore });
  }
}

export async function POST(request: Request, { params }: RouteContext) {
  const user = await getLinkedUser();
  if (!user) return NextResponse.json({ message: 'Unauthorized' }, { status: 401, headers: noStore });
  const { conversationId } = await params;
  const body = await readJsonObject(request);
  if (!body) return NextResponse.json({ message: 'Invalid activity request.' }, { status: 400, headers: noStore });

  const rawActivity = body.activity == null ? null : String(body.activity).toUpperCase();
  const activity = rawActivity === null ? null
    : rawActivity === 'TYPING' || rawActivity === 'RECORDING' || rawActivity === 'ATTACHING'
      ? rawActivity : 'INVALID';
  const progress = body.progress == null ? null : Number(body.progress);
  if (activity === 'INVALID' || (progress !== null && (!Number.isInteger(progress) || progress < 0 || progress > 100))) {
    return NextResponse.json({ message: 'Invalid activity state.' }, { status: 400, headers: noStore });
  }

  try {
    await setDirectConversationActivityState(
      conversationId,
      user.users_id,
      activity,
      progress,
    );
    return NextResponse.json({ success: true }, { headers: noStore });
  } catch (error) {
    const code = error instanceof Error ? error.message : '';
    const status = code === 'CONVERSATION_NOT_FOUND' ? 404
      : code === 'MESSAGING_BLOCKED' ? 403
      : code.startsWith('INVALID_') ? 400 : 500;
    if (status === 500) console.error('Could not update conversation activity:', error);
    return NextResponse.json({ message: status === 500 ? 'Activity could not be updated.' : code.replaceAll('_', ' ').toLowerCase() }, {
      status, headers: noStore,
    });
  }
}
