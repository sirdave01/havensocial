'use client';

import { useCallback, useEffect, useState } from 'react';
import { Phone, PhoneOff, Video } from 'lucide-react';
import LiveKitCallOverlay from './LiveKitCallOverlay';

type IncomingCall = {
  call_reference: string;
  call_type: 'AUDIO' | 'VIDEO';
  scope: 'DIRECT' | 'GROUP';
  status: string;
  initiated_by: string;
};

type TokenResponse = {
  token?: string;
  url?: string;
  callType?: 'AUDIO' | 'VIDEO';
  callReference?: string;
  isHost?: boolean;
  message?: string;
};

export default function IncomingCallListener() {
  const [calls, setCalls] = useState<IncomingCall[]>([]);
  const [activeCall, setActiveCall] = useState<{
    callReference: string;
    callType: 'AUDIO' | 'VIDEO';
    token: string;
    url: string;
    isHost: boolean;
  } | null>(null);
  const [busyReference, setBusyReference] = useState<string | null>(null);

  const refreshIncoming = useCallback(async () => {
    if (document.visibilityState === 'hidden') return;
    try {
      const response = await fetch('/api/calls/incoming', {
        credentials: 'same-origin',
        cache: 'no-store',
      });
      if (!response.ok) return;
      const payload = await response.json() as { calls?: IncomingCall[] };
      setCalls(Array.isArray(payload.calls) ? payload.calls : []);
    } catch {
      // Incoming-call polling retries on the next interval.
    }
  }, []);

  useEffect(() => {
    void refreshIncoming();
    const intervalId = window.setInterval(() => void refreshIncoming(), 4_000);
    const handleVisibility = () => {
      if (document.visibilityState === 'visible') void refreshIncoming();
    };
    document.addEventListener('visibilitychange', handleVisibility);
    return () => {
      window.clearInterval(intervalId);
      document.removeEventListener('visibilitychange', handleVisibility);
    };
  }, [refreshIncoming]);

  async function decline(callReference: string) {
    if (busyReference) return;
    setBusyReference(callReference);
    try {
      await fetch(`/api/calls/${encodeURIComponent(callReference)}/decline`, {
        method: 'POST',
        credentials: 'same-origin',
        cache: 'no-store',
      });
      setCalls((current) => current.filter((call) => call.call_reference !== callReference));
    } finally {
      setBusyReference(null);
    }
  }

  async function accept(callReference: string) {
    if (busyReference) return;
    setBusyReference(callReference);
    try {
      const acceptResponse = await fetch(
        `/api/calls/${encodeURIComponent(callReference)}/accept`,
        {
          method: 'POST',
          credentials: 'same-origin',
          cache: 'no-store',
        },
      );
      if (!acceptResponse.ok) throw new Error('The call could not be accepted.');

      const tokenResponse = await fetch(
        `/api/calls/${encodeURIComponent(callReference)}/token`,
        {
          method: 'POST',
          credentials: 'same-origin',
          cache: 'no-store',
        },
      );
      const payload = await tokenResponse.json() as TokenResponse;
      if (!tokenResponse.ok || !payload.token || !payload.url) {
        throw new Error(payload.message || 'A secure call connection could not be created.');
      }

      setCalls((current) => current.filter((call) => call.call_reference !== callReference));
      setActiveCall({
        callReference: payload.callReference || callReference,
        callType: payload.callType || 'AUDIO',
        token: payload.token,
        url: payload.url,
        isHost: Boolean(payload.isHost),
      });
    } catch (error) {
      window.alert(error instanceof Error ? error.message : 'The call could not be opened.');
    } finally {
      setBusyReference(null);
    }
  }

  if (activeCall) {
    return (
      <LiveKitCallOverlay
        {...activeCall}
        onClose={() => setActiveCall(null)}
      />
    );
  }

  if (calls.length === 0) return null;

  const call = calls[0];
  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Incoming call"
      style={{
        position: 'fixed',
        zIndex: 1100,
        left: '50%',
        top: 18,
        transform: 'translateX(-50%)',
        width: 'min(420px, calc(100vw - 24px))',
        padding: 14,
        borderRadius: 18,
        border: '1px solid rgba(148,163,184,.38)',
        background: 'rgba(15,23,42,.96)',
        color: '#fff',
        boxShadow: '0 20px 60px rgba(15,23,42,.45)',
        display: 'flex',
        alignItems: 'center',
        gap: 12,
      }}
    >
      <div
        aria-hidden="true"
        style={{
          width: 44,
          height: 44,
          flex: '0 0 44px',
          borderRadius: '50%',
          display: 'grid',
          placeItems: 'center',
          background: call.call_type === 'VIDEO' ? '#2563eb' : '#0891b2',
        }}
      >
        {call.call_type === 'VIDEO'
          ? <Video size={22} />
          : <Phone size={22} />}
      </div>
      <div style={{ minWidth: 0, flex: 1 }}>
        <strong style={{ display: 'block', fontSize: 14 }}>
          Incoming {call.call_type.toLowerCase()} call
        </strong>
        <small style={{ display: 'block', opacity: 0.78, marginTop: 3 }}>
          {call.scope === 'GROUP' ? 'Group call' : 'Private call'} · Ringing…
        </small>
      </div>
      <button
        type="button"
        onClick={() => void decline(call.call_reference)}
        disabled={busyReference === call.call_reference}
        aria-label="Decline call"
        title="Decline"
        style={{
          width: 44,
          height: 44,
          borderRadius: '50%',
          border: 0,
          background: '#dc2626',
          color: '#fff',
          display: 'grid',
          placeItems: 'center',
          cursor: 'pointer',
        }}
      >
        <PhoneOff size={20} />
      </button>
      <button
        type="button"
        onClick={() => void accept(call.call_reference)}
        disabled={busyReference === call.call_reference}
        aria-label="Accept call"
        title="Accept"
        style={{
          width: 44,
          height: 44,
          borderRadius: '50%',
          border: 0,
          background: '#16a34a',
          color: '#fff',
          display: 'grid',
          placeItems: 'center',
          cursor: 'pointer',
        }}
      >
        {call.call_type === 'VIDEO'
          ? <Video size={20} />
          : <Phone size={20} />}
      </button>
    </div>
  );
}
