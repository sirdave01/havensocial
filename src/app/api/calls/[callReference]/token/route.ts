import { NextResponse } from 'next/server';
import { getLinkedUser } from '@/lib/linked-user';
import {
  createLiveKitParticipantToken,
  createParticipantIdentity,
  getLiveKitServerConfig,
} from '@/lib/livekit-config';
import { getCallTokenData } from '@/models/calls.js';

export const runtime = 'nodejs';

type RouteContext = {
  params: Promise<{ callReference: string }>;
};

const noStore = { 'Cache-Control': 'private, no-store, max-age=0' };

export async function POST(
  _request: Request,
  { params }: RouteContext,
) {
  const user = await getLinkedUser();
  if (!user) {
    return NextResponse.json({ message: 'Unauthorized' }, { status: 401, headers: noStore });
  }

  const config = getLiveKitServerConfig();
  if (!config) {
    return NextResponse.json(
      { message: 'LiveKit calling is not configured. Configure LIVEKIT_URL, LIVEKIT_API_KEY and LIVEKIT_API_SECRET on the server.' },
      { status: 503, headers: noStore },
    );
  }

  try {
    const { callReference } = await params;
    const call = await getCallTokenData(callReference, user.users_id);
    const identity = createParticipantIdentity(user.users_id, call.call_reference);
    const token = await createLiveKitParticipantToken(
      config,
      call.livekit_room_name,
      identity,
      ['HOST', 'MODERATOR'].includes(call.participant_role),
    );

    return NextResponse.json(
      {
        token,
        url: config.url,
        callType: call.call_type,
        callReference: call.call_reference,
        isHost: String(call.initiated_by) === String(user.users_id),
      },
      { headers: noStore },
    );
  } catch (error) {
    const code = error instanceof Error ? error.message : '';
    if (code === 'CALL_NOT_FOUND') {
      return NextResponse.json({ message: 'Call not found.' }, { status: 404, headers: noStore });
    }
    if (code === 'CALL_NOT_ACTIVE') {
      return NextResponse.json({ message: 'This call is no longer active.' }, { status: 409, headers: noStore });
    }
    console.error('LiveKit token generation failed:', {
      errorName: error instanceof Error ? error.name : 'NonError',
    });
    return NextResponse.json({ message: 'A secure call token could not be created.' }, { status: 500, headers: noStore });
  }
}
