import { redirect } from 'next/navigation';

import { hasPermission } from '@/lib/authorization';
import { requireLinkedUser } from '@/lib/linked-user';

import ReportsManager from '../components/ReportsManager';

export default async function ReportsPage() {
  const user = await requireLinkedUser();
  if (!hasPermission(user, 'content.moderate')) redirect('/feed');

  return (
    <main className="feed-page">
      <h1>Post reports</h1>
      <p>Review reports that are pending or under review.</p>
      <ReportsManager />
    </main>
  );
}
