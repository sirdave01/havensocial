import { NextResponse } from 'next/server';

import { getLinkedUser } from '@/lib/linked-user';
import {
  deleteDirectMessage,
  editDirectMessage,
} from '@/models/messaging.js';

type RouteContext = {
  params: Promise<{ conversationId: string; messageId: string }>;
};

const noStore = { 'Cache-Control': 'private, no-store, max-age=0' };

async function getRouteIds(context: RouteContext) {
  const params = await context.params;
  return {
    conversationId: params.conversationId,
    messageId: params.messageId,
  };
}

export async function PATCH(request: Request, context: RouteContext) {
  const user = await getLinkedUser();
  if (!user) {
    return NextResponse.json({ message: 'Your session has expired. Please sign in again.' }, {
      status: 401,
      headers: noStore,
    });
  }

  const { conversationId, messageId } = await getRouteIds(context);
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ message: 'Invalid request body.' }, { status: 400, headers: noStore });
  }

  const content = body && typeof body === 'object' && 'content' in body
    ? (body as { content?: unknown }).content
    : undefined;
  if (typeof content !== 'string' || !content.trim() || content.trim().length > 10000) {
    return NextResponse.json({ message: 'Message text must contain between 1 and 10,000 characters.' }, {
      status: 400,
      headers: noStore,
    });
  }

  try {
    const message = await editDirectMessage(
      conversationId,
      messageId,
      user.users_id,
      content,
    );
    if (!message) {
      return NextResponse.json({
        message: 'Message not found, not yours to edit, or not eligible for editing. Only your own text-only messages can be edited.',
      }, { status: 404, headers: noStore });
    }
    return NextResponse.json({ message }, { headers: noStore });
  } catch (error) {
    console.error('Direct message edit failed:', error);
    return NextResponse.json({ message: 'This message could not be edited.' }, {
      status: 500,
      headers: noStore,
    });
  }
}

export async function DELETE(_request: Request, context: RouteContext) {
  const user = await getLinkedUser();
  if (!user) {
    return NextResponse.json({ message: 'Your session has expired. Please sign in again.' }, {
      status: 401,
      headers: noStore,
    });
  }

  const { conversationId, messageId } = await getRouteIds(context);
  try {
    const deleted = await deleteDirectMessage(conversationId, messageId, user.users_id);
    if (!deleted) {
      return NextResponse.json({ message: 'Message not found or not yours to delete.' }, {
        status: 404,
        headers: noStore,
      });
    }
    return NextResponse.json({ success: true }, { headers: noStore });
  } catch (error) {
    console.error('Direct message deletion failed:', error);
    return NextResponse.json({ message: 'This message could not be deleted.' }, {
      status: 500,
      headers: noStore,
    });
  }
}
