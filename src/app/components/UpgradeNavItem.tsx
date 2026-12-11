'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Sparkles } from 'lucide-react';

import { refreshBhidProfileAfterMembershipReturnAction } from '@/app/actions';

export default function UpgradeNavItem({ href }: { href: string }) {
  const router = useRouter();
  const upgradeOpened = useRef(false);
  const refreshInProgress = useRef(false);
  const [refreshFailed, setRefreshFailed] = useState(false);

  const refreshMembership = useCallback(async () => {
    if (
      !upgradeOpened.current ||
      document.visibilityState === 'hidden' ||
      refreshInProgress.current
    ) {
      return;
    }

    upgradeOpened.current = false;
    refreshInProgress.current = true;
    setRefreshFailed(false);

    try {
      await refreshBhidProfileAfterMembershipReturnAction();
      router.refresh();
    } catch (error) {
      console.error('BHID profile refresh after membership visit failed:', error);
      setRefreshFailed(true);
    } finally {
      refreshInProgress.current = false;
    }
  }, [router]);

  useEffect(() => {
    const handleReturn = () => {
      void refreshMembership();
    };

    window.addEventListener('focus', handleReturn);
    window.addEventListener('pageshow', handleReturn);
    document.addEventListener('visibilitychange', handleReturn);

    return () => {
      window.removeEventListener('focus', handleReturn);
      window.removeEventListener('pageshow', handleReturn);
      document.removeEventListener('visibilitychange', handleReturn);
    };
  }, [refreshMembership]);

  return (
    <>
      <a
        href={href}
        className="nav-item nav-upgrade"
        aria-label="Upgrade"
        title="Upgrade"
        target="_blank"
        rel="noopener noreferrer"
        onClick={() => {
          upgradeOpened.current = true;
          setRefreshFailed(false);
        }}
      >
        <Sparkles aria-hidden="true" focusable="false" />
        <span>Upgrade</span>
      </a>
      {refreshFailed && (
        <span className="nav-upgrade-status" role="status">
          Could not refresh your BHID membership. Reload HavenSocial to try again.
        </span>
      )}
    </>
  );
}
