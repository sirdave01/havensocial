import { NextResponse } from 'next/server';

import { getLinkedUser } from '@/lib/linked-user';
import { readJsonObject } from '@/lib/http';
import {
  copyPrivateMessageMediaForForward,
  MessageMediaValidationError,
  MessageMediaStorageConfigurationError,
} from '@/lib/message-media';
import {
  getDirectConversationForUser,
  getDirectMessageForForward,
  getOrCreateDirectConversation,
  sendDirectMessage,
} from '@/models/messaging.js';

type RouteContext = {
  params: Promise<{ conversationId: string; messageId: string }>;
};

const noStore = { 'Cache-Control': 'private, no-store, max-age=0' };
const MAX_POSTGRES_BIGINT = '9223372036854775807';

function isValidBigintId(value: string) {
  return (
    /^[1-9]\d{0,18}$/.test(value) &&
    value.length <= 19 &&
    !(value.length === 19 && value > MAX_POSTGRES_BIGINT)
  );
}

function errorMessage(error: unknown) {
  return error instanceof Error ? error.message : '';
}

export async function POST(request: Request, { params }: RouteContext) {
  const user = await getLinkedUser();
  if (!user) {
    return NextResponse.json(
      { message: 'Your session has expired. Please sign in again.' },
      { status: 401, headers: noStore },
    );
  }

  const { conversationId, messageId } = await params;
  if (!isValidBigintId(conversationId) || !isValidBigintId(messageId)) {
    return NextResponse.json(
      { message: 'Message not found.' },
      { status: 404, headers: noStore },
    );
  }

  const body = await readJsonObject(request);
  const recipientSub = typeof body?.recipientSub === 'string'
    ? body.recipientSub.trim()
    : '';

  if (!recipientSub || recipientSub.length > 255) {
    return NextResponse.json(
      { message: 'Choose a valid recipient.' },
      { status: 400, headers: noStore },
    );
  }

  try {
    const sourceConversation = await getDirectConversationForUser(
      conversationId,
      user.users_id,
    );
    if (!sourceConversation) {
      return NextResponse.json(
        { message: 'The source conversation could not be found.' },
        { status: 404, headers: noStore },
      );
    }
    if (!sourceConversation.can_send) {
      return NextResponse.json(
        { message: 'You cannot forward messages from this conversation.' },
        { status: 403, headers: noStore },
      );
    }

    const sourceMessage = await getDirectMessageForForward(
      conversationId,
      messageId,
      user.users_id,
    );
    if (!sourceMessage) {
      return NextResponse.json(
        { message: 'This message no longer exists or cannot be forwarded.' },
        { status: 404, headers: noStore },
      );
    }

    const targetConversationId = await getOrCreateDirectConversation(
      user.users_id,
      recipientSub,
    );
    const targetConversation = await getDirectConversationForUser(
      targetConversationId,
      user.users_id,
    );
    if (!targetConversation || !targetConversation.can_send) {
      return NextResponse.json(
        { message: 'You cannot send messages to this recipient.' },
        { status: 403, headers: noStore },
      );
    }

    const copiedAttachments: Array<{
      key: string;
      mediaType: string;
      mimeType: string;
      fileSize: number;
      fileName: string;
    }> = [];

    // Re-home each private object under the destination conversation. This
    // preserves private membership checks for photos, videos, documents and VNs.
    for (const media of sourceMessage.media || []) {
      const copied = await copyPrivateMessageMediaForForward(
        media.storage_key,
        conversationId,
        targetConversationId,
        user.users_id,
        media.file_name,
      );
      copiedAttachments.push(copied);
    }

    const forwardedMessage = await sendDirectMessage(
      targetConversationId,
      user.users_id,
      sourceMessage.content,
      copiedAttachments,
      null,
      true,
    );

    return NextResponse.json(
      {
        message: 'Message forwarded successfully.',
        conversationId: targetConversationId,
        forwardedMessage,
      },
      { status: 201, headers: noStore },
    );
  } catch (error) {
    const code = errorMessage(error);

    if (code === 'MESSAGING_BLOCKED' || code === 'RECIPIENT_NOT_FOUND') {
      return NextResponse.json(
        { message: 'You cannot forward a message to this recipient.' },
        { status: 403, headers: noStore },
      );
    }
    if (code === 'CANNOT_MESSAGE_SELF') {
      return NextResponse.json(
        { message: 'You cannot forward a message to yourself.' },
        { status: 400, headers: noStore },
      );
    }
    if (error instanceof MessageMediaValidationError) {
      return NextResponse.json(
        { message: error.message },
        { status: 400, headers: noStore },
      );
    }
    if (error instanceof MessageMediaStorageConfigurationError) {
      console.error('Private media copy failed during message forwarding:', {
        errorName: error.name,
      });
      return NextResponse.json(
        { message: 'Private attachments could not be copied right now. Please try again.' },
        { status: 503, headers: noStore },
      );
    }

    console.error('HavenSocial message forwarding failed:', {
      errorName: error instanceof Error ? error.name : 'NonError',
      ...(typeof error === 'object' && error !== null && 'code' in error && typeof error.code === 'string'
        ? { databaseCode: error.code }
        : {}),
    });
    return NextResponse.json(
      { message: 'This message could not be forwarded. Please try again.' },
      { status: 500, headers: noStore },
    );
  }
}
