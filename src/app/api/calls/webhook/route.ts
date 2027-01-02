import { NextResponse } from 'next/server';
import { WebhookReceiver } from 'livekit-server-sdk';
import { db } from '@/models/db.js';
import { getLiveKitServerConfig } from '@/lib/livekit-config';

export const runtime = 'nodejs';

export async function POST(request: Request) {
  const config = getLiveKitServerConfig();
  if (!config) {
    return NextResponse.json({ message: 'LiveKit is not configured.' }, { status: 503 });
  }

  const body = await request.text();
  const authorization = request.headers.get('authorization');
  if (!authorization) {
    return NextResponse.json({ message: 'Missing webhook authorization.' }, { status: 401 });
  }

  try {
    const receiver = new WebhookReceiver(config.apiKey, config.apiSecret);
    const event = await receiver.receive(body, authorization);
    const roomName =
      event.room?.name ||
      event.room?.sid ||
      null;

    if (!roomName) {
      return NextResponse.json({ ok: true });
    }

    if (event.event === 'room_started') {
      await db.query(
        `UPDATE call_sessions
         SET status = 'ACTIVE',
             accepted_at = COALESCE(accepted_at, CURRENT_TIMESTAMP),
             updated_at = CURRENT_TIMESTAMP
         WHERE livekit_room_name = $1
           AND status IN ('RINGING', 'ACCEPTED')`,
        [roomName],
      );
    } else if (event.event === 'room_finished') {
      await db.query(
        `UPDATE call_sessions
         SET status = 'ENDED',
             ended_at = COALESCE(ended_at, CURRENT_TIMESTAMP),
             duration_seconds = GREATEST(
               0,
               FLOOR(EXTRACT(EPOCH FROM (COALESCE(ended_at, CURRENT_TIMESTAMP) - COALESCE(accepted_at, started_at))))
             )::integer,
             updated_at = CURRENT_TIMESTAMP
         WHERE livekit_room_name = $1
           AND status <> 'ENDED'`,
        [roomName],
      );
    }

    return NextResponse.json({ ok: true });
  } catch (error) {
    console.error('LiveKit webhook processing failed:', {
      errorName: error instanceof Error ? error.name : 'NonError',
    });
    return NextResponse.json({ message: 'Invalid LiveKit webhook.' }, { status: 401 });
  }
}
