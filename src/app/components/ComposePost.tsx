'use client';

import { useRouter } from 'next/navigation';

import { ArrowLeft, ArrowRight, CalendarClock, ImagePlus, Send } from 'lucide-react';

import { useEffect, useRef, useState, type ChangeEvent, type FormEvent } from 'react';

import IdentityAvatar from './IdentityAvatar';

import MentionTextarea from './MentionTextarea';

const MAX_CONTENT_LENGTH = 25000;

const MAX_MEDIA_PER_POST = 4;

const CHARACTER_COUNT_THRESHOLD = 500;

const MAX_MEDIA_SIZE = 15 * 1024 * 1024;

const S3_UPLOAD_TIMEOUT = 10 * 60 * 1000;

const SINGLE_UPLOAD_MAX_ATTEMPTS = 2;

const VIDEO_PART_MAX_ATTEMPTS = 3;

const ACCEPTED_MEDIA_TYPES = [

  'image/jpeg', 'image/png', 'image/gif', 'image/webp',

  'image/heic', 'image/heif', 'image/heic-sequence', 'image/heif-sequence',

  'video/mp4', 'video/webm', 'video/quicktime',

];

const ACCEPTED_MEDIA_EXTENSIONS = [

  '.jpg', '.jpeg', '.png', '.gif', '.webp', '.heic', '.heif',

  '.mp4', '.webm', '.mov',

];

type UploadedMedia = { key: string; thumbnailKey?: string };

type UploadUrlResult = { uploadUrl?: string; key?: string; message?: string };

type PreparedMedia = { file: File; contentType: string };

type LocalMediaPreview = { file: File; url: string; isVideo: boolean };

type MultipartStartResult = {

  mode: 'multipart';

  key: string;

  uploadId: string;

  partSize: number;

} | {

  mode: 'single';

  uploadUrl: string;

  key: string;

  message?: string;

};

type PartUrlResult = { uploadUrl?: string; message?: string };

class MediaUploadError extends Error {

  constructor(message: string) {

    super(message);

    this.name = 'MediaUploadError';

  }

}

class S3UploadError extends Error {

  constructor(

    message: string,

    readonly status: number,

    readonly retryable: boolean,

    readonly timedOut = false,

  ) {

    super(message);

    this.name = 'S3UploadError';

  }

}

const MIME_BY_EXTENSION: Record<string, string> = {

  jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png',

  gif: 'image/gif', webp: 'image/webp', mp4: 'video/mp4',

  webm: 'video/webm', mov: 'video/quicktime',

};

function getFileExtension(file: File) {

  return file.name.split('.').pop()?.toLowerCase() || '';

}

function isHeicFile(file: File) {

  const extension = getFileExtension(file);

  const mime = file.type.toLowerCase().split(';')[0].trim();

  return ['heic', 'heif'].includes(extension) ||
    /^image\/(?:heic|heif)(?:-sequence)?$/.test(mime);

}

function getSupportedContentType(file: File): string | null {

  const extension = getFileExtension(file);

  const mime = file.type.toLowerCase().split(';')[0].trim();

  if (isHeicFile(file)) return 'image/heic';

  if (extension === 'mov' || mime === 'video/quicktime') return 'video/quicktime';

  if (ACCEPTED_MEDIA_TYPES.includes(mime)) return mime;

  if (!mime || mime === 'application/octet-stream') return MIME_BY_EXTENSION[extension] || null;

  return null;

}

async function prepareMediaForUpload(originalFile: File): Promise<PreparedMedia> {

  const originalType = getSupportedContentType(originalFile);

  if (!originalType) throw new MediaUploadError(`${originalFile.name}: unsupported media format.`);

  if (originalFile.size < 1 || originalFile.size > MAX_MEDIA_SIZE) {

    throw new MediaUploadError(`${originalFile.name}: each file must be 15 MB or smaller.`);

  }

  if (isHeicFile(originalFile)) {

    try {

      const heicModule = await import('heic2any');

      const converted = await heicModule.default({ blob: originalFile, toType: 'image/jpeg', quality: 0.88 });

      const jpegBlob = Array.isArray(converted) ? converted[0] : converted;

      if (!jpegBlob || jpegBlob.size === 0) throw new Error('Converted image is empty.');

      if (jpegBlob.size > MAX_MEDIA_SIZE) throw new Error('Converted image exceeds 15 MB.');

      const newFilename = originalFile.name.replace(/\.(heic|heif)$/i, '') + '.jpg';

      return {

        file: new File([jpegBlob], newFilename, { type: 'image/jpeg', lastModified: originalFile.lastModified }),

        contentType: 'image/jpeg',

      };

    } catch (error) {

      console.error('HEIC/HEIF conversion failed:', {

        fileName: originalFile.name,

        errorName: error instanceof Error ? error.name : 'NonError',

      });

      throw new MediaUploadError(`We couldn't prepare ${originalFile.name}. Please try another photograph.`);

    }

  }

  return { file: originalFile, contentType: originalType };

}

