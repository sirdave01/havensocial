import { requireLinkedUser } from '@/lib/linked-user';
import { getCallHistory } from '@/models/calls.js';
import Link from 'next/link';
import { Phone, Video } from 'lucide-react';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

function formatCallDuration(seconds: number) {
  const safeSeconds = Math.max(0, Math.floor(seconds));
  const hours = Math.floor(safeSeconds / 3600);
  const minutes = Math.floor((safeSeconds % 3600) / 60);
  const remainder = safeSeconds % 60;
  return hours > 0
    ? `${hours}:${String(minutes).padStart(2, '0')}:${String(remainder).padStart(2, '0')}`
    : `${minutes}:${String(remainder).padStart(2, '0')}`;
}

export default async function CallHistoryPage() {
  const user = await requireLinkedUser();
  const calls = await getCallHistory(user.users_id, 100);

  return (
    <main className="feed-page">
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
          <h1 style={{ margin: 0, fontSize: 24 }}>Call history</h1>
          <p style={{ margin: '6px 0 0', color: 'var(--text-muted, #64748b)', fontSize: 13 }}>
            Audio and video calls you started or received.
          </p>
        </header>

        {calls.length === 0 ? (
          <p style={{ margin: 0, padding: 24, color: 'var(--text-muted, #64748b)' }}>
            No call history yet.
          </p>
        ) : (
          <div style={{ display: 'grid' }}>
            {calls.map((call: Record<string, unknown>) => {
              const callType = String(call.call_type);
              const status = String(call.status);
              const duration = Number(call.duration_seconds);
              const startedAt = call.started_at instanceof Date
                ? call.started_at
                : new Date(String(call.started_at));
              const conversationId = call.conversation_id == null
                ? null
                : String(call.conversation_id);
              return (
                <div
                  key={String(call.call_reference)}
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    gap: 12,
                    padding: '14px 18px',
                    borderBottom: '1px solid var(--border, #e5e7eb)',
                  }}
                >
                  <span
                    aria-hidden="true"
                    style={{
                      width: 42,
                      height: 42,
                      borderRadius: '50%',
                      display: 'grid',
                      placeItems: 'center',
                      background: 'var(--surface-secondary, #e2e8f0)',
                    }}
                  >
                    {callType === 'VIDEO'
                      ? <Video size={20} />
                      : <Phone size={20} />}
                  </span>
                  <div style={{ minWidth: 0, flex: 1 }}>
                    <strong style={{ display: 'block', fontSize: 14 }}>
                      {callType === 'VIDEO' ? 'Video call' : 'Audio call'}
                    </strong>
                    <small style={{ display: 'block', color: 'var(--text-muted, #64748b)', marginTop: 3 }}>
                      {status.charAt(0) + status.slice(1).toLowerCase()}
                      {' · '}
                      {Number.isFinite(startedAt.getTime())
                        ? startedAt.toLocaleString()
                        : 'Unknown time'}
                      {Number.isFinite(duration) && duration > 0
                        ? ` · ${formatCallDuration(duration)}`
                        : ''}
                    </small>
                  </div>
                  {conversationId && (
                    <Link
                      href={`/messages/${encodeURIComponent(conversationId)}`}
                      style={{ fontSize: 12, fontWeight: 700 }}
                    >
                      Conversation
                    </Link>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </section>
    </main>
  );
}
