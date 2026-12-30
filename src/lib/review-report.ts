export const SUPPLIER_REVIEW_REPORT_MIN_CHARS = 20;
export const SUPPLIER_REVIEW_REPORT_MAX_CHARS = 500;

export type SupplierReviewReportReason =
  | 'misleading'
  | 'unrelated'
  | 'offensive'
  | 'harassment'
  | 'personal_info'
  | 'spam'
  | 'fraudulent'
  | 'blackmail'
  | 'conflict_of_interest'
  | 'other';

export type ReviewReportStatus = 'submitted' | 'under_review' | 'resolved' | 'dismissed';

export const SUPPLIER_REVIEW_REPORT_REASONS: {
  value: SupplierReviewReportReason;
  label: string;
}[] = [
  { value: 'misleading', label: 'False or misleading information' },
  { value: 'unrelated', label: 'Review unrelated to the experience' },
  { value: 'offensive', label: 'Offensive or inappropriate language' },
  { value: 'harassment', label: 'Harassment or discrimination' },
  { value: 'personal_info', label: 'Personal or confidential information' },
  { value: 'spam', label: 'Spam or promotional content' },
  { value: 'fraudulent', label: 'Suspected fraudulent review' },
  { value: 'blackmail', label: 'Blackmail or extortion' },
  { value: 'conflict_of_interest', label: 'Conflict of interest' },
  { value: 'other', label: 'Other' },
];

const REASON_LABELS: Record<string, string> = Object.fromEntries(
  SUPPLIER_REVIEW_REPORT_REASONS.map((row) => [row.value, row.label])
);

export function reviewReportReasonLabel(reason: string | null | undefined): string {
  const key = (reason ?? '').trim();
  return REASON_LABELS[key] ?? (key || 'Report');
}

export function normalizeReviewReportStatus(status: string | null | undefined): ReviewReportStatus | null {
  const value = (status ?? '').trim().toLowerCase();
  if (value === 'open' || value === 'submitted') return 'submitted';
  if (value === 'under_review' || value === 'resolved' || value === 'dismissed') return value;
  return null;
}

export function reviewReportStatusLabel(status: string | null | undefined): string {
  const normalized = normalizeReviewReportStatus(status);
  if (normalized === 'under_review') return 'Under review';
  if (normalized === 'resolved') return 'Resolved';
  if (normalized === 'dismissed') return 'Resolved';
  if (normalized === 'submitted') return 'Submitted';
  return 'Submitted';
}

export function reviewReportIsActive(status: string | null | undefined): boolean {
  const normalized = normalizeReviewReportStatus(status);
  return normalized === 'submitted' || normalized === 'under_review';
}

export function reviewReportCharCount(text: string): number {
  return Array.from(text).length;
}