async function readResponse<T>(response: Response): Promise<T | null> {

  try {

    return await response.json() as T;

  } catch {

    return null;

  }

}

function wait(milliseconds: number) {

  return new Promise<void>((resolve) => setTimeout(resolve, milliseconds));

}

function getUploadUrlErrorMessage(status: number) {

  if (status === 401) return 'Your session has expired. Please sign in again.';

  if (status === 413) return 'This file is too large. Please choose a file of 15 MB or less.';

  if (status === 503 || status >= 500) return 'Media uploads are temporarily unavailable. Please try again shortly.';

  return "We couldn't prepare this file for upload. Please try another file.";

}

function getS3UserMessage(error: S3UploadError) {

  if (error.timedOut) return 'The upload is taking too long. Check your connection or try a smaller file.';

  if (error.status === 0) return "We couldn't connect to the media storage. Check your connection and try again.";

  if (error.status === 403 || error.status === 401) return 'The media upload was not authorized. Please try again. If it keeps happening, contact support.';

  if (error.status === 408 || error.status === 429 || error.status >= 500) return 'The media service is temporarily unavailable. Please try again.';

  return "We couldn't upload this file. Please try again or choose another file.";

}

function uploadToS3(

  uploadUrl: string,

  file: File,

  contentType: string,

  onProgress?: (percentage: number) => void,

): Promise<void> {

  return new Promise((resolve, reject) => {

    const xhr = new XMLHttpRequest();

    let settled = false;

    const fail = (error: Error) => {

      if (settled) return;

      settled = true;

      reject(error);

    };

    xhr.open('PUT', uploadUrl, true);

    xhr.withCredentials = false;

    xhr.timeout = S3_UPLOAD_TIMEOUT;

    xhr.setRequestHeader('Content-Type', contentType);

    xhr.upload.onprogress = (event) => {

      if (event.lengthComputable && onProgress) onProgress(Math.round((event.loaded / event.total) * 100));

    };

    xhr.onload = () => {

      if (xhr.status >= 200 && xhr.status < 300) {

        onProgress?.(100);

        if (!settled) {

          settled = true;

          resolve();

        }

        return;

      }

      const retryable = xhr.status === 0 || xhr.status === 408 || xhr.status === 429 || xhr.status >= 500;

      fail(new S3UploadError(`S3 returned HTTP ${xhr.status}.`, xhr.status, retryable));

    };

    xhr.onerror = () => fail(new S3UploadError('Browser upload request failed.', xhr.status, true));

    xhr.ontimeout = () => fail(new S3UploadError('Upload request timed out.', xhr.status, true, true));

    xhr.onabort = () => fail(new S3UploadError('Upload was cancelled.', xhr.status, false));

    try {

      xhr.send(file);

    } catch {

      fail(new S3UploadError('Browser could not start the upload.', xhr.status, true));

    }

  });

}

/** Uploads one video part and returns the S3 ETag needed for multipart completion. */

function uploadVideoPart(

  uploadUrl: string,

  part: Blob,

  onProgress?: (loaded: number) => void,

): Promise<string> {

  return new Promise((resolve, reject) => {

    const xhr = new XMLHttpRequest();

    let settled = false;

    const fail = (error: Error) => {

      if (settled) return;

      settled = true;

      reject(error);

    };

    xhr.open('PUT', uploadUrl, true);

    xhr.withCredentials = false;

    xhr.timeout = S3_UPLOAD_TIMEOUT;

    xhr.upload.onprogress = (event) => {

      if (event.lengthComputable) onProgress?.(event.loaded);

    };

    xhr.onload = () => {

      if (xhr.status >= 200 && xhr.status < 300) {

        const etag = xhr.getResponseHeader('ETag');

        if (!etag) {

          fail(new S3UploadError('S3 did not expose the ETag response header. Check the bucket CORS configuration.', xhr.status, false));

          return;

        }

        if (!settled) {

          settled = true;

          resolve(etag);

        }

        return;

      }

      const retryable = xhr.status === 0 || xhr.status === 408 || xhr.status === 429 || xhr.status >= 500;

      fail(new S3UploadError(`S3 returned HTTP ${xhr.status} for a video part.`, xhr.status, retryable));

    };

    xhr.onerror = () => fail(new S3UploadError('Video part upload was interrupted.', xhr.status, true));

    xhr.ontimeout = () => fail(new S3UploadError('Video part upload timed out.', xhr.status, true, true));

    xhr.onabort = () => fail(new S3UploadError('Video part upload was cancelled.', xhr.status, false));

    try {

      xhr.send(part);

    } catch {

      fail(new S3UploadError('Browser could not start the video part upload.', xhr.status, true));

    }

  });

}

