import { NextResponse } from 'next/server';
import { getLinkedUser } from '@/lib/linked-user';
import { getCallHistory } from '@/models/calls.js';

export const runtime = 'nodejs';
const noStore = { 'Cache-Control': 'private, no-store, max-age=0' };

export async function GET(request: Request) {
  const user = await getLinkedUser();
  if (!user) {
    return NextResponse.json({ message: 'Unauthorized' }, { status: 401, headers: noStore });
  }
  const limit = Number(new URL(request.url).searchParams.get('limit') || 50);
  try {
    const calls = await getCallHistory(user.users_id, limit);
    return NextResponse.json({ calls }, { headers: noStore });
  } catch (error) {
    console.error('Call history retrieval failed:', {
      errorName: error instanceof Error ? error.name : 'NonError',
    });
    return NextResponse.json({ message: 'Call history could not be loaded.' }, { status: 500, headers: noStore });
  }
}
