'use client';

import { useRef, useState, type FormEvent } from 'react';
import { Flag, X } from 'lucide-react';

import { TWEET_REPORT_REASONS, type TweetReportReason } from '@/lib/tweet-reports';

const reportReasonDescriptions: Record<TweetReportReason, string> = {
  'Spam or misleading content.': 'Scams, deceptive claims, or repetitive unwanted content.',
  'Harassment or bullying.': 'Targeted abuse, intimidation, or bullying.',
  'Hate speech.': 'Hateful or dehumanizing content directed at a person or group.',
  'Violence or dangerous content.': 'Threats, graphic violence, or dangerous activity.',
  'Sexual or inappropriate content.': 'Sexual material or content inappropriate for this community.',
  'Fraud or impersonation.': 'Attempts to deceive people about identity or transactions.',
  'Other.': 'Something else you believe should be reviewed.',
};

type ReportResponse = {
  message?: string;
};

export default function ReportPostButton({
  tweetId,
}: {
  tweetId: string;
}) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const [reason, setReason] = useState<TweetReportReason | ''>('');
  const [details, setDetails] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [submitted, setSubmitted] = useState(false);

  function openDialog() {
    setReason('');
    setDetails('');
    setError('');
    dialogRef.current?.showModal();
  }

  async function submitReport(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || !reason) return;

    setBusy(true);
    setError('');

    try {
      const response = await fetch(
        `/api/tweets/${encodeURIComponent(tweetId)}/report`,
        {
          method: 'POST',
          credentials: 'same-origin',
          cache: 'no-store',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ reason, details }),
        },
      );
      const result = await response.json() as ReportResponse;
      if (!response.ok) {
        throw new Error(result.message || 'The report could not be submitted.');
      }

      setSubmitted(true);
      dialogRef.current?.close();
    } catch (caught) {
      console.error('HavenSocial post report submission failed:', caught);
      setError(
        caught instanceof Error
          ? caught.message
          : 'The report could not be submitted. Please try again.',
      );
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      {!submitted && (
        <button
          type="button"
          className="icon-action-button post-report-trigger"
          aria-label="Report post"
          title="Report post"
          onClick={openDialog}
        >
          <Flag aria-hidden="true" />
        </button>
      )}

      {submitted && (
        <span className="post-report-success" role="status">
          Report submitted
        </span>
      )}

      <dialog
        ref={dialogRef}
        className="report-post-dialog"
        aria-labelledby={`report-post-title-${tweetId}`}
      >
        <div className="report-post-heading">
          <div>
            <h2 id={`report-post-title-${tweetId}`}>Report post</h2>
            <p>Choose the reason that best describes your report.</p>
          </div>
          <button
            type="button"
            className="icon-action-button"
            aria-label="Close report dialog"
            title="Close report dialog"
            onClick={() => dialogRef.current?.close()}
          >
            <X aria-hidden="true" />
          </button>
        </div>

        <form onSubmit={submitReport}>
          <fieldset className="report-reasons" disabled={busy}>
            <legend>Reason</legend>
            {TWEET_REPORT_REASONS.map((option) => {
              const selected = reason === option;
              return (
                <label
                  key={option}
                  className={`report-reason-option${selected ? ' is-selected' : ''}`}
                >
                  <input
                    type="radio"
                    name="reason"
                    value={option}
                    required
                    checked={selected}
                    onChange={() => setReason(option)}
                  />
                  <span className="report-reason-copy">
                    <strong>{option}</strong>
                    <span className="report-reason-description">
                      {reportReasonDescriptions[option]}
                    </span>
                  </span>
                </label>
              );
            })}
          </fieldset>

          <div className="report-details-field">
            <label className="report-details-label" htmlFor={`report-details-${tweetId}`}>
              Optional explanation
            </label>
            <textarea
              id={`report-details-${tweetId}`}
              value={details}
              maxLength={1000}
              rows={5}
              disabled={busy}
              onChange={(event) => setDetails(event.target.value)}
            />
            <small className="report-details-counter">{details.length}/1000</small>
          </div>

          {error && <p className="report-error" role="alert">{error}</p>}

          <div className="report-dialog-actions">
            <button
              type="button"
              className="report-cancel-button"
              disabled={busy}
              onClick={() => dialogRef.current?.close()}
            >
              Cancel
            </button>
            <button type="submit" disabled={busy || !reason}>
              {busy ? 'Submitting…' : 'Submit report'}
            </button>
          </div>
        </form>
      </dialog>
    </>
  );
}