async function uploadVideoMultipart(

  file: File,

  contentType: string,

  onProgress?: (percentage: number) => void,

): Promise<UploadedMedia> {

  let key: string | undefined;

  let uploadId: string | undefined;

  let completed = false;

  try {

    const startResponse = await fetch('/media/multipart/start', {

      method: 'POST',

      credentials: 'same-origin',

      cache: 'no-store',

      headers: { 'Content-Type': 'application/json' },

      body: JSON.stringify({ contentType, size: file.size }),

    });

    const start = await readResponse<MultipartStartResult & { message?: string }>(startResponse);

    if (!startResponse.ok || !start) {

      throw new MediaUploadError(start?.message || getUploadUrlErrorMessage(startResponse.status));

    }

    key = start.key;

    if (start.mode === 'single') {

      if (!start.uploadUrl || !start.key) throw new MediaUploadError("HavenSocial couldn't prepare this video.");

      for (let attempt = 1; attempt <= SINGLE_UPLOAD_MAX_ATTEMPTS; attempt += 1) {

        try {

          await uploadToS3(start.uploadUrl, file, contentType, onProgress);

          return { key: start.key };

        } catch (error) {

          const uploadError = error instanceof S3UploadError

            ? error

            : new S3UploadError('Unexpected upload failure.', 0, false);

          if (!uploadError.retryable || attempt === SINGLE_UPLOAD_MAX_ATTEMPTS) throw new MediaUploadError(getS3UserMessage(uploadError));

          await wait(1200 * attempt);

        }

      }

      throw new MediaUploadError("We couldn't upload this video. Please try again.");

    }

    if (start.mode !== 'multipart' || !start.key || !start.uploadId ||

      !Number.isSafeInteger(start.partSize) || start.partSize < 5 * 1024 * 1024) {

      throw new MediaUploadError("HavenSocial returned an invalid video upload configuration.");

    }

    uploadId = start.uploadId;

    const partCount = Math.ceil(file.size / start.partSize);

    if (partCount < 1 || partCount > 3) throw new MediaUploadError('This video cannot be split into supported upload parts.');

    const completedParts: Array<{ PartNumber: number; ETag: string }> = [];

    let completedBytes = 0;

    // Upload sequentially to avoid saturating slow mobile connections.

    for (let partNumber = 1; partNumber <= partCount; partNumber += 1) {

      const startOffset = (partNumber - 1) * start.partSize;

      const endOffset = Math.min(startOffset + start.partSize, file.size);

      const blob = file.slice(startOffset, endOffset);

      let partEtag: string | null = null;

      for (let attempt = 1; attempt <= VIDEO_PART_MAX_ATTEMPTS; attempt += 1) {

        try {

          setUploadProgressSafe(onProgress, Math.round((completedBytes / file.size) * 100));

          const urlResponse = await fetch('/media/multipart/part-url', {

            method: 'POST',

            credentials: 'same-origin',

            cache: 'no-store',

            headers: { 'Content-Type': 'application/json' },

            body: JSON.stringify({ key: start.key, uploadId, partNumber }),

          });

          const urlResult = await readResponse<PartUrlResult>(urlResponse);

          if (!urlResponse.ok || !urlResult?.uploadUrl) {

            const retryable = urlResponse.status === 0 || urlResponse.status === 408 || urlResponse.status === 429 || urlResponse.status >= 500;

            if (retryable && attempt < VIDEO_PART_MAX_ATTEMPTS) {

              await wait(1000 * attempt);

              continue;

            }

            throw new MediaUploadError(urlResult?.message || getUploadUrlErrorMessage(urlResponse.status));

          }

          partEtag = await uploadVideoPart(urlResult.uploadUrl, blob, (loaded) => {

            const percentage = Math.round(((completedBytes + Math.min(loaded, blob.size)) / file.size) * 100);

            onProgress?.(percentage);

          });

          break;

        } catch (error) {

          if (error instanceof MediaUploadError) throw error;

          const uploadError = error instanceof S3UploadError

            ? error

            : new S3UploadError('Unexpected video part upload failure.', 0, error instanceof TypeError);

          console.warn('HavenSocial video part upload attempt failed:', {

            fileName: file.name,

            partNumber,

            attempt,

            status: uploadError.status,

            retryable: uploadError.retryable,

            timedOut: uploadError.timedOut,

          });

          if (!uploadError.retryable || attempt === VIDEO_PART_MAX_ATTEMPTS) {

            throw new MediaUploadError(getS3UserMessage(uploadError));

          }

          await wait(1200 * attempt);

        }

      }

      if (!partEtag) throw new MediaUploadError(`Video part ${partNumber} could not be uploaded.`);

      completedParts.push({ PartNumber: partNumber, ETag: partEtag });

      completedBytes += blob.size;

      onProgress?.(Math.round((completedBytes / file.size) * 100));

    }

    const completeResponse = await fetch('/media/multipart/complete', {

      method: 'POST',

      credentials: 'same-origin',

      cache: 'no-store',

      headers: { 'Content-Type': 'application/json' },

      body: JSON.stringify({ key: start.key, uploadId, parts: completedParts }),

    });

    const completeResult = await readResponse<{ ok?: boolean; key?: string; message?: string }>(completeResponse);

    if (!completeResponse.ok || !completeResult?.ok || completeResult.key !== start.key) {

      throw new MediaUploadError(completeResult?.message || "HavenSocial couldn't finish assembling your video. Please try again.");

    }

    completed = true;

    onProgress?.(100);

    return { key: start.key };

  } catch (error) {

    if (key && uploadId && !completed) {

      try {

        await fetch('/media/multipart/abort', {

          method: 'POST',

          credentials: 'same-origin',

          cache: 'no-store',

          headers: { 'Content-Type': 'application/json' },

          body: JSON.stringify({ key, uploadId }),

        });

      } catch {

        // S3 lifecycle cleanup will remove any incomplete multipart upload later.

      }

    }

    throw error;

  }

}

