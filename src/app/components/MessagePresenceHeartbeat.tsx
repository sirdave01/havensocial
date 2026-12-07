'use client';

import { useEffect } from 'react';

const HEARTBEAT_INTERVAL_MS = 25_000;

/** Keeps the authenticated user's HavenSocial online status fresh app-wide. */
export default function MessagePresenceHeartbeat() {
  useEffect(() => {
    let active = true;
    let requestInProgress = false;

    const sendHeartbeat = async () => {
      if (
        !active ||
        requestInProgress ||
        document.visibilityState !== 'visible'
      ) {
        return;
      }

      requestInProgress = true;
      try {
        const response = await fetch('/api/messages/presence', {
          method: 'POST',
          credentials: 'same-origin',
          cache: 'no-store',
          headers: { 'Content-Type': 'application/json' },
          body: '{}',
        });
        if (response.status === 401) {
          active = false;
        }
      } catch {
        // Presence is best-effort; it naturally expires if the heartbeat stops.
      } finally {
        requestInProgress = false;
      }
    };

    void sendHeartbeat();
    const intervalId = window.setInterval(
      () => void sendHeartbeat(),
      HEARTBEAT_INTERVAL_MS,
    );
    const handleVisibility = () => {
      if (document.visibilityState === 'visible') void sendHeartbeat();
    };

    document.addEventListener('visibilitychange', handleVisibility);
    return () => {
      active = false;
      window.clearInterval(intervalId);
      document.removeEventListener('visibilitychange', handleVisibility);
    };
  }, []);

  return null;
}
