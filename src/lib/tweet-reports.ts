export const TWEET_REPORT_REASONS = [
  'Spam or misleading content.',
  'Harassment or bullying.',
  'Hate speech.',
  'Violence or dangerous content.',
  'Sexual or inappropriate content.',
  'Fraud or impersonation.',
  'Other.',
] as const;

export type TweetReportReason = (typeof TWEET_REPORT_REASONS)[number];