function setUploadProgressSafe(onProgress: ((percentage: number) => void) | undefined, percentage: number) {

  onProgress?.(percentage);

}

async function uploadImageOrGif(file: File, contentType: string, onProgress?: (percentage: number) => void): Promise<UploadedMedia> {

  let response: Response;

  try {

    response = await fetch('/media/upload-url', {

      method: 'POST',

      credentials: 'same-origin',

      cache: 'no-store',

      headers: { 'Content-Type': 'application/json' },

      body: JSON.stringify({ kind: 'posts', contentType, size: file.size }),

    });

  } catch {

    throw new MediaUploadError("We couldn't connect to HavenSocial to prepare your upload.");

  }

  const result = await readResponse<UploadUrlResult>(response);

  if (!response.ok) {

  throw new MediaUploadError(

    result?.message || getUploadUrlErrorMessage(response.status)

  );

}

  if (!result?.uploadUrl || !result.key) throw new MediaUploadError("HavenSocial couldn't prepare this file. Please try again.");

  for (let attempt = 1; attempt <= SINGLE_UPLOAD_MAX_ATTEMPTS; attempt += 1) {

    try {

      onProgress?.(0);

      await uploadToS3(result.uploadUrl, file, contentType, onProgress);

      return { key: result.key };

    } catch (error) {

      const uploadError = error instanceof S3UploadError

        ? error

        : new S3UploadError('Unexpected S3 upload failure.', 0, false);

      console.warn('HavenSocial S3 image upload attempt failed:', {

        attempt,

        fileName: file.name,

        contentType,

        fileSize: file.size,

        status: uploadError.status,

        timedOut: uploadError.timedOut,

        retryable: uploadError.retryable,

      });

      if (uploadError.retryable && attempt < SINGLE_UPLOAD_MAX_ATTEMPTS) {

        await wait(1200 * attempt);

        continue;

      }

      throw new MediaUploadError(getS3UserMessage(uploadError));

    }

  }

  throw new MediaUploadError("We couldn't upload this file. Please try again.");

}


/**
 * Extracts a JPEG preview frame from a local video file.
 * If the browser cannot decode the source format, the caller can still upload
 * and publish the original video without a thumbnail.
 */
function waitForVideoEvent(
  video: HTMLVideoElement,
  eventName: 'loadedmetadata' | 'loadeddata' | 'seeked',
  timeoutMs = 6000,
): Promise<void> {
  return new Promise((resolve, reject) => {
    const cleanup = () => {
      window.clearTimeout(timeoutId);
      video.removeEventListener(eventName, onReady);
      video.removeEventListener('error', onError);
    };

    const onReady = () => {
      cleanup();
      resolve();
    };

    const onError = () => {
      cleanup();
      reject(new Error('The browser could not decode this video.'));
    };

    const timeoutId = window.setTimeout(() => {
      cleanup();
      reject(new Error(`Timed out waiting for video ${eventName}.`));
    }, timeoutMs);

    video.addEventListener(eventName, onReady, { once: true });
    video.addEventListener('error', onError, { once: true });
  });
}

/**
 * Waits until the selected frame has actually been submitted for display.
 * requestVideoFrameCallback is more reliable than treating `seeked` alone as
 * proof that the decoded frame is ready. Two animation frames are the fallback.
 */
function waitForDecodedVideoFrame(video: HTMLVideoElement): Promise<void> {
  return new Promise((resolve) => {
    let settled = false;
    let fallbackTimer: number | undefined;

    const finish = () => {
      if (settled) return;
      settled = true;
      if (fallbackTimer !== undefined) {
        window.clearTimeout(fallbackTimer);
      }
      resolve();
    };

    const afterPaint = () => {
      window.requestAnimationFrame(() => {
        window.requestAnimationFrame(finish);
      });
    };

    const frameVideo = video as HTMLVideoElement & {
      requestVideoFrameCallback?: (
        callback: (now: number, metadata: unknown) => void,
      ) => number;
    };

    if (typeof frameVideo.requestVideoFrameCallback === 'function') {
      frameVideo.requestVideoFrameCallback(() => finish());
      // Some browsers expose the API but do not issue a callback for a paused
      // seek. Fall back to paint frames rather than failing the post.
      fallbackTimer = window.setTimeout(afterPaint, 1200);
    } else {
      afterPaint();
    }
  });
}

