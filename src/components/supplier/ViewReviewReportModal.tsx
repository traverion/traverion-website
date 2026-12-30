import { useEffect, useId, useRef } from 'react';
import { createPortal } from 'react-dom';
import { X } from 'lucide-react';
import { useDialogFocus } from '../../hooks/useDialogFocus';
import { SUPPLIER_MODAL_OVERLAY_CLASS, SUPPLIER_MODAL_PANEL_CLASS } from './supplierUi';
import type { SupplierReviewReport } from '../../data/supabase-reviews';
import { reviewReportReasonLabel, reviewReportStatusLabel } from '../../lib/review-report';

type Props = {
  open: boolean;
  report: SupplierReviewReport | null;
  loading: boolean;
  error: string | null;
  onClose: () => void;
};

function formatWhen(iso: string | null | undefined): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleString('en-GB', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export default function ViewReviewReportModal({ open, report, loading, error, onClose }: Props) {
  const panelRef = useRef<HTMLDivElement>(null);
  const titleId = useId();
  useDialogFocus(open, panelRef, onClose);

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
      <button type="button" tabIndex={-1} className="absolute inset-0 cursor-default" aria-label="Close" onClick={onClose} />
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        className={`${SUPPLIER_MODAL_PANEL_CLASS} z-[54001] mx-auto w-full max-w-[540px]`}
      >
        <div className="flex items-start justify-between gap-3 border-b border-[#e4e7ec] px-5 py-4">
          <h2 id={titleId} className="text-[1.05rem] font-semibold tracking-tight text-[#0c1118]">
            Your report
          </h2>
          <button
            type="button"
            className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-md text-[#5a6472] hover:bg-[#f4f4f5]"
            aria-label="Close"
            onClick={onClose}
          >
            <X className="h-4 w-4" aria-hidden />
          </button>
        </div>
        <div className="space-y-3 px-5 py-4">
          {loading ? <p className="text-[13px] text-[#5a6472]">Loading report…</p> : null}
          {error ? (
            <p className="rounded-lg bg-red-50 px-3 py-2 text-[13px] text-red-900 ring-1 ring-red-200/80" role="alert">
              {error}
            </p>
          ) : null}
          {report ? (
            <dl className="grid gap-3 sm:grid-cols-2">
              <div>
                <dt className="text-[11px] font-semibold uppercase tracking-[0.05em] text-[#71717a]">Reference</dt>
                <dd className="mt-0.5 text-[13.5px] font-semibold text-[#0c1118]">{report.public_reference ?? '—'}</dd>
              </div>
              <div>
                <dt className="text-[11px] font-semibold uppercase tracking-[0.05em] text-[#71717a]">Status</dt>
                <dd className="mt-0.5 text-[13.5px] font-semibold text-[#0c1118]">{reviewReportStatusLabel(report.status)}</dd>
              </div>
              <div>
                <dt className="text-[11px] font-semibold uppercase tracking-[0.05em] text-[#71717a]">Submitted</dt>
                <dd className="mt-0.5 text-[13.5px] text-[#3f3f46]">{formatWhen(report.created_at)}</dd>
              </div>
              <div>
                <dt className="text-[11px] font-semibold uppercase tracking-[0.05em] text-[#71717a]">Reason</dt>
                <dd className="mt-0.5 text-[13.5px] text-[#3f3f46]">{reviewReportReasonLabel(report.reason)}</dd>
              </div>
              <div className="sm:col-span-2">
                <dt className="text-[11px] font-semibold uppercase tracking-[0.05em] text-[#71717a]">Your explanation</dt>
                <dd className="mt-0.5 whitespace-pre-wrap text-[13.5px] leading-relaxed text-[#3f3f46]">
                  {report.details?.trim() || '—'}
                </dd>
              </div>
              {report.supplier_resolution_message ? (
                <div className="sm:col-span-2">
                  <dt className="text-[11px] font-semibold uppercase tracking-[0.05em] text-[#71717a]">Decision</dt>
                  <dd className="mt-0.5 whitespace-pre-wrap text-[13.5px] leading-relaxed text-[#3f3f46]">
                    {report.supplier_resolution_message}
                  </dd>
                </div>
              ) : null}
            </dl>
          ) : null}
        </div>
        <div className="flex justify-end border-t border-[#e4e7ec] px-5 py-3">
          <button type="button" className="tv-btn-secondary h-9 px-3 text-[13px]" onClick={onClose}>
            Close
          </button>
        </div>
      </div>
    </div>
  );

  return typeof document === 'undefined' ? layer : createPortal(layer, document.body);
}
