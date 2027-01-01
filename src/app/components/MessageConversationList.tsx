'use client';

import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';

const CONVERSATION_REFRESH_INTERVAL_MS = 10_000;

export type InboxConversation = {
  conversation_id: string;
  updated_at: string | Date;
  other_user_id: string;
  other_sub: string;
  other_name: string;
  other_username: string | null;
  other_picture: string | null;
  is_muted: boolean;
  is_pinned: boolean;
  is_archived: boolean;
  is_blocked_by_me: boolean;
  last_message_content: string;
  last_message_id: string | null;
  last_message_at: string | Date | null;
  last_message_sender_id: string | null;
  unread_count: number;
};

type InboxResponse = {
  conversations?: InboxConversation[];
  message?: string;
};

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

export default function MessageConversationList({
  initialConversations,
  viewerId,
  archivedView,
}: {
  initialConversations: InboxConversation[];
  viewerId: string;
  archivedView: boolean;
}) {
  const [conversations, setConversations] = useState(initialConversations);
  const [refreshError, setRefreshError] = useState('');
  const [actionError, setActionError] = useState('');
  const [busyConversationId, setBusyConversationId] = useState<string | null>(null);
  const [openActionsConversationId, setOpenActionsConversationId] = useState<string | null>(null);
  const longPressTimerRef = useRef<number | null>(null);
  const suppressClickRef = useRef(false);

  useEffect(() => {
    setConversations(initialConversations);
  }, [initialConversations]);

  useEffect(() => () => {
    if (longPressTimerRef.current !== null) {
      window.clearTimeout(longPressTimerRef.current);
    }
  }, []);

  useEffect(() => {
    let active = true;
    let requestInFlight = false;
    let activeRequest: AbortController | null = null;

    const refreshConversations = async () => {
      if (!active || requestInFlight || document.visibilityState === 'hidden') return;
      requestInFlight = true;
      activeRequest = new AbortController();

      try {
        const response = await fetch(
          archivedView ? '/api/messages/conversations?archived=1' : '/api/messages/conversations',
          {
          credentials: 'same-origin',
          cache: 'no-store',
          headers: { Accept: 'application/json' },
          signal: activeRequest.signal,
          },
        );
        const payload = await response.json() as InboxResponse;
        if (!response.ok) {
          throw new Error(payload.message || 'Your conversations could not be refreshed.');
        }
        if (!Array.isArray(payload.conversations)) {
          throw new Error('The conversation list response was invalid.');
        }
        if (active) {
          setConversations(payload.conversations);
          setRefreshError('');
        }
      } catch (error) {
        if (active && !(error instanceof DOMException && error.name === 'AbortError')) {
          setRefreshError(
            error instanceof Error ? error.message : 'Your conversations could not be refreshed.',
          );
        }
      } finally {
        requestInFlight = false;
        activeRequest = null;
      }
    };

    const handleVisibility = () => {
      if (document.visibilityState === 'visible') void refreshConversations();
    };
    const intervalId = window.setInterval(
      () => void refreshConversations(),
      CONVERSATION_REFRESH_INTERVAL_MS,
    );
    window.addEventListener('focus', refreshConversations);
    window.addEventListener('havensocial:messages-updated', refreshConversations);
    document.addEventListener('visibilitychange', handleVisibility);
    void refreshConversations();

    return () => {
      active = false;
      activeRequest?.abort();
      window.clearInterval(intervalId);
      window.removeEventListener('focus', refreshConversations);
      window.removeEventListener('havensocial:messages-updated', refreshConversations);
      document.removeEventListener('visibilitychange', handleVisibility);
    };
  }, [archivedView]);

  async function updateConversation(
    conversation: InboxConversation,
    action: 'mute' | 'pin' | 'archive' | 'delete' | 'block',
    enabled: boolean,
  ) {
    if (busyConversationId) return;
    if (action === 'delete' && !window.confirm('Delete this conversation from your inbox?')) return;
    if (action === 'block' && enabled && !window.confirm(`Block ${conversation.other_name}? They will no longer be able to message you.`)) return;
    setBusyConversationId(conversation.conversation_id);
    setActionError('');
    try {
      const response = await fetch(
        `/api/messages/conversations/${encodeURIComponent(conversation.conversation_id)}/settings`,
        {
          method: 'PATCH',
          credentials: 'same-origin',
          cache: 'no-store',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ action, enabled }),
        },
      );
      const payload = await response.json() as { message?: string };
      if (!response.ok) throw new Error(payload.message || 'This conversation setting could not be saved.');

      if (action === 'archive' || action === 'delete') {
        setConversations((items) => items.filter(
          (item) => item.conversation_id !== conversation.conversation_id,
        ));
      } else {
        setConversations((items) => items
          .map((item) => item.conversation_id !== conversation.conversation_id
            ? item
            : action === 'mute'
              ? { ...item, is_muted: enabled }
              : action === 'pin'
                ? { ...item, is_pinned: enabled }
                : { ...item, is_blocked_by_me: enabled })
          .sort((a, b) => Number(b.is_pinned) - Number(a.is_pinned)));
      }
      setOpenActionsConversationId(null);
      window.dispatchEvent(new Event('havensocial:messages-updated'));
    } catch (error) {
      setActionError(error instanceof Error ? error.message : 'This conversation setting could not be saved.');
    } finally {
      setBusyConversationId(null);
    }
  }

  if (conversations.length === 0) {
    return (
      <div style={{ padding: '42px 20px', textAlign: 'center' }}>
        <div style={{ fontSize: 32, marginBottom: 10 }} aria-hidden="true">✉️</div>
        <h2 style={{ margin: 0, fontSize: 17 }}>
          {archivedView ? 'No archived conversations' : 'No conversations yet'}
        </h2>
        <p style={{ color: 'var(--text-muted, #64748b)', fontSize: 13, margin: '7px 0 0' }}>
          {archivedView
            ? 'Conversations you archive will appear here.'
            : 'Search for someone above to start a private conversation.'}
        </p>
        {refreshError && <p role="status" style={{ fontSize: 12 }}>{refreshError}</p>}
      </div>
    );
  }

  return (
    <>
      {refreshError && (
        <p role="status" style={{ margin: 0, padding: '8px 16px', color: 'var(--text-muted, #64748b)', fontSize: 12 }}>
          {refreshError} Showing the latest available conversations.
        </p>
      )}
      {actionError && (
        <p role="alert" style={{ margin: 0, padding: '8px 16px', color: '#dc2626', fontSize: 12 }}>
          {actionError}
        </p>
      )}
      {conversations.map((conversation) => {
        const unreadCount = Number(conversation.unread_count) || 0;
        const isOwnLastMessage =
          String(conversation.last_message_sender_id) === String(viewerId);
        const preview = conversation.last_message_content || 'Start a conversation';
        const actions = [
          ['pin', conversation.is_pinned ? 'Unpin conversation' : 'Pin conversation'],
          ['mute', conversation.is_muted ? 'Unmute' : 'Mute'],
          ['archive', archivedView ? 'Move to inbox' : 'Archive'],
          ['block', conversation.is_blocked_by_me ? 'Unblock account' : 'Block account'],
          ['delete', 'Delete conversation'],
        ] as const;

        return (
          <div
            key={conversation.conversation_id}
            onPointerDown={(event) => {
              if (event.pointerType === 'mouse' && event.button !== 0) return;
              if (longPressTimerRef.current !== null) {
                window.clearTimeout(longPressTimerRef.current);
              }
              longPressTimerRef.current = window.setTimeout(() => {
                suppressClickRef.current = true;
                setOpenActionsConversationId(conversation.conversation_id);
              }, 500);
            }}
            onPointerUp={() => {
              if (longPressTimerRef.current !== null) {
                window.clearTimeout(longPressTimerRef.current);
                longPressTimerRef.current = null;
              }
            }}
            onPointerLeave={() => {
              if (longPressTimerRef.current !== null) {
                window.clearTimeout(longPressTimerRef.current);
                longPressTimerRef.current = null;
              }
            }}
            onPointerCancel={() => {
              if (longPressTimerRef.current !== null) {
                window.clearTimeout(longPressTimerRef.current);
                longPressTimerRef.current = null;
              }
            }}
            onContextMenu={(event) => {
              event.preventDefault();
              setOpenActionsConversationId(conversation.conversation_id);
            }}
            onClickCapture={(event) => {
              if (!suppressClickRef.current) return;
              event.preventDefault();
              event.stopPropagation();
              suppressClickRef.current = false;
            }}
            onKeyDown={(event) => {
              if (event.key === 'Escape') setOpenActionsConversationId(null);
            }}
            style={{
              position: 'relative',
              display: 'flex',
              alignItems: 'center',
              gap: 8,
              padding: '8px 12px',
              borderBottom: '1px solid var(--border, #e5e7eb)',
              background: unreadCount > 0
                ? 'var(--notification-unread-background, rgba(37,99,235,.045))'
                : 'transparent',
            }}
          >
          <Link
            href={`/messages/${encodeURIComponent(conversation.conversation_id)}`}
            style={{ display: 'flex', alignItems: 'center', gap: 12, minWidth: 0, flex: 1, padding: '5px 4px', color: 'inherit', textDecoration: 'none' }}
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
                  {conversation.is_pinned ? ' · Pinned' : ''}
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
                <span style={{ minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', color: unreadCount > 0 ? 'var(--text, #0f172a)' : 'var(--text-muted, #64748b)', fontSize: 13, fontWeight: unreadCount > 0 ? 600 : 400 }}>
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
          <button
            type="button"
            aria-label={`Open actions for ${conversation.other_name}`}
            aria-expanded={openActionsConversationId === conversation.conversation_id}
            aria-haspopup="true"
            disabled={busyConversationId === conversation.conversation_id}
            onClick={() => setOpenActionsConversationId((current) => (
              current === conversation.conversation_id ? null : conversation.conversation_id
            ))}
            style={{
              flex: '0 0 auto',
              minHeight: 36,
              minWidth: 36,
              padding: '0 10px',
              borderRadius: 8,
              border: '1px solid var(--border, #cbd5e1)',
              background: 'var(--surface, transparent)',
              color: 'inherit',
              cursor: 'pointer',
            }}
          >
            ...
          </button>
          {openActionsConversationId === conversation.conversation_id && (
            <div
              role="group"
              aria-label={`Actions for ${conversation.other_name}`}
              style={{
                position: 'absolute',
                zIndex: 5,
                top: 'calc(100% - 4px)',
                right: 12,
                width: 'min(220px, calc(100vw - 48px))',
                padding: 5,
                border: '1px solid var(--border, #cbd5e1)',
                borderRadius: 10,
                background: 'var(--surface, #fff)',
                color: 'var(--foreground, #0f172a)',
                boxShadow: '0 8px 24px rgba(0,0,0,.18)',
              }}
            >
              {actions.map(([action, label]) => (
                <button
                  key={action}
                  type="button"
                  disabled={busyConversationId === conversation.conversation_id}
                  onClick={() => {
                    setOpenActionsConversationId(null);
                    const enabled = action === 'pin'
                      ? !conversation.is_pinned
                      : action === 'mute'
                        ? !conversation.is_muted
                        : action === 'archive'
                          ? !archivedView
                          : action === 'block'
                            ? !conversation.is_blocked_by_me
                            : true;
                    void updateConversation(conversation, action, enabled);
                  }}
                  style={{
                    display: 'block',
                    width: '100%',
                    minHeight: 38,
                    padding: '8px 10px',
                    border: 0,
                    borderRadius: 6,
                    background: 'transparent',
                    color: action === 'delete' ? '#dc2626' : 'inherit',
                    textAlign: 'left',
                    cursor: 'pointer',
                  }}
                >
                  {label}
                </button>
              ))}
            </div>
          )}
          </div>
        );
      })}
    </>
  );
}
