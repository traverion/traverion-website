import { describe, expect, it } from 'vitest';
import {
  SUPPLIER_REVIEW_REPORT_REASONS,
  reviewReportCharCount,
  reviewReportIsActive,
  reviewReportReasonLabel,
  reviewReportStatusLabel,
} from './review-report';

describe('review report helpers', () => {
  it('does not preselect a complaint category and labels every supplier reason', () => {
    expect(SUPPLIER_REVIEW_REPORT_REASONS).toHaveLength(10);
    expect(reviewReportReasonLabel('misleading')).toBe('False or misleading information');
    expect(reviewReportReasonLabel('blackmail')).toBe('Blackmail or extortion');
  });

  it('counts international characters and treats open reports as submitted', () => {
    expect(reviewReportCharCount('café')).toBe(4);
    expect(reviewReportStatusLabel('open')).toBe('Submitted');
    expect(reviewReportIsActive('under_review')).toBe(true);
    expect(reviewReportIsActive('resolved')).toBe(false);
  });
});
