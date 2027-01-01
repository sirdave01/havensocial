import Link from 'next/link';
import { Coins, Flag } from 'lucide-react';

import { getBhidMembershipUrl } from '@/lib/bhid';
import {
  getCurrentBhidProfile,
  shouldShowMembershipUpgrade,
} from '@/lib/bhid/profile';
import { getLinkedUser } from '@/lib/linked-user';
import { getUnreadNotificationCount } from '@/models/notification.js';
import { getUnreadMessageCount } from '@/models/messaging.js';
import { hasPermission } from '@/lib/authorization';

import IdentityAvatar from './IdentityAvatar';
import NavIcon, { type NavIconName } from './NavIcon';
import NotificationNavItem from './NotificationNavItem';
import MessagesNavItem from './MessagesNavItem';
import ThemeToggle from './ThemeToggle';
import UpgradeNavItem from './UpgradeNavItem';

const navigation: { href: string; label: string; icon: NavIconName }[] = [
  { href: '/feed', label: 'Home', icon: 'home' },
  { href: '/search', label: 'Search', icon: 'search' },
  { href: '/profile', label: 'Profile', icon: 'profile' },
  { href: '/messages', label: 'Messages', icon: 'messages' },
  { href: '/notifications', label: 'Notifications', icon: 'notifications' },
];

export default async function SiteHeader() {
  const user = await getLinkedUser();

  const [profile, unreadCount, unreadMessageCount] = user
    ? await Promise.all([
        getCurrentBhidProfile(user.bhid_sub),
        getUnreadNotificationCount(user.users_id),
        getUnreadMessageCount(user.users_id),
      ])
    : [null, 0, 0];

  return (
    <header>
      <div className="header-container">
        <Link href="/" className="logo" aria-label="HavenSocial Home">
          <img src="/images/havensocial_logo.png" alt="HavenSocial" />
        </Link>

        <div className="header-actions">
          <ThemeToggle />
          {user && (
            <form action="/auth/logout" method="post" className="nav-logout">
              <button
                type="submit"
                className="header-icon-button"
                aria-label="Sign out"
                title="Sign out"
              >
                <NavIcon name="logout" />
              </button>
            </form>
          )}
        </div>
      </div>

      {user && (
        <nav className="site-nav" aria-label="Main navigation">
          {navigation.map((item) => {
            if (item.label === 'Notifications') {
              return (
                <NotificationNavItem key={item.label} initialCount={unreadCount} />
              );
            }
            if (item.label === 'Messages') {
              return (
                <MessagesNavItem key={item.label} initialCount={unreadMessageCount} />
              );
            }

            const href = item.label === 'Profile'
              ? `/profile/${encodeURIComponent(user.bhid_sub)}`
              : item.href;

            if (item.label === 'Home') {
              return (
                <a
                  href={href}
                  className="nav-item"
                  aria-label={item.label}
                  key={item.label}
                >
                  <NavIcon name={item.icon} />
                </a>
              );
            }

            return (
              <Link
                href={href}
                className="nav-item"
                aria-label={item.label}
                key={item.label}
              >
                {item.label === 'Profile'
                  ? (
                    <span className="nav-profile-identity">
                      <IdentityAvatar src={profile?.picture} className="nav-avatar" />
                    </span>
                  )
                  : <NavIcon name={item.icon} />}
              </Link>
            );
          })}

          {shouldShowMembershipUpgrade(profile) && (
            <UpgradeNavItem href={getBhidMembershipUrl()} />
          )}

          <Link
            href="/creator-rewards"
            className="nav-item"
            aria-label="Creator rewards"
            title="Creator rewards"
          >
            <Coins aria-hidden="true" />
          </Link>

          {user.role_name === 'founder' && (
            <Link href="/users" className="nav-item" aria-label="Users">
              <NavIcon name="users" />
            </Link>
          )}

          {hasPermission(user, 'content.moderate') && (
            <Link href="/reports" className="nav-item" aria-label="Reports">
              <Flag aria-hidden="true" />
            </Link>
          )}
        </nav>
      )}
    </header>
  );
}
