import { NextResponse } from 'next/server';

import { getLinkedUser } from '@/lib/linked-user';
import { touchDirectMessagePresence } from '@/models/messaging.js';

export const runtime = 'nodejs';

const noStore = { 'Cache-Control': 'private, no-store, max-age=0' };

/** Update the authenticated user's app-wide online-presence heartbeat. */
export async function POST() {
  const user = await getLinkedUser();
  if (!user) {
    return NextResponse.json(
      { message: 'Your session has expired. Please sign in again.' },
      { status: 401, headers: noStore },
    );
  }

  try {
    await touchDirectMessagePresence(user.users_id);
    return NextResponse.json({ ok: true }, { headers: noStore });
  } catch (error) {
    console.error('HavenSocial user-presence heartbeat failed:', {
      errorName: error instanceof Error ? error.name : 'NonError',
      ...(typeof error === 'object' && error !== null && 'code' in error && typeof error.code === 'string'
        ? { databaseCode: error.code }
        : {}),
    });
    return NextResponse.json(
      { message: 'Presence could not be updated.' },
      { status: 500, headers: noStore },
    );
  }
}
