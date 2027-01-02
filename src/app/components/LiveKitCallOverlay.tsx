'use client';

import { useEffect, useRef, useState } from 'react';
import {
  AudioConference,
  LiveKitRoom,
  RoomAudioRenderer,
  VideoConference,
} from '@livekit/components-react';
import { Maximize2, Minimize2, PhoneOff } from 'lucide-react';

function formatCallDuration(seconds: number) {
  const safeSeconds = Math.max(0, Math.floor(seconds));
  const hours = Math.floor(safeSeconds / 3600);
  const minutes = Math.floor((safeSeconds % 3600) / 60);
  const remainder = safeSeconds % 60;
  return hours > 0
    ? `${hours}:${String(minutes).padStart(2, '0')}:${String(remainder).padStart(2, '0')}`
    : `${minutes}:${String(remainder).padStart(2, '0')}`;
}

type Props = {
  callReference: string;
  callType: 'AUDIO' | 'VIDEO';
  token: string;
  url: string;
  isHost: boolean;
  onClose: () => void;
};

export default function LiveKitCallOverlay({
  callReference,
  callType,
  token,
  url,
  isHost,
  onClose,
}: Props) {
  const containerRef = useRef<HTMLDivElement>(null);
  const [seconds, setSeconds] = useState(0);
  const [ending, setEnding] = useState(false);
  const [floating, setFloating] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    const intervalId = window.setInterval(() => setSeconds((current) => current + 1), 1000);
    return () => window.clearInterval(intervalId);
  }, []);

  async function endOrLeave() {
    if (ending) return;
    setEnding(true);
    try {
      await fetch(
        `/api/calls/${encodeURIComponent(callReference)}/${isHost ? 'end' : 'leave'}`,
        {
          method: 'POST',
          credentials: 'same-origin',
          cache: 'no-store',
        },
      );
    } catch {
      // The LiveKit room is still disconnected locally even if history update fails.
    } finally {
      onClose();
    }
  }

  async function toggleFullscreen() {
    try {
      if (document.fullscreenElement) {
        await document.exitFullscreen();
      } else {
        await containerRef.current?.requestFullscreen();
      }
    } catch {
      setError('Full-screen mode is unavailable in this browser.');
    }
  }

  return (
    <div
      ref={containerRef}
      role="dialog"
      aria-modal="true"
      aria-label={`${callType === 'VIDEO' ? 'Video' : 'Audio'} call`}
      className={floating ? 'haven-call-overlay haven-call-floating' : 'haven-call-overlay'}
      style={{
        position: floating ? 'fixed' : 'fixed',
        inset: floating ? 'auto 18px 82px auto' : 0,
        width: floating ? 'min(420px, calc(100vw - 36px))' : '100vw',
        height: floating ? 'min(520px, calc(100dvh - 100px))' : '100dvh',
        zIndex: 1200,
        background: '#0f172a',
        color: '#fff',
        overflow: 'hidden',
        borderRadius: floating ? 18 : 0,
        boxShadow: floating ? '0 24px 70px rgba(15,23,42,.45)' : 'none',
        border: floating ? '1px solid rgba(148,163,184,.35)' : 0,
      }}
    >
      <div
        style={{
          position: 'absolute',
          top: 12,
          left: 12,
          right: 12,
          zIndex: 20,
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 8,
          pointerEvents: 'none',
        }}
      >
        <div
          style={{
            padding: '7px 10px',
            borderRadius: 999,
            background: 'rgba(15,23,42,.78)',
            border: '1px solid rgba(148,163,184,.25)',
            fontSize: 12,
            fontWeight: 700,
            pointerEvents: 'auto',
          }}
        >
          {callType === 'VIDEO' ? 'Video call' : 'Audio call'} · {formatCallDuration(seconds)}
        </div>
        <div style={{ display: 'flex', gap: 8, pointerEvents: 'auto' }}>
          <button
            type="button"
            onClick={() => setFloating((current) => !current)}
            title={floating ? 'Restore call view' : 'Minimize call'}
            aria-label={floating ? 'Restore call view' : 'Minimize call'}
            style={callTopButtonStyle}
          >
            {floating ? <Minimize2 size={18} /> : <Maximize2 size={18} />}
          </button>
          <button
            type="button"
            onClick={() => void toggleFullscreen()}
            title="Toggle full screen"
            aria-label="Toggle full screen"
            style={callTopButtonStyle}
          >
            <Maximize2 size={18} />
          </button>
        </div>
      </div>

      <LiveKitRoom
        serverUrl={url}
        token={token}
        audio={callType === 'AUDIO' || callType === 'VIDEO'}
        video={callType === 'VIDEO'}
        connect
        onDisconnected={() => {
          if (!ending) setError('The call connection was interrupted.');
        }}
        onError={(caught) => setError(caught.message)}
        style={{ height: '100%', width: '100%' }}
      >
        <RoomAudioRenderer />
        {callType === 'VIDEO'
          ? <VideoConference />
          : <AudioConference />}

        {error && (
          <p
            role="alert"
            style={{
              position: 'absolute',
              left: '50%',
              bottom: 90,
              transform: 'translateX(-50%)',
              width: 'calc(100% - 32px)',
              maxWidth: 520,
              margin: 0,
              padding: '9px 12px',
              borderRadius: 10,
              background: 'rgba(127,29,29,.92)',
              textAlign: 'center',
              zIndex: 30,
              fontSize: 13,
            }}
          >
            {error}
          </p>
        )}

        <button
          type="button"
          onClick={() => void endOrLeave()}
          disabled={ending}
          aria-label={isHost ? 'End call' : 'Leave call'}
          title={isHost ? 'End call' : 'Leave call'}
          style={{
            position: 'absolute',
            zIndex: 40,
            left: '50%',
            bottom: 18,
            transform: 'translateX(-50%)',
            width: 54,
            height: 54,
            borderRadius: '50%',
            border: '3px solid rgba(255,255,255,.35)',
            background: '#dc2626',
            color: '#fff',
            display: 'grid',
            placeItems: 'center',
            cursor: ending ? 'wait' : 'pointer',
          }}
        >
          <PhoneOff size={22} aria-hidden="true" />
        </button>
      </LiveKitRoom>
    </div>
  );
}

const callTopButtonStyle = {
  width: 38,
  height: 38,
  borderRadius: '50%',
  border: '1px solid rgba(148,163,184,.35)',
  background: 'rgba(15,23,42,.78)',
  color: '#fff',
  display: 'inline-grid',
  placeItems: 'center',
  cursor: 'pointer',
} as const;
