import Link from 'next/link';
import { redirect } from 'next/navigation';

import { requireLinkedUser } from '@/lib/linked-user';
import {
  getDirectConversationInbox,
  getOrCreateDirectConversation,
  searchDirectMessageUsers,
} from '@/models/messaging.js';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

type SearchParams = Promise<{
  q?: string | string[];
  error?: string | string[];
}>;

type InboxConversation = {
  conversation_id: string;
  updated_at: string | Date;
  other_user_id: string;
  other_sub: string;
  other_name: string;
  other_username: string | null;
  other_picture: string | null;
  is_muted: boolean;
  last_message_content: string;
  last_message_id: string | null;
  last_message_is_forwarded: boolean | null;
  last_message_at: string | Date | null;
  last_message_sender_id: string | null;
  last_message_media_type: string | null;
  last_message_file_name: string | null;
  last_message_media_url: string | null;
  last_message_media_count: number;
  last_message_location_type: string | null;
  last_message_location_active: boolean | null;
  unread_count: number;
};

type Recipient = {
  user_id: string;
  bhid_sub: string;
  name: string;
  preferred_username: string | null;
  picture: string | null;
};

function firstParam(value: string | string[] | undefined) {
  return Array.isArray(value) ? value[0] : value;
}

function formatInboxTime(value: string | Date | null) {
  if (!value) return '';
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return '';

  const now = new Date();
  const sameDay = date.toDateString() === now.toDateString();
  if (sameDay) {
    return new Intl.DateTimeFormat('en-NG', {
      hour: 'numeric',
      minute: '2-digit',
    }).format(date);
  }

  const sameYear = date.getFullYear() === now.getFullYear();
  return new Intl.DateTimeFormat('en-NG', {
    day: 'numeric',
    month: 'short',
    ...(sameYear ? {} : { year: 'numeric' }),
  }).format(date);
}

function initials(name: string) {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  return (parts.length > 1
    ? `${parts[0][0]}${parts[1][0]}`
    : (parts[0] || 'H').slice(0, 2)
  ).toUpperCase();
}

async function startDirectConversation(formData: FormData) {
  'use server';

  const user = await requireLinkedUser();
  const recipientSub = String(formData.get('recipientSub') ?? '').trim();
  if (!recipientSub || recipientSub.length > 255) {
    redirect('/messages?error=invalid-recipient');
  }

  let conversationId: string;
  try {
    conversationId = await getOrCreateDirectConversation(
      user.users_id,
      recipientSub,
    );
  } catch (error) {
    const code = error instanceof Error ? error.message : '';
    if (code === 'CANNOT_MESSAGE_SELF') {
      redirect('/messages?error=self');
    }
    if (code === 'MESSAGING_BLOCKED') {
      redirect('/messages?error=blocked');
    }
    redirect('/messages?error=unavailable');
  }

  redirect(`/messages/${encodeURIComponent(conversationId)}`);
}