function measureCanvasBrightness(
  context: CanvasRenderingContext2D,
  width: number,
  height: number,
): number {
  const pixels = context.getImageData(0, 0, width, height).data;
  const stride = Math.max(4, Math.floor(pixels.length / 400 / 4) * 4);
  let total = 0;
  let samples = 0;

  for (let index = 0; index < pixels.length; index += stride) {
    const luminance =
      0.2126 * pixels[index] +
      0.7152 * pixels[index + 1] +
      0.0722 * pixels[index + 2];
    total += luminance;
    samples += 1;
  }

  return samples ? total / samples : 0;
}

/**
 * Extracts a JPEG preview from several points in the local video. It waits for
 * an actually decoded frame and prefers a visible frame over a blank opening
 * frame. If decoding is unsupported, the original video can still be posted.
 */
async function createVideoThumbnailFile(file: File): Promise<File | null> {
  const objectUrl = URL.createObjectURL(file);
  const video = document.createElement('video');
  video.preload = 'auto';
  video.muted = true;
  video.playsInline = true;

  try {
    const metadataPromise = waitForVideoEvent(video, 'loadedmetadata');
    video.src = objectUrl;
    video.load();
    await metadataPromise;

    if (!video.videoWidth || !video.videoHeight) {
      throw new Error('The video has no usable frame dimensions.');
    }

    const duration = Number.isFinite(video.duration) && video.duration > 0
      ? video.duration
      : 0;

    // A few candidate timestamps avoid capturing an initially black frame.
    const candidateTimes = duration > 0.15
      ? [0.20, 0.45, 0.70].map((fraction) =>
          Math.min(duration - 0.05, Math.max(0, duration * fraction)),
        )
      : [0];

    const maxDimension = 1280;
    const scale = Math.min(
      1,
      maxDimension / Math.max(video.videoWidth, video.videoHeight),
    );
    const width = Math.max(1, Math.round(video.videoWidth * scale));
    const height = Math.max(1, Math.round(video.videoHeight * scale));

    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;

    const context = canvas.getContext('2d');
    if (!context) return null;

    let bestBrightness = -1;
    let bestFrame: ImageData | null = null;

    for (const time of [...new Set(candidateTimes)]) {
      if (time > 0.02 && Math.abs(video.currentTime - time) > 0.02) {
        const seekPromise = waitForVideoEvent(video, 'seeked');
        video.currentTime = time;
        await seekPromise;
      } else if (video.readyState < HTMLMediaElement.HAVE_CURRENT_DATA) {
        await waitForVideoEvent(video, 'loadeddata');
      }

      await waitForDecodedVideoFrame(video);

      context.drawImage(video, 0, 0, width, height);

      const brightness = measureCanvasBrightness(context, width, height);
      if (brightness > bestBrightness) {
        bestFrame = context.getImageData(0, 0, width, height);
        bestBrightness = brightness;
      }

      // A frame with useful visible detail is good enough; otherwise inspect
      // later points in the clip in case the opening frames are blank.
      if (brightness >= 12) break;
    }

    if (!bestFrame) return null;

    context.putImageData(bestFrame, 0, 0);

    const blob = await new Promise<Blob | null>((resolve) => {
      canvas.toBlob(resolve, 'image/jpeg', 0.84);
    });

    if (!blob || blob.size < 1 || blob.size > MAX_MEDIA_SIZE) return null;

    const baseName = file.name.replace(/\.[^.]+$/, '') || 'video';
    return new File([blob], `${baseName}-thumbnail.jpg`, {
      type: 'image/jpeg',
      lastModified: Date.now(),
    });
  } catch (error) {
    console.warn('HavenSocial could not extract a video thumbnail:', {
      fileName: file.name,
      errorName: error instanceof Error ? error.name : 'NonError',
    });
    return null;
  } finally {
    video.pause();
    video.removeAttribute('src');
    video.load();
    URL.revokeObjectURL(objectUrl);
  }
}

/**
 * Uploads a derived preview separately from the video itself. A preview failure
 * is non-fatal: the post keeps its video attachment and is saved normally.
 */
async function uploadVideoThumbnail(file: File): Promise<string | undefined> {
  const thumbnailFile = await createVideoThumbnailFile(file);
  if (!thumbnailFile) return undefined;

  try {
    const uploaded = await uploadImageOrGif(thumbnailFile, 'image/jpeg');
    return uploaded.key;
  } catch (error) {
    console.warn('HavenSocial video thumbnail upload failed; publishing the video without a thumbnail:', {
      fileName: file.name,
      errorName: error instanceof Error ? error.name : 'NonError',
    });
    return undefined;
  }
}

async function uploadFile(originalFile: File, onProgress?: (percentage: number) => void): Promise<UploadedMedia> {

  const { file, contentType } = await prepareMediaForUpload(originalFile);

  if (contentType.startsWith('video/')) {

    return uploadVideoMultipart(file, contentType, onProgress);

  }

  return uploadImageOrGif(file, contentType, onProgress);

}

