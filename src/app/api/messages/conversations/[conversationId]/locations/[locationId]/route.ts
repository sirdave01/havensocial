import { NextResponse } from 'next/server';

import { getLinkedUser } from '@/lib/linked-user';
import { readJsonObject } from '@/lib/http';
import {
  stopDirectMessageLocation,
  updateDirectMessageLocation,
} from '@/models/messaging.js';

type RouteContext = {
  params: Promise<{ conversationId: string; locationId: string }>;
};

export const runtime = 'nodejs';

const MAX_POSTGRES_BIGINT = '9223372036854775807';
const noStore = { 'Cache-Control': 'private, no-store, max-age=0' };

function validId(value: string) {
  return (
    /^[1-9]\d{0,18}$/.test(value) &&
    value.length <= 19 &&
    !(value.length === 19 && value > MAX_POSTGRES_BIGINT)
  );
}

function responseForError(error: unknown) {
  const code = error instanceof Error ? error.message : '';
  if (code === 'INVALID_LOCATION') {
    return { status: 400, message: 'The location update is invalid.' };
  }
  if (code === 'CONVERSATION_NOT_FOUND' || code === 'LOCATION_SHARE_NOT_FOUND') {
    return { status: 404, message: 'The live-location share was not found.' };
  }
  if (code === 'MESSAGING_BLOCKED') {
    return { status: 403, message: 'Location updates are unavailable in this conversation.' };
  }
  if (code === 'LOCATION_SHARE_NOT_ACTIVE') {
    return { status: 409, message: 'This live-location share has already ended.' };
  }
  return { status: 500, message: 'The live-location update could not be saved.' };
}

export async function PATCH(request: Request, { params }: RouteContext) {
  const user = await getLinkedUser();
  if (!user) {
    return NextResponse.json(
      { message: 'Your session has expired. Please sign in again.' },
      { status: 401, headers: noStore },
    );
  }

  const { conversationId, locationId } = await params;
  if (!validId(conversationId) || !validId(locationId)) {
    return NextResponse.json(
      { message: 'Invalid location share.' },
      { status: 400, headers: noStore },
    );
  }

  const body = await readJsonObject(request);
  if (!body || (body.action !== 'UPDATE' && body.action !== 'STOP')) {
    return NextResponse.json(
      { message: 'Choose a valid live-location action.' },
      { status: 400, headers: noStore },
    );
  }

  try {
    if (body.action === 'STOP') {
      const location = await stopDirectMessageLocation(
        conversationId,
        locationId,
        user.users_id,
      );
      return NextResponse.json({ ok: true, location }, { headers: noStore });
    }

    const result = await updateDirectMessageLocation(
      conversationId,
      locationId,
      user.users_id,
      body.latitude,
      body.longitude,
      body.accuracy ?? null,
    );
    return NextResponse.json(result, { headers: noStore });
  } catch (error) {
    const result = responseForError(error);
    if (result.status >= 500) {
      const databaseError = error && typeof error === 'object'
        ? error as { code?: unknown; constraint?: unknown }
        : null;
      console.error('Direct-message live location action failed:', {
        errorName: error instanceof Error ? error.name : 'NonError',
        errorCode: typeof databaseError?.code === 'string' ? databaseError.code : undefined,
        constraint: typeof databaseError?.constraint === 'string' ? databaseError.constraint : undefined,
      });
    }
    return NextResponse.json(
      { message: result.message },
      { status: result.status, headers: noStore },
    );
  }
}
