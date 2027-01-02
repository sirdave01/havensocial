'use client';

import Link from 'next/link';
import {
  ChevronDown,
  CalendarClock,
  FileText,
  Forward as ForwardIcon,
  Pencil,
  Check,
  XCircle,
  Image as ImageIcon,
  Mic,
  MapPin,
  Navigation,
  Pause,
  Paperclip,
  Pin,
  Phone,
  Play,
  Reply,
  Search,
  Send,
  Square,
  Trash2,
  Video,
  X,
} from 'lucide-react';
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type ChangeEvent,
  type CSSProperties,
  type FormEvent,
  type TouchEvent as ReactTouchEvent,
} from 'react';

import IdentityAvatar from './IdentityAvatar';
import LiveKitCallOverlay from './LiveKitCallOverlay';

type MessageMediaItem = {
  media_id: string;
  message_id: string;
  media_url: string;
  media_type: 'IMAGE' | 'VIDEO' | 'GIF' | 'FILE' | 'AUDIO' | string;
  mime_type: string | null;
  file_size: string | number | null;
  file_name: string | null;
  created_at?: string | Date;
};

type MessageReaction = {
  emoji: string;
  count: number;
  reacted_by_me: boolean;
};

type MessageLocation = {
  location_id: string;
  message_id: string;
  location_type: 'CURRENT' | 'LIVE';
  latitude: number | string | null;
  longitude: number | string | null;
  accuracy_meters: number | string | null;
  expires_at: string | Date;
  stopped_at: string | Date | null;
  updated_at: string | Date;
  is_active: boolean;
};

type MessageReplyPreview = {
  message_id: string;
  content: string | null;
  is_deleted: boolean;
  sender_name: string;
};

type MessageItem = {
  message_id: string;
  conversation_id: string;
  sender_id: string;
  sender_sub: string;
  sender_name: string;
  sender_username: string | null;
  sender_picture: string | null;
  content: string | null;
  reply_to_message_id: string | null;
  is_edited: boolean;
  is_deleted: boolean;
  is_forwarded?: boolean;
  is_pinned?: boolean;
  created_at: string | Date;
  updated_at: string | Date;
  receipt_delivered_at?: string | Date | null;
  receipt_read_at?: string | Date | null;
  media?: MessageMediaItem[];
  reactions?: MessageReaction[];
  reply_to?: MessageReplyPreview | null;
  location?: MessageLocation | null;
};

type PinnedMessage = {
  message_id: string;
  content: string | null;
  sender_name: string;
  created_at: string | Date;
};

type OtherParticipant = {
  other_sub: string;
  other_name: string;
  other_username: string | null;
  other_picture: string | null;
  can_send: boolean;
};

type ConversationPresence = {
  isOnline: boolean;
  isTyping: boolean;
  activity: 'TYPING' | 'RECORDING' | 'ATTACHING' | null;
  progress: number | null;
  lastSeenAt: string | null;
};

type ForwardRecipient = {
  bhid_sub: string;
  name: string;
  preferred_username: string | null;
  picture: string | null;
};

type ActiveCall = {
  callReference: string;
  callType: 'AUDIO' | 'VIDEO';
  token: string;
  url: string;
  isHost: boolean;
};

type PendingAttachment = {
  id: string;
  file: File;
  mimeType: string;
  previewUrl: string | null;
  progress: number;
  status: 'ready' | 'uploading' | 'uploaded' | 'error';
  uploadedKey?: string;
  error?: string;
};

type UploadUrlResponse = {
  uploadUrl?: string;
  key?: string;
  contentType?: string;
  mediaType?: string;
  message?: string;
};

type MessagePostResponse = {
  message?: MessageItem | string;
  messageText?: string;
  scheduled?: boolean;
  scheduledAt?: string;
};

type MessageSearchResult = {
  message_id: string;
  sender_id: string;
  sender_name: string;
  sender_username: string | null;
  content: string | null;
  created_at: string | Date;
  is_edited: boolean;
  is_forwarded: boolean;
  has_media: boolean;
};

const POLL_INTERVAL_MS = 5_000;
const PRESENCE_POLL_INTERVAL_MS = 2_000;
const TYPING_IDLE_TIMEOUT_MS = 3_000;
const TYPING_REFRESH_INTERVAL_MS = 3_500;
const QUICK_REACTIONS = ['👍', '❤️', '😂', '😮', '😢', '🙏'] as const;
const MAX_MESSAGE_ATTACHMENTS = 4;
const MAX_MESSAGE_MEDIA_SIZE = 15 * 1024 * 1024;
const MAX_VOICE_NOTE_SECONDS = 120;
const VOICE_NOTE_FORMATS: Record<string, { extension: string }> = {
  'audio/webm': { extension: 'weba' },
  'audio/ogg': { extension: 'oga' },
  'audio/mp4': { extension: 'm4a' },
};

const MIME_BY_EXTENSION: Record<string, string> = {
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  png: 'image/png',
  gif: 'image/gif',
  webp: 'image/webp',
  mp4: 'video/mp4',
  webm: 'video/webm',
  mov: 'video/quicktime',
  weba: 'audio/webm',
  oga: 'audio/ogg',
  m4a: 'audio/mp4',
  pdf: 'application/pdf',
  txt: 'text/plain',
  csv: 'text/csv',
  doc: 'application/msword',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  xls: 'application/vnd.ms-excel',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  ppt: 'application/vnd.ms-powerpoint',
  pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
};

const ACCEPTED_MIME_TYPES = new Set(Object.values(MIME_BY_EXTENSION));
const FILE_ACCEPT = [
  ...Object.keys(MIME_BY_EXTENSION).map((extension) => `.${extension}`),
  ...ACCEPTED_MIME_TYPES,
].join(',');

function compareMessageIds(a: string, b: string) {
  return a.length === b.length ? a.localeCompare(b) : a.length - b.length;
}

function formatMessageTime(value: string | Date) {
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  return new Intl.DateTimeFormat('en-NG', {
    hour: 'numeric',
    minute: '2-digit',
  }).format(date);
}

function formatLastSeen(value: string | Date | null) {
  if (!value) return 'Offline';
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return 'Offline';

  const now = new Date();
  const sameDay = date.toDateString() === now.toDateString();
  const yesterday = new Date(now);
  yesterday.setDate(now.getDate() - 1);
  const time = new Intl.DateTimeFormat('en-NG', {
    hour: 'numeric',
    minute: '2-digit',
  }).format(date);

  if (sameDay) return `Last seen today at ${time}`;
  if (date.toDateString() === yesterday.toDateString()) return `Last seen yesterday at ${time}`;
  return `Last seen ${new Intl.DateTimeFormat('en-NG', {
    day: 'numeric',
    month: 'short',
  }).format(date)} at ${time}`;
}

