import { useEffect, useId, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { X } from 'lucide-react';
import { useDialogFocus } from '../../hooks/useDialogFocus';
import PartnerSelect from './PartnerSelect';
import PartnerConfirmModal from './PartnerConfirmModal';
import StarRatingDisplay from '../StarRatingDisplay';
import { SUPPLIER_MODAL_OVERLAY_CLASS, SUPPLIER_MODAL_PANEL_CLASS } from './supplierUi';
import {
  SUPPLIER_REVIEW_REPORT_MAX_CHARS,
  SUPPLIER_REVIEW_REPORT_MIN_CHARS,
  SUPPLIER_REVIEW_REPORT_REASONS,
  reviewReportCharCount,
  type SupplierReviewReportReason,
} from '../../lib/review-report';

export type ReportReviewPreview = {
  rating: number;
  createdAtLabel: string;
  listingTitle: string;
  excerpt: string;
};

type Props = {
  open: boolean;
  preview: ReportReviewPreview | null;
  busy: boolean;
  error: string | null;
  reason: SupplierReviewReportReason | '';
  details: string;
  successReference: string | null;
  onReasonChange: (reason: SupplierReviewReportReason | '') => void;
  onDetailsChange: (details: string) => void;
  onSubmit: () => void;
  onClose: () => void;
};

export default function ReportReviewModal({
  open,
  preview,
  busy,
  error,
  reason,
  details,
  successReference,
  onReasonChange,
  onDetailsChange,
  onSubmit,
  onClose,
}: Props) {
  const panelRef = useRef<HTMLDivElement>(null);
  const titleId = useId();
  const detailsId = useId();
  const [discardOpen, setDiscardOpen] = useState(false);
  const count = reviewReportCharCount(details);
  const dirty = Boolean(reason) || details.trim().length > 0;
  const valid =
    Boolean(reason) &&
    count >= SUPPLIER_REVIEW_REPORT_MIN_CHARS &&
    count <= SUPPLIER_REVIEW_REPORT_MAX_CHARS;

  const requestClose = () => {
    if (busy) return;
    if (successReference) {
      onClose();
      return;
    }
    if (dirty) {
      setDiscardOpen(true);
      return;
    }
    onClose();
  };

  useDialogFocus(open && !discardOpen, panelRef, requestClose);

  useEffect(() => {
    if (!open) setDiscardOpen(false);
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = prev;
    };
  }, [open]);

  if (!open) return null;

  const layer = (
    <div className={`${SUPPLIER_MODAL_OVERLAY_CLASS} z-[54000]`}>
      <button type="button" tabIndex={-1} className="absolute inset-0 cursor-default" aria-label="Close" onClick={requestClose} />
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        className={`${SUPPLIER_MODAL_PANEL_CLASS} z-[54001] mx-auto flex max-h-[min(92dvh,44rem)] w-full max-w-[540px] flex-col`}
      >
        <div className="flex items-start justify-between gap-3 border-b border-[#e4e7ec] px-5 py-4">
          <div className="min-w-0">
            <h2 id={titleId} className="text-[1.05rem] font-semibold tracking-tight text-[#0c1118]">
              {successReference ? 'Report submitted' : 'Report review'}
            </h2>
            {!successReference ? (
              <p className="mt-1 text-[13px] leading-relaxed text-[#5a6472]">
                Tell us why you believe this review violates Traverion&apos;s review guidelines. Our team will
                investigate your report.
              </p>
            ) : null}
          </div>
          <button
            type="button"
            className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-md text-[#5a6472] hover:bg-[#f4f4f5]"
            aria-label="Close"
            onClick={requestClose}
          >
            <X className="h-4 w-4" aria-hidden />
          </button>
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4">
          {successReference ? (
            <div className="space-y-2">
              <p className="text-[14px] leading-relaxed text-[#0c1118]">
                Thank you. Our team will investigate this review. You can follow the progress from your Reviews page.
              </p>
              <p className="text-[13px] text-[#5a6472]">
                Reference <span className="font-semibold text-[#0c1118]">{successReference}</span>
              </p>
            </div>
          ) : (
            <div className="space-y-4">
              {preview ? (
                <div className="rounded-lg border border-[#e4e7ec] bg-[#f8fafc] px-3 py-2.5">
                  <div className="flex flex-wrap items-center gap-2">
                    <StarRatingDisplay rating={preview.rating} size={13} />
                    <span className="text-[12px] font-semibold tabular-nums text-[#0c1118]">{preview.rating}/5</span>
                    <span className="text-[12px] text-[#5a6472]">{preview.createdAtLabel}</span>
                  </div>
                  <p className="mt-1 truncate text-[12.5px] font-semibold text-[#0c1118]">{preview.listingTitle}</p>
                  {preview.excerpt ? (
                    <p className="mt-1 line-clamp-2 text-[12.5px] leading-snug text-[#3f3f46]">{preview.excerpt}</p>
                  ) : (
                    <p className="mt-1 text-[12px] italic text-[#71717a]">Rating only</p>
                  )}
                </div>
              ) : null}

              <div>
                <label className="mb-1 block text-[12.5px] font-semibold text-[#0c1118]" htmlFor="review-report-reason">
                  Reason for reporting
                </label>
                <PartnerSelect
                  id="review-report-reason"
                  aria-label="Reason for reporting"
                  value={reason}
                  placeholder="Select a reason"
                  options={SUPPLIER_REVIEW_REPORT_REASONS}
                  onChange={(value) => onReasonChange(value as SupplierReviewReportReason)}
                />
              </div>

              <div>
                <label className="mb-1 block text-[12.5px] font-semibold text-[#0c1118]" htmlFor={detailsId}>
                  Additional details
                </label>
                <textarea
                  id={detailsId}
                  className="tv-input min-h-[7.5rem] text-[13.5px]"
                  rows={5}
                  value={details}
                  placeholder="Explain what happened and why you believe this review should be investigated."
                  onChange={(e) => {
                    const next = e.target.value;
                    if (reviewReportCharCount(next) > SUPPLIER_REVIEW_REPORT_MAX_CHARS) {
                      onDetailsChange(Array.from(next).slice(0, SUPPLIER_REVIEW_REPORT_MAX_CHARS).join(''));
                      return;
                    }
                    onDetailsChange(next);
                  }}
                />
                <div className="mt-1 flex flex-wrap items-center justify-between gap-2 text-[12px] text-[#5a6472]">
                  <span>Minimum {SUPPLIER_REVIEW_REPORT_MIN_CHARS} characters</span>
                  <span className="tabular-nums">
                    {count} / {SUPPLIER_REVIEW_REPORT_MAX_CHARS}
                  </span>
                </div>
              </div>

              <p className="text-[12.5px] leading-relaxed text-[#5a6472]">
                Your report is confidential and will only be reviewed by authorized Traverion staff. Reporting a review
                does not automatically remove it or change your rating.
              </p>

              {error ? (
                <p className="rounded-lg bg-red-50 px-3 py-2 text-[13px] text-red-900 ring-1 ring-red-200/80" role="alert">
                  {error}
                </p>
              ) : null}
            </div>
          )}
        </div>

        <div className="flex flex-wrap justify-end gap-2 border-t border-[#e4e7ec] px-5 py-3">
          {successReference ? (
            <button type="button" className="tv-btn-primary h-9 px-3 text-[13px]" onClick={onClose}>
              Done
            </button>
          ) : (
            <>
              <button type="button" className="tv-btn-ghost h-9 px-3 text-[13px]" disabled={busy} onClick={requestClose}>
                Cancel
              </button>
              <button
                type="button"
                className="tv-btn-primary h-9 px-3 text-[13px] disabled:opacity-50"
                disabled={busy || !valid}
                onClick={onSubmit}
              >
                {busy ? 'Submitting…' : 'Submit report'}
              </button>
            </>
          )}
        </div>
      </div>
    </div>
  );

  return (
    <>
      {typeof document === 'undefined' ? layer : createPortal(layer, document.body)}
      <PartnerConfirmModal
        open={discardOpen}
        title="Discard this report?"
        description="Your selected reason and explanation will be lost."
        confirmLabel="Discard"
        cancelLabel="Keep editing"
        destructive
        onConfirm={() => {
          setDiscardOpen(false);
          onClose();
        }}
        onCancel={() => setDiscardOpen(false)}
      />
    </>
  );
}
