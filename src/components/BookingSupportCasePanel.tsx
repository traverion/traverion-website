import { useEffect, useMemo, useState } from 'react';
import NoticeCallout from './NoticeCallout';
import type { BookingRow } from '../data/supabase-bookings';
import {
  SUPPORT_CASE_REASONS,
  openBookingSupportCase,
  supportCaseReasonLabel,
  supportCaseStatusLabel,
  type BookingSupportCaseRow,
  type SupportCaseReasonCode,
} from '../data/supabase-support-cases';
import {
  SUPPORT_CASE_DESCRIPTION_MAX,
  SUPPORT_CASE_DESCRIPTION_MIN,
  SUPPORT_CASE_EVIDENCE_MAX,
  supportCaseDescriptionMoreRequired,
  supportCaseReasonEligible,
  supportCaseReasonEligibilityMessage,
  supportCaseSubmitBlockReason,
  supportCaseTrimmedLength,
} from '../lib/booking-support-case-form';
import { userFacingError } from '../lib/userFacingError';

type Props = {
  booking: BookingRow;
  cases: BookingSupportCaseRow[];
  onContactOperator?: () => void;
  onContactSupport: () => void;
  onOpened: () => void;
};

function firstEligibleReason(
  booking: BookingRow,
  preferred: SupportCaseReasonCode
): SupportCaseReasonCode {
  if (supportCaseReasonEligible(preferred, booking)) return preferred;
  const next = SUPPORT_CASE_REASONS.find((row) => supportCaseReasonEligible(row.code, booking));
  return next?.code ?? 'other';
}

