import { NextResponse } from 'next/server';
import { getLinkedUser } from '@/lib/linked-user';
import { declineCall } from '@/models/calls.js';

export const runtime = 'nodejs';
type RouteContext = { params: Promise<{ callReference: string }> };
const noStore = { 'Cache-Control': 'private, no-store, max-age=0' };

export async function POST(_request: Request, { params }: RouteContext) {
  const user = await getLinkedUser();
  if (!user) return NextResponse.json({ message: 'Unauthorized' }, { status: 401, headers: noStore });
  try {
    const { callReference } = await params;
    await declineCall(callReference, user.users_id);
    return NextResponse.json({ ok: true }, { headers: noStore });
  } catch (error) {
    const code = error instanceof Error ? error.message : '';
    if (code === 'CALL_NOT_FOUND') return NextResponse.json({ message: 'Call not found.' }, { status: 404, headers: noStore });
    console.error('Call decline failed:', { errorName: error instanceof Error ? error.name : 'NonError' });
    return NextResponse.json({ message: 'The call could not be declined.' }, { status: 500, headers: noStore });
  }
}
