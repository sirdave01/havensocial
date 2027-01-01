import { randomUUID } from 'node:crypto';
import Link from 'next/link';

import {
  getCurrentBhidProfile,
  getBhidProfiles,
} from '@/lib/bhid/profile';
import { requireLinkedUser } from '@/lib/linked-user';
import {
  getFollowingFeed,
  getUnseenFeed,
} from '../../models/tweets.js';
import ComposePost from '../components/ComposePost';
import PostCard, { type Post } from '../components/PostCard';

const PAGE_SIZE = 20;
const MAX_PAGE = 10000;

export const dynamic = 'force-dynamic';

function parsePage(value?: string) {
  const parsed = Number(value);
  return Number.isSafeInteger(parsed) && parsed >= 1
    ? Math.min(parsed, MAX_PAGE)
    : 1;
}

function feedPageHref(tab: string, page: number, shuffleSeed?: string, cursor?: string) {
  const params = new URLSearchParams();
  if (tab === 'following') params.set('tab', 'following');
  if (tab === 'following' && page > 1) {
    params.set('page', String(page));
  } else if (tab === 'for-you' && shuffleSeed) {
    params.set('shuffleSeed', shuffleSeed);
    if (cursor) params.set('shuffleCursor', cursor);
  }
  const query = params.toString();
  return query ? `/feed?${query}` : '/feed';
}

export default async function FeedPage({
  searchParams,
}: {
  searchParams: Promise<{
    tab?: string;
    page?: string;
    shuffleSeed?: string;
    shuffleCursor?: string;
    error?: string;
  }>;
}) {
  const user = await requireLinkedUser();
  const {
    tab,
    page: pageParam,
    shuffleSeed: rawShuffleSeed,
    shuffleCursor: rawShuffleCursor,
    error,
  } = await searchParams;
  const activeTab = tab === 'following' ? 'following' : 'for-you';
  const shuffleSeed = rawShuffleSeed && /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(rawShuffleSeed)
    ? rawShuffleSeed
    : randomUUID();
  const shuffleCursor = rawShuffleCursor && /^[a-f0-9]{32}$/.test(rawShuffleCursor)
    ? rawShuffleCursor
    : null;
  const page = parsePage(pageParam);
  const offset = activeTab === 'following' ? (page - 1) * PAGE_SIZE : 0;

  const [feedRows, currentProfile] = await Promise.all([
    activeTab === 'following'
      ? getFollowingFeed(user.users_id, PAGE_SIZE + 1, offset)
      : getUnseenFeed(
        user.users_id,
        PAGE_SIZE + 1,
        0,
        false,
        shuffleCursor,
        shuffleSeed,
      ),
    getCurrentBhidProfile(user.bhid_sub),
  ]);

  const hasNextPage = feedRows.length > PAGE_SIZE;
  const feed = feedRows.slice(0, PAGE_SIZE) as (Post & { catch_up_cursor?: string })[];
  const nextShuffleCursor = activeTab === 'for-you' && feed.length
    ? feed[feed.length - 1].catch_up_cursor
    : undefined;

  const profileSubjects = new Set<string>();
  for (const post of feed) {
    if (post.author_sub && post.author_sub !== user.bhid_sub) {
      profileSubjects.add(post.author_sub);
    }
    if (post.reshared_by_sub && post.reshared_by_sub !== user.bhid_sub) {
      profileSubjects.add(post.reshared_by_sub);
    }
    if (post.reply_to_author_sub && post.reply_to_author_sub !== user.bhid_sub) {
      profileSubjects.add(post.reply_to_author_sub);
    }
  }

  const authorProfiles = await getBhidProfiles(Array.from(profileSubjects));
  if (currentProfile) authorProfiles.set(currentProfile.sub, currentProfile);

  return (
    <main className="feed-page">
      <section className="compose-tweet">
        <ComposePost
          avatarUrl={currentProfile?.picture}
          displayName={currentProfile?.name || currentProfile?.preferredUsername}
        />
      </section>

      {error && (
        <p role="alert">
          That action could not be completed. Please check the post and try again.
        </p>
      )}

      <div className="feed-page-actions">
        <Link href="/scheduled">Scheduled posts</Link>
      </div>

      <nav className="feed-tabs" aria-label="Feed type">
        <a
          className={activeTab === 'for-you' ? 'tab active' : 'tab'}
          href="/feed"
        >
          For You
        </a>
        <Link
          className={activeTab === 'following' ? 'tab active' : 'tab'}
          href={feedPageHref('following', 1)}
        >
          Following
        </Link>
      </nav>

      <section className="feed" aria-label="Posts">
        {activeTab === 'for-you' && (
          <p className="empty-feed">
            A shuffled mix of public posts you haven’t viewed yet, including older posts.
          </p>
        )}
        {feed.length ? (
          feed.map((post) => (
            <PostCard
              key={post.is_reshare
                ? `reshare-${post.feed_retweet_id ?? `${post.tweet_id}-${post.reshared_by_user_id ?? 'unknown'}`}`
                : `tweet-${post.tweet_id}`}
              post={post}
              author={authorProfiles.get(post.author_sub)}
              replyToAuthor={post.reply_to_author_sub
                ? authorProfiles.get(post.reply_to_author_sub)
                : undefined}
              resharedBy={post.reshared_by_sub
                ? authorProfiles.get(post.reshared_by_sub)
                : undefined}
              viewerId={user.users_id}
            />
          ))
        ) : (
          <p className="empty-feed">
            {activeTab === 'for-you'
              ? 'You’re all caught up on unseen posts.'
              : page > 1
                ? 'There are no more posts on this page.'
                : 'No posts yet.'}
          </p>
        )}
      </section>

      {(activeTab === 'for-you' ? hasNextPage : page > 1 || hasNextPage) && (
        <nav className="feed-pagination" aria-label="Feed pages">
          {activeTab === 'following' && page > 1 && (
            <Link href={feedPageHref(activeTab, page - 1)} rel="prev">
              Newer posts
            </Link>
          )}
          {activeTab === 'following' && <span>Page {page}</span>}
          {hasNextPage && (
            <Link
              href={feedPageHref(activeTab, page + 1, shuffleSeed, nextShuffleCursor)}
              rel="next"
            >
              {activeTab === 'for-you' ? 'More unseen posts' : 'Older posts'}
            </Link>
          )}
        </nav>
      )}
    </main>
  );
}
