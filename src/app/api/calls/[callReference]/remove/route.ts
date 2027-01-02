import { NextResponse } from 'next/server';
import { getLinkedUser } from '@/lib/linked-user';
import { readJsonObject } from '@/lib/http';
import { removeCallParticipant } from '@/models/calls.js';

export const runtime = 'nodejs';
type RouteContext = { params: Promise<{ callReference: string }> };
const noStore = { 'Cache-Control': 'private, no-store, max-age=0' };

export async function POST(request: Request, { params }: RouteContext) {
  const user = await getLinkedUser();
  if (!user) return NextResponse.json({ message: 'Unauthorized' }, { status: 401, headers: noStore });
  const body = await readJsonObject(request);
  if (!body || typeof body.participantId !== 'string') {
    return NextResponse.json({ message: 'A participant is required.' }, { status: 400, headers: noStore });
  }
  try {
    const { callReference } = await params;
    await removeCallParticipant(callReference, user.users_id, body.participantId);
    return NextResponse.json({ ok: true }, { headers: noStore });
  } catch (error) {
    const code = error instanceof Error ? error.message : '';
    if (code === 'CALL_NOT_FOUND') return NextResponse.json({ message: 'Call not found.' }, { status: 404, headers: noStore });
    if (code === 'CALL_MODERATION_NOT_ALLOWED') return NextResponse.json({ message: 'Only a host or moderator can remove participants.' }, { status: 403, headers: noStore });
    console.error('Call participant removal failed:', { errorName: error instanceof Error ? error.name : 'NonError' });
    return NextResponse.json({ message: 'The participant could not be removed.' }, { status: 500, headers: noStore });
  }
}