function formatFileSize(value: string | number | null | undefined) {
  const bytes = Number(value);
  if (!Number.isFinite(bytes) || bytes < 0) return '';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function getFileMimeType(file: File) {
  const supplied = file.type.trim().toLowerCase().split(';')[0];
  if (ACCEPTED_MIME_TYPES.has(supplied)) return supplied;
  const extension = file.name.split('.').pop()?.toLowerCase() || '';
  return MIME_BY_EXTENSION[extension] || '';
}

function getUiId() {
  if (typeof crypto !== 'undefined' && 'randomUUID' in crypto) {
    return crypto.randomUUID();
  }
  return `${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

async function readJson<T>(response: Response): Promise<T | null> {
  try {
    return await response.json() as T;
  } catch {
    return null;
  }
}

function uploadWithProgress(
  uploadUrl: string,
  file: File,
  contentType: string,
  onProgress: (percentage: number) => void,
) {
  // Both local private uploads and S3 presigned uploads use XHR so the sender
  // and recipient can receive meaningful upload-progress updates.
  return new Promise<void>((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('PUT', uploadUrl, true);
    xhr.withCredentials = uploadUrl.startsWith('/') || uploadUrl.startsWith(window.location.origin);
    xhr.timeout = 120_000;
    xhr.setRequestHeader('Content-Type', contentType);

    xhr.upload.onprogress = (event) => {
      if (event.lengthComputable && event.total > 0) {
        onProgress(Math.min(99, Math.round((event.loaded / event.total) * 100)));
      }
    };

    xhr.onload = () => {
      if (xhr.status >= 200 && xhr.status < 300) {
        onProgress(100);
        resolve();
      } else {
        reject(new Error(`Storage returned HTTP ${xhr.status} while uploading the attachment.`));
      }
    };
    xhr.onerror = () => reject(new Error('The attachment upload was interrupted. Check your connection and retry.'));
    xhr.ontimeout = () => reject(new Error('The attachment upload timed out. Please retry.'));
    xhr.onabort = () => reject(new Error('The attachment upload was cancelled.'));

    try {
      xhr.send(file);
    } catch {
      reject(new Error('Your browser could not start the attachment upload.'));
    }
  });
}

function formatAudioTime(value: number) {
  if (!Number.isFinite(value) || value < 0) return '0:00';
  const seconds = Math.floor(value);
  const minutes = Math.floor(seconds / 60);
  return `${minutes}:${String(seconds % 60).padStart(2, '0')}`;
}

function getBrowserPosition(): Promise<GeolocationPosition> {
  return new Promise((resolve, reject) => {
    if (!navigator.geolocation) {
      reject(new Error('Location sharing is not supported by this browser.'));
      return;
    }
    navigator.geolocation.getCurrentPosition(resolve, reject, {
      enableHighAccuracy: true,
      maximumAge: 5_000,
      timeout: 20_000,
    });
  });
}

function formatLocationExpiry(value: string | Date) {
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return 'with a time limit';
  return `until ${new Intl.DateTimeFormat('en-NG', { hour: 'numeric', minute: '2-digit' }).format(date)}`;
}

function distanceBetweenMeters(a: { latitude: number; longitude: number }, b: { latitude: number; longitude: number }) {
  const radians = (value: number) => value * Math.PI / 180;
  const dLat = radians(b.latitude - a.latitude);
  const dLon = radians(b.longitude - a.longitude);
  const lat1 = radians(a.latitude);
  const lat2 = radians(b.latitude);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLon / 2) ** 2;
  return 6_371_000 * 2 * Math.atan2(Math.sqrt(h), Math.sqrt(1 - h));
}

function VoiceNotePlayer({ media }: { media: MessageMediaItem }) {
  const audioRef = useRef<HTMLAudioElement>(null);
  const [playing, setPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [playbackError, setPlaybackError] = useState(false);
  const voiceNoteProgress = duration > 0
    ? Math.min(100, Math.max(0, (currentTime / duration) * 100))
    : 0;

  function togglePlayback() {
    const audio = audioRef.current;
    if (!audio) return;

    if (audio.paused) {
      setPlaybackError(false);
      void audio.play().catch(() => {
        setPlaying(false);
        setPlaybackError(true);
      });
    } else {
      audio.pause();
    }
  }

  function seekTo(value: number) {
    const audio = audioRef.current;
    if (!audio || !Number.isFinite(value)) return;
    audio.currentTime = value;
    setCurrentTime(value);
  }

  return (
    <div
      style={{
        display: 'flex',
        alignItems: 'center',
        gap: 11,
        width: '100%',
        minWidth: 0,
        padding: '10px 11px',
        borderRadius: 13,
        background: 'linear-gradient(135deg, #2563EB 0%, #1D4ED8 100%)',
        border: '1px solid #60A5FA',
        boxSizing: 'border-box',
      }}
    >
      <audio
        ref={audioRef}
        preload="metadata"
        src={media.media_url}
        style={{ display: 'none' }}
        onLoadedMetadata={(event) => {
          const nextDuration = event.currentTarget.duration;
          if (Number.isFinite(nextDuration)) setDuration(nextDuration);
        }}
        onDurationChange={(event) => {
          const nextDuration = event.currentTarget.duration;
          if (Number.isFinite(nextDuration)) setDuration(nextDuration);
        }}
        onTimeUpdate={(event) => setCurrentTime(event.currentTarget.currentTime)}
        onPlay={() => setPlaying(true)}
        onPause={() => setPlaying(false)}
        onEnded={() => {
          setPlaying(false);
          setCurrentTime(0);
        }}
        onError={() => {
          setPlaying(false);
          setPlaybackError(true);
        }}
      />

      <button
        type="button"
        onClick={togglePlayback}
        aria-label={playing ? 'Pause voice note' : 'Play voice note'}
        title={playing ? 'Pause voice note' : 'Play voice note'}
        style={{
          width: 44,
          minWidth: 44,
          height: 44,
          minHeight: 44,
          padding: 0,
          display: 'grid',
          placeItems: 'center',
          borderRadius: 999,
          border: '1px solid #BFDBFE',
          background: '#FFFFFF',
          color: '#2563EB',
          boxShadow: 'none',
          cursor: 'pointer',
        }}
      >
        {playing ? <Pause size={19} fill="currentColor" aria-hidden="true" /> : <Play size={19} fill="currentColor" aria-hidden="true" />}
      </button>

      <div style={{ flex: 1, minWidth: 0 }}>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
          <strong style={{ fontSize: 12, lineHeight: 1.2 }}>Voice note</strong>
          <small style={{ fontSize: 11, opacity: 0.82, whiteSpace: 'nowrap' }}>
            {formatAudioTime(currentTime)} / {formatAudioTime(duration)}
          </small>
        </div>
        <input
          type="range"
          min={0}
          max={Math.max(duration, 0.1)}
          step={0.1}
          value={Math.min(currentTime, duration || 0)}
          onChange={(event) => seekTo(Number(event.target.value))}
          aria-label="Seek voice note"
          aria-valuetext={`${formatAudioTime(currentTime)} of ${formatAudioTime(duration)} played`}
          disabled={!duration || playbackError}
          className="voice-note-seek"
          style={{
            '--voice-note-progress': `${voiceNoteProgress}%`,
            display: 'block',
            width: '100%',
            height: 18,
            margin: '5px 0 0',
            cursor: duration && !playbackError ? 'pointer' : 'default',
          } as CSSProperties}
        />
        {playbackError && (
          <small role="alert" style={{ display: 'block', color: '#FECACA', fontSize: 10, lineHeight: 1.3 }}>
            Voice note could not be loaded. Try again shortly.
          </small>
        )}
      </div>
    </div>
  );
}

function MessageAttachment({ media }: { media: MessageMediaItem }) {
  const mediaType = String(media.media_type || 'FILE').toUpperCase();
  const fileName = media.file_name || 'Attachment';
  const mimeType = media.mime_type || undefined;
  const size = formatFileSize(media.file_size);

  if (mediaType === 'AUDIO') {
    return (
      <div style={{ marginTop: 8, width: '100%', maxWidth: 380, minWidth: 0 }}>
        <VoiceNotePlayer media={media} />
        <small style={{ display: 'block', fontSize: 11, marginTop: 5, opacity: 0.8 }}>
          {size || 'Audio message'}
        </small>
      </div>
    );
  }

  if (mediaType === 'IMAGE' || mediaType === 'GIF') {
    return (
      <a
        href={media.media_url}
        target="_blank"
        rel="noreferrer"
        aria-label={`Open image ${fileName}`}
        style={{ display: 'block', maxWidth: '100%', marginTop: 8 }}
      >
        <img
          src={media.media_url}
          alt={fileName}
          loading="lazy"
          style={{
            display: 'block',
            maxWidth: '100%',
            maxHeight: 320,
            objectFit: 'contain',
            borderRadius: 10,
            background: 'rgba(0,0,0,.12)',
          }}
        />
        <span style={{ display: 'block', fontSize: 11, marginTop: 4, opacity: 0.8 }}>
          {fileName}{size ? ` · ${size}` : ''}
        </span>
      </a>
    );
  }

  if (mediaType === 'VIDEO') {
    return (
      <div style={{ marginTop: 8, maxWidth: '100%' }}>
        <video
          controls
          playsInline
          preload="metadata"
          style={{
            display: 'block',
            width: '100%',
            maxWidth: 420,
            maxHeight: 360,
            borderRadius: 10,
            background: '#000',
          }}
          aria-label={fileName}
        >
          <source src={media.media_url} type={mimeType} />
          Your browser does not support this video format.
        </video>
        <span style={{ display: 'block', fontSize: 11, marginTop: 4, opacity: 0.8 }}>
          {fileName}{size ? ` · ${size}` : ''}
        </span>
      </div>
    );
  }

  return (
    <a
      href={media.media_url}
      download={fileName}
      style={{
        display: 'flex',
        alignItems: 'center',
        gap: 10,
        marginTop: 8,
        padding: 10,
        borderRadius: 10,
        color: 'inherit',
        textDecoration: 'none',
        background: 'rgba(0,0,0,.12)',
        border: '1px solid rgba(255,255,255,.18)',
      }}
    >
      <FileText size={22} aria-hidden="true" />
      <span style={{ minWidth: 0, flex: 1 }}>
        <strong
          style={{ display: 'block', fontSize: 13, overflowWrap: 'anywhere' }}
        >
          {fileName}
        </strong>
        <small style={{ opacity: 0.78 }}>{size || 'Document'} · Download</small>
      </span>
    </a>
  );
}

export default function ConversationView({
  conversationId,
  viewerId,
  participant,
  initialMessages,
  initialHasMore,
  initialPinnedMessages,
}: {
  conversationId: string;
  viewerId: string;
  participant: OtherParticipant;
  initialMessages: MessageItem[];
  initialHasMore: boolean;
  initialPinnedMessages: PinnedMessage[];
}) {
  const [messages, setMessages] = useState(initialMessages);
  const [pinnedMessages, setPinnedMessages] = useState(initialPinnedMessages);
  const [hasMore, setHasMore] = useState(initialHasMore);
  const [content, setContent] = useState('');
  const [scheduleMessage, setScheduleMessage] = useState(false);
  const [scheduledLocal, setScheduledLocal] = useState('');
  const [successNotice, setSuccessNotice] = useState('');
  const [pendingFiles, setPendingFiles] = useState<PendingAttachment[]>([]);
  const [sending, setSending] = useState(false);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const [error, setError] = useState('');
  const [isRecording, setIsRecording] = useState(false);
  const [isRecordingPaused, setIsRecordingPaused] = useState(false);
  const [requestingMicrophone, setRequestingMicrophone] = useState(false);
  const [recordingSeconds, setRecordingSeconds] = useState(0);
  const [replyingTo, setReplyingTo] = useState<MessageItem | null>(null);
  const [editingMessage, setEditingMessage] = useState<MessageItem | null>(null);
  const [editContent, setEditContent] = useState('');
  const [savingEdit, setSavingEdit] = useState(false);
  const [selectedMessageId, setSelectedMessageId] = useState<string | null>(null);
  const [openMessageMenuId, setOpenMessageMenuId] = useState<string | null>(null);
  const [reactionBusyMessageId, setReactionBusyMessageId] = useState<string | null>(null);
  const [pinningMessageId, setPinningMessageId] = useState<string | null>(null);
  const [forwardingMessage, setForwardingMessage] = useState<MessageItem | null>(null);
  const [forwardRecipientQuery, setForwardRecipientQuery] = useState('');
  const [forwardRecipients, setForwardRecipients] = useState<ForwardRecipient[]>([]);
  const [forwardSearchLoading, setForwardSearchLoading] = useState(false);
  const [forwardSending, setForwardSending] = useState(false);
  const [forwardError, setForwardError] = useState('');
  const [forwardNotice, setForwardNotice] = useState('');
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [searchResults, setSearchResults] = useState<MessageSearchResult[]>([]);
  const [hasSearched, setHasSearched] = useState(false);
  const [searchLoading, setSearchLoading] = useState(false);
  const [searchError, setSearchError] = useState('');
  const [jumpingToSearchResult, setJumpingToSearchResult] = useState(false);
  const [pendingJumpMessageId, setPendingJumpMessageId] = useState<string | null>(null);
  const [presence, setPresence] = useState<ConversationPresence>({
    isOnline: false,
    isTyping: false,
    activity: null,
    progress: null,
    lastSeenAt: null,
  });
  const [attachmentMenuOpen, setAttachmentMenuOpen] = useState(false);
  const [liveLocationDurationMenuOpen, setLiveLocationDurationMenuOpen] = useState(false);
  const [locationBusy, setLocationBusy] = useState(false);
  const [activeLiveLocationId, setActiveLiveLocationId] = useState<string | null>(null);
  const [activeLiveLocationExpiresAt, setActiveLiveLocationExpiresAt] = useState<string | null>(null);
  const [startingCall, setStartingCall] = useState<'AUDIO' | 'VIDEO' | null>(null);
  const [activeCall, setActiveCall] = useState<ActiveCall | null>(null);
  const messagesContainerRef = useRef<HTMLDivElement>(null);
  const pendingScrollAdjustmentRef = useRef<{ scrollHeight: number; scrollTop: number } | null>(null);
  const messageInputRef = useRef<HTMLTextAreaElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const touchStartRef = useRef<{ x: number; y: number; messageId: string } | null>(null);
  const ignoreClickAfterSwipeRef = useRef(false);
  const previewUrlsRef = useRef<Set<string>>(new Set());
  const recorderRef = useRef<MediaRecorder | null>(null);
  const recordingStreamRef = useRef<MediaStream | null>(null);
  const recordingChunksRef = useRef<Blob[]>([]);
  const keepRecordingRef = useRef(false);
  const recordingElapsedMsRef = useRef(0);
  const recordingSegmentStartedAtRef = useRef(0);
  const typingIdleTimeoutRef = useRef<number | null>(null);
  const lastTypingSignalAtRef = useRef(0);
  const typingRequestQueueRef = useRef<Promise<void>>(Promise.resolve());
  const lastUploadPresenceRef = useRef<{ progress: number; at: number }>({ progress: -10, at: 0 });
  const liveLocationWatchIdRef = useRef<number | null>(null);
  const isNearBottom = useRef(true);
  const lastReadSubmittedRef = useRef<string | null>(null);

  const markAsRead = useCallback(async (readThroughMessageId: string | null) => {
    if (!readThroughMessageId) return false;
    const lastSubmitted = lastReadSubmittedRef.current;
    if (lastSubmitted && compareMessageIds(readThroughMessageId, lastSubmitted) <= 0) {
      return true;
    }

    try {
      const response = await fetch(
        `/api/messages/conversations/${encodeURIComponent(conversationId)}/read`,
        {
          method: 'PATCH',
          credentials: 'same-origin',
          cache: 'no-store',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ readThroughMessageId }),
        },
      );

      if (response.ok) {
        lastReadSubmittedRef.current = readThroughMessageId;
        window.dispatchEvent(new Event('havensocial:messages-updated'));
        return true;
      }
    } catch {
      // The next visible poll or navigation will retry the read update.
    }

    return false;
  }, [conversationId]);

  const postPresence = useCallback(async (update: {
    typing?: boolean;
    activity?: 'TYPING' | 'RECORDING' | 'ATTACHING' | null;
    progress?: number | null;
  } = {}) => {
    if (!participant.can_send) return;
    try {
      await fetch(
        `/api/messages/conversations/${encodeURIComponent(conversationId)}/presence`,
        {
          method: 'POST',
          credentials: 'same-origin',
          cache: 'no-store',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(update),
        },
      );
    } catch {
      // Presence is best-effort; the server-side expiry prevents stale states.
    }
  }, [conversationId, participant.can_send]);

  const queueActivityState = useCallback((
    activity: 'TYPING' | 'RECORDING' | 'ATTACHING' | null,
    progress: number | null = null,
  ) => {
    typingRequestQueueRef.current = typingRequestQueueRef.current
      .catch(() => undefined)
      .then(async () => {
        await postPresence({ activity, progress });
      });
    return typingRequestQueueRef.current;
  }, [postPresence]);

  const queueTypingState = useCallback((typing: boolean) => (
    queueActivityState(typing ? 'TYPING' : null)
  ), [queueActivityState]);

  const refreshPresence = useCallback(async () => {
    if (document.visibilityState === 'hidden' || !participant.can_send) return;
    try {
      const response = await fetch(
        `/api/messages/conversations/${encodeURIComponent(conversationId)}/presence`,
        { credentials: 'same-origin', cache: 'no-store' },
      );
      if (!response.ok) return;
      const payload = await readJson<ConversationPresence>(response);
      if (!payload) return;
      const activity = payload.activity === 'TYPING' || payload.activity === 'RECORDING' || payload.activity === 'ATTACHING'
        ? payload.activity
        : payload.isTyping ? 'TYPING' : null;
      setPresence({
        isOnline: Boolean(payload.isOnline),
        isTyping: activity === 'TYPING',
        activity,
        progress: Number.isInteger(Number(payload.progress)) && payload.progress !== null
          ? Math.max(0, Math.min(100, Number(payload.progress)))
          : null,
        lastSeenAt: typeof payload.lastSeenAt === 'string' ? payload.lastSeenAt : null,
      });
    } catch {
      // Retain the last known status if a presence poll fails.
    }
  }, [conversationId, participant.can_send]);

  function stopTyping() {
    if (typingIdleTimeoutRef.current !== null) {
      window.clearTimeout(typingIdleTimeoutRef.current);
      typingIdleTimeoutRef.current = null;
    }
    lastTypingSignalAtRef.current = 0;
    void queueTypingState(false);
  }

  function handleMessageInputChange(nextValue: string) {
    setContent(nextValue);
    if (!participant.can_send) return;

    if (typingIdleTimeoutRef.current !== null) {
      window.clearTimeout(typingIdleTimeoutRef.current);
      typingIdleTimeoutRef.current = null;
    }

    if (!nextValue.trim()) {
      stopTyping();
      return;
    }

    const now = Date.now();
    if (now - lastTypingSignalAtRef.current >= TYPING_REFRESH_INTERVAL_MS) {
      lastTypingSignalAtRef.current = now;
      void queueTypingState(true);
    }

    typingIdleTimeoutRef.current = window.setTimeout(() => {
      typingIdleTimeoutRef.current = null;
      lastTypingSignalAtRef.current = 0;
      void queueTypingState(false);
    }, TYPING_IDLE_TIMEOUT_MS);
  }

  function beginReply(message: MessageItem) {
    if (message.is_deleted || !participant.can_send) return;
    setReplyingTo(message);
    setSelectedMessageId(null);
    setOpenMessageMenuId(null);
    window.setTimeout(() => messageInputRef.current?.focus(), 0);
  }

  function handleMessageTouchStart(message: MessageItem, event: ReactTouchEvent<HTMLDivElement>) {
    const target = event.target as HTMLElement;
    if (target.closest('button, a, input, textarea, audio, video, select')) return;
    const touch = event.touches[0];
    if (!touch || message.is_deleted) return;
    touchStartRef.current = { x: touch.clientX, y: touch.clientY, messageId: message.message_id };
  }

  function handleMessageTouchEnd(message: MessageItem, event: ReactTouchEvent<HTMLDivElement>) {
    const start = touchStartRef.current;
    touchStartRef.current = null;
    const touch = event.changedTouches[0];
    if (!start || !touch || start.messageId !== message.message_id) return;
    const deltaX = touch.clientX - start.x;
    const deltaY = Math.abs(touch.clientY - start.y);
    if (deltaX > 55 && deltaX > deltaY * 1.25) {
      ignoreClickAfterSwipeRef.current = true;
      window.setTimeout(() => { ignoreClickAfterSwipeRef.current = false; }, 500);
      beginReply(message);
    }
  }

  async function toggleReaction(message: MessageItem, emoji: string) {
    if (message.is_deleted || reactionBusyMessageId) return;
    setReactionBusyMessageId(message.message_id);
    setError('');
    try {
      const response = await fetch(
        `/api/messages/conversations/${encodeURIComponent(conversationId)}/messages/${encodeURIComponent(message.message_id)}/reactions`,
        {
          method: 'POST',
          credentials: 'same-origin',
          cache: 'no-store',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ emoji }),
        },
      );
      const payload = await readJson<{ reactions?: MessageReaction[]; message?: string }>(response);
      if (!response.ok || !Array.isArray(payload?.reactions)) {
        throw new Error(payload?.message || 'Your reaction could not be saved.');
      }

      setMessages((current) => current.map((item) => (
        item.message_id === message.message_id ? { ...item, reactions: payload.reactions } : item
      )));
      setSelectedMessageId(null);
      setOpenMessageMenuId(null);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Your reaction could not be saved.');
    } finally {
      setReactionBusyMessageId(null);
    }
  }

  async function toggleMessagePin(message: MessageItem) {
    if (pinningMessageId) return;
    setPinningMessageId(message.message_id);
    setError('');
    try {
      const response = await fetch(
        `/api/messages/conversations/${encodeURIComponent(conversationId)}/messages/${encodeURIComponent(message.message_id)}/pin`,
        {
          method: 'PATCH',
          credentials: 'same-origin',
          cache: 'no-store',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ pinned: !message.is_pinned }),
        },
      );
      const payload = await readJson<{ pinned?: boolean; message?: string }>(response);
      if (!response.ok || typeof payload?.pinned !== 'boolean') {
        throw new Error(payload?.message || 'This message could not be pinned.');
      }
      setMessages((current) => current.map((item) => (
        item.message_id === message.message_id
          ? { ...item, is_pinned: payload.pinned }
          : item
      )));
      setPinnedMessages((current) => payload.pinned
        ? [
          {
            message_id: message.message_id,
            content: message.content,
            sender_name: message.sender_name,
            created_at: message.created_at,
          },
          ...current.filter((item) => item.message_id !== message.message_id),
        ]
        : current.filter((item) => item.message_id !== message.message_id));
      setOpenMessageMenuId(null);
      setSelectedMessageId(null);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'This message could not be pinned.');
    } finally {
      setPinningMessageId(null);
    }
  }

  function openForwardDialog(message: MessageItem) {
    if (message.is_deleted || !participant.can_send) return;
    setForwardingMessage(message);
    setForwardRecipientQuery('');
    setForwardRecipients([]);
    setForwardError('');
    setForwardNotice('');
    setSelectedMessageId(null);
    setOpenMessageMenuId(null);
  }

  async function forwardMessageTo(recipient: ForwardRecipient) {
    if (!forwardingMessage || forwardSending) return;
    setForwardSending(true);
    setForwardError('');
    try {
      const response = await fetch(
        `/api/messages/conversations/${encodeURIComponent(conversationId)}/messages/${encodeURIComponent(forwardingMessage.message_id)}/forward`,
        {
          method: 'POST',
          credentials: 'same-origin',
          cache: 'no-store',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ recipientSub: recipient.bhid_sub }),
        },
      );
      const payload = await readJson<{ message?: string; conversationId?: string }>(response);
      if (!response.ok) {
        throw new Error(payload?.message || 'This message could not be forwarded.');
      }

      setForwardNotice(`Message forwarded to ${recipient.name}.`);
      setForwardingMessage(null);
      setForwardRecipientQuery('');
      setForwardRecipients([]);
      window.dispatchEvent(new Event('havensocial:messages-updated'));
    } catch (caught) {
      setForwardError(caught instanceof Error ? caught.message : 'This message could not be forwarded.');
    } finally {
      setForwardSending(false);
    }
  }

  function beginEdit(message: MessageItem) {
    if (
      String(message.sender_id) !== String(viewerId) ||
      message.is_deleted ||
      !message.content?.trim() ||
      message.location
    ) return;
    setEditingMessage(message);
    setEditContent(message.content);
    setSelectedMessageId(null);
    setOpenMessageMenuId(null);
    setReplyingTo(null);
  }

  function cancelEdit() {
    if (savingEdit) return;
    setEditingMessage(null);
    setEditContent('');
  }

  async function saveEditedMessage() {
    if (!editingMessage || savingEdit) return;
    const trimmed = editContent.trim();
    if (!trimmed || trimmed.length > 10000) {
      setError('Edited messages must contain between 1 and 10,000 characters.');
      return;
    }
    if (trimmed === editingMessage.content?.trim()) {
      cancelEdit();
      return;
    }

    setSavingEdit(true);
    setError('');
    try {
      const response = await fetch(
        `/api/messages/conversations/${encodeURIComponent(conversationId)}/messages/${encodeURIComponent(editingMessage.message_id)}`,
        {
          method: 'PATCH',
          credentials: 'same-origin',
          cache: 'no-store',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ content: trimmed }),
        },
      );
      const payload = await readJson<{ message?: MessageItem | string; messageText?: string }>(response);
      if (!response.ok || !payload?.message || typeof payload.message !== 'object') {
        const message = typeof payload?.message === 'string' ? payload.message : payload?.messageText;
        throw new Error(message || 'This message could not be edited.');
      }
      const updated = payload.message;
      setMessages((current) => current.map((item) => (
        item.message_id === updated.message_id ? { ...item, ...updated } : item
      )));
      setEditingMessage(null);
      setEditContent('');
      window.dispatchEvent(new Event('havensocial:messages-updated'));
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'This message could not be edited.');
    } finally {
      setSavingEdit(false);
    }
  }

  async function deleteMessage(message: MessageItem) {
    if (String(message.sender_id) !== String(viewerId)) return;
    const confirmed = window.confirm('Delete this message for everyone in this conversation?');
    if (!confirmed) return;
    setError('');
    try {
      const response = await fetch(
        `/api/messages/conversations/${encodeURIComponent(conversationId)}/messages/${encodeURIComponent(message.message_id)}`,
        { method: 'DELETE', credentials: 'same-origin', cache: 'no-store' },
      );
      const payload = await readJson<{ message?: string }>(response);
      if (!response.ok) throw new Error(payload?.message || 'This message could not be deleted.');
      setMessages((current) => current.map((item) => (
        item.message_id === message.message_id
          ? { ...item, content: null, is_deleted: true, media: [], reactions: [] }
          : item
      )));
      setSelectedMessageId(null);
      setOpenMessageMenuId(null);
      window.dispatchEvent(new Event('havensocial:messages-updated'));
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'This message could not be deleted.');
    }
  }

  function scrollToMessage(messageId: string) {
    const container = messagesContainerRef.current;
    const target = document.getElementById(`message-${messageId}`);
    if (!container || !target) return;

    const targetTop =
      target.getBoundingClientRect().top -
      container.getBoundingClientRect().top +
      container.scrollTop;
    container.scrollTo({
      top: Math.max(0, targetTop - container.clientHeight / 2),
      behavior: 'smooth',
    });
  }

  async function loadMessagesAround(messageId: string) {
    const response = await fetch(
      `/api/messages/conversations/${encodeURIComponent(conversationId)}/messages?around=${encodeURIComponent(messageId)}`,
      { credentials: 'same-origin', cache: 'no-store' },
    );
    const payload = await readJson<{ messages?: MessageItem[]; hasMore?: boolean; message?: string }>(response);
    if (!response.ok || !Array.isArray(payload?.messages)) {
      throw new Error(payload?.message || 'That message could not be opened.');
    }
    setMessages(payload.messages);
    setHasMore(Boolean(payload.hasMore));
    setPendingJumpMessageId(messageId);
    isNearBottom.current = true;
  }

  async function jumpToPinnedMessage(messageId: string) {
    if (messages.some((message) => message.message_id === messageId)) {
      scrollToMessage(messageId);
      return;
    }

    setError('');
    try {
      await loadMessagesAround(messageId);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'That message could not be opened.');
    }
  }

  async function searchConversationMessages(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const query = searchQuery.trim();
    if (query.length < 2) {
      setSearchError('Enter at least 2 characters to search.');
      setSearchResults([]);
      setHasSearched(false);
      return;
    }

    setSearchLoading(true);
    setSearchError('');
    try {
      const response = await fetch(
        `/api/messages/conversations/${encodeURIComponent(conversationId)}/messages?q=${encodeURIComponent(query)}`,
        { credentials: 'same-origin', cache: 'no-store' },
      );
      const payload = await readJson<{ results?: MessageSearchResult[]; message?: string }>(response);
      if (!response.ok || !Array.isArray(payload?.results)) {
        throw new Error(payload?.message || 'Messages could not be searched.');
      }
      setSearchResults(payload.results);
      setHasSearched(true);
    } catch (caught) {
      setSearchError(caught instanceof Error ? caught.message : 'Messages could not be searched.');
      setSearchResults([]);
      setHasSearched(true);
    } finally {
      setSearchLoading(false);
    }
  }

  async function jumpToSearchResult(result: MessageSearchResult) {
    if (jumpingToSearchResult) return;
    setJumpingToSearchResult(true);
    setSearchError('');
    try {
      await loadMessagesAround(result.message_id);
      setSearchOpen(false);
    } catch (caught) {
      setSearchError(caught instanceof Error ? caught.message : 'That message could not be opened.');
    } finally {
      setJumpingToSearchResult(false);
    }
  }

  const refreshMessages = useCallback(async () => {
    if (document.visibilityState === 'hidden') return;

    try {
      const response = await fetch(
        `/api/messages/conversations/${encodeURIComponent(conversationId)}/messages`,
        { credentials: 'same-origin', cache: 'no-store' },
      );
      if (!response.ok) return;

      const payload = await response.json();
      if (!Array.isArray(payload.messages)) return;

      const incoming = payload.messages as MessageItem[];
      setMessages((current) => {
        const older = current.filter(
          (message) => !incoming.some((item) => item.message_id === message.message_id),
        );
        const merged = [...older, ...incoming];
        const unique = new Map<string, MessageItem>();
        for (const message of merged) unique.set(message.message_id, message);
        return [...unique.values()].sort(
          (a, b) => compareMessageIds(a.message_id, b.message_id),
        );
      });

    } catch {
      // Polling is best-effort; existing conversation content remains visible.
    }
  }, [conversationId]);

  useEffect(() => {
    const intervalId = window.setInterval(
      () => void refreshMessages(),
      POLL_INTERVAL_MS,
    );
    const handleVisibility = () => {
      if (document.visibilityState === 'visible') void refreshMessages();
    };

    document.addEventListener('visibilitychange', handleVisibility);
    return () => {
      window.clearInterval(intervalId);
      document.removeEventListener('visibilitychange', handleVisibility);
    };
  }, [refreshMessages]);

  // Opening a conversation marks incoming messages through the latest one
  // loaded as read; no reply or bubble-visibility threshold is required.
  useEffect(() => {
    if (document.visibilityState === 'hidden') return;

    const latestIncoming = messages.reduce<MessageItem | null>((latest, message) => {
      if (message.is_deleted || String(message.sender_id) === String(viewerId)) return latest;
      return !latest || compareMessageIds(message.message_id, latest.message_id) > 0
        ? message
        : latest;
    }, null);

    if (latestIncoming) void markAsRead(latestIncoming.message_id);
  }, [messages, markAsRead, viewerId]);

  useEffect(() => {
    if (!pendingJumpMessageId) return;
    const timeoutId = window.setTimeout(() => {
      scrollToMessage(pendingJumpMessageId);
      setPendingJumpMessageId(null);
    }, 50);
    return () => window.clearTimeout(timeoutId);
  }, [messages, pendingJumpMessageId]);

  useEffect(() => {
    if (!presence.activity || !isNearBottom.current) return;
    const panel = messagesContainerRef.current;
    if (panel) panel.scrollTo({ top: panel.scrollHeight, behavior: 'smooth' });
  }, [presence.activity, presence.progress]);

  useEffect(() => {
    if (!participant.can_send) return;

    const pollPresence = () => void refreshPresence();
    pollPresence();

    const presenceInterval = window.setInterval(
      pollPresence,
      PRESENCE_POLL_INTERVAL_MS,
    );
    const handleVisibility = () => {
      if (document.visibilityState === 'visible') pollPresence();
    };

    document.addEventListener('visibilitychange', handleVisibility);
    return () => {
      window.clearInterval(presenceInterval);
      document.removeEventListener('visibilitychange', handleVisibility);
      if (typingIdleTimeoutRef.current !== null) {
        window.clearTimeout(typingIdleTimeoutRef.current);
        typingIdleTimeoutRef.current = null;
      }
      void queueTypingState(false);
    };
  }, [participant.can_send, queueTypingState, refreshPresence]);

  useEffect(() => {
    if (!forwardingMessage) return;

    const query = forwardRecipientQuery.trim();
    if (query.length < 2) {
      setForwardRecipients([]);
      setForwardSearchLoading(false);
      return;
    }

    const controller = new AbortController();
    const timeoutId = window.setTimeout(async () => {
      setForwardSearchLoading(true);
      try {
        const response = await fetch(
          `/api/messages/forward/recipients?q=${encodeURIComponent(query)}`,
          {
            credentials: 'same-origin',
            cache: 'no-store',
            signal: controller.signal,
          },
        );
        const payload = await readJson<{ recipients?: ForwardRecipient[]; message?: string }>(response);
        if (!response.ok) throw new Error(payload?.message || 'Recipients could not be searched.');
        setForwardRecipients(Array.isArray(payload?.recipients) ? payload.recipients : []);
        setForwardError('');
      } catch (caught) {
        if (!(caught instanceof Error && caught.name === 'AbortError')) {
          setForwardError(caught instanceof Error ? caught.message : 'Recipients could not be searched.');
        }
      } finally {
        if (!controller.signal.aborted) setForwardSearchLoading(false);
      }
    }, 250);

    return () => {
      window.clearTimeout(timeoutId);
      controller.abort();
    };
  }, [forwardRecipientQuery, forwardingMessage]);

  useEffect(() => {
    const container = messagesContainerRef.current;
    if (!container) return;

    const adjustment = pendingScrollAdjustmentRef.current;
    if (adjustment) {
      container.scrollTop =
        adjustment.scrollTop + (container.scrollHeight - adjustment.scrollHeight);
      pendingScrollAdjustmentRef.current = null;
      return;
    }

    // Scroll only the message panel. scrollIntoView() can move the whole
    // document and pull the composer/footer out of their expected positions.
    if (isNearBottom.current) {
      container.scrollTo({ top: container.scrollHeight, behavior: 'smooth' });
    }
  }, [messages]);

  useEffect(() => {
    return () => {
      keepRecordingRef.current = false;
      const recorder = recorderRef.current;
      if (recorder) {
        recorder.ondataavailable = null;
        recorder.onstop = null;
        recorder.onerror = null;
        if (recorder.state !== 'inactive') recorder.stop();
      }
      recordingStreamRef.current?.getTracks().forEach((track) => track.stop());
      recordingStreamRef.current = null;
      recorderRef.current = null;
      for (const url of previewUrlsRef.current) {
        URL.revokeObjectURL(url);
      }
      previewUrlsRef.current.clear();
    };
  }, []);

  const stopVoiceRecording = useCallback(() => {
    const recorder = recorderRef.current;
    if (recorder && recorder.state !== 'inactive') {
      if (recorder.state === 'recording') {
        recordingElapsedMsRef.current += Date.now() - recordingSegmentStartedAtRef.current;
      }
      setRecordingSeconds(Math.min(
        MAX_VOICE_NOTE_SECONDS,
        Math.floor(recordingElapsedMsRef.current / 1000),
      ));
      recorder.stop();
    } else {
      recordingStreamRef.current?.getTracks().forEach((track) => track.stop());
      recordingStreamRef.current = null;
      setIsRecording(false);
      setIsRecordingPaused(false);
    }
  }, []);

  function pauseVoiceRecording() {
    const recorder = recorderRef.current;
    if (!recorder || recorder.state !== 'recording') return;

    recordingElapsedMsRef.current += Date.now() - recordingSegmentStartedAtRef.current;
    recorder.pause();
    setRecordingSeconds(Math.min(
      MAX_VOICE_NOTE_SECONDS,
      Math.floor(recordingElapsedMsRef.current / 1000),
    ));
    setIsRecordingPaused(true);
  }

  function resumeVoiceRecording() {
    const recorder = recorderRef.current;
    if (!recorder || recorder.state !== 'paused') return;

    recordingSegmentStartedAtRef.current = Date.now();
    recorder.resume();
    setIsRecordingPaused(false);
  }

  function discardVoiceRecording() {
    void queueActivityState(null);
    keepRecordingRef.current = false;
    recordingChunksRef.current = [];
    recordingElapsedMsRef.current = 0;
    recordingSegmentStartedAtRef.current = 0;
    stopVoiceRecording();
    setRecordingSeconds(0);
    setIsRecordingPaused(false);
  }

  async function startVoiceRecording() {
    if (!participant.can_send || sending || requestingMicrophone || isRecording) return;
    if (pendingFiles.length >= MAX_MESSAGE_ATTACHMENTS) {
      setError(`A message can contain at most ${MAX_MESSAGE_ATTACHMENTS} attachments.`);
      return;
    }
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') {
      setError('Voice notes need a browser that supports microphone recording on a secure connection (HTTPS).');
      return;
    }

    setRequestingMicrophone(true);
    setError('');

    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
        },
      });
      recordingStreamRef.current = stream;

      const preferredMimeTypes = [
        'audio/webm;codecs=opus',
        'audio/ogg;codecs=opus',
        'audio/mp4',
      ];
      const supportedMimeType = preferredMimeTypes.find((type) => MediaRecorder.isTypeSupported(type));
      if (!supportedMimeType) {
        stream.getTracks().forEach((track) => track.stop());
        throw new Error('This browser does not support a voice-note audio format HavenSocial can play yet.');
      }

      const recorder = new MediaRecorder(stream, {
        mimeType: supportedMimeType,
        audioBitsPerSecond: 64_000,
      });
      const normalizedMimeType = recorder.mimeType.split(';')[0].trim().toLowerCase();
      if (!VOICE_NOTE_FORMATS[normalizedMimeType]) {
        stream.getTracks().forEach((track) => track.stop());
        throw new Error('Your browser selected an unsupported voice-note format.');
      }

      recorderRef.current = recorder;
      recordingChunksRef.current = [];
      keepRecordingRef.current = true;
      recordingElapsedMsRef.current = 0;
      recordingSegmentStartedAtRef.current = Date.now();
      setRecordingSeconds(0);
      setIsRecordingPaused(false);

      recorder.ondataavailable = (event: BlobEvent) => {
        if (event.data.size > 0) recordingChunksRef.current.push(event.data);
      };

      recorder.onerror = () => {
        void queueActivityState(null);
        keepRecordingRef.current = false;
        recordingChunksRef.current = [];
        recordingStreamRef.current?.getTracks().forEach((track) => track.stop());
        recordingStreamRef.current = null;
        recorderRef.current = null;
        setIsRecording(false);
        setIsRecordingPaused(false);
        setError('The voice note recording was interrupted. Please try again.');
      };

      recorder.onstop = () => {
        void queueActivityState(null);
        const chunks = recordingChunksRef.current;
        recordingChunksRef.current = [];
        recordingStreamRef.current?.getTracks().forEach((track) => track.stop());
        recordingStreamRef.current = null;
        recorderRef.current = null;
        setIsRecording(false);
        setIsRecordingPaused(false);
        recordingElapsedMsRef.current = 0;
        recordingSegmentStartedAtRef.current = 0;

        if (!keepRecordingRef.current) {
          keepRecordingRef.current = false;
          return;
        }
        keepRecordingRef.current = false;

        const blob = new Blob(chunks, { type: normalizedMimeType });
        if (blob.size < 1) {
          setError('No audio was captured. Please check your microphone and try again.');
          return;
        }
        if (blob.size > MAX_MESSAGE_MEDIA_SIZE) {
          setError('This voice note is larger than the 15 MB message attachment limit.');
          return;
        }

        const extension = VOICE_NOTE_FORMATS[normalizedMimeType].extension;
        const file = new File([blob], `voice-note-${Date.now()}.${extension}`, {
          type: normalizedMimeType,
        });
        const previewUrl = URL.createObjectURL(blob);
        previewUrlsRef.current.add(previewUrl);

        // The microphone button reserves an attachment slot and the paperclip is
        // disabled while recording, so the pending list cannot exceed its limit here.
        setPendingFiles((current) => [
          ...current,
          {
            id: getUiId(),
            file,
            mimeType: normalizedMimeType,
            previewUrl,
            progress: 0,
            status: 'ready',
          },
        ]);
        setRecordingSeconds(0);
      };

      recorder.start(250);
      setIsRecording(true);
      void queueActivityState('RECORDING');
    } catch (caught) {
      const errorName = caught instanceof Error ? caught.name : '';
      const message = errorName === 'NotAllowedError' || errorName === 'PermissionDeniedError'
        ? 'Microphone access was denied. Allow microphone access in your browser settings and try again.'
        : errorName === 'NotFoundError'
          ? 'No microphone was found on this device.'
          : caught instanceof Error
            ? caught.message
            : 'HavenSocial could not start a voice note.';
      recordingStreamRef.current?.getTracks().forEach((track) => track.stop());
      recordingStreamRef.current = null;
      recorderRef.current = null;
      keepRecordingRef.current = false;
      void queueActivityState(null);
      setError(message);
    } finally {
      setRequestingMicrophone(false);
    }
  }

  useEffect(() => {
    if (!isRecording || isRecordingPaused) return;
    const intervalId = window.setInterval(() => {
      const elapsedMs = recordingElapsedMsRef.current +
        (Date.now() - recordingSegmentStartedAtRef.current);
      const elapsed = Math.min(MAX_VOICE_NOTE_SECONDS, Math.floor(elapsedMs / 1000));
      setRecordingSeconds(elapsed);
      if (elapsed >= MAX_VOICE_NOTE_SECONDS) stopVoiceRecording();
    }, 250);
    return () => window.clearInterval(intervalId);
  }, [isRecording, isRecordingPaused, stopVoiceRecording]);

  useEffect(() => {
    if (!isRecording || !participant.can_send) return;
    if (isRecordingPaused) {
      void queueActivityState(null);
      return;
    }

    const refreshRecordingActivity = () => {
      void queueActivityState('RECORDING');
    };
    refreshRecordingActivity();
    const intervalId = window.setInterval(refreshRecordingActivity, 3_500);
    return () => window.clearInterval(intervalId);
  }, [isRecording, isRecordingPaused, participant.can_send, queueActivityState]);

  function formatRecordingTime(seconds: number) {
    const minutes = Math.floor(seconds / 60).toString().padStart(2, '0');
    const remainder = (seconds % 60).toString().padStart(2, '0');
    return `${minutes}:${remainder}`;
  }

  function updatePendingFile(id: string, update: Partial<PendingAttachment>) {
    setPendingFiles((current) => current.map((item) => (
      item.id === id ? { ...item, ...update } : item
    )));
  }

  function handleFileSelection(event: ChangeEvent<HTMLInputElement>) {
    const selected = Array.from(event.target.files || []);
    event.target.value = '';
    setAttachmentMenuOpen(false);
    setLiveLocationDurationMenuOpen(false);
    if (!selected.length) return;

    const availableSlots = MAX_MESSAGE_ATTACHMENTS - pendingFiles.length;
    if (availableSlots <= 0) {
      setError(`A message can contain at most ${MAX_MESSAGE_ATTACHMENTS} attachments.`);
      return;
    }

    const accepted: PendingAttachment[] = [];
    const problems: string[] = [];

    for (const file of selected) {
      if (accepted.length >= availableSlots) {
        problems.push(`Only ${MAX_MESSAGE_ATTACHMENTS} attachments can be added to one message.`);
        break;
      }

      const mimeType = getFileMimeType(file);
      if (!mimeType) {
        problems.push(`${file.name}: this file type is not supported.`);
        continue;
      }
      if (file.size < 1 || file.size > MAX_MESSAGE_MEDIA_SIZE) {
        problems.push(`${file.name}: each attachment must be between 1 byte and 15 MB.`);
        continue;
      }

      const previewUrl = mimeType.startsWith('image/') || mimeType.startsWith('audio/')
        ? URL.createObjectURL(file)
        : null;
      if (previewUrl) previewUrlsRef.current.add(previewUrl);

      accepted.push({
        id: getUiId(),
        file,
        mimeType,
        previewUrl,
        progress: 0,
        status: 'ready',
      });
    }

    if (accepted.length) {
      setPendingFiles((current) => [...current, ...accepted]);
    }
    setError(problems.join(' '));
  }

  function removePendingFile(id: string) {
    const item = pendingFiles.find((file) => file.id === id);
    if (item?.previewUrl) {
      URL.revokeObjectURL(item.previewUrl);
      previewUrlsRef.current.delete(item.previewUrl);
    }
    setPendingFiles((current) => current.filter((file) => file.id !== id));
  }

  function clearPendingFiles() {
    for (const url of previewUrlsRef.current) {
      URL.revokeObjectURL(url);
    }
    previewUrlsRef.current.clear();
    setPendingFiles([]);
  }

  async function uploadPendingFile(item: PendingAttachment) {
    const response = await fetch('/media/upload-url', {
      method: 'POST',
      credentials: 'same-origin',
      cache: 'no-store',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        kind: 'messages',
        conversationId,
        contentType: item.mimeType,
        size: item.file.size,
      }),
    });

    const payload = await readJson<UploadUrlResponse>(response);
    if (!response.ok || !payload?.uploadUrl || !payload.key) {
      throw new Error(payload?.message || 'HavenSocial could not prepare this attachment.');
    }

    await uploadWithProgress(
      payload.uploadUrl,
      item.file,
      item.mimeType,
      (progress) => {
        updatePendingFile(item.id, { progress, status: 'uploading', error: undefined });
        const now = Date.now();
        const previous = lastUploadPresenceRef.current;
        if (progress === 100 || progress - previous.progress >= 10 || now - previous.at >= 1_500) {
          lastUploadPresenceRef.current = { progress, at: now };
          void queueActivityState('ATTACHING', progress);
        }
      },
    );

    updatePendingFile(item.id, {
      progress: 100,
      status: 'uploaded',
      uploadedKey: payload.key,
      error: undefined,
    });

    return payload.key;
  }

  async function sendMessage(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const trimmed = content.trim();
    if ((!trimmed && pendingFiles.length === 0) || sending || isRecording || requestingMicrophone || !participant.can_send) return;
    const scheduledDate = scheduleMessage && scheduledLocal
      ? new Date(scheduledLocal)
      : null;
    if (scheduleMessage && (
      !scheduledDate ||
      Number.isNaN(scheduledDate.getTime()) ||
      scheduledDate.getTime() <= Date.now()
    )) {
      setError('Choose a future date and time to schedule this message.');
      return;
    }
    if (scheduleMessage && (pendingFiles.length > 0 || replyingTo)) {
      setError('Scheduled messages currently support text only, and cannot be replies.');
      return;
    }

    stopTyping();
    setSending(true);
    setError('');
    setSuccessNotice('');
    const hasUploads = pendingFiles.length > 0;
    let uploadActivityInterval: number | null = null;
    if (hasUploads) {
      lastUploadPresenceRef.current = { progress: 0, at: 0 };
      void queueActivityState('ATTACHING', 0);
      // Keep the recipient's activity chip alive during slow or stalled uploads.
      uploadActivityInterval = window.setInterval(() => {
        void queueActivityState('ATTACHING', lastUploadPresenceRef.current.progress);
      }, 3_500);
    }

    try {
      const attachments: Array<{ key: string; fileName: string }> = [];

      // Upload sequentially to keep memory and concurrent S3 requests modest.
      // A successful key is retained in state so a failed send can be retried
      // without uploading already-completed files again.
      for (const item of pendingFiles) {
        let key = item.uploadedKey;
        if (!key) {
          updatePendingFile(item.id, { status: 'uploading', progress: 0, error: undefined });
          try {
            key = await uploadPendingFile(item);
          } catch (caught) {
            const message = caught instanceof Error
              ? caught.message
              : 'This attachment could not be uploaded.';
            updatePendingFile(item.id, { status: 'error', error: message });
            throw new Error(`${item.file.name}: ${message}`);
          }
        }
        attachments.push({ key, fileName: item.file.name });
      }

      const response = await fetch(
        `/api/messages/conversations/${encodeURIComponent(conversationId)}/messages`,
        {
          method: 'POST',
          credentials: 'same-origin',
          cache: 'no-store',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            content: trimmed,
            attachments,
            replyToMessageId: replyingTo?.message_id ?? null,
            scheduledAt: scheduledDate?.toISOString() ?? null,
          }),
        },
      );
      const payload = await readJson<MessagePostResponse>(response);
      if (response.ok && payload?.scheduled) {
        setContent('');
        setReplyingTo(null);
        setScheduleMessage(false);
        setScheduledLocal('');
        setSuccessNotice('Your message is scheduled and will be sent automatically.');
        return;
      }
      if (
        !response.ok ||
        !payload?.message ||
        typeof payload.message !== 'object'
      ) {
        const serverMessage = typeof payload?.message === 'string'
          ? payload.message
          : payload?.messageText;
        throw new Error(serverMessage || 'Message could not be sent.');
      }

      const sentMessage = payload.message;
      setMessages((current) => (
        current.some((item) => item.message_id === sentMessage.message_id)
          ? current.map((item) => item.message_id === sentMessage.message_id ? sentMessage : item)
          : [...current, sentMessage]
      ));
      setContent('');
      setReplyingTo(null);
      clearPendingFiles();
      window.dispatchEvent(new Event('havensocial:messages-updated'));
    } catch (caught) {
      setError(
        caught instanceof Error ? caught.message : 'Message could not be sent.',
      );
    } finally {
      if (uploadActivityInterval !== null) window.clearInterval(uploadActivityInterval);
      if (hasUploads) void queueActivityState(null);
      setSending(false);
    }
  }


  async function createLocationMessage(kind: 'CURRENT' | 'LIVE', durationMinutes = 15) {
    if (!participant.can_send || locationBusy) return;
    setLocationBusy(true);
    setError('');
    setAttachmentMenuOpen(false);
    setLiveLocationDurationMenuOpen(false);
    try {
      const position = await getBrowserPosition();
      const response = await fetch(
        `/api/messages/conversations/${encodeURIComponent(conversationId)}/locations`,
        {
          method: 'POST',
          credentials: 'same-origin',
          cache: 'no-store',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            kind,
            latitude: position.coords.latitude,
            longitude: position.coords.longitude,
            accuracy: position.coords.accuracy,
            durationMinutes,
          }),
        },
      );
      const payload = await readJson<{ message?: MessageItem; messageText?: string }>(response);
      if (!response.ok || !payload?.message || typeof payload.message !== 'object') {
        throw new Error(payload?.messageText || 'Your location could not be shared.');
      }
      const sharedMessage = payload.message;
      setMessages((current) => [...current.filter((item) => item.message_id !== sharedMessage.message_id), sharedMessage]);
      if (kind === 'LIVE' && sharedMessage.location?.location_id) {
        setActiveLiveLocationId(sharedMessage.location.location_id);
        setActiveLiveLocationExpiresAt(String(sharedMessage.location.expires_at));
      }
      window.dispatchEvent(new Event('havensocial:messages-updated'));
    } catch (caught) {
      const errorName = caught instanceof Error ? caught.name : '';
      const geoCode = caught && typeof caught === 'object' && 'code' in caught
        ? Number(caught.code)
        : null;
      const userMessage = errorName === 'NotAllowedError' || errorName === 'PermissionDeniedError' || geoCode === 1
        ? 'Location permission was denied. Allow location access in your browser settings and try again.'
        : errorName === 'TimeoutError' || geoCode === 3
          ? 'Your location could not be determined in time. Please try again.'
          : caught instanceof Error
            ? caught.message
            : 'Your location could not be shared.';
      setError(userMessage);
    } finally {
      setLocationBusy(false);
    }
  }

  async function stopLiveLocation(locationId: string) {
    try {
      const response = await fetch(
        `/api/messages/conversations/${encodeURIComponent(conversationId)}/locations/${encodeURIComponent(locationId)}`,
        {
          method: 'PATCH',
          credentials: 'same-origin',
          cache: 'no-store',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ action: 'STOP' }),
        },
      );
      const payload = await readJson<{ message?: string }>(response);
      if (!response.ok) throw new Error(payload?.message || 'Live location could not be stopped.');
      const stoppedAt = new Date().toISOString();
      setMessages((current) => current.map((message) => (
        message.location?.location_id === locationId
          ? { ...message, location: { ...message.location, is_active: false, stopped_at: stoppedAt } }
          : message
      )));
      setActiveLiveLocationId((current) => current === locationId ? null : current);
      setActiveLiveLocationExpiresAt(null);
      window.dispatchEvent(new Event('havensocial:messages-updated'));
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Live location could not be stopped.');
    }
  }

  // A live share is continuously updated while its conversation remains open.
  // Leaving the conversation stops the web watch and marks the share as stopped.
  useEffect(() => {
    if (!activeLiveLocationId || !participant.can_send || !navigator.geolocation) return;
    let lastSent: { latitude: number; longitude: number; at: number } | null = null;
    const locationId = activeLiveLocationId;
    const watchId = navigator.geolocation.watchPosition((position) => {
      const next = {
        latitude: position.coords.latitude,
        longitude: position.coords.longitude,
        at: Date.now(),
      };
      if (lastSent && next.at - lastSent.at < 10_000 &&
          distanceBetweenMeters(lastSent, next) < 20) return;
      lastSent = next;
      void fetch(
        `/api/messages/conversations/${encodeURIComponent(conversationId)}/locations/${encodeURIComponent(locationId)}`,
        {
          method: 'PATCH',
          credentials: 'same-origin',
          cache: 'no-store',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            action: 'UPDATE',
            latitude: next.latitude,
            longitude: next.longitude,
            accuracy: position.coords.accuracy,
          }),
        },
      ).catch(() => undefined);
    }, (geoError) => {
      if (geoError.code === geoError.PERMISSION_DENIED) {
        setError('Location permission was revoked. Live location sharing may stop updating.');
      }
    }, { enableHighAccuracy: true, maximumAge: 5_000, timeout: 20_000 });
    liveLocationWatchIdRef.current = watchId;

    return () => {
      navigator.geolocation.clearWatch(watchId);
      if (liveLocationWatchIdRef.current === watchId) liveLocationWatchIdRef.current = null;
      // The stop is idempotent. keepalive lets the server receive it during navigation.
      void fetch(
        `/api/messages/conversations/${encodeURIComponent(conversationId)}/locations/${encodeURIComponent(locationId)}`,
        {
          method: 'PATCH',
          credentials: 'same-origin',
          cache: 'no-store',
          keepalive: true,
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ action: 'STOP' }),
        },
      ).catch(() => undefined);
    };
  }, [activeLiveLocationId, conversationId, participant.can_send]);

  // Stop the browser watch automatically when the selected live-share duration expires.
  useEffect(() => {
    if (!activeLiveLocationId || !activeLiveLocationExpiresAt) return;
    const expiresAt = new Date(activeLiveLocationExpiresAt).getTime();
    const remainingMs = expiresAt - Date.now();
    const stop = () => {
      const locationId = activeLiveLocationId;
      void fetch(
        `/api/messages/conversations/${encodeURIComponent(conversationId)}/locations/${encodeURIComponent(locationId)}`,
        {
          method: 'PATCH',
          credentials: 'same-origin',
          cache: 'no-store',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ action: 'STOP' }),
        },
      ).catch(() => undefined);
      const stoppedAt = new Date().toISOString();
      setMessages((current) => current.map((message) => (
        message.location?.location_id === locationId
          ? { ...message, location: { ...message.location, is_active: false, stopped_at: stoppedAt } }
          : message
      )));
      setActiveLiveLocationId((current) => current === locationId ? null : current);
      setActiveLiveLocationExpiresAt(null);
    };
    if (!Number.isFinite(expiresAt) || remainingMs <= 0) {
      stop();
      return;
    }
    const timeoutId = window.setTimeout(stop, remainingMs);
    return () => window.clearTimeout(timeoutId);
  }, [activeLiveLocationId, activeLiveLocationExpiresAt, conversationId]);

  // Restore an in-progress share after a refresh, but only for the sender's own message.
  useEffect(() => {
    if (!participant.can_send) return;
    const activeShare = [...messages].reverse().find((message) =>
      String(message.sender_id) === String(viewerId) &&
      message.location?.location_type === 'LIVE' &&
      message.location.is_active,
    );
    const nextId = activeShare?.location?.location_id ?? null;
    const nextExpiry = activeShare?.location?.expires_at
      ? String(activeShare.location.expires_at)
      : null;
    setActiveLiveLocationId((current) => current === nextId ? current : nextId);
    setActiveLiveLocationExpiresAt((current) => current === nextExpiry ? current : nextExpiry);
  }, [messages, participant.can_send, viewerId]);

  async function loadOlder() {
    const oldest = messages[0]?.message_id;
    if (!oldest || loadingOlder) return;

    setLoadingOlder(true);
    const messagePanel = messagesContainerRef.current;
    const previousScroll = messagePanel
      ? { scrollHeight: messagePanel.scrollHeight, scrollTop: messagePanel.scrollTop }
      : null;
    try {
      const response = await fetch(
        `/api/messages/conversations/${encodeURIComponent(conversationId)}/messages?before=${encodeURIComponent(oldest)}`,
        { credentials: 'same-origin', cache: 'no-store' },
      );
      const payload = await response.json();
      if (!response.ok) {
        throw new Error(payload.message || 'Older messages could not be loaded.');
      }

      const older = Array.isArray(payload.messages)
        ? payload.messages as MessageItem[]
        : [];
      if (previousScroll) pendingScrollAdjustmentRef.current = previousScroll;
      setMessages((current) => {
        const known = new Set(current.map((message) => message.message_id));
        return [
          ...older.filter((message) => !known.has(message.message_id)),
          ...current,
        ];
      });
      setHasMore(Boolean(payload.hasMore));
    } catch (caught) {
      setError(
        caught instanceof Error
          ? caught.message
          : 'Older messages could not be loaded.',
      );
    } finally {
      setLoadingOlder(false);
    }
  }

  const hasDraft = Boolean(content.trim()) || pendingFiles.length > 0;
  const canSubmit = participant.can_send && !sending && !isRecording && !requestingMicrophone && hasDraft;

  async function startCall(callType: 'AUDIO' | 'VIDEO') {
    if (!participant.can_send || startingCall) return;
    setStartingCall(callType);
    setError('');
    try {
      const createResponse = await fetch('/api/calls', {
        method: 'POST',
        credentials: 'same-origin',
        cache: 'no-store',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ conversationId, callType }),
      });
      const createPayload = await readJson<{
        callReference?: string;
        message?: string;
      }>(createResponse);
      if (!createResponse.ok || !createPayload?.callReference) {
        throw new Error(createPayload?.message || 'The call could not be started.');
      }

      const tokenResponse = await fetch(
        `/api/calls/${encodeURIComponent(createPayload.callReference)}/token`,
        {
          method: 'POST',
          credentials: 'same-origin',
          cache: 'no-store',
        },
      );
      const tokenPayload = await readJson<{
        token?: string;
        url?: string;
        callType?: 'AUDIO' | 'VIDEO';
        callReference?: string;
        isHost?: boolean;
        message?: string;
      }>(tokenResponse);
      if (!tokenResponse.ok || !tokenPayload?.token || !tokenPayload.url) {
        throw new Error(tokenPayload?.message || 'A secure call connection could not be created.');
      }

      setActiveCall({
        callReference: tokenPayload.callReference || createPayload.callReference,
        callType: tokenPayload.callType || callType,
        token: tokenPayload.token,
        url: tokenPayload.url,
        isHost: Boolean(tokenPayload.isHost),
      });
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'The call could not be started.');
    } finally {
      setStartingCall(null);
    }
  }

  return (
    <>
    {activeCall && (
      <LiveKitCallOverlay
        {...activeCall}
        onClose={() => setActiveCall(null)}
      />
    )}
    <section
      className="conversation-shell feed-item"
      style={{
        width: '100%',
        maxWidth: 820,
        height: 'calc(100dvh - 150px)',
        minHeight: 'min(420px, calc(100dvh - 150px))',
        maxHeight: 960,
        margin: '0 auto',
        padding: 0,
        overflow: 'hidden',
        display: 'flex',
        flexDirection: 'column',
        boxSizing: 'border-box',
      }}
    >
      <header
        style={{
          display: 'flex',
          alignItems: 'center',
          gap: 12,
          padding: 16,
          borderBottom: '1px solid var(--border, #ddd)',
          flex: '0 0 auto',
        }}
      >
        <Link
          href="/messages"
          aria-label="Back to messages"
          style={{ textDecoration: 'none', fontSize: 20 }}
        >
          ←
        </Link>
        <IdentityAvatar
          src={participant.other_picture ?? undefined}
          className="profile-avatar-small"
        />
        <span style={{ minWidth: 0 }}>
          <strong style={{ display: 'block' }}>{participant.other_name}</strong>
          {participant.other_username && (
            <small style={{ display: 'block' }}>@{participant.other_username}</small>
          )}
          {participant.can_send && (
            <small
              role="status"
              aria-live="polite"
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: 6,
                marginTop: 2,
                color: presence.isOnline
                  ? '#22c55e'
                  : 'var(--text-muted, #94a3b8)',
                fontSize: 11,
              }}
            >
              <span
                aria-hidden="true"
                style={{
                  width: 7,
                  height: 7,
                  flex: '0 0 7px',
                  borderRadius: '50%',
                  background: presence.isOnline ? '#22c55e' : '#94a3b8',
                }}
              />
              {presence.isOnline
                ? 'Online'
                : formatLastSeen(presence.lastSeenAt)}
            </small>
          )}
        </span>
        {participant.can_send && (
          <div style={{ marginLeft: 'auto', display: 'flex', alignItems: 'center', gap: 6 }}>
            <button
              type="button"
              onClick={() => void startCall('AUDIO')}
              disabled={startingCall !== null}
              aria-label="Start audio call"
              title="Start audio call"
              style={{
                width: 38,
                minWidth: 38,
                height: 38,
                minHeight: 38,
                padding: 0,
                display: 'inline-grid',
                placeItems: 'center',
                border: '1px solid var(--border, #cbd5e1)',
                borderRadius: '50%',
                background: 'transparent',
                color: 'inherit',
                boxShadow: 'none',
                cursor: startingCall ? 'wait' : 'pointer',
              }}
            >
              <Phone size={17} aria-hidden="true" />
            </button>
            <button
              type="button"
              onClick={() => void startCall('VIDEO')}
              disabled={startingCall !== null}
              aria-label="Start video call"
              title="Start video call"
              style={{
                width: 38,
                minWidth: 38,
                height: 38,
                minHeight: 38,
                padding: 0,
                display: 'inline-grid',
                placeItems: 'center',
                border: '1px solid var(--border, #cbd5e1)',
                borderRadius: '50%',
                background: 'transparent',
                color: 'inherit',
                boxShadow: 'none',
                cursor: startingCall ? 'wait' : 'pointer',
              }}
            >
              <Video size={17} aria-hidden="true" />
            </button>
          </div>
        )}
        <button
          type="button"
          onClick={() => {
            setSearchOpen((current) => !current);
            setSearchError('');
          }}
          aria-expanded={searchOpen}
          aria-label={searchOpen ? 'Close message search' : 'Search this conversation'}
          title="Search this conversation"
          style={{
            marginLeft: 'auto',
            display: 'inline-flex',
            alignItems: 'center',
            justifyContent: 'center',
            gap: 6,
            minHeight: 38,
            padding: '0 11px',
            border: '1px solid var(--border, #cbd5e1)',
            borderRadius: 10,
            background: 'transparent',
            color: 'inherit',
            boxShadow: 'none',
            flex: '0 0 auto',
          }}
        >
          <Search size={17} aria-hidden="true" />
          <span className="search-button-label">Search</span>
        </button>
      </header>

      {pinnedMessages.length > 0 && (
        <aside
          aria-label="Pinned messages"
          style={{
            flex: '0 0 auto',
            maxHeight: 128,
            overflowY: 'auto',
            padding: '8px 14px',
            borderBottom: '1px solid var(--border, #ddd)',
            background: 'var(--notification-unread-background, rgba(37,99,235,.045))',
          }}
        >
          <strong style={{ display: 'flex', alignItems: 'center', gap: 6, marginBottom: 5, fontSize: 12 }}>
            <Pin size={14} aria-hidden="true" /> Pinned messages
          </strong>
          {pinnedMessages.map((message) => (
            <button
              key={message.message_id}
              type="button"
              onClick={() => void jumpToPinnedMessage(message.message_id)}
              style={{
                display: 'block',
                width: '100%',
                padding: '5px 0',
                border: 0,
                background: 'transparent',
                color: 'inherit',
                textAlign: 'left',
                cursor: 'pointer',
              }}
            >
              <span style={{ display: 'block', fontSize: 12, fontWeight: 600 }}>
                {message.sender_name}
              </span>
              <span style={{ display: 'block', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', fontSize: 12, opacity: 0.8 }}>
                {message.content?.trim() || 'Attachment'} · Open message
              </span>
            </button>
          ))}
        </aside>
      )}

      {searchOpen && (
        <section className="conversation-search" aria-label="Search messages">
          <form onSubmit={searchConversationMessages} className="conversation-search-form">
            <input
              type="search"
              value={searchQuery}
              onChange={(event) => {
                setSearchQuery(event.target.value);
                setHasSearched(false);
                setSearchResults([]);
                setSearchError('');
              }}
              placeholder="Search messages in this conversation…"
              aria-label="Search messages in this conversation"
              maxLength={100}
              autoFocus
            />
            <button type="submit" disabled={searchLoading || searchQuery.trim().length < 2}>
              {searchLoading ? 'Searching…' : 'Search'}
            </button>
          </form>
          {searchError && <p className="conversation-search-error" role="alert">{searchError}</p>}
          {searchResults.length > 0 && (
            <div className="conversation-search-results" aria-live="polite">
              {searchResults.map((result) => (
                <button
                  type="button"
                  key={result.message_id}
                  className="conversation-search-result"
                  onClick={() => void jumpToSearchResult(result)}
                  disabled={jumpingToSearchResult}
                >
                  <span className="conversation-search-result-meta">
                    <strong>{result.sender_name}</strong>
                    <small>{formatMessageTime(result.created_at)}</small>
                  </span>
                  <span className="conversation-search-result-content">
                    {result.content?.trim() || (result.has_media ? 'Attachment' : 'Message')}
                  </span>
                </button>
              ))}
            </div>
          )}
          {hasSearched && !searchLoading && searchQuery.trim().length >= 2 && searchResults.length === 0 && !searchError && (
            <p className="conversation-search-empty">No matching messages found.</p>
          )}
          {jumpingToSearchResult && <p className="conversation-search-empty">Opening message…</p>}
        </section>
      )}

      {!participant.can_send && (
        <p
          role="status"
          style={{
            padding: '10px 16px',
            margin: 0,
            flex: '0 0 auto',
            background: 'var(--notification-unread-background, rgba(37,99,235,.06))',
          }}
        >
          Messaging is unavailable because one of these accounts has blocked the other.
        </p>
      )}

      <div
        ref={messagesContainerRef}
        aria-label="Conversation messages"
        onScroll={(event) => {
          const element = event.currentTarget;
          isNearBottom.current =
            element.scrollHeight - element.scrollTop - element.clientHeight < 100;
        }}
        style={{
          flex: '1 1 auto',
          minHeight: 0,
          maxHeight: 'none',
          overflowY: 'auto',
          overscrollBehavior: 'contain',
          WebkitOverflowScrolling: 'touch',
          padding: 16,
          display: 'flex',
          flexDirection: 'column',
          gap: 10,
        }}
      >
        {hasMore && (
          <button
            type="button"
            onClick={() => void loadOlder()}
            disabled={loadingOlder}
            style={{ alignSelf: 'center' }}
          >
            {loadingOlder ? 'Loading…' : 'Load older messages'}
          </button>
        )}

        {messages.length === 0 ? (
          <p
            style={{
              textAlign: 'center',
              color: 'var(--muted-foreground, #777)',
              margin: 'auto',
            }}
          >
            This is the beginning of your conversation.
          </p>
        ) : messages.map((message) => {
          const own = String(message.sender_id) === String(viewerId);
          const bubbleBackground = own ? '#1D4ED8' : '#164E63';
          const bubbleBorder = own ? '#1E40AF' : '#0E7490';
          const visibleMedia = message.is_deleted ? [] : (message.media || []);
          const visibleLocation = message.is_deleted ? null : (message.location || null);
          const containsVoiceNote = visibleMedia.some(
            (media) => String(media.media_type).toUpperCase() === 'AUDIO',
          );
          const isSelected = selectedMessageId === message.message_id;
          const menuIsOpen = openMessageMenuId === message.message_id;
          const messageReactions = message.is_deleted ? [] : (message.reactions || []);

          const quickReactionButtons = (
            <div className="quick-reactions" aria-label="React to message">
              {QUICK_REACTIONS.map((emoji) => (
                <button
                  key={emoji}
                  type="button"
                  onClick={(event) => { event.stopPropagation(); void toggleReaction(message, emoji); }}
                  disabled={reactionBusyMessageId === message.message_id}
                  aria-label={`React ${emoji}`}
                  title={`React ${emoji}`}
                >
                  {emoji}
                </button>
              ))}
            </div>
          );

          const messageActionButtons = (
            <div className="message-action-buttons">
              <button
                type="button"
                onClick={(event) => { event.stopPropagation(); void toggleMessagePin(message); }}
                disabled={pinningMessageId === message.message_id}
              >
                <Pin size={15} aria-hidden="true" /> {message.is_pinned ? 'Unpin' : 'Pin'}
              </button>
              <button type="button" onClick={(event) => { event.stopPropagation(); beginReply(message); }}>
                <Reply size={15} aria-hidden="true" /> Reply
              </button>
              {!message.location && (
                <button type="button" onClick={(event) => { event.stopPropagation(); openForwardDialog(message); }}>
                  <ForwardIcon size={15} aria-hidden="true" /> Forward
                </button>
              )}
              {own && message.content?.trim() && !message.location && (
                <button type="button" onClick={(event) => { event.stopPropagation(); beginEdit(message); }}>
                  <Pencil size={15} aria-hidden="true" /> Edit
                </button>
              )}
              {own && (
                <button type="button" className="delete-action" onClick={(event) => { event.stopPropagation(); void deleteMessage(message); }}>
                  <Trash2 size={15} aria-hidden="true" /> Delete
                </button>
              )}
            </div>
          );

          return (
            <div
              key={message.message_id}
              id={`message-${message.message_id}`}
              data-message-id={message.message_id}
              className={`message-row ${own ? 'message-row-own' : 'message-row-other'}`}
              onClick={(event) => {
                if (ignoreClickAfterSwipeRef.current) { ignoreClickAfterSwipeRef.current = false; return; }
                const target = event.target as HTMLElement;
                if (target.closest('button, a, input, textarea, audio, video, select')) return;
                setSelectedMessageId((current) => current === message.message_id ? null : message.message_id);
                setOpenMessageMenuId(null);
              }}
              onTouchStart={(event) => handleMessageTouchStart(message, event)}
              onTouchEnd={(event) => handleMessageTouchEnd(message, event)}
            >
              <div
                className="message-bubble"
                style={{
                  maxWidth: containsVoiceNote ? 'min(94%, 420px)' : 'min(82%, 560px)',
                  width: containsVoiceNote ? 'min(100%, 380px)' : undefined,
                  minWidth: 0,
                  boxSizing: 'border-box',
                  padding: '10px 13px',
                  paddingRight: message.is_deleted ? 13 : 38,
                  borderRadius: 16,
                  background: bubbleBackground,
                  color: '#FFFFFF',
                  border: `1px solid ${bubbleBorder}`,
                  overflowWrap: 'anywhere',
                  boxShadow: '0 2px 8px rgba(0,0,0,0.16)',
                }}
              >
                {!message.is_deleted && (
                  <button
                    type="button"
                    className="desktop-actions-trigger"
                    aria-label="Message options"
                    aria-expanded={menuIsOpen}
                    title="Message options"
                    onClick={(event) => {
                      event.stopPropagation();
                      setOpenMessageMenuId((current) => current === message.message_id ? null : message.message_id);
                    }}
                  >
                    <ChevronDown size={17} aria-hidden="true" />
                  </button>
                )}

                {!own && (
                  <strong style={{ display: 'block', fontSize: 12, marginBottom: 4, color: '#FFFFFF' }}>
                    {message.sender_name}
                  </strong>
                )}

                {!message.is_deleted && message.is_forwarded && (
                  <small style={{ display: 'flex', alignItems: 'center', gap: 5, marginBottom: 6, opacity: 0.78, fontStyle: 'italic' }}>
                    <ForwardIcon size={12} aria-hidden="true" /> Forwarded
                  </small>
                )}

                {!message.is_deleted && message.is_pinned && (
                  <small style={{ display: 'flex', alignItems: 'center', gap: 5, marginBottom: 6, opacity: 0.85 }}>
                    <Pin size={12} aria-hidden="true" /> Pinned for you
                  </small>
                )}

                {!message.is_deleted && message.reply_to_message_id && (
                  <button
                    type="button"
                    className="reply-quote"
                    onClick={(event) => { event.stopPropagation(); scrollToMessage(message.reply_to_message_id!); }}
                  >
                    <strong>{message.reply_to?.sender_name || 'Reply'}</strong>
                    <span>{message.reply_to?.is_deleted ? 'This message was deleted.' : (message.reply_to?.content || 'Attachment')}</span>
                  </button>
                )}

                {message.is_deleted ? (
                  <p style={{ margin: 0, color: '#FFFFFF', fontStyle: 'italic' }}>This message was deleted.</p>
                ) : (
                  <>
                    {editingMessage?.message_id === message.message_id ? (
                      <div style={{ display: 'grid', gap: 8, marginTop: 4 }}>
                        <textarea
                          value={editContent}
                          onChange={(event) => setEditContent(event.target.value)}
                          maxLength={10000}
                          rows={3}
                          aria-label="Edit message"
                          autoFocus
                          style={{ width: '100%', minWidth: 220, boxSizing: 'border-box', resize: 'vertical', padding: 9, borderRadius: 9, border: '1px solid rgba(255,255,255,.4)', background: 'rgba(15,23,42,.35)', color: '#fff', font: 'inherit' }}
                        />
                        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 7 }}>
                          <button type="button" onClick={cancelEdit} disabled={savingEdit} style={{ display: 'inline-flex', alignItems: 'center', gap: 5, borderRadius: 8, padding: '6px 9px' }}>
                            <XCircle size={14} /> Cancel
                          </button>
                          <button type="button" onClick={() => void saveEditedMessage()} disabled={savingEdit || !editContent.trim()} style={{ display: 'inline-flex', alignItems: 'center', gap: 5, borderRadius: 8, padding: '6px 9px' }}>
                            <Check size={14} /> {savingEdit ? 'Saving…' : 'Save'}
                          </button>
                        </div>
                      </div>
                    ) : message.content?.trim() && !visibleLocation ? (
                      <p style={{ margin: 0, whiteSpace: 'pre-wrap', color: '#FFFFFF' }}>{message.content}</p>
                    ) : null}
                    {visibleLocation && (
                      <div
                        className="message-location-card"
                        style={{
                          display: 'grid',
                          gap: 8,
                          minWidth: 210,
                          marginTop: 4,
                          padding: 11,
                          borderRadius: 12,
                          background: 'rgba(15,23,42,.22)',
                          border: '1px solid rgba(255,255,255,.22)',
                        }}
                      >
                        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                          {visibleLocation.location_type === 'LIVE'
                            ? <Navigation size={19} aria-hidden="true" />
                            : <MapPin size={19} aria-hidden="true" />}
                          <div style={{ minWidth: 0 }}>
                            <strong style={{ display: 'block', fontSize: 13 }}>
                              {visibleLocation.location_type === 'LIVE' ? 'Live location' : 'Shared current location'}
                            </strong>
                            <small style={{ display: 'block', opacity: .82 }}>
                              {visibleLocation.location_type === 'LIVE'
                                ? visibleLocation.is_active
                                  ? `Live updates · ${formatLocationExpiry(visibleLocation.expires_at)}`
                                  : 'Live sharing has ended'
                                : 'One-time location · available for 24 hours'}
                            </small>
                          </div>
                        </div>
                        {visibleLocation.latitude !== null && visibleLocation.longitude !== null ? (
                          <>
                            <a
                              href={`https://www.google.com/maps?q=${encodeURIComponent(`${visibleLocation.latitude},${visibleLocation.longitude}`)}`}
                              target="_blank"
                              rel="noopener noreferrer"
                              style={{
                                display: 'inline-flex',
                                alignItems: 'center',
                                justifyContent: 'center',
                                gap: 6,
                                minHeight: 36,
                                padding: '0 10px',
                                borderRadius: 8,
                                color: '#0F172A',
                                background: '#FFFFFF',
                                textDecoration: 'none',
                                fontSize: 12,
                                fontWeight: 700,
                              }}
                            >
                              <MapPin size={14} aria-hidden="true" /> View on map
                            </a>
                            {visibleLocation.accuracy_meters != null && (
                              <small style={{ opacity: .76 }}>
                                Accuracy approx. {Math.round(Number(visibleLocation.accuracy_meters))} m
                              </small>
                            )}
                          </>
                        ) : (
                          <small style={{ opacity: .82 }}>This location is no longer available.</small>
                        )}
                        {own && visibleLocation.location_type === 'LIVE' && visibleLocation.is_active && (
                          <button
                            type="button"
                            onClick={(event) => { event.stopPropagation(); void stopLiveLocation(visibleLocation.location_id); }}
                            style={{
                              justifySelf: 'start',
                              minHeight: 32,
                              padding: '0 10px',
                              borderRadius: 8,
                              border: '1px solid rgba(255,255,255,.45)',
                              background: 'rgba(127,29,29,.72)',
                              color: '#FFFFFF',
                              fontSize: 12,
                            }}
                          >
                            Stop sharing
                          </button>
                        )}
                      </div>
                    )}
                    {visibleMedia.length > 0 && (
                      <div style={{ display: 'grid', gap: 8 }}>
                        {visibleMedia.map((media) => <MessageAttachment key={media.media_id} media={media} />)}
                      </div>
                    )}
                  </>
                )}

                <small style={{ display: 'flex', justifyContent: 'flex-end', alignItems: 'center', gap: 6, color: 'rgba(255,255,255,0.78)', marginTop: 5 }}>
                  <span>{formatMessageTime(message.created_at)}{message.is_edited ? ' · edited' : ''}</span>
                  {own && !message.is_deleted && (
                    <span
                      aria-label={message.receipt_read_at ? 'Read' : message.receipt_delivered_at ? 'Delivered' : 'Sent'}
                      title={message.receipt_read_at
                        ? `Read ${formatMessageTime(message.receipt_read_at)}`
                        : message.receipt_delivered_at
                          ? `Delivered ${formatMessageTime(message.receipt_delivered_at)}`
                          : 'Sent'}
                      style={{
                        fontSize: 14,
                        lineHeight: 1,
                        letterSpacing: '-2px',
                        fontWeight: 800,
                        color: message.receipt_read_at
                          ? '#A7F3D0'
                          : message.receipt_delivered_at
                            ? 'rgba(255,255,255,.9)'
                            : 'rgba(255,255,255,.72)',
                      }}
                    >
                      {message.receipt_delivered_at ? '✓✓' : '✓'}
                    </span>
                  )}
                </small>

                {messageReactions.length > 0 && (
                  <div className="reaction-summary" aria-label="Message reactions">
                    {messageReactions.map((reaction) => (
                      <button
                        key={reaction.emoji}
                        type="button"
                        className={reaction.reacted_by_me ? 'reaction-chip reaction-chip-active' : 'reaction-chip'}
                        onClick={(event) => { event.stopPropagation(); void toggleReaction(message, reaction.emoji); }}
                        title={`${reaction.count} reaction${reaction.count === 1 ? '' : 's'}`}
                      >
                        <span>{reaction.emoji}</span><small>{reaction.count}</small>
                      </button>
                    ))}
                  </div>
                )}

                {menuIsOpen && !message.is_deleted && (
                  <div className="desktop-message-menu" onClick={(event) => event.stopPropagation()}>
                    {quickReactionButtons}
                    {messageActionButtons}
                  </div>
                )}
              </div>

              {isSelected && !message.is_deleted && (
                <div className="mobile-message-actions" onClick={(event) => event.stopPropagation()}>
                  {quickReactionButtons}
                  {messageActionButtons}
                </div>
              )}
            </div>
          );
        })}
        {participant.can_send && presence.activity && (
          <div
            role="status"
            aria-live="polite"
            style={{
              alignSelf: 'flex-start',
              display: 'inline-flex',
              alignItems: 'center',
              gap: 8,
              maxWidth: 'min(92%, 420px)',
              margin: '2px 0 4px',
              padding: '9px 13px',
              borderRadius: 14,
              color: 'var(--text, #e2e8f0)',
              background: 'var(--surface-secondary, #1e293b)',
              border: '1px solid var(--border, #334155)',
              fontSize: 12,
            }}
          >
            {presence.activity === 'RECORDING'
              ? <Mic size={15} aria-hidden="true" />
              : presence.activity === 'ATTACHING'
                ? <Paperclip size={15} aria-hidden="true" />
                : <span aria-hidden="true" style={{ letterSpacing: 2, fontWeight: 800 }}>•••</span>}
            <span>
              {presence.activity === 'TYPING'
                ? `${participant.other_name} is typing…`
                : presence.activity === 'RECORDING'
                  ? `${participant.other_name} is recording a voice note…`
                  : `${participant.other_name} is attaching a file…`}
            </span>
            {presence.activity === 'ATTACHING' && presence.progress !== null && (
              <span style={{ opacity: .8 }}>{presence.progress}%</span>
            )}
          </div>
        )}
      </div>

      <form
        onSubmit={sendMessage}
        style={{
          display: 'flex',
          flexDirection: 'column',
          gap: 10,
          padding: 12,
          borderTop: '1px solid var(--border, #ddd)',
          flex: '0 0 auto',
          minWidth: 0,
        }}
      >
        {isRecording || requestingMicrophone ? (
          <section
            aria-label="Voice note recording controls"
            style={{
              width: '100%',
              boxSizing: 'border-box',
              display: 'flex',
              flexDirection: 'column',
              gap: 16,
              padding: '18px 14px',
              borderRadius: 16,
              border: '1px solid var(--border, #334155)',
              background: 'var(--surface-secondary, rgba(148,163,184,.08))',
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 9, minWidth: 0 }}>
                <span
                  aria-hidden="true"
                  style={{
                    width: 10,
                    minWidth: 10,
                    height: 10,
                    borderRadius: 999,
                    background: isRecordingPaused ? '#F59E0B' : '#EF4444',
                    boxShadow: isRecordingPaused ? 'none' : '0 0 0 5px rgba(239,68,68,.14)',
                  }}
                />
                <strong style={{ fontSize: 14, color: 'var(--text, #f1f5f9)' }}>
                  {requestingMicrophone ? 'Connecting to microphone…' : isRecordingPaused ? 'Recording paused' : 'Recording voice note'}
                </strong>
              </div>
              <span style={{ color: isRecordingPaused ? '#FBBF24' : '#FCA5A5', fontSize: 13, fontWeight: 700, whiteSpace: 'nowrap', fontVariantNumeric: 'tabular-nums' }}>
                {formatRecordingTime(recordingSeconds)} / 02:00
              </span>
            </div>

            <div
              role="progressbar"
              aria-label="Voice note recording duration"
              aria-valuemin={0}
              aria-valuemax={MAX_VOICE_NOTE_SECONDS}
              aria-valuenow={recordingSeconds}
              style={{ height: 7, width: '100%', overflow: 'hidden', borderRadius: 99, background: 'rgba(148,163,184,.22)' }}
            >
              <div
                style={{
                  height: '100%',
                  width: `${Math.min(100, (recordingSeconds / MAX_VOICE_NOTE_SECONDS) * 100)}%`,
                  borderRadius: 99,
                  background: isRecordingPaused ? '#F59E0B' : '#EF4444',
                  transition: 'width 250ms linear',
                }}
              />
            </div>

            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 5, height: 34 }} aria-hidden="true">
              {Array.from({ length: 27 }, (_, index) => (
                <span
                  key={index}
                  style={{
                    display: 'block',
                    width: 3,
                    height: `${8 + ((index * 13) % 22)}px`,
                    borderRadius: 99,
                    background: isRecordingPaused ? '#F59E0B' : '#EF4444',
                    opacity: isRecordingPaused ? 0.45 : 0.9,
                  }}
                />
              ))}
            </div>

            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, minmax(0, 1fr))', gap: 9 }}>
              <button
                type="button"
                onClick={isRecordingPaused ? resumeVoiceRecording : pauseVoiceRecording}
                disabled={!isRecording || requestingMicrophone}
                style={{
                  minWidth: 0,
                  minHeight: 44,
                  display: 'inline-flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  gap: 6,
                  padding: '0 8px',
                  borderRadius: 11,
                  background: 'var(--bg, #0a0f1c)',
                  color: 'var(--text, #f1f5f9)',
                  border: '1px solid var(--border, #334155)',
                  boxShadow: 'none',
                  fontSize: 12,
                  fontWeight: 650,
                  opacity: !isRecording || requestingMicrophone ? 0.55 : 1,
                }}
              >
                {isRecordingPaused ? <Play size={15} aria-hidden="true" /> : <Pause size={15} aria-hidden="true" />}
                {isRecordingPaused ? 'Resume' : 'Pause'}
              </button>
              <button
                type="button"
                onClick={stopVoiceRecording}
                disabled={!isRecording || requestingMicrophone}
                style={{
                  minWidth: 0,
                  minHeight: 44,
                  display: 'inline-flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  gap: 6,
                  padding: '0 8px',
                  borderRadius: 11,
                  background: '#FEE2E2',
                  color: '#991B1B',
                  border: '1px solid #FCA5A5',
                  boxShadow: 'none',
                  fontSize: 12,
                  fontWeight: 700,
                  opacity: !isRecording || requestingMicrophone ? 0.55 : 1,
                }}
              >
                <Square size={14} aria-hidden="true" />
                Stop
              </button>
              <button
                type="button"
                onClick={discardVoiceRecording}
                disabled={!isRecording || requestingMicrophone}
                style={{
                  minWidth: 0,
                  minHeight: 44,
                  display: 'inline-flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  gap: 6,
                  padding: '0 8px',
                  borderRadius: 11,
                  background: 'var(--bg, #0a0f1c)',
                  color: 'var(--text, #f1f5f9)',
                  border: '1px solid var(--border, #334155)',
                  boxShadow: 'none',
                  fontSize: 12,
                  fontWeight: 650,
                  opacity: !isRecording || requestingMicrophone ? 0.55 : 1,
                }}
              >
                <X size={15} aria-hidden="true" />
                Cancel
              </button>
            </div>
            <small style={{ color: 'var(--text-muted, #94a3b8)', textAlign: 'center', fontSize: 11 }}>
              {requestingMicrophone ? 'Allow microphone access to begin.' : 'Up to 2 minutes. Stop when you are ready to preview and send.'}
            </small>
          </section>
        ) : (
          <>
            {scheduleMessage && (
              <label style={{ display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: 8, fontSize: 12 }}>
                <CalendarClock size={16} aria-hidden="true" />
                Send at
                <input
                  type="datetime-local"
                  value={scheduledLocal}
                  min={new Date(Date.now() - new Date().getTimezoneOffset() * 60_000).toISOString().slice(0, 16)}
                  onChange={(event) => setScheduledLocal(event.target.value)}
                  aria-label="Scheduled message date and time"
                  required
                  disabled={sending}
                />
                <button
                  type="button"
                  onClick={() => { setScheduleMessage(false); setScheduledLocal(''); }}
                  disabled={sending}
                >
                  Cancel schedule
                </button>
              </label>
            )}
            {replyingTo && (
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10, padding: '9px 11px', borderRadius: 10, borderLeft: '3px solid #60A5FA', background: 'var(--surface-secondary, rgba(148,163,184,.1))' }}>
                <div style={{ minWidth: 0 }}>
                  <strong style={{ display: 'block', fontSize: 12 }}>Replying to {replyingTo.sender_name}</strong>
                  <small style={{ display: 'block', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', opacity: .78 }}>
                    {replyingTo.content?.trim() || (replyingTo.media?.some((media) => media.media_type === 'AUDIO') ? 'Voice note' : 'Attachment')}
                  </small>
                </div>
                <button type="button" onClick={() => setReplyingTo(null)} aria-label="Cancel reply" style={{ border: 0, background: 'transparent', color: 'inherit', padding: 6 }}><X size={17} /></button>
              </div>
            )}
            {pendingFiles.length > 0 && (
              <div
                aria-label="Attachments selected for this message"
                style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))', gap: 8 }}
              >
                {pendingFiles.map((item) => (
                  <div
                    key={item.id}
                    style={{
                      position: 'relative',
                      minWidth: 0,
                      padding: 8,
                      border: '1px solid var(--border, #334155)',
                      borderRadius: 10,
                      background: 'var(--surface-secondary, rgba(148,163,184,.08))',
                      color: 'var(--text, inherit)',
                    }}
                  >
                    <button
                      type="button"
                      onClick={() => removePendingFile(item.id)}
                      disabled={sending}
                      aria-label={`Remove ${item.file.name}`}
                      title="Remove attachment"
                      style={{
                        position: 'absolute',
                        top: 5,
                        right: 5,
                        width: 26,
                        height: 26,
                        minHeight: 26,
                        padding: 0,
                        display: 'grid',
                        placeItems: 'center',
                        borderRadius: 99,
                        background: 'rgba(15,23,42,.85)',
                        color: '#fff',
                        border: 0,
                        zIndex: 1,
                      }}
                    >
                      <X size={14} aria-hidden="true" />
                    </button>

                    {item.previewUrl && item.mimeType.startsWith('image/') ? (
                      <img
                        src={item.previewUrl}
                        alt=""
                        style={{ width: '100%', height: 76, objectFit: 'cover', borderRadius: 6 }}
                      />
                    ) : item.previewUrl && item.mimeType.startsWith('audio/') ? (
                      <audio
                        controls
                        preload="metadata"
                        src={item.previewUrl}
                        aria-label="Preview voice note"
                        style={{ display: 'block', width: '100%', marginTop: 16, marginBottom: 16 }}
                      />
                    ) : (
                      <div style={{ height: 76, display: 'grid', placeItems: 'center' }}>
                        {item.mimeType.startsWith('audio/')
                          ? <Mic size={28} aria-hidden="true" />
                          : item.mimeType.startsWith('video/')
                            ? <Video size={28} aria-hidden="true" />
                            : item.mimeType.startsWith('image/')
                              ? <ImageIcon size={28} aria-hidden="true" />
                              : <FileText size={28} aria-hidden="true" />}
                      </div>
                    )}

                    <span
                      title={item.file.name}
                      style={{ display: 'block', fontSize: 12, marginTop: 6, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}
                    >
                      {item.mimeType.startsWith('audio/') ? 'Voice note' : item.file.name}
                    </span>
                    <small style={{ display: 'block', opacity: 0.72, fontSize: 11 }}>
                      {formatFileSize(item.file.size)}
                      {item.status === 'uploaded' ? ' · Ready' : ''}
                      {item.status === 'error' ? ' · Failed' : ''}
                    </small>

                    {(item.status === 'uploading' || item.status === 'uploaded') && (
                      <div style={{ marginTop: 5 }}>
                        <progress
                          value={item.progress}
                          max={100}
                          aria-label={`Upload progress for ${item.file.name}`}
                          style={{ width: '100%', height: 6 }}
                        />
                        <small style={{ fontSize: 10, opacity: 0.72 }}>{item.progress}%</small>
                      </div>
                    )}
                    {item.error && (
                      <small role="alert" style={{ display: 'block', color: '#FCA5A5', marginTop: 4 }}>
                        {item.error}
                      </small>
                    )}
                  </div>
                ))}
              </div>
            )}

            <div style={{ display: 'flex', alignItems: 'flex-end', gap: 10 }}>
              <div style={{ position: 'relative', flex: 1, minWidth: 0 }}>
                <textarea
                  ref={messageInputRef}
                  value={content}
                  onChange={(event) => handleMessageInputChange(event.target.value)}
                  onBlur={stopTyping}
                  placeholder={participant.can_send ? 'Write a message…' : 'Messaging unavailable'}
                  aria-label="Message"
                  rows={3}
                  maxLength={10000}
                  disabled={!participant.can_send || sending || requestingMicrophone}
                  style={{
                    display: 'block',
                    width: '100%',
                    boxSizing: 'border-box',
                    resize: 'vertical',
                    minWidth: 0,
                    minHeight: 88,
                    maxHeight: 220,
                    padding: '12px 12px 12px 48px',
                    borderRadius: 12,
                    border: '1px solid var(--border, #334155)',
                    background: 'var(--bg, #0a0f1c)',
                    color: 'var(--text, #f1f5f9)',
                    font: 'inherit',
                  }}
                />
                <input
                  ref={fileInputRef}
                  type="file"
                  accept={FILE_ACCEPT}
                  multiple
                  disabled={!participant.can_send || sending || requestingMicrophone || pendingFiles.length >= MAX_MESSAGE_ATTACHMENTS}
                  onChange={handleFileSelection}
                  aria-label="Choose message attachments"
                  style={{ display: 'none' }}
                />
                <button
                  type="button"
                  onClick={() => {
                    setAttachmentMenuOpen((open) => !open);
                    setLiveLocationDurationMenuOpen(false);
                  }}
                  disabled={!participant.can_send || sending || requestingMicrophone}
                  aria-label="Attach files"
                  title={`Attach files (up to ${MAX_MESSAGE_ATTACHMENTS}, 15 MB each)`}
                  style={{
                    position: 'absolute',
                    left: 7,
                    bottom: 7,
                    zIndex: 1,
                    width: 36,
                    minWidth: 36,
                    height: 36,
                    minHeight: 36,
                    padding: 0,
                    display: 'grid',
                    placeItems: 'center',
                    borderRadius: 9,
                    background: 'var(--surface-secondary, #1e293b)',
                    color: 'var(--text, #f1f5f9)',
                    border: '1px solid var(--border, #334155)',
                    boxShadow: 'none',
                    opacity: !participant.can_send || sending || requestingMicrophone ? 0.55 : 1,
                    cursor: !participant.can_send || sending || requestingMicrophone ? 'not-allowed' : 'pointer',
                  }}
                >
                  <Paperclip aria-hidden="true" size={18} />
                </button>
                {attachmentMenuOpen && (
                  <div
                    role="menu"
                    aria-label="Message attachments"
                    style={{
                      position: 'absolute',
                      zIndex: 20,
                      left: 0,
                      bottom: 'calc(100% + 8px)',
                      width: 'min(270px, calc(100vw - 48px))',
                      padding: 8,
                      display: 'grid',
                      gap: 5,
                      borderRadius: 13,
                      border: '1px solid var(--border, #334155)',
                      background: 'var(--surface, #111827)',
                      boxShadow: '0 14px 35px rgba(0,0,0,.3)',
                    }}
                  >
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => { setAttachmentMenuOpen(false); fileInputRef.current?.click(); }}
                      disabled={pendingFiles.length >= MAX_MESSAGE_ATTACHMENTS}
                      style={{ display: 'flex', alignItems: 'center', gap: 10, minHeight: 42, padding: '0 10px', border: 0, borderRadius: 8, textAlign: 'left', background: 'transparent', color: 'var(--text, #f1f5f9)', opacity: pendingFiles.length >= MAX_MESSAGE_ATTACHMENTS ? .5 : 1 }}
                    >
                      <Paperclip size={17} /> Photos & files
                    </button>
                    <button
                      type="button"
                      role="menuitem"
                      disabled={locationBusy}
                      onClick={() => void createLocationMessage('CURRENT')}
                      style={{ display: 'flex', alignItems: 'center', gap: 10, minHeight: 42, padding: '0 10px', border: 0, borderRadius: 8, textAlign: 'left', background: 'transparent', color: 'var(--text, #f1f5f9)', opacity: locationBusy ? .6 : 1 }}
                    >
                      <MapPin size={17} /> {locationBusy ? 'Getting location…' : 'Share current location'}
                    </button>
                    <button
                      type="button"
                      role="menuitem"
                      disabled={locationBusy}
                      onClick={() => setLiveLocationDurationMenuOpen((open) => !open)}
                      style={{ display: 'flex', alignItems: 'center', gap: 10, minHeight: 42, padding: '0 10px', border: 0, borderRadius: 8, textAlign: 'left', background: 'transparent', color: 'var(--text, #f1f5f9)', opacity: locationBusy ? .6 : 1 }}
                    >
                      <Navigation size={17} /> Share live location
                    </button>
                    {liveLocationDurationMenuOpen && (
                      <div style={{ display: 'grid', gap: 4, padding: '5px 6px 4px 34px' }}>
                        <small style={{ color: 'var(--text-muted, #94a3b8)', padding: '0 4px 3px' }}>Choose duration</small>
                        <button type="button" onClick={() => void createLocationMessage('LIVE', 15)} disabled={locationBusy} style={{ minHeight: 34, border: 0, borderRadius: 7, textAlign: 'left', padding: '0 8px', background: 'var(--surface-secondary, #1e293b)', color: 'var(--text, #f1f5f9)' }}>15 minutes</button>
                        <button type="button" onClick={() => void createLocationMessage('LIVE', 60)} disabled={locationBusy} style={{ minHeight: 34, border: 0, borderRadius: 7, textAlign: 'left', padding: '0 8px', background: 'var(--surface-secondary, #1e293b)', color: 'var(--text, #f1f5f9)' }}>1 hour</button>
                        <button type="button" onClick={() => void createLocationMessage('LIVE', 480)} disabled={locationBusy} style={{ minHeight: 34, border: 0, borderRadius: 7, textAlign: 'left', padding: '0 8px', background: 'var(--surface-secondary, #1e293b)', color: 'var(--text, #f1f5f9)' }}>8 hours</button>
                      </div>
                    )}
                  </div>
                )}
              </div>

                <button
                  type="button"
                  onClick={() => void startVoiceRecording()}
                  disabled={!participant.can_send || sending || requestingMicrophone || pendingFiles.length >= MAX_MESSAGE_ATTACHMENTS}
                  aria-label="Record voice note"
                  title={requestingMicrophone ? 'Requesting microphone access…' : 'Record a voice note'}
                  style={{
                    width: 46,
                    minWidth: 46,
                    height: 46,
                    minHeight: 46,
                    padding: 0,
                    display: 'grid',
                    placeItems: 'center',
                    borderRadius: 12,
                    background: 'var(--surface-secondary, #1e293b)',
                    color: 'var(--text, #f1f5f9)',
                    border: '1px solid var(--border, #334155)',
                    boxShadow: 'none',
                    opacity: !participant.can_send || sending || requestingMicrophone || pendingFiles.length >= MAX_MESSAGE_ATTACHMENTS ? 0.55 : 1,
                  }}
                >
                  <Mic aria-hidden="true" size={19} />
                </button>

                {hasDraft && pendingFiles.length === 0 && !replyingTo && (
                  <button
                    type="button"
                    onClick={() => {
                      setScheduleMessage((current) => !current);
                      setScheduledLocal('');
                      setError('');
                      setSuccessNotice('');
                    }}
                    disabled={!participant.can_send || sending || isRecording || requestingMicrophone}
                    aria-label={scheduleMessage ? 'Send message immediately' : 'Schedule message'}
                    title={scheduleMessage ? 'Send immediately' : 'Schedule message'}
                    style={{
                      width: 42,
                      minWidth: 42,
                      height: 42,
                      minHeight: 42,
                      padding: 0,
                      display: 'grid',
                      placeItems: 'center',
                      borderRadius: 12,
                      background: scheduleMessage ? '#e0e7ff' : 'var(--surface-secondary, #1e293b)',
                      color: scheduleMessage ? '#1d4ed8' : 'var(--text, #f1f5f9)',
                      border: '1px solid var(--border, #334155)',
                      boxShadow: 'none',
                    }}
                  >
                    <CalendarClock aria-hidden="true" size={18} />
                  </button>
                )}

                {hasDraft && (
                <button
                  type="submit"
                  disabled={!canSubmit}
                  aria-label={sending ? (scheduleMessage ? 'Scheduling message' : 'Sending message') : (scheduleMessage ? 'Schedule message' : 'Send message')}
                  title={sending ? (scheduleMessage ? 'Scheduling message' : 'Sending message') : (scheduleMessage ? 'Schedule message' : 'Send message')}
                  style={{
                    minWidth: 42,
                    width: 42,
                    minHeight: 42,
                    height: 42,
                    padding: 0,
                    display: 'inline-flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    gap: 0,
                    borderRadius: 12,
                    background: '#2563EB',
                    color: '#FFFFFF',
                    border: '1px solid #1D4ED8',
                    boxShadow: 'none',
                    fontWeight: 700,
                    cursor: !canSubmit ? 'not-allowed' : 'pointer',
                    opacity: !canSubmit ? 0.65 : 1,
                  }}
                >
                  <Send aria-hidden="true" size={16} />
                  <span className="visually-hidden">{sending ? (scheduleMessage ? 'Scheduling message…' : 'Sending message…') : (scheduleMessage ? 'Schedule message' : 'Send message')}</span>
                </button>
                )}
            </div>

            <small style={{ color: 'var(--text-muted, #94a3b8)', fontSize: 11 }}>
              Up to {MAX_MESSAGE_ATTACHMENTS} attachments per message · 15 MB maximum each. Images, videos, GIFs, voice notes, PDF, text, Word, Excel and PowerPoint files are supported. Voice notes can be up to 2 minutes.
            </small>
          </>
        )}
      </form>

      {error && (
        <p role="alert" style={{ padding: '0 12px 12px', margin: 0 }}>
          {error}
        </p>
      )}
      {successNotice && (
        <p role="status" style={{ padding: '0 12px 10px', margin: 0, color: '#16a34a', fontSize: 13 }}>
          {successNotice}
        </p>
      )}
      {forwardNotice && (
        <p role="status" style={{ padding: '0 12px 10px', margin: 0, color: '#22c55e', fontSize: 13 }}>
          {forwardNotice}
        </p>
      )}

      {forwardingMessage && (
        <div
          className="forward-overlay"
          role="presentation"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget && !forwardSending) {
              setForwardingMessage(null);
              setForwardError('');
            }
          }}
        >
          <section
            className="forward-dialog"
            role="dialog"
            aria-modal="true"
            aria-labelledby="forward-message-title"
          >
            <div className="forward-dialog-header">
              <div>
                <h2 id="forward-message-title">Forward message</h2>
                <p>
                  {forwardingMessage.content?.trim()
                    || (forwardingMessage.media?.some((item) => item.media_type === 'AUDIO')
                      ? 'Voice note'
                      : 'Attachment')}
                </p>
              </div>
              <button
                type="button"
                onClick={() => { setForwardingMessage(null); setForwardError(''); }}
                disabled={forwardSending}
                aria-label="Close forwarding dialog"
                className="forward-close"
              >
                <X size={18} aria-hidden="true" />
              </button>
            </div>
            <input
              type="search"
              value={forwardRecipientQuery}
              onChange={(event) => setForwardRecipientQuery(event.target.value)}
              placeholder="Search people by name or username…"
              aria-label="Search recipients"
              autoFocus
            />
            {forwardError && <p role="alert" className="forward-error">{forwardError}</p>}
            <div className="forward-recipient-list" aria-live="polite">
              {forwardSearchLoading ? (
                <p className="forward-empty">Searching…</p>
              ) : forwardRecipientQuery.trim().length < 2 ? (
                <p className="forward-empty">Enter at least 2 characters to search.</p>
              ) : forwardRecipients.length === 0 ? (
                <p className="forward-empty">No available recipients found.</p>
              ) : (
                forwardRecipients.map((recipient) => (
                  <button
                    key={recipient.bhid_sub}
                    type="button"
                    className="forward-recipient"
                    onClick={() => void forwardMessageTo(recipient)}
                    disabled={forwardSending}
                  >
                    <IdentityAvatar src={recipient.picture ?? undefined} className="profile-avatar-small" />
                    <span>
                      <strong>{recipient.name}</strong>
                      {recipient.preferred_username && <small>@{recipient.preferred_username}</small>}
                    </span>
                    <ForwardIcon size={17} aria-hidden="true" />
                  </button>
                ))
              )}
            </div>
            {forwardSending && <p className="forward-empty">Forwarding message and copying private attachments…</p>}
          </section>
        </div>
      )}
      <style jsx>{`
        .conversation-search { flex: 0 0 auto; display: grid; gap: 8px; padding: 10px 14px; border-bottom: 1px solid var(--border, #ddd); background: var(--surface, transparent); }
        .conversation-search-form { display: flex; gap: 8px; }
        .conversation-search-form input { flex: 1; min-width: 0; min-height: 40px; box-sizing: border-box; padding: 8px 11px; border: 1px solid var(--border, #cbd5e1); border-radius: 9px; background: var(--bg, #fff); color: var(--text, inherit); font: inherit; }
        .conversation-search-form button { min-height: 40px; padding: 0 13px; border-radius: 9px; }
        .conversation-search-results { display: grid; gap: 5px; max-height: 220px; overflow-y: auto; }
        .conversation-search-result { display: grid; gap: 4px; width: 100%; padding: 9px 10px; text-align: left; border: 1px solid var(--border, #ddd); border-radius: 9px; background: var(--surface-secondary, rgba(148,163,184,.08)); color: inherit; box-shadow: none; }
        .conversation-search-result-meta { display: flex; justify-content: space-between; gap: 10px; }
        .conversation-search-result-meta strong { font-size: 12px; }
        .conversation-search-result-meta small, .conversation-search-empty, .conversation-search-error { color: var(--text-muted, #94a3b8); font-size: 11px; }
        .conversation-search-result-content { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: 13px; }
        .conversation-search-empty, .conversation-search-error { margin: 0; padding: 4px 2px; }
        .conversation-search-error { color: #dc2626; }
        .message-row { position: relative; display: flex; flex-direction: column; gap: 6px; width: 100%; }
        .message-row-own { align-items: flex-end; }
        .message-row-other { align-items: flex-start; }
        .message-bubble { position: relative; max-width: 100%; }
        .desktop-actions-trigger { display: none; position: absolute; top: 5px; right: 5px; width: 27px; height: 27px; min-height: 27px; padding: 0; place-items: center; border: 0; border-radius: 50%; background: rgba(15,23,42,.2); color: #fff; box-shadow: none; cursor: pointer; }
        .quick-reactions { display: flex; align-items: center; justify-content: space-between; gap: 3px; padding: 5px 7px; border-radius: 999px; background: var(--surface-secondary, #1e293b); }
        .quick-reactions button { min-width: 31px; width: 31px; height: 31px; min-height: 31px; padding: 0; display: grid; place-items: center; border: 0; border-radius: 50%; background: transparent; font-size: 18px; box-shadow: none; }
        .message-action-buttons { display: flex; align-items: center; gap: 7px; }
        .message-action-buttons button { display: inline-flex; align-items: center; justify-content: center; gap: 5px; min-height: 34px; padding: 0 10px; border: 1px solid var(--border, #475569); border-radius: 9px; background: var(--bg, #0a0f1c); color: var(--text, #f1f5f9); font-size: 12px; box-shadow: none; }
        .message-action-buttons .delete-action { color: #ef4444; }
        .mobile-message-actions { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; max-width: min(94vw, 420px); padding: 6px; border: 1px solid var(--border, #334155); border-radius: 14px; background: var(--surface-secondary, #1e293b); box-shadow: 0 8px 20px rgba(0,0,0,.15); }
        .mobile-message-actions .quick-reactions { flex: 1 1 100%; }
        .desktop-message-menu { position: absolute; z-index: 20; top: 34px; right: 5px; width: min(260px, 82vw); padding: 8px; display: grid; gap: 8px; border: 1px solid var(--border, #475569); border-radius: 13px; background: var(--surface, #111827); color: var(--text, #f1f5f9); box-shadow: 0 12px 32px rgba(0,0,0,.28); }
        .reaction-summary { display: flex; flex-wrap: wrap; gap: 5px; margin-top: 7px; }
        .reaction-chip { display: inline-flex; align-items: center; gap: 4px; min-height: 25px; padding: 1px 7px; border: 1px solid rgba(255,255,255,.3); border-radius: 999px; background: rgba(15,23,42,.22); color: #fff; font-size: 13px; box-shadow: none; }
        .reaction-chip-active { border-color: #93c5fd; background: rgba(147,197,253,.25); }
        .reaction-chip small { font-size: 11px; }
        .forward-overlay { position: fixed; inset: 0; z-index: 1200; display: grid; place-items: center; padding: 18px; background: rgba(2,6,23,.68); }
        .forward-dialog { width: min(100%, 440px); max-height: min(78dvh, 620px); display: flex; flex-direction: column; gap: 13px; padding: 16px; overflow: hidden; border: 1px solid var(--border, #475569); border-radius: 16px; background: var(--surface, #111827); color: var(--text, #f1f5f9); box-shadow: 0 20px 60px rgba(0,0,0,.38); }
        .forward-dialog-header { display: flex; align-items: flex-start; justify-content: space-between; gap: 12px; }
        .forward-dialog-header h2 { margin: 0; font-size: 17px; }
        .forward-dialog-header p { margin: 5px 0 0; max-width: 330px; overflow: hidden; color: var(--text-muted, #94a3b8); font-size: 12px; text-overflow: ellipsis; white-space: nowrap; }
        .forward-dialog input { width: 100%; min-height: 44px; box-sizing: border-box; padding: 10px 12px; border: 1px solid var(--border, #475569); border-radius: 10px; background: var(--bg, #0a0f1c); color: var(--text, #f1f5f9); font: inherit; }
        .forward-close { display: grid; place-items: center; width: 34px; min-width: 34px; height: 34px; min-height: 34px; padding: 0; border: 1px solid var(--border, #475569); border-radius: 50%; background: transparent; color: inherit; box-shadow: none; }
        .forward-recipient-list { min-height: 70px; overflow-y: auto; display: grid; gap: 5px; }
        .forward-recipient { display: flex; align-items: center; gap: 10px; width: 100%; min-height: 54px; padding: 7px 9px; text-align: left; border: 0; border-radius: 10px; background: transparent; color: inherit; box-shadow: none; }
        .forward-recipient:hover { background: var(--surface-secondary, rgba(148,163,184,.12)); }
        .forward-recipient span { flex: 1; min-width: 0; display: grid; gap: 2px; }
        .forward-recipient strong { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
        .forward-recipient small, .forward-empty { color: var(--text-muted, #94a3b8); font-size: 12px; }
        .forward-empty { padding: 8px 4px; text-align: center; }
        .forward-error { margin: 0; color: #f87171; font-size: 12px; }
        .reply-quote { width: 100%; margin: 0 0 8px; padding: 7px 9px; display: grid; gap: 2px; text-align: left; border: 0; border-left: 3px solid #93c5fd; border-radius: 7px; background: rgba(15,23,42,.2); color: #fff; box-shadow: none; }
        .reply-quote strong { font-size: 11px; }
        .reply-quote span { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: 12px; opacity: .85; }
        @media (hover: hover) and (pointer: fine) {
          .desktop-actions-trigger { display: grid; opacity: .45; }
          .message-bubble:hover .desktop-actions-trigger, .desktop-actions-trigger:focus-visible { opacity: 1; }
          .mobile-message-actions { display: none; }
        }
        @media (max-width: 699px) {
          .conversation-shell { height: calc(100dvh - 150px) !important; min-height: min(420px, calc(100dvh - 150px)); max-height: none; }
          .search-button-label { display: none; }
          .desktop-actions-trigger, .desktop-message-menu { display: none !important; }
          .message-bubble { max-width: min(94%, 560px) !important; }
          .forward-overlay { padding: 10px; align-items: end; }
          .forward-dialog { max-height: 82dvh; border-radius: 16px 16px 12px 12px; }
        }
      `}</style>
    </section>
    </>
  );
}
