import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { X } from 'lucide-react';
import {
  SUPPLIER_CANCELLATION_REASON_CODES,
  customerFacingCancellationReason,
  supplierCancellationFeeEur,
  supplierCancellationReasonLabel,
} from '../../lib/cancellation-policy';
import { formatMoney } from '../../lib/money';
import { localYmd } from '../../lib/local-ymd';
import { presentCancellationCompletion, type CancellationNotice } from '../../lib/cancellation-completion';
import {
  cancellationInventorySummary,
  planCancellationInventoryBlocks,
} from '../../lib/supplier-cancellation-inventory';
import {
  CANCELLATION_BATCH_LIMIT,
  EMPTY_CANCELLATION_FILTERS,
  cancellationDepartureGroups,
  cancellationFailureSummary,
  cancellationMoneyPreview,
  cancellationResultCounts,
  cancellationRunPhase,
  cancellationShortcutRange,
  cancellationShouldCloseAvailability,
  cancellationStatusMessage,
  cancellationTotals,
  candidatesByIds,
  classifyCancellationSelection,
  explicitCancellationSelection,
  filterCancellationCandidates,
  selectableCancellationIds,
  supplierCancellationExplanationHint,
  supplierCancellationExplanationReady,
  supplierCancellationFeeReason,
  type CancellationCandidate,
  type CancellationCloseScope,
  type CancellationFilters,
  type CancellationFamily,
} from '../../lib/supplier-cancellation-workflow';
import { useDialogFocus } from '../../hooks/useDialogFocus';
import PartnerSelect from './PartnerSelect';
import { TraverionDateRangeField } from '../calendar/TraverionDateRangeField';

export type CancellationWorkflowResultRow = {
  bookingId: string;
  ok: boolean;
  error?: string;
  notification: 'accepted' | 'queued' | 'failed' | 'unconfirmed' | 'not_sent';
  refundNote: string;
};

const STEPS = ['Select bookings', 'Cancellation reason', 'Review and confirm'] as const;

const PRIMARY_BTN =
  'inline-flex h-10 shrink-0 items-center justify-center rounded-lg bg-[#073B83] px-4 text-sm font-medium text-white transition-colors hover:bg-[#052c64] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#073B83] disabled:cursor-not-allowed disabled:opacity-40';
const DANGER_BTN =
  'inline-flex h-10 shrink-0 items-center justify-center rounded-lg bg-[#be123c] px-4 text-sm font-medium text-white transition-colors hover:bg-[#9f1239] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#be123c] disabled:cursor-not-allowed disabled:opacity-40';
const SECONDARY_BTN =
  'inline-flex h-10 shrink-0 items-center justify-center rounded-lg border border-black/10 bg-white px-4 text-sm font-medium text-ink transition-colors hover:bg-[#f4f5f7] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#073B83] disabled:cursor-not-allowed disabled:opacity-40';

const FAMILIES: { value: '' | CancellationFamily; label: string }[] = [
  { value: '', label: 'All products' },
  { value: 'tour', label: 'Tours' },
  { value: 'stay', label: 'Stays' },
  { value: 'rental', label: 'Rentals' },
];

function notificationLabel(status: CancellationWorkflowResultRow['notification']): string {
  if (status === 'accepted') return 'Guest email accepted';
  if (status === 'queued') return 'Sending guest email…';
  if (status === 'failed') return 'Guest email failed to send';
  if (status === 'unconfirmed') return 'Guest email not confirmed';
  return 'No email sent';
}

function formatCancellationDate(iso: string): string {
  if (!iso) return 'Date open';
  const date = new Date(`${iso}T12:00:00`);
  if (Number.isNaN(date.getTime())) return iso;
  return date.toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' });
}

function cancelCountLabel(count: number): string {
  return count === 1 ? 'Cancel 1 booking' : `Cancel ${count} bookings`;
}

function paymentLabel(row: CancellationCandidate): string {
  if (row.eligiblePaid) return `Paid · ${formatMoney(row.amountPaid, row.currency)}`;
  if (row.eligibleUnpaid) return 'Unpaid hold';
  return row.blockReason || 'Not eligible';
}

function selectionSummary(count: number, guests: number): string {
  const bookings = count === 1 ? '1 booking' : `${count} bookings`;
  const guestLabel = guests === 1 ? '1 guest' : `${guests} guests`;
  return `${bookings} · ${guestLabel}`;
}

