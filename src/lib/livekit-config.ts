import { randomUUID } from 'node:crypto';
import { AccessToken } from 'livekit-server-sdk';

export type LiveKitServerConfig = {
  url: string;
  apiKey: string;
  apiSecret: string;
};

export function getLiveKitServerConfig(): LiveKitServerConfig | null {
  const url = process.env.LIVEKIT_URL?.trim();
  const apiKey = process.env.LIVEKIT_API_KEY?.trim();
  const apiSecret = process.env.LIVEKIT_API_SECRET?.trim();

  if (!url || !apiKey || !apiSecret) return null;
  if (!/^wss?:\/\//i.test(url)) return null;

  return { url, apiKey, apiSecret };
}

export function createOpaqueCallRoomName(callReference: string) {
  return `haven-call-${callReference || randomUUID()}`;
}

export function createParticipantIdentity(
  userId: string | number,
  callReference: string,
) {
  return `hsu-${String(userId)}-${callReference}`;
}

export async function createLiveKitParticipantToken(
  config: LiveKitServerConfig,
  roomName: string,
  identity: string,
  isHostOrModerator: boolean,
  ttlSeconds = 60 * 60,
) {
  const token = new AccessToken(config.apiKey, config.apiSecret, {
    identity,
    ttl: ttlSeconds,
  });

  token.addGrant({
    roomJoin: true,
    room: roomName,
    canPublish: true,
    canSubscribe: true,
    canPublishData: true,
    roomAdmin: isHostOrModerator,
  });

  return token.toJwt();
}
