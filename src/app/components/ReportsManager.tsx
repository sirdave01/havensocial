'use client';

import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';

type Report = {
  report_id: string;
  tweet_id: string;
  reason: string;
  details: string | null;
  status: 'PENDING' | 'UNDER_REVIEW';
  created_at: string;
  author_sub: string;
};

type ReportsResponse = {
  reports?: Report[];
  message?: string;
};

function formatReportDate(value: string) {
  const date = new Date(value);
  return Number.isNaN(date.getTime())
    ? 'Submission time unavailable'
    : new Intl.DateTimeFormat('en-NG', {
        dateStyle: 'medium',
        timeStyle: 'short',
        timeZone: 'Africa/Lagos',
      }).format(date);
}

export default function ReportsManager() {
  const [reports, setReports] = useState<Report[]>([]);
  const [loading, setLoading] = useState(true);
  const [busyReportId, setBusyReportId] = useState<string | null>(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const loadReports = useCallback(async () => {
    setError('');
    try {
      const response = await fetch('/api/moderation/reports', {
        credentials: 'same-origin',
        cache: 'no-store',
      });
      const result = await response.json() as ReportsResponse;
      if (!response.ok) {
        throw new Error(result.message || 'Reports could not be loaded.');
      }
      setReports(result.reports || []);
    } catch (caught) {
      console.error('Moderation reports load failed:', caught);
      setError(
        caught instanceof Error
          ? caught.message
          : 'Reports could not be loaded. Please try again.',
      );
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadReports();
  }, [loadReports]);

  async function updateReport(reportId: string, status: 'UNDER_REVIEW' | 'RESOLVED' | 'DISMISSED') {
    if (busyReportId) return;
    setBusyReportId(reportId);
    setError('');
    setNotice('');

    try {
      const response = await fetch(
        `/api/moderation/reports/${encodeURIComponent(reportId)}`,
        {
          method: 'PATCH',
          credentials: 'same-origin',
          cache: 'no-store',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ status }),
        },
      );
      const result = await response.json() as { message?: string };
      if (!response.ok) {
        throw new Error(result.message || 'The report could not be updated.');
      }
      setNotice(`Report ${status.toLowerCase().replace('_', ' ')}.`);
      await loadReports();
    } catch (caught) {
      console.error('Moderation report update failed:', caught);
      setError(
        caught instanceof Error
          ? caught.message
          : 'The report could not be updated. Please try again.',
      );
    } finally {
      setBusyReportId(null);
    }
  }

  if (loading) return <p role="status">Loading reports…</p>;
  if (error && reports.length === 0) {
    return (
      <div>
        <p role="alert">{error}</p>
        <button type="button" onClick={() => void loadReports()}>Try again</button>
      </div>
    );
  }

  return (
    <section className="moderation-reports" aria-label="Reports">
      {notice && <p role="status">{notice}</p>}
      {error && <p role="alert">{error}</p>}

      {reports.length === 0 ? (
        <p>No pending or in-review reports.</p>
      ) : reports.map((report) => {
        const busy = busyReportId === report.report_id;
        return (
          <article className="feed-item moderation-report" key={report.report_id}>
            <header className="moderation-report-header">
              <strong>{report.status.replace('_', ' ')}</strong>
              <time dateTime={report.created_at}>{formatReportDate(report.created_at)} WAT</time>
            </header>
            <p>
              <strong>Author:</strong>{' '}
              <Link href={`/profile/${encodeURIComponent(report.author_sub)}`}>
                @{report.author_sub}
              </Link>
            </p>
            <p><strong>Reason:</strong> {report.reason}</p>
            {report.details && (
              <p className="moderation-report-details">
                <strong>Explanation:</strong> {report.details}
              </p>
            )}
            <p>
              <Link
                href={`/tweet/${encodeURIComponent(report.tweet_id)}`}
                target="_blank"
                rel="noreferrer"
              >
                Open reported post
              </Link>
            </p>
            <div className="moderation-report-actions">
              {report.status === 'PENDING' && (
                <button
                  type="button"
                  disabled={Boolean(busyReportId)}
                  onClick={() => void updateReport(report.report_id, 'UNDER_REVIEW')}
                >
                  {busy ? 'Updating…' : 'Mark under review'}
                </button>
              )}
              <button
                type="button"
                disabled={Boolean(busyReportId)}
                onClick={() => void updateReport(report.report_id, 'RESOLVED')}
              >
                Resolve
              </button>
              <button
                type="button"
                className="moderation-dismiss-button"
                disabled={Boolean(busyReportId)}
                onClick={() => void updateReport(report.report_id, 'DISMISSED')}
              >
                Dismiss
              </button>
            </div>
          </article>
        );
      })}
    </section>
  );
}
