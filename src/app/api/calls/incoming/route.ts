import { NextResponse } from 'next/server';
import { getLinkedUser } from '@/lib/linked-user';
import { getIncomingCalls } from '@/models/calls.js';

export const runtime = 'nodejs';
const noStore = { 'Cache-Control': 'private, no-store, max-age=0' };

export async function GET() {
  const user = await getLinkedUser();
  if (!user) {
    return NextResponse.json({ message: 'Unauthorized' }, { status: 401, headers: noStore });
  }
  try {
    const calls = await getIncomingCalls(user.users_id);
    return NextResponse.json({ calls }, { headers: noStore });
  } catch (error) {
    console.error('Incoming call retrieval failed:', {
      errorName: error instanceof Error ? error.name : 'NonError',
    });
    return NextResponse.json({ message: 'Incoming calls could not be loaded.' }, { status: 500, headers: noStore });
  }
}