export default function BookingSupportCasePanel({
  booking,
  cases,
  onContactOperator,
  onContactSupport,
  onOpened,
}: Props) {
  const [openForm, setOpenForm] = useState(false);
  const [reason, setReason] = useState<SupportCaseReasonCode>(() =>
    firstEligibleReason(booking, 'pickup_meeting')
  );
  const [description, setDescription] = useState('');
  const [evidence, setEvidence] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [successRef, setSuccessRef] = useState<string | null>(null);
  const [nowMs, setNowMs] = useState(() => Date.now());

  const latest = useMemo(() => cases[0] ?? null, [cases]);
  const descriptionLength = supportCaseTrimmedLength(description);
  const evidenceLength = supportCaseTrimmedLength(evidence);
  const descriptionMore = supportCaseDescriptionMoreRequired(description);
  const submitBlockReason = supportCaseSubmitBlockReason({
    description,
    evidence,
    reason,
    booking,
    busy,
    nowMs,
  });
  const reasonHint = !supportCaseReasonEligible(reason, booking, nowMs)
    ? supportCaseReasonEligibilityMessage(reason)
    : null;

  useEffect(() => {
    if (!openForm) return;
    const id = window.setInterval(() => setNowMs(Date.now()), 30_000);
    return () => window.clearInterval(id);
  }, [openForm]);

  useEffect(() => {
    setReason((current) => firstEligibleReason(booking, current));
  }, [booking]);

  const submit = async () => {
    const block = supportCaseSubmitBlockReason({
      description,
      evidence,
      reason,
      booking,
      nowMs: Date.now(),
    });
    if (block) {
      setError(block);
      return;
    }
    setBusy(true);
    setError(null);
    const res = await openBookingSupportCase({
      bookingId: booking.id,
      reasonCode: reason,
      description,
      evidenceNotes: evidence.trim() || undefined,
    });
    setBusy(false);
    if (!res.ok) {
      setError(userFacingError(res.error, 'Could not open a support case.'));
      return;
    }
    setSuccessRef(res.publicReference ?? null);
    setOpenForm(false);
    setDescription('');
    setEvidence('');
    onOpened();
  };

  return (
    <div className="space-y-3 rounded-lg border border-black/[0.06] bg-white/70 p-3.5 sm:p-4">
      <div className="flex flex-wrap gap-2">
        {onContactOperator ? (
          <button type="button" className="tv-btn-secondary" onClick={onContactOperator}>
            Contact operator
          </button>
        ) : null}
        <button type="button" className="tv-btn-ghost" onClick={onContactSupport}>
          Contact Traverion Support
        </button>
        <button
          type="button"
          className="tv-btn-ghost"
          onClick={() => {
            setOpenForm((v) => !v);
            setError(null);
            setNowMs(Date.now());
          }}
        >
          Report a booking problem
        </button>
      </div>

      {successRef ? (
        <NoticeCallout title="Support case submitted" tone="success">
          Reference <span className="font-mono font-semibold">{successRef}</span>. Traverion Support
          is reviewing your case. You don’t need to take any further action at this stage.
        </NoticeCallout>
      ) : null}

      {latest ? (
        <NoticeCallout title={`Case ${latest.public_reference}`} tone="info">
          <p className="text-sm">
            {supportCaseStatusLabel(latest.status)}
            {latest.resolution_code === 'full_refund' || latest.resolution_code === 'partial_refund'
              ? ' · Traverion Support approved a refund. My bookings shows whether it is due, pending, or complete.'
              : null}
          </p>
          <p className="mt-1 text-sm text-ink-muted">
            {supportCaseReasonLabel(latest.reason_code)}
            {latest.customer_resolution_message ? ` — ${latest.customer_resolution_message}` : null}
          </p>
        </NoticeCallout>
      ) : null}

      {openForm ? (
        <div className="space-y-3 border-t border-black/[0.05] pt-3">
          <p className="text-sm text-ink-muted">
            Tell us what went wrong. Traverion Support reviews every case privately. You do not need
            to contact the operator about this report.
          </p>
          <label className="block text-sm font-semibold text-ink">
            Reason
            <select
              className="tv-input mt-1"
              value={reason}
              onChange={(e) => setReason(e.target.value as SupportCaseReasonCode)}
            >
              {SUPPORT_CASE_REASONS.map((r) => {
                const eligible = supportCaseReasonEligible(r.code, booking, nowMs);
                return (
                  <option key={r.code} value={r.code} disabled={!eligible}>
                    {eligible ? r.label : `${r.label} (available after pickup or departure)`}
                  </option>
                );
              })}
            </select>
          </label>
          {reasonHint ? <p className="text-sm text-ink-muted">{reasonHint}</p> : null}
          <label className="block text-sm font-semibold text-ink">
            Description
            <textarea
              className="tv-input mt-1 min-h-[6rem]"
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="What happened, when, and what you expected…"
              maxLength={SUPPORT_CASE_DESCRIPTION_MAX}
              aria-describedby="support-case-description-help"
            />
          </label>
          <p id="support-case-description-help" className="text-xs tabular-nums text-ink-muted">
            At least {SUPPORT_CASE_DESCRIPTION_MIN} characters. Maximum {SUPPORT_CASE_DESCRIPTION_MAX}{' '}
            characters. {descriptionLength} / {SUPPORT_CASE_DESCRIPTION_MAX}
            {descriptionMore > 0
              ? ` · ${descriptionMore} more character${descriptionMore === 1 ? '' : 's'} required`
              : ''}
          </p>
          <label className="block text-sm font-semibold text-ink">
            Supporting details (optional)
            <textarea
              className="tv-input mt-1 min-h-[4rem]"
              value={evidence}
              onChange={(e) => setEvidence(e.target.value)}
              placeholder="Times, locations, message screenshots described in words…"
              maxLength={SUPPORT_CASE_EVIDENCE_MAX}
              aria-describedby="support-case-evidence-help"
            />
          </label>
          <p id="support-case-evidence-help" className="text-xs tabular-nums text-ink-muted">
            Optional. Maximum {SUPPORT_CASE_EVIDENCE_MAX} characters. {evidenceLength} /{' '}
            {SUPPORT_CASE_EVIDENCE_MAX}
          </p>
          {error ? <p className="text-sm text-rose-700">{error}</p> : null}
          {submitBlockReason && !busy ? (
            <p className="text-sm text-ink-muted" id="support-case-submit-help">
              {submitBlockReason}
            </p>
          ) : null}
          <button
            type="button"
            className="tv-btn-primary"
            disabled={Boolean(submitBlockReason)}
            aria-describedby={submitBlockReason ? 'support-case-submit-help' : undefined}
            onClick={() => void submit()}
          >
            {busy ? 'Submitting…' : 'Submit support case'}
          </button>
        </div>
      ) : null}
    </div>
  );
}
