import { NextResponse } from 'next/server';

import { getLinkedUser } from '@/lib/linked-user';
import { searchDirectMessageUsers } from '@/models/messaging.js';

export const runtime = 'nodejs';

const noStore = { 'Cache-Control': 'private, no-store, max-age=0' };

export async function GET(request: Request) {
  const user = await getLinkedUser();
  if (!user) {
    return NextResponse.json(
      { message: 'Your session has expired. Please sign in again.' },
      { status: 401, headers: noStore },
    );
  }

  const query = new URL(request.url).searchParams.get('q')?.trim() || '';
  if (query.length < 2) {
    return NextResponse.json({ recipients: [] }, { headers: noStore });
  }

  try {
    const recipients = await searchDirectMessageUsers(user.users_id, query, 20);
    return NextResponse.json({ recipients }, { headers: noStore });
  } catch (error) {
    console.error('Could not search HavenSocial forwarding recipients:', {
      errorName: error instanceof Error ? error.name : 'NonError',
    });
    return NextResponse.json(
      { message: 'Recipients could not be searched. Please try again.' },
      { status: 500, headers: noStore },
    );
  }
}
