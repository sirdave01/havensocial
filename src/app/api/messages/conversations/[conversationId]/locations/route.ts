import { NextResponse } from 'next/server';

import { getLinkedUser } from '@/lib/linked-user';
import { readJsonObject } from '@/lib/http';
import { createDirectMessageLocation } from '@/models/messaging.js';

type RouteContext = { params: Promise<{ conversationId: string }> };
const noStore = { 'Cache-Control': 'private, no-store, max-age=0' };

export async function POST(request: Request, { params }: RouteContext) {
  const user = await getLinkedUser();
  if (!user) {
    return NextResponse.json({ message: 'Your session has expired. Please sign in again.' }, {
      status: 401, headers: noStore,
    });
  }

  const { conversationId } = await params;
  const body = await readJsonObject(request);
  if (!body) {
    return NextResponse.json({ message: 'Invalid location request.' }, { status: 400, headers: noStore });
  }

  const kind = typeof body.kind === 'string' ? body.kind : '';
  const latitude = Number(body.latitude);
  const longitude = Number(body.longitude);
  const accuracy = body.accuracy == null ? null : Number(body.accuracy);
  // JSON values are untrusted/unknown; explicitly normalize the optional duration.
  const durationMinutes = Number(body.durationMinutes ?? 15);

  try {
    const message = await createDirectMessageLocation(
      conversationId,
      user.users_id,
      kind,
      latitude,
      longitude,
      accuracy,
      durationMinutes,
    );
    return NextResponse.json({ message }, { headers: noStore });
  } catch (error) {
    const code = error instanceof Error ? error.message : '';
    const status = code === 'CONVERSATION_NOT_FOUND' ? 404
      : code === 'MESSAGING_BLOCKED' || code === 'RECIPIENT_UNAVAILABLE' ? 403
      : code.startsWith('INVALID_') ? 400 : 500;
    if (status === 500) console.error('Could not create direct-message location:', error);
    return NextResponse.json({
      message: status === 500 ? 'Your location could not be shared.' : code.replaceAll('_', ' ').toLowerCase(),
    }, { status, headers: noStore });
  }
}
