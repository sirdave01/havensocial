import Link from 'next/link';
import { redirect } from 'next/navigation';

import { requireLinkedUser } from '@/lib/linked-user';
import {
  getDirectConversationInbox,
  getOrCreateDirectConversation,
  searchDirectMessageUsers,
} from '@/models/messaging.js';
import MessageConversationList, {
  type InboxConversation,
} from '../components/MessageConversationList';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

type SearchParams = Promise<{
  q?: string | string[];
  error?: string | string[];
  view?: string | string[];
}>;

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
  const archivedView = firstParam(params.view) === 'archived';

  const [conversations, recipients] = await Promise.all([
    getDirectConversationInbox(user.users_id, 50, archivedView) as Promise<InboxConversation[]>,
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
          <Link
            href={archivedView ? '/messages' : '/messages?view=archived'}
            style={{ display: 'inline-block', marginTop: 10, fontSize: 13 }}
          >
            {archivedView ? 'Back to inbox' : 'Archived conversations'}
          </Link>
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

        <MessageConversationList
          initialConversations={conversations}
          viewerId={String(user.users_id)}
          archivedView={archivedView}
        />
      </section>
    </main>
  );
}