export default async function MessagesPage({
  searchParams,
}: {
  searchParams: SearchParams;
}) {
  const user = await requireLinkedUser();
  const params = await searchParams;
  const query = String(firstParam(params.q) ?? '').trim().slice(0, 80);
  const errorCode = firstParam(params.error) ?? '';

  const [conversations, recipients] = await Promise.all([
    getDirectConversationInbox(user.users_id, 50) as Promise<InboxConversation[]>,
    query.length >= 2
      ? searchDirectMessageUsers(user.users_id, query, 20) as Promise<Recipient[]>
      : Promise.resolve([] as Recipient[]),
  ]);

  const errorMessage = errorCode === 'invalid-recipient'
    ? 'Choose a valid account to message.'
    : errorCode === 'self'
      ? 'You cannot start a conversation with your own account.'
      : errorCode === 'blocked'
        ? 'A conversation cannot be started because one account has blocked the other.'
        : errorCode === 'unavailable'
          ? 'That account is unavailable for messaging right now.'
          : '';

  return (
    <main className="feed-page" style={{ width: '100%' }}>
      <section
        className="feed-item"
        style={{
          width: '100%',
          maxWidth: 820,
          margin: '0 auto',
          padding: 0,
          overflow: 'hidden',
        }}
      >
        <header
          style={{
            padding: '20px 18px 16px',
            borderBottom: '1px solid var(--border, #e5e7eb)',
          }}
        >
          <h1 style={{ margin: 0, fontSize: 24, lineHeight: 1.25 }}>Messages</h1>
          <p style={{ margin: '6px 0 0', color: 'var(--text-muted, #64748b)', fontSize: 13 }}>
            Your private conversations on HavenSocial.
          </p>
        </header>

        <div style={{ padding: 16, borderBottom: '1px solid var(--border, #e5e7eb)' }}>
          <form action="/messages" method="get" style={{ display: 'flex', gap: 8 }}>
            <input
              type="search"
              name="q"
              defaultValue={query}
              placeholder="Find people by name or username…"
              aria-label="Find people to message"
              minLength={2}
              maxLength={80}
              style={{
                flex: 1,
                minWidth: 0,
                padding: '11px 13px',
                border: '1px solid var(--border, #cbd5e1)',
                borderRadius: 10,
                background: 'var(--input, transparent)',
                color: 'inherit',
              }}
            />
            <button
              type="submit"
              style={{
                border: 0,
                borderRadius: 10,
                padding: '0 16px',
                background: 'var(--primary, #2563eb)',
                color: '#fff',
                fontWeight: 600,
                cursor: 'pointer',
              }}
            >
              Search
            </button>
          </form>

          {errorMessage && (
            <p role="alert" style={{ color: '#dc2626', fontSize: 13, margin: '10px 0 0' }}>
              {errorMessage}
            </p>
          )}

          {query.length >= 2 && (
            <div style={{ marginTop: 14 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
                <strong style={{ fontSize: 13 }}>People matching “{query}”</strong>
                <Link href="/messages" style={{ fontSize: 12, color: 'var(--link, #2563eb)' }}>
                  Clear search
                </Link>
              </div>

              {recipients.length === 0 ? (
                <p style={{ color: 'var(--text-muted, #64748b)', fontSize: 13, margin: '10px 0 0' }}>
                  No matching accounts found. Try another name or username.
                </p>
              ) : (
                <div style={{ display: 'grid', gap: 8, marginTop: 10 }}>
                  {recipients.map((recipient) => (
                    <form
                      key={recipient.bhid_sub}
                      action={startDirectConversation}
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        gap: 10,
                        padding: 9,
                        border: '1px solid var(--border, #e5e7eb)',
                        borderRadius: 12,
                      }}
                    >
                      <input type="hidden" name="recipientSub" value={recipient.bhid_sub} />
                      <div
                        aria-hidden="true"
                        style={{
                          width: 40,
                          height: 40,
                          flex: '0 0 40px',
                          borderRadius: '50%',
                          overflow: 'hidden',
                          display: 'grid',
                          placeItems: 'center',
                          background: 'var(--surface-secondary, #e2e8f0)',
                          color: 'var(--foreground, #334155)',
                          fontWeight: 700,
                          fontSize: 12,
                        }}
                      >
                        {recipient.picture ? (
                          // eslint-disable-next-line @next/next/no-img-element
                          <img
                            src={recipient.picture}
                            alt=""
                            loading="lazy"
                            style={{ width: '100%', height: '100%', objectFit: 'cover' }}
                          />
                        ) : initials(recipient.name)}
                      </div>
                      <div style={{ minWidth: 0, flex: 1 }}>
                        <strong style={{ display: 'block', fontSize: 13 }}>{recipient.name}</strong>
                        {recipient.preferred_username && (
                          <span style={{ display: 'block', color: 'var(--text-muted, #64748b)', fontSize: 12 }}>
                            @{recipient.preferred_username}
                          </span>
                        )}
                      </div>
                      <button
                        type="submit"
                        style={{
                          border: '1px solid var(--border, #cbd5e1)',
                          borderRadius: 9,
                          padding: '8px 11px',
                          color: 'inherit',
                          background: 'transparent',
                          fontWeight: 600,
                          cursor: 'pointer',
                        }}
                      >
                        Message
                      </button>
                    </form>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>

        <div>
          {conversations.length === 0 ? (
            <div style={{ padding: '42px 20px', textAlign: 'center' }}>
              <div style={{ fontSize: 32, marginBottom: 10 }} aria-hidden="true">✉️</div>
              <h2 style={{ margin: 0, fontSize: 17 }}>No conversations yet</h2>
              <p style={{ color: 'var(--text-muted, #64748b)', fontSize: 13, margin: '7px 0 0' }}>
                Search for someone above to start a private conversation.
              </p>
            </div>
          ) : (
            conversations.map((conversation) => {
              const unreadCount = Number(conversation.unread_count) || 0;
              const isOwnLastMessage = String(conversation.last_message_sender_id) === String(user.users_id);
              const preview = conversation.last_message_content || 'Start a conversation';

              return (
                <Link
                  key={conversation.conversation_id}
                  href={`/messages/${encodeURIComponent(conversation.conversation_id)}`}
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    gap: 12,
                    padding: '13px 16px',
                    borderBottom: '1px solid var(--border, #e5e7eb)',
                    color: 'inherit',
                    textDecoration: 'none',
                    background: unreadCount > 0 ? 'var(--notification-unread-background, rgba(37,99,235,.045))' : 'transparent',
                  }}
                >
                  <div
                    aria-hidden="true"
                    style={{
                      width: 48,
                      height: 48,
                      flex: '0 0 48px',
                      borderRadius: '50%',
                      overflow: 'hidden',
                      display: 'grid',
                      placeItems: 'center',
                      background: 'var(--surface-secondary, #e2e8f0)',
                      color: 'var(--foreground, #334155)',
                      fontWeight: 700,
                      fontSize: 13,
                    }}
                  >
                    {conversation.other_picture ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img
                        src={conversation.other_picture}
                        alt=""
                        loading="lazy"
                        style={{ width: '100%', height: '100%', objectFit: 'cover' }}
                      />
                    ) : initials(conversation.other_name)}
                  </div>

                  <div style={{ minWidth: 0, flex: 1 }}>
                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10 }}>
                      <strong style={{ minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', fontSize: 14 }}>
                        {conversation.other_name}
                        {conversation.other_username ? (
                          <span style={{ marginLeft: 5, color: 'var(--text-muted, #64748b)', fontWeight: 400, fontSize: 12 }}>
                            @{conversation.other_username}
                          </span>
                        ) : null}
                      </strong>
                      <span style={{ flex: '0 0 auto', color: 'var(--text-muted, #64748b)', fontSize: 11 }}>
                        {formatInboxTime(conversation.last_message_at || conversation.updated_at)}
                      </span>
                    </div>
                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10, marginTop: 5 }}>
                      <span style={{ minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', color: unreadCount > 0 ? 'var(--foreground, #0f172a)' : 'var(--text-muted, #64748b)', fontSize: 13, fontWeight: unreadCount > 0 ? 600 : 400 }}>
                        {isOwnLastMessage && conversation.last_message_id ? 'You: ' : ''}
                        {preview}
                        {conversation.is_muted ? ' · Muted' : ''}
                      </span>
                      {unreadCount > 0 && (
                        <span
                          aria-label={`${unreadCount} unread messages`}
                          style={{
                            flex: '0 0 auto',
                            minWidth: 20,
                            height: 20,
                            padding: '0 6px',
                            borderRadius: 999,
                            display: 'inline-flex',
                            alignItems: 'center',
                            justifyContent: 'center',
                            background: 'var(--primary, #2563eb)',
                            color: '#fff',
                            fontSize: 11,
                            fontWeight: 700,
                          }}
                        >
                          {unreadCount > 99 ? '99+' : unreadCount}
                        </span>
                      )}
                    </div>
                  </div>
                </Link>
              );
            })
          )}
        </div>
      </section>
    </main>
  );
}
