import { notFound } from 'next/navigation';

import { requireLinkedUser } from '@/lib/linked-user';
import { getDirectConversationMessages } from '@/models/messaging.js';
import ConversationView from '../../components/ConversationView';

export const dynamic = 'force-dynamic';

const MAX_POSTGRES_BIGINT = '9223372036854775807';

function isValidBigintId(value: string) {
  return (
    /^[1-9]\d{0,18}$/.test(value) &&
    value.length <= 19 &&
    !(value.length === 19 && value > MAX_POSTGRES_BIGINT)
  );
}

export default async function DirectConversationPage({
  params,
}: {
  params: Promise<{ conversationId: string }>;
}) {
  const user = await requireLinkedUser();
  const { conversationId } = await params;

  if (!isValidBigintId(conversationId)) notFound();

  const data = await getDirectConversationMessages(
    conversationId,
    user.users_id,
    null,
    50,
  );

  if (!data) notFound();

  // The client marks visible conversations read after opening; avoid side
  // effects here because Next.js may prefetch this route.
  return (
    <main className="feed-page">
      <ConversationView
        conversationId={conversationId}
        viewerId={String(user.users_id)}
        participant={data.conversation}
        initialMessages={data.messages}
        initialHasMore={data.hasMore}
        initialPinnedMessages={data.pinnedMessages}
      />
    </main>
  );
}