export default function ComposePost({

  replyTo,

  avatarUrl,

  displayName,

}: {

  replyTo?: string;

  avatarUrl?: string;

  displayName?: string;

}) {

  const router = useRouter();

  const submitting = useRef(false);

  const mediaInput = useRef<HTMLInputElement>(null);

  const [busy, setBusy] = useState(false);

  const [content, setContent] = useState('');

  const [files, setFiles] = useState<File[]>([]);

  const [mediaPreviews, setMediaPreviews] = useState<LocalMediaPreview[]>([]);

  const [error, setError] = useState('');

  const [success, setSuccess] = useState('');

  const [uploadProgress, setUploadProgress] = useState('');

  const [composerPage, setComposerPage] = useState<'compose' | 'schedule'>('compose');

  const [scheduledLocal, setScheduledLocal] = useState('');

  const [repliesOpenLocal, setRepliesOpenLocal] = useState('');

  const [repliesCloseLocal, setRepliesCloseLocal] = useState('');

  useEffect(() => {
    const previews = files.map((file) => ({
      file,
      url: URL.createObjectURL(file),
      isVideo: getSupportedContentType(file)?.startsWith('video/') ?? false,
    }));

    setMediaPreviews(previews);

    return () => {
      previews.forEach(({ url }) => URL.revokeObjectURL(url));
    };
  }, [files]);

  const characterCount = Array.from(content).length;
  const remainingCharacters = MAX_CONTENT_LENGTH - characterCount;
  const attachmentStatus = files.length === MAX_MEDIA_PER_POST - 1
    ? '1 attachment remaining'
    : files.length >= MAX_MEDIA_PER_POST
      ? 'No attachment slots remaining'
      : '';

  const textareaId = replyTo ? 'reply-content' : 'tweet-content';

  const trimmedDisplayName = displayName?.trim();

  const placeholder = replyTo
    ? 'Write a reply...'
    : trimmedDisplayName
      ? `What's on your mind, ${trimmedDisplayName}?`
      : "What's on your mind?";

  const canPost = (Boolean(content.trim()) || files.length > 0) &&
    characterCount <= MAX_CONTENT_LENGTH &&
    (!replyTo || Boolean(content.trim()));

  function chooseFiles(event: ChangeEvent<HTMLInputElement>) {

    const selected = Array.from(event.target.files || []);

    const availableSlots = MAX_MEDIA_PER_POST - files.length;

    const accepted: File[] = [];

    const problems: string[] = [];

    for (const file of selected) {

      if (accepted.length >= availableSlots) {

        problems.push(`You can attach a maximum of ${MAX_MEDIA_PER_POST} files per post.`);

        break;

      }

      if (!getSupportedContentType(file)) {

        problems.push(`${file.name}: unsupported format.`);

        continue;

      }

      if (file.size < 1 || file.size > MAX_MEDIA_SIZE) {

        problems.push(`${file.name}: each attachment must be 15 MB or smaller.`);

        continue;

      }

      accepted.push(file);

    }

    if (accepted.length) setFiles((current) => [...current, ...accepted].slice(0, MAX_MEDIA_PER_POST));

    setError(problems.join(' '));

    setSuccess('');

    event.target.value = '';

  }

  async function submit(event: FormEvent<HTMLFormElement>) {

    event.preventDefault();

    if (submitting.current) return;

    const trimmedContent = content.trim();
    const hasMediaAttachments = files.length > 0;
    const shouldSchedule = !replyTo && composerPage === 'schedule';

    // Feed posts may contain media without a caption. Replies still require
    // text, and a post with neither text nor attachments is not valid.
    if (!trimmedContent && (Boolean(replyTo) || !hasMediaAttachments)) {

      setError(
        replyTo
          ? 'Write a reply before sending.'
          : 'Write something or attach at least one image or video before posting.',
      );

      setSuccess('');

      return;

    }

    if (characterCount > MAX_CONTENT_LENGTH) {

      setError('Post content cannot exceed 25,000 characters.');

      setSuccess('');

      return;

    }

    const now = new Date();

    const scheduledAt = shouldSchedule && scheduledLocal ? new Date(scheduledLocal) : null;

    const repliesOpenAt = repliesOpenLocal ? new Date(repliesOpenLocal) : null;

    const repliesCloseAt = repliesCloseLocal ? new Date(repliesCloseLocal) : null;

    if (shouldSchedule && !scheduledLocal) {

      setError('Choose a publication date and time.');

      return;

    }

    if (shouldSchedule && (!scheduledAt || Number.isNaN(scheduledAt.getTime()) || scheduledAt <= now)) {

      setError('Choose a publication date and time in the future.');

      return;

    }

    if (replyTo && (repliesOpenLocal || repliesCloseLocal)) {

      setError('Reply availability can only be configured on a new post.');

      return;

    }

    const publicationTime = scheduledAt || now;

    if (repliesOpenAt && (Number.isNaN(repliesOpenAt.getTime()) || repliesOpenAt < publicationTime)) {

      setError('Replies cannot open before the post is published.');

      return;

    }

    if (repliesCloseAt) {

      const earliestClose = repliesOpenAt || publicationTime;

      if (Number.isNaN(repliesCloseAt.getTime()) || repliesCloseAt <= earliestClose) {

        setError('The reply closing time must be after publication and after the opening time.');

        return;

      }

    }

    submitting.current = true;

    setBusy(true);

    setError('');

    setSuccess('');

    setUploadProgress('');

    try {

      const uploadedMedia: UploadedMedia[] = [];

      for (let index = 0; index < files.length; index += 1) {

        const file = files[index];

        setUploadProgress(`Preparing ${index + 1} of ${files.length}: ${file.name}`);

        const uploaded = await uploadFile(file, (percentage) => {

          setUploadProgress(`Uploading ${index + 1} of ${files.length}: ${file.name} (${percentage}%)`);

        });

        if (getSupportedContentType(file)?.startsWith('video/')) {

          setUploadProgress(`Preparing video preview ${index + 1} of ${files.length}: ${file.name}`);

          const thumbnailKey = await uploadVideoThumbnail(file);

          if (thumbnailKey) uploaded.thumbnailKey = thumbnailKey;

        }

        uploadedMedia.push(uploaded);

      }

      setUploadProgress(scheduledAt ? 'Scheduling your post...' : 'Publishing your post...');

      const response = await fetch('/tweets', {

        method: 'POST',

        credentials: 'same-origin',

        cache: 'no-store',

        headers: { 'Content-Type': 'application/json' },

        body: JSON.stringify({

          content: trimmedContent,

          isReplyTo: replyTo,

          scheduledAt: scheduledAt?.toISOString() ?? null,

          repliesOpenAt: repliesOpenAt?.toISOString() ?? null,

          repliesCloseAt: repliesCloseAt?.toISOString() ?? null,

          media: uploadedMedia.map(({ key, thumbnailKey }) => ({

            key,

            altText: '',

            ...(thumbnailKey ? { thumbnailKey } : {}),

          })),

        }),

      });

      const result = await readResponse<{ message?: string }>(response);

      if (!response.ok) {

        if (response.status === 401) throw new MediaUploadError('Your session has expired. Please sign in again.');

        throw new MediaUploadError(result?.message || "We couldn't publish your post. Please try again.");

      }

      setContent('');

      setFiles([]);

      setScheduledLocal('');

      setRepliesOpenLocal('');

      setRepliesCloseLocal('');

      setComposerPage('compose');

      setSuccess(replyTo

        ? 'Reply posted.'

        : scheduledAt

          ? 'Your post has been scheduled. Manage it from Scheduled posts.'

          : 'Post published.');

      setUploadProgress('');

      router.refresh();

    } catch (caught) {

      console.error('HavenSocial compose submission failed:', {

        errorName: caught instanceof Error ? caught.name : 'NonError',

        message: caught instanceof Error ? caught.message : 'Unknown error',

      });

      setError(caught instanceof Error ? caught.message : "We couldn't create your post. Please try again.");

      setUploadProgress('');

    } finally {

      submitting.current = false;

      setBusy(false);

    }

  }

  function continueToSchedule() {
    const trimmedContent = content.trim();

    if (!trimmedContent && (Boolean(replyTo) || files.length === 0)) {
      setError(
        replyTo
          ? 'Write a reply before sending.'
          : 'Write something or attach at least one image or video before posting.',
      );
      setSuccess('');
      return;
    }

    if (characterCount > MAX_CONTENT_LENGTH) {
      setError('Post content cannot exceed 25,000 characters.');
      setSuccess('');
      return;
    }

    setError('');
    setSuccess('');
    setComposerPage('schedule');
  }

  return (

    <form className="compose-post-form" onSubmit={submit}>
      {composerPage === 'compose' || replyTo ? (
        <>
          <label htmlFor={textareaId}>{replyTo ? 'Reply' : 'Share a post'}</label>

          <div className="compose-post-input">
            <IdentityAvatar src={avatarUrl} className="profile-avatar-small" />
            <div className="compose-post-editor">
              <MentionTextarea
                id={textareaId}
                name="content"
                value={content}
                onChange={(nextContent) => {
                  setContent(nextContent);
                  setError('');
                  setSuccess('');
                }}
                disabled={busy}
                placeholder={placeholder}
                ariaDescribedBy={remainingCharacters <= CHARACTER_COUNT_THRESHOLD
                  ? 'post-character-count'
                  : undefined}
                ariaInvalid={Boolean(error)}
              />
              <input
                id={`${textareaId}-media`}
                ref={mediaInput}
                className="visually-hidden"
                type="file"
                accept={[...ACCEPTED_MEDIA_TYPES, ...ACCEPTED_MEDIA_EXTENSIONS].join(',')}
                multiple
                disabled={busy || files.length >= MAX_MEDIA_PER_POST}
                onChange={chooseFiles}
                aria-label="Attach images or videos"
              />
              <div className="compose-post-composer-toolbar">
                <button
                  type="button"
                  className="media-picker-button compose-post-icon-button"
                  onClick={() => mediaInput.current?.click()}
                  disabled={busy || files.length >= MAX_MEDIA_PER_POST}
                  aria-label={files.length ? 'Add more media' : 'Choose images or videos'}
                  aria-describedby={`${textareaId}-media-status`}
                  title={files.length ? 'Add more media' : 'Attach images or videos'}
                >
                  <ImagePlus aria-hidden="true" size={18} />
                </button>
                <span className="compose-post-attachment-count" aria-live="polite">
                  {files.length} / {MAX_MEDIA_PER_POST}
                </span>
                <span
                  id={`${textareaId}-media-status`}
                  className="compose-post-attachment-status"
                  aria-live="polite"
                >
                  {attachmentStatus}
                </span>
                {remainingCharacters <= CHARACTER_COUNT_THRESHOLD && (
                  <span
                    id="post-character-count"
                    className="compose-post-character-count"
                    aria-live="polite"
                  >
                    {remainingCharacters > 0
                      ? `${remainingCharacters.toLocaleString()} characters remaining`
                      : remainingCharacters === 0
                        ? 'Character limit reached'
                        : `${Math.abs(remainingCharacters).toLocaleString()} characters over limit`}
                  </span>
                )}
              </div>
            </div>
          </div>

          {files.length > 0 && (
            <ul className="compose-media-list">
              {files.map((file, index) => {
                const preview = mediaPreviews.find((item) => item.file === file);

                return (
                  <li key={`${file.name}-${file.lastModified}-${index}`}>
                    {preview && (preview.isVideo ? (
                      <video
                        className="compose-media-preview"
                        src={preview.url}
                        controls
                        playsInline
                        preload="metadata"
                        aria-label={`Preview of ${file.name}`}
                      />
                    ) : (
                      <img
                        className="compose-media-preview"
                        src={preview.url}
                        alt={`Preview of ${file.name}`}
                      />
                    ))}
                    <div className="compose-media-preview-details">
                      <span>{file.name}</span>
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => setFiles((current) => current.filter((_, fileIndex) => fileIndex !== index))}
                        aria-label={`Remove ${file.name}`}
                      >
                        Remove
                      </button>
                    </div>
                  </li>
                );
              })}
            </ul>
          )}

          {replyTo ? (
            <button
              type="submit"
              className="compose-post-icon-button compose-post-submit"
              disabled={busy || !canPost}
              aria-label="Send reply"
              title="Send reply"
            >
              <Send aria-hidden="true" size={16} />
            </button>
          ) : (
            <div className="compose-post-actions">
              <button
                type="submit"
                className="compose-post-icon-button compose-post-submit"
                disabled={busy || !canPost}
                aria-label="Publish post now"
                title="Publish post now"
              >
                <Send aria-hidden="true" size={16} />
              </button>
              <button
                type="button"
                className="compose-post-next"
                disabled={busy || !canPost}
                onClick={continueToSchedule}
              >
                Schedule <ArrowRight aria-hidden="true" size={15} />
              </button>
            </div>
          )}
        </>
      ) : (
        <section className="compose-post-schedule-page" aria-labelledby="schedule-post-heading">
          <header className="compose-post-schedule-header">
            <button
              type="button"
              className="compose-post-back"
              disabled={busy}
              onClick={() => setComposerPage('compose')}
            >
              <ArrowLeft aria-hidden="true" size={15} /> Back
            </button>
            <span className="compose-post-step">STEP 2 OF 2</span>
            <h2 id="schedule-post-heading">Schedule your post</h2>
            <p>Choose when your post should go live. Times use your local timezone.</p>
          </header>

          <fieldset className="post-scheduling-options">
            <label htmlFor="post-scheduled-at">Publication date and time</label>
            <input
              id="post-scheduled-at"
              type="datetime-local"
              value={scheduledLocal}
              disabled={busy}
              onChange={(event) => setScheduledLocal(event.target.value)}
              required
            />
            <label htmlFor="replies-open-at">Open replies at (optional)</label>
            <input
              id="replies-open-at"
              type="datetime-local"
              value={repliesOpenLocal}
              disabled={busy}
              onChange={(event) => setRepliesOpenLocal(event.target.value)}
            />
            <label htmlFor="replies-close-at">Close replies at (optional)</label>
            <input
              id="replies-close-at"
              type="datetime-local"
              value={repliesCloseLocal}
              disabled={busy}
              onChange={(event) => setRepliesCloseLocal(event.target.value)}
            />
            <small>Leave both reply times empty to keep replies open immediately and indefinitely.</small>
          </fieldset>

          <button
            type="submit"
            className="compose-post-icon-button compose-post-submit"
            disabled={busy || !canPost}
            aria-label="Schedule post"
            title="Schedule post"
          >
            <CalendarClock aria-hidden="true" size={17} />
          </button>
        </section>
      )}

      {uploadProgress && <p role="status" aria-live="polite">{uploadProgress}</p>}

      {error && <p role="alert">{error}</p>}

      {success && <p role="status">{success}</p>}

    </form>

  );

}