export default function SupplierCancellationWorkflow({
  pool,
  poolComplete = true,
  initialSelectedIds,
  canSubmit,
  onClose,
  onConfirmPaid,
  onReleaseUnpaid,
}: {
  pool: readonly CancellationCandidate[];
  poolComplete?: boolean;
  initialSelectedIds: readonly string[];
  canSubmit: boolean;
  onClose: () => void;
  onConfirmPaid: (input: {
    bookings: CancellationCandidate[];
    reasonCode: string;
    reasonText: string;
    evidenceNote: string;
    idempotencyKey: string;
    closeFullDepartures?: boolean;
  }) => Promise<{
    ok: boolean;
    error?: string;
    rows: CancellationWorkflowResultRow[];
    inventoryNote?: string;
    queueNotifications?: () => Promise<{ notice: CancellationNotice; rows: CancellationWorkflowResultRow[] }>;
  }>;
  onReleaseUnpaid: (booking: CancellationCandidate) => Promise<{ ok: boolean; error?: string }>;
}) {
  const titleId = useId();
  const dialogRef = useRef<HTMLDivElement>(null);
  const [step, setStep] = useState(0);
  const [dateMode, setDateMode] = useState<'all' | 'today' | 'tomorrow' | 'custom'>('all');
  const [filters, setFilters] = useState<CancellationFilters>(EMPTY_CANCELLATION_FILTERS);
  const [checked, setChecked] = useState<ReadonlySet<string>>(
    () => new Set(explicitCancellationSelection(pool, initialSelectedIds))
  );
  const [frozenIds, setFrozenIds] = useState<string[] | null>(null);
  const [reasonCode, setReasonCode] = useState<string>('OPERATIONAL_ERROR');
  const [explanation, setExplanation] = useState('');
  const [evidence, setEvidence] = useState('');
  const [closeScope, setCloseScope] = useState<CancellationCloseScope>('individual');
  const [acknowledged, setAcknowledged] = useState(false);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [notice, setNotice] = useState<CancellationNotice>('none');
  const submittingRef = useRef(false);
  const [idempotencyKey] = useState(() => crypto.randomUUID());
  const [formError, setFormError] = useState<string | null>(null);
  const [inventoryNote, setInventoryNote] = useState<string | null>(null);
  const [phase, setPhase] = useState<'form' | 'processing' | 'success' | 'partial' | 'failure'>('form');
  const [resultRows, setResultRows] = useState<CancellationWorkflowResultRow[]>([]);

  const visible = useMemo(() => filterCancellationCandidates(pool, filters), [pool, filters]);
  const groups = useMemo(() => cancellationDepartureGroups(visible), [visible]);
  const matchingIds = useMemo(() => selectableCancellationIds(visible), [visible]);
  const selectedRows = useMemo(
    () => candidatesByIds(pool, explicitCancellationSelection(pool, [...checked])),
    [pool, checked]
  );
  const reviewRows = useMemo(() => candidatesByIds(pool, frozenIds ?? []), [pool, frozenIds]);
  const kind = classifyCancellationSelection(reviewRows.length ? reviewRows : selectedRows);
  const paidFlow = kind === 'paid';
  const reasonReady = supplierCancellationExplanationReady(reasonCode, explanation);
  const listings = useMemo(() => {
    const map = new Map<string, string>();
    for (const row of pool) map.set(row.listingId, row.listingTitle);
    return [...map.entries()];
  }, [pool]);
  const options = useMemo(() => {
    const map = new Map<string, string>();
    for (const row of pool) {
      if (filters.listingId && row.listingId !== filters.listingId) continue;
      if (row.optionId) map.set(row.optionId, row.optionLabel || 'Option');
    }
    return [...map.entries()];
  }, [pool, filters.listingId]);
  const times = useMemo(() => {
    const set = new Set<string>();
    for (const row of pool) {
      if (filters.listingId && row.listingId !== filters.listingId) continue;
      if (filters.optionId && row.optionId !== filters.optionId) continue;
      if (row.startHm) set.add(row.startHm);
    }
    return [...set].sort();
  }, [pool, filters.listingId, filters.optionId]);
  const selectionTotals = cancellationTotals(selectedRows, reasonCode);
  const reasonTotals = cancellationTotals(reviewRows.length ? reviewRows : selectedRows, reasonCode);
  const feeEach = supplierCancellationFeeEur(reasonCode);
  const closeFullDepartures = poolComplete && cancellationShouldCloseAvailability({
    pool,
    selectedIds: (reviewRows.length ? reviewRows : selectedRows).map((row) => row.id),
    scope: closeScope,
  });
  const inventoryPlan = planCancellationInventoryBlocks({
    pool,
    succeededIds: (reviewRows.length ? reviewRows : selectedRows).map((row) => row.id),
    closeFullDepartures,
  });
  const availabilitySummary = cancellationInventorySummary(inventoryPlan, closeFullDepartures);
  const cancellationModeLabel = closeFullDepartures ? 'Cancel entire departure' : 'Cancel selected bookings';
  const footerRows = step === 0 ? selectedRows : reviewRows.length ? reviewRows : selectedRows;
  const footerTotals = cancellationTotals(footerRows, reasonCode);

  const requestClose = () => {
    if (phase === 'processing') return;
    if (document.querySelector('.partner-select__menu, .tv-date-popover, .tv-date-sheet')) return;
    if (confirmOpen) {
      setConfirmOpen(false);
      return;
    }
    onClose();
  };

  useDialogFocus(true, dialogRef, requestClose);

  useEffect(() => {
    const previous = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = previous;
    };
  }, []);

  const applyDateMode = (mode: 'all' | 'today' | 'tomorrow' | 'custom') => {
    setDateMode(mode);
    if (mode === 'all') {
      setFilters((prev) => ({ ...prev, dateFrom: '', dateTo: '' }));
      return;
    }
    if (mode === 'custom') return;
    const range = cancellationShortcutRange(mode, localYmd());
    setFilters((prev) => ({ ...prev, ...range }));
  };

  const toggleIds = (ids: string[], select: boolean, scope: CancellationCloseScope = 'individual') => {
    setCloseScope(scope);
    setChecked((prev) => {
      const next = new Set(prev);
      for (const id of ids) {
        if (select) next.add(id);
        else next.delete(id);
      }
      return next;
    });
  };

  const freezeAndContinue = (ids: string[]) => {
    const rows = candidatesByIds(pool, ids);
    const nextKind = classifyCancellationSelection(rows);
    if (nextKind === 'empty') {
      setFormError('Select at least one booking.');
      return;
    }
    if (nextKind === 'too_many') {
      setFormError(`Select at most ${CANCELLATION_BATCH_LIMIT} bookings.`);
      return;
    }
    if (nextKind === 'mixed') {
      setFormError('Paid bookings and unpaid holds use different rules. Cancel one group at a time.');
      return;
    }
    if (nextKind === 'unpaid_many') {
      setFormError('Release one unpaid hold at a time. Bulk release is not available.');
      return;
    }
    setFormError(null);
    setChecked(new Set(ids));
    setFrozenIds(ids);
    setAcknowledged(false);
    setStep(1);
  };

  const submit = async () => {
    if (!canSubmit || phase === 'processing' || submittingRef.current) return;
    const rows = candidatesByIds(pool, frozenIds ?? []);
    const nextKind = classifyCancellationSelection(rows);
    if (nextKind === 'paid' && !reasonReady) return;
    if (!acknowledged) return;
    submittingRef.current = true;
    setPhase('processing');
    setNotice('none');
    setFormError(null);
    try {
      if (nextKind === 'unpaid' && rows[0]) {
        const released = await onReleaseUnpaid(rows[0]);
        const outcome: CancellationWorkflowResultRow = {
          bookingId: rows[0].id,
          ok: released.ok,
          error: released.error,
          notification: 'not_sent',
          refundNote: 'No refund is due. Payment was not completed.',
        };
        setResultRows([outcome]);
        setPhase(released.ok ? 'success' : 'failure');
        return;
      }
      await presentCancellationCompletion({
        settle: async () => {
          const ran = await onConfirmPaid({
            bookings: rows,
            reasonCode,
            reasonText: explanation.trim(),
            evidenceNote: evidence.trim(),
            idempotencyKey,
            closeFullDepartures,
          });
          const listed = ran.rows.length ? ran.rows : rows.map((row) => ({
            bookingId: row.id,
            ok: false,
            error: ran.error || 'This booking was not cancelled.',
            notification: 'not_sent' as const,
            refundNote: 'Not submitted.',
          }));
          const outcome = cancellationRunPhase(listed);
          return {
            phase: outcome,
            listed,
            error: ran.error,
            inventoryNote: ran.inventoryNote,
            queueNotifications: ran.queueNotifications,
          };
        },
        onSettled: (settled) => {
          setResultRows(settled.listed);
          setInventoryNote(settled.inventoryNote ?? null);
          setFormError(settled.phase === 'failure' ? cancellationFailureSummary(settled.listed, settled.error) : null);
          setPhase(settled.phase);
        },
        queue: async (settled) => {
          if (!settled.queueNotifications) return { notice: 'none' };
          return settled.queueNotifications();
        },
        onQueued: (update) => {
          if (update.rows) setResultRows(update.rows as CancellationWorkflowResultRow[]);
          setNotice(update.notice);
        },
      });
    } finally {
      submittingRef.current = false;
    }
  };

  const resultById = new Map(resultRows.map((row) => [row.bookingId, row]));
  const resultCounts = cancellationResultCounts(resultRows);
  const settledRows = resultRows.length
    ? reviewRows.filter((row) => resultById.get(row.id)?.ok)
    : reviewRows;
  const previewTotals = cancellationTotals(settledRows, reasonCode);
  const statusMessage = resultRows.length ? cancellationStatusMessage(resultRows, formError) : null;
  const allMatchingSelected = matchingIds.length > 0 && matchingIds.every((id) => checked.has(id));
  const continueDisabled =
    step === 0
      ? !canSubmit || selectedRows.length === 0
      : step === 1
        ? paidFlow && !reasonReady
        : true;

  const overlay = (
    <div
      ref={dialogRef}
      className="cancel-flow cancel-center fixed inset-0 z-[110] flex h-[100dvh] max-h-[100dvh] flex-col overflow-hidden bg-white font-sans text-ink"
      role="dialog"
      aria-modal="true"
      aria-labelledby={titleId}
    >
      <header className="shrink-0 border-b border-black/[0.06] bg-white">
        <div className="mx-auto flex w-full max-w-5xl items-start justify-between gap-3 px-4 py-3 sm:px-6">
          <div className="min-w-0">
            <h1 id={titleId} className="text-[17px] font-semibold tracking-tight text-ink">Cancel bookings</h1>
            <p className="mt-0.5 text-[12px] text-ink-muted">Only the bookings you confirm will be cancelled.</p>
          </div>
          <button
            type="button"
            className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-lg text-ink-muted transition-colors hover:bg-[#f4f5f7] hover:text-ink focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#073B83] disabled:opacity-40"
            aria-label="Close cancellation center"
            disabled={phase === 'processing'}
            onClick={requestClose}
          >
            <X className="h-5 w-5" aria-hidden />
          </button>
        </div>
        <ol className="mx-auto grid w-full max-w-5xl grid-cols-3 gap-1 px-4 pb-3 sm:flex sm:items-center sm:gap-2 sm:px-6" aria-label="Cancellation progress">
          {STEPS.map((label, index) => (
            <li key={label} className="flex min-w-0 items-center gap-2">
              {index > 0 ? <span className="hidden h-px w-6 shrink-0 bg-black/10 sm:block" aria-hidden /> : null}
              <button
                type="button"
                className={`flex min-w-0 items-center gap-1.5 rounded-full px-2 py-1 text-[11px] font-medium sm:gap-2 sm:px-2.5 sm:text-[12px] ${
                  index === step ? 'bg-[#073B83] text-white' : index < step ? 'text-[#073B83]' : 'text-ink-faint'
                }`}
                aria-current={index === step ? 'step' : undefined}
                disabled={phase === 'processing' || index > step}
                onClick={() => {
                  if (index < step && phase === 'form') setStep(index);
                }}
              >
                <span className={`inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-full text-[11px] ${
                  index === step ? 'bg-white/15' : 'bg-black/[0.04]'
                }`}>{index + 1}</span>
                <span className="truncate sm:hidden">{index === 0 ? 'Select' : index === 1 ? 'Reason' : 'Review'}</span>
                <span className="hidden whitespace-nowrap sm:inline">{label}</span>
              </button>
            </li>
          ))}
        </ol>
      </header>

      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain">
        <div className="mx-auto flex w-full max-w-5xl flex-col gap-4 px-4 py-4 sm:px-6 sm:py-5">
          {step === 0 ? (
            <>
              <div className="flex flex-col gap-2 lg:flex-row lg:items-center">
                <input
                  value={filters.query}
                  onChange={(event) => setFilters((prev) => ({ ...prev, query: event.target.value }))}
                  className="tv-input min-w-0 flex-1"
                  placeholder="Search guest, reference, or listing"
                  aria-label="Search bookings"
                />
                <div className="flex flex-wrap gap-1.5">
                  {([
                    ['all', 'All dates'],
                    ['today', 'Today'],
                    ['tomorrow', 'Tomorrow'],
                    ['custom', 'Custom period'],
                  ] as const).map(([mode, label]) => (
                    <button
                      key={mode}
                      type="button"
                      className={`h-9 rounded-lg border px-3 text-[13px] font-medium ${
                        dateMode === mode ? 'border-[#073B83]/30 bg-[#eef3f9] text-[#073B83]' : 'border-black/10 bg-white text-ink'
                      }`}
                      onClick={() => applyDateMode(mode)}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              </div>
              {dateMode === 'custom' ? (
                <TraverionDateRangeField
                  id="cancel-bookings-dates"
                  className="w-full sm:w-[18rem]"
                  from={filters.dateFrom}
                  to={filters.dateTo}
                  placeholder="Custom period"
                  aria-label="Custom period"
                  onChange={({ from, to }) => setFilters((prev) => ({ ...prev, dateFrom: from, dateTo: to }))}
                />
              ) : null}
              <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-5">
                <select className="tv-input" value={filters.family} aria-label="Product" onChange={(event) => setFilters((prev) => ({ ...prev, family: event.target.value as CancellationFilters['family'] }))}>
                  {FAMILIES.map((item) => <option key={item.label} value={item.value}>{item.label}</option>)}
                </select>
                <select className="tv-input" value={filters.listingId} aria-label="Listing" onChange={(event) => setFilters((prev) => ({ ...prev, listingId: event.target.value, optionId: '' }))}>
                  <option value="">All listings</option>
                  {listings.map(([id, title]) => <option key={id} value={id}>{title}</option>)}
                </select>
                <select className="tv-input" value={filters.optionId} aria-label="Option" onChange={(event) => setFilters((prev) => ({ ...prev, optionId: event.target.value }))}>
                  <option value="">All options</option>
                  {options.map(([id, label]) => <option key={id} value={id}>{label}</option>)}
                </select>
                <select className="tv-input" value={filters.startHm} aria-label="Departure time" onChange={(event) => setFilters((prev) => ({ ...prev, startHm: event.target.value }))}>
                  <option value="">Any departure time</option>
                  {times.map((time) => <option key={time} value={time}>{time}</option>)}
                </select>
                <select className="tv-input" value={filters.status} aria-label="Status" onChange={(event) => setFilters((prev) => ({ ...prev, status: event.target.value as CancellationFilters['status'] }))}>
                  <option value="">Any status</option>
                  <option value="paid">Paid</option>
                  <option value="unpaid">Unpaid hold</option>
                  <option value="confirmed">Confirmed</option>
                  <option value="pending">Pending</option>
                </select>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-black/[0.06] bg-[#f7f8fa] px-3 py-2">
                <label className="flex items-center gap-2 text-[13px] font-medium text-ink">
                  <input
                    type="checkbox"
                    className="h-4 w-4 rounded border-black/30 text-[#073B83]"
                    checked={allMatchingSelected}
                    disabled={matchingIds.length === 0}
                    onChange={() => toggleIds(matchingIds, !allMatchingSelected, 'period')}
                  />
                  Select all matching bookings
                </label>
                <p className="text-[13px] text-ink-muted" aria-live="polite">
                  {selectionSummary(selectedRows.length, selectionTotals.guests)} · {formatMoney(selectionTotals.paid, selectionTotals.currency)}
                </p>
              </div>

              <div className="overflow-hidden rounded-lg border border-black/[0.06] bg-white">
                {groups.length === 0 ? (
                  <p className="px-4 py-8 text-center text-sm text-ink-muted">No bookings match these filters.</p>
                ) : groups.map((group) => {
                  const selectableIds = group.ids.filter((id) => {
                    const row = visible.find((item) => item.id === id);
                    return Boolean(row && (row.eligiblePaid || row.eligibleUnpaid));
                  });
                  const groupSelected = selectableIds.length > 0 && selectableIds.every((id) => checked.has(id));
                  return (
                    <section key={group.key} className="border-b border-black/[0.06] last:border-b-0">
                      <div className="flex flex-wrap items-center justify-between gap-2 bg-[#f7f8fa] px-3 py-2">
                        <p className="min-w-0 text-[13px] font-medium text-ink">
                          {formatCancellationDate(group.date)}{group.startHm ? ` · ${group.startHm}` : ''}
                          <span className="font-normal text-ink-muted"> · {group.listingTitle}{group.optionLabel ? ` · ${group.optionLabel}` : ''}</span>
                        </p>
                        <button
                          type="button"
                          className="text-[12px] font-medium text-[#073B83]"
                          disabled={selectableIds.length === 0}
                          onClick={() => toggleIds(selectableIds, !groupSelected, 'departure')}
                        >
                          {groupSelected ? 'Clear departure' : 'Select entire departure'}
                        </button>
                      </div>
                      <ul>
                        {visible.filter((row) => group.ids.includes(row.id)).map((row) => {
                          const selectable = row.eligiblePaid || row.eligibleUnpaid;
                          const selected = checked.has(row.id);
                          return (
                            <li key={row.id} className="border-t border-black/[0.04]">
                              <label className={`grid cursor-pointer grid-cols-[1.1rem_minmax(0,1fr)] items-start gap-3 px-3 py-3 sm:grid-cols-[1.1rem_minmax(0,1fr)_auto] ${selected ? 'bg-[#eef3f9]' : 'hover:bg-[#f7f8fa]'} ${selectable ? '' : 'cursor-default opacity-60'}`}>
                                <input
                                  type="checkbox"
                                  className="mt-1 h-4 w-4 rounded border-black/30 text-[#073B83]"
                                  checked={selected}
                                  disabled={!selectable || phase !== 'form'}
                                  aria-label={`Select ${row.reference}`}
                                  onChange={() => toggleIds([row.id], !selected)}
                                />
                                <span className="min-w-0">
                                  <span className="block text-sm font-medium text-ink">{row.guestName}</span>
                                  <span className="mt-0.5 block text-[12px] leading-snug text-ink-muted">
                                    {row.reference} · {row.guests} {row.guests === 1 ? 'guest' : 'guests'}
                                    {' · '}{formatCancellationDate(row.date)}{row.startHm ? ` · ${row.startHm}` : ''}
                                  </span>
                                  <span className="mt-0.5 block text-[12px] leading-snug text-ink-muted">
                                    {row.optionLabel || row.listingTitle}
                                  </span>
                                </span>
                                <span className="col-start-2 text-[13px] font-medium tabular-nums text-ink sm:col-start-3 sm:text-right">
                                  {paymentLabel(row)}
                                </span>
                              </label>
                            </li>
                          );
                        })}
                      </ul>
                    </section>
                  );
                })}
              </div>
            </>
          ) : null}

          {step === 1 ? (
            paidFlow ? (
              <div className="grid gap-4 lg:grid-cols-[minmax(0,1.15fr)_minmax(16rem,0.85fr)]">
                <section className="rounded-lg border border-black/[0.06] bg-white p-4">
                  <h2 className="text-sm font-semibold text-ink">Cancellation reason</h2>
                  <div className="mt-3">
                    <span className="text-[13px] font-medium text-ink" id="supplier-cancel-reason-label">Why these bookings cannot run</span>
                    <div className="mt-1.5">
                      <PartnerSelect
                        aria-labelledby="supplier-cancel-reason-label"
                        value={reasonCode}
                        onChange={setReasonCode}
                        options={SUPPLIER_CANCELLATION_REASON_CODES.map((code) => ({
                          value: code,
                          label: supplierCancellationReasonLabel(code),
                        }))}
                      />
                    </div>
                  </div>
                  <div className="mt-4">
                    <label className="text-[13px] font-medium text-ink" htmlFor="supplier-cancel-explanation">Your explanation</label>
                    <p className="mt-0.5 text-[12px] text-ink-muted">Guests do not see this text. Traverion keeps it with the cancellation record.</p>
                    <textarea
                      id="supplier-cancel-explanation"
                      value={explanation}
                      onChange={(event) => setExplanation(event.target.value)}
                      rows={4}
                      className="tv-input mt-1.5 min-h-[6.5rem]"
                      placeholder="What happened, and why these guests cannot take the booking."
                    />
                    <p className={`mt-1 text-[12px] ${reasonReady ? 'text-emerald-800' : 'text-ink-muted'}`}>
                      {supplierCancellationExplanationHint(reasonCode, explanation)}
                    </p>
                  </div>
                  <div className="mt-4">
                    <label className="text-[13px] font-medium text-ink" htmlFor="supplier-cancel-evidence">Internal evidence note</label>
                    <p className="mt-0.5 text-[12px] text-ink-muted">Optional. Guests never see this note.</p>
                    <textarea
                      id="supplier-cancel-evidence"
                      value={evidence}
                      onChange={(event) => setEvidence(event.target.value)}
                      rows={2}
                      className="tv-input mt-1.5"
                      placeholder="Weather notice, staff note, or other record."
                    />
                  </div>
                </section>
                <div className="flex flex-col gap-4">
                  <section className="rounded-lg border border-black/[0.06] bg-[#f7f8fa] p-4">
                    <h2 className="text-sm font-semibold text-ink">Customer communication preview</h2>
                    <p className="mt-2 text-[13px] text-ink-muted">Guests will see this notice:</p>
                    <p className="mt-1 rounded-md bg-white px-3 py-2 text-sm text-ink">{customerFacingCancellationReason(reasonCode)}</p>
                    <p className="mt-2 text-[12px] text-ink-muted">Your explanation and internal note stay private.</p>
                  </section>
                  <section className="rounded-lg border border-black/[0.06] bg-white p-4">
                    <h2 className="text-sm font-semibold text-ink">Financial summary</h2>
                    <dl className="mt-3 space-y-3">
                      <div>
                        <dt className="text-[12px] text-ink-muted">Customer refunds</dt>
                        <dd className="text-xl font-semibold tabular-nums text-ink">{formatMoney(reasonTotals.refunds, reasonTotals.currency)}</dd>
                        <p className="mt-1 text-[12px] leading-snug text-ink-muted">Full refund due to each guest. This is separate from any supplier fee.</p>
                      </div>
                      <div>
                        <dt className="text-[12px] text-ink-muted">Supplier cancellation fees</dt>
                        <dd className="text-xl font-semibold tabular-nums text-ink">{formatMoney(reasonTotals.fees, reasonTotals.currency)}</dd>
                        {feeEach === 0 ? (
                          <p className="mt-2 inline-flex rounded-full bg-emerald-50 px-2.5 py-1 text-[12px] font-medium text-emerald-800">No cancellation fee</p>
                        ) : (
                          <p className="mt-1 text-[12px] text-ink-muted">{formatMoney(feeEach, 'EUR')} per paid booking</p>
                        )}
                      </div>
                    </dl>
                    <p className="mt-3 text-[13px] leading-snug text-ink">{supplierCancellationFeeReason(reasonCode)}</p>
                    {feeEach > 0 ? (
                      <p className="mt-2 text-[12px] leading-snug text-ink-muted">
                        The fee is recorded on your Traverion account when you confirm. It is collected from your supplier balance, not from the guest refund.
                      </p>
                    ) : null}
                  </section>
                </div>
              </div>
            ) : (
              <section className="rounded-lg border border-black/[0.06] bg-white p-4 text-sm leading-relaxed text-ink">
                This unpaid hold has no completed payment. Releasing it does not create a refund or a supplier fee.
              </section>
            )
          ) : null}

          {step === 2 ? (
            <>
              {phase === 'processing' ? (
                <p className="text-sm text-ink-muted" role="status">Cancelling {reviewRows.length} booking{reviewRows.length === 1 ? '' : 's'}. Each booking is confirmed on its own.</p>
              ) : null}
              {statusMessage && phase !== 'processing' ? (
                <p className="text-sm text-ink" role={phase === 'failure' ? 'alert' : 'status'}>{statusMessage}</p>
              ) : null}
              {inventoryNote ? <p className="text-sm text-ink">{inventoryNote}</p> : null}

              <p className="text-sm font-semibold text-ink">{cancellationModeLabel}</p>
              <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
                <SummaryStat label="Bookings" value={String(resultRows.length ? resultCounts.total : reviewRows.length)} />
                <SummaryStat label="Guests" value={String(previewTotals.guests)} />
                <SummaryStat label="Customer refunds" value={formatMoney(previewTotals.refunds, previewTotals.currency)} />
                <SummaryStat label="Supplier fees" value={formatMoney(previewTotals.fees, previewTotals.currency)} />
              </div>

              <section className="rounded-lg border border-black/[0.06] bg-white p-4">
                <h2 className="text-sm font-semibold text-ink">Affected bookings</h2>
                <ul className="mt-2 divide-y divide-black/[0.05]">
                  {reviewRows.map((row) => {
                    const result = resultById.get(row.id);
                    const money = result && !result.ok
                      ? { refundAmount: 0, feeAmount: 0, currency: row.currency }
                      : cancellationMoneyPreview(row, reasonCode);
                    return (
                      <li key={row.id} className="flex flex-wrap items-start justify-between gap-2 py-2.5">
                        <div className="min-w-0">
                          <p className="text-sm font-medium text-ink">{row.guestName}</p>
                          <p className="text-[12px] text-ink-muted">
                            {row.reference} · {row.guests} {row.guests === 1 ? 'guest' : 'guests'} · {formatCancellationDate(row.date)}{row.startHm ? ` · ${row.startHm}` : ''}
                            {row.optionLabel ? ` · ${row.optionLabel}` : ''}
                          </p>
                        </div>
                        <div className="text-right text-[12px] text-ink-muted">
                          <p>Refund <span className="font-medium tabular-nums text-ink">{formatMoney(money.refundAmount, money.currency)}</span></p>
                          <p>Fee <span className="font-medium tabular-nums text-ink">{formatMoney(money.feeAmount, money.currency)}</span></p>
                          {result ? <p>{result.ok ? 'Cancelled' : result.error || 'Not cancelled'} · {notificationLabel(result.notification)}</p> : null}
                        </div>
                      </li>
                    );
                  })}
                </ul>
              </section>

              {paidFlow ? (
                <section className="rounded-lg border border-black/[0.06] bg-white p-4">
                  <h2 className="text-sm font-semibold text-ink">Refund breakdown</h2>
                  <p className="mt-2 text-[13px] text-ink">
                    Customer refunds {formatMoney(previewTotals.refunds, previewTotals.currency)} across {previewTotals.guests} {previewTotals.guests === 1 ? 'guest' : 'guests'}.
                    Supplier fees {formatMoney(previewTotals.fees, previewTotals.currency)}.
                  </p>
                  <p className="mt-2 text-[13px] text-ink"><span className="text-ink-muted">Reason: </span>{supplierCancellationReasonLabel(reasonCode)}</p>
                  <p className="mt-2 text-[13px] text-ink-muted">Guests will see this notice:</p>
                  <p className="mt-1 rounded-md bg-[#f6f7f9] px-3 py-2 text-sm text-ink">{customerFacingCancellationReason(reasonCode)}</p>
                </section>
              ) : null}

              <section className="rounded-lg border border-black/[0.06] bg-white p-4">
                <h2 className="text-sm font-semibold text-ink">What happens after confirmation</h2>
                <ul className="mt-2 list-disc space-y-1 pl-5 text-[13px] leading-snug text-ink">
                  <li>Only the {reviewRows.length} booking{reviewRows.length === 1 ? '' : 's'} in this review will be submitted.</li>
                  <li>A booking added later is not included.</li>
                  <li>{previewTotals.guests} {previewTotals.guests === 1 ? 'guest is' : 'guests are'} released from these bookings. Other bookings on the same departure stay unless you selected them.</li>
                  <li>Before the start, each guest can choose a refund or another date. At or after the start, the refund is submitted automatically.</li>
                  <li>{cancellationModeLabel}. {availabilitySummary}</li>
                </ul>
              </section>

              {phase === 'form' || phase === 'failure' ? (
                <label className="flex items-start gap-2 rounded-lg border border-black/[0.06] bg-white px-4 py-3 text-sm text-ink">
                  <input
                    type="checkbox"
                    className="mt-0.5 h-4 w-4 rounded border-black/30 text-[#073B83]"
                    checked={acknowledged}
                    onChange={(event) => setAcknowledged(event.target.checked)}
                  />
                  <span>I confirm this selection. Only these bookings will be submitted, and a later booking will not be added.</span>
                </label>
              ) : null}
            </>
          ) : null}
        </div>
      </div>

      <footer className="shrink-0 border-t border-black/[0.06] bg-white pb-[max(0.75rem,env(safe-area-inset-bottom))]">
        <div className="mx-auto flex w-full max-w-5xl flex-col gap-2 px-4 py-3 sm:flex-row sm:flex-wrap sm:items-center sm:justify-between sm:px-6">
          <p className="text-center text-[13px] text-ink-muted sm:order-2 sm:min-w-0 sm:flex-1" aria-live="polite">
            {selectionSummary(footerRows.length, footerTotals.guests)}
          </p>
          <div className="flex items-center justify-between gap-2 sm:contents">
          <div className="flex items-center gap-2 sm:order-1">
            <button type="button" className={SECONDARY_BTN} onClick={requestClose} disabled={phase === 'processing'}>
              Exit
            </button>
            {step > 0 && phase === 'form' ? (
              <button type="button" className={SECONDARY_BTN} onClick={() => setStep((value) => value - 1)}>
                Back
              </button>
            ) : null}
          </div>
          {formError && phase !== 'failure' ? <p className="w-full text-sm text-ink sm:order-4 sm:w-auto" role="alert">{formError}</p> : null}
          <div className="flex flex-wrap justify-end gap-2 sm:order-3">
            {step < 2 ? (
              <button
                type="button"
                className={PRIMARY_BTN}
                disabled={continueDisabled}
                onClick={() => {
                  if (step === 0) freezeAndContinue(selectedRows.map((row) => row.id));
                  else {
                    setFormError(null);
                    setStep(2);
                  }
                }}
              >
                Continue
              </button>
            ) : null}
            {step === 2 && (phase === 'form' || phase === 'failure') ? (
              <button
                type="button"
                className={DANGER_BTN}
                disabled={!canSubmit || !acknowledged || (paidFlow && !reasonReady) || confirmOpen}
                onClick={() => setConfirmOpen(true)}
              >
                {phase === 'failure' ? 'Try again' : cancelCountLabel(reviewRows.length)}
              </button>
            ) : null}
            {phase === 'success' || phase === 'partial' ? (
              <button type="button" className={PRIMARY_BTN} onClick={onClose}>Done</button>
            ) : null}
          </div>
          </div>
        </div>
      </footer>

      {confirmOpen ? (
        <CancellationConfirmModal
          phase={phase}
          bookings={reviewRows.length}
          guests={previewTotals.guests}
          refundLabel={formatMoney(previewTotals.refunds, previewTotals.currency)}
          feeLabel={formatMoney(previewTotals.fees, previewTotals.currency)}
          availabilitySummary={`${cancellationModeLabel}. ${availabilitySummary}`}
          succeeded={resultCounts.cancelled}
          failed={resultCounts.notCancelled}
          failedReferences={reviewRows.filter((row) => resultById.get(row.id)?.ok === false).map((row) => row.reference || row.id)}
          error={formError}
          notice={notice}
          onBack={() => {
            if (phase === 'processing') return;
            setConfirmOpen(false);
          }}
          onConfirm={() => void submit()}
          onDone={onClose}
          onViewResults={() => setConfirmOpen(false)}
        />
      ) : null}
    </div>
  );

  if (typeof document === 'undefined') return overlay;
  return createPortal(overlay, document.body);
}

function CancellationConfirmModal({
  phase,
  bookings,
  guests,
  refundLabel,
  feeLabel,
  availabilitySummary,
  succeeded,
  failed,
  failedReferences,
  error,
  notice,
  onBack,
  onConfirm,
  onDone,
  onViewResults,
}: {
  phase: 'form' | 'processing' | 'success' | 'partial' | 'failure';
  bookings: number;
  guests: number;
  refundLabel: string;
  feeLabel: string;
  availabilitySummary: string;
  succeeded: number;
  failed: number;
  failedReferences: string[];
  error: string | null;
  notice: CancellationNotice;
  onBack: () => void;
  onConfirm: () => void;
  onDone: () => void;
  onViewResults: () => void;
}) {
  const title =
    phase === 'processing'
      ? 'Cancelling bookings…'
      : phase === 'success'
        ? 'Cancellation completed'
        : phase === 'partial'
          ? 'Some bookings were not cancelled'
          : phase === 'failure'
            ? 'Cancellation was not completed'
            : 'Confirm cancellation';
  return (
    <div className="fixed inset-0 z-[115] flex items-end justify-center bg-slate-900/40 p-4 sm:items-center">
      <div role="dialog" aria-modal="true" aria-labelledby="cancel-confirm-title" className="w-full max-w-md rounded-xl bg-white p-5 shadow-[0_18px_40px_rgba(15,23,42,0.16)]">
        <h2 id="cancel-confirm-title" className="text-base font-semibold text-ink">{title}</h2>
        {phase === 'form' ? (
          <p className="mt-2 text-sm leading-snug text-ink-muted">
            {`${bookings} ${bookings === 1 ? 'booking' : 'bookings'} · ${guests} ${guests === 1 ? 'guest' : 'guests'}. Customer refunds ${refundLabel}. Supplier fees ${feeLabel}. ${availabilitySummary} This cannot be undone.`}
          </p>
        ) : null}
        {phase === 'processing' ? <p className="mt-2 text-sm text-ink-muted" role="status">Cancelling bookings…</p> : null}
        {phase === 'success' || phase === 'partial' ? (
          <p className="mt-2 text-sm text-ink-muted" role="status">{succeeded} succeeded. {failed} failed.</p>
        ) : null}
        {notice === 'queued' && (phase === 'success' || phase === 'partial') ? (
          <p className="mt-2 text-sm text-ink-muted" role="status">Customer and supplier notifications are being sent.</p>
        ) : null}
        {notice === 'failed' && (phase === 'success' || phase === 'partial') ? (
          <p className="mt-2 text-sm text-amber-800" role="status">Notifications could not be queued. This cancellation is still complete.</p>
        ) : null}
        {phase === 'failure' && error ? <p className="mt-2 text-sm text-ink" role="alert">{error}</p> : null}
        {phase === 'partial' && failedReferences.length ? <p className="mt-2 text-sm text-ink">Not cancelled: {failedReferences.join(', ')}</p> : null}
        <div className="mt-5 flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
          {phase === 'form' || phase === 'failure' ? (
            <button type="button" className={SECONDARY_BTN} onClick={onBack}>Back</button>
          ) : null}
          {phase === 'form' ? (
            <button type="button" className={DANGER_BTN} onClick={onConfirm}>{cancelCountLabel(bookings)}</button>
          ) : null}
          {phase === 'failure' ? (
            <button type="button" className={DANGER_BTN} onClick={onConfirm}>Try again</button>
          ) : null}
          {phase === 'success' || phase === 'partial' ? (
            <>
              <button type="button" className={SECONDARY_BTN} onClick={onViewResults}>View results</button>
              <button type="button" className={PRIMARY_BTN} onClick={onDone}>Done</button>
            </>
          ) : null}
        </div>
      </div>
    </div>
  );
}

function SummaryStat({ label, value }: { label: string; value: string }) {
  return (
    <p className="rounded-lg border border-black/[0.06] bg-white px-3 py-2.5">
      <span className="block text-[12px] text-ink-muted">{label}</span>
      <span className="mt-0.5 block text-base font-semibold tabular-nums text-ink">{value}</span>
    </p>
  );
}
