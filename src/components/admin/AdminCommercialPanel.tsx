import { useCallback, useEffect, useState } from 'react';
import { Loader2, Percent, RefreshCw, Wallet } from 'lucide-react';
import { invokeAdminEdgeFunction } from '../../lib/adminEdgeFunction';
import { isSupabaseConfigured } from '../../lib/supabase';
import { formatMoney } from '../../lib/money';
import { COMMERCIAL_PLANS, formatBpsAsPercent, fromMinorUnits } from '../../lib/commercial-money';
import NoticeCallout from '../NoticeCallout';
import EmptyState from '../EmptyState';
import ConfirmDialog from '../feedback/ConfirmDialog';
import AdminStripeDiscrepancySection from './AdminStripeDiscrepancySection';
import AdminCheckoutAccessPanel from './AdminCheckoutAccessPanel';

type TermsRow = {
  id: string;
  supplier_id: string;
  plan_code: string;
  commission_bps: number;
  payout_cadence: string;
  effective_from: string;
  effective_until: string | null;
  status: string;
  note: string | null;
  created_at?: string;
};

type CommercialGetPayload = {
  current: TermsRow | null;
  history: TermsRow[];
  economicsMinor: { gmv: number; commission: number; supplierEarn: number };
  earningStatusMinor: Record<string, number>;
};

type PayoutPeriodRow = {
  id: string;
  supplier_id: string;
  currency: string;
  cadence: string;
  period_key: string;
  period_start: string;
  period_end: string;
  scheduled_for: string;
  status: string;
  amount_minor: number;
  item_count: number;
  created_at: string;
  paid_at: string | null;
  paid_via?: string | null;
  note: string | null;
  connect_lifecycle?: string | null;
};

type PayoutExceptionRow = {
  id: string;
  supplier_id: string | null;
  payout_period_id: string | null;
  transfer_attempt_id: string | null;
  reason_code: string;
  detail: string | null;
  status: string;
  created_at: string;
};

type PrepareRunRow = {
  id: string;
  triggered_by: string;
  trigger_note: string | null;
  p_now: string;
  utc_day: number;
  auto_prepare_enabled: boolean;
  ok: boolean;
  result: Record<string, unknown> | null;
  error_message: string | null;
  created_at: string;
};

function majorFromMinor(minor: number, currency: string): string {
  return formatMoney(fromMinorUnits(Number(minor) || 0), currency);
}

export default function AdminCommercialPanel() {
  const [supplierId, setSupplierId] = useState('');
  const [loadedId, setLoadedId] = useState('');
  const [detail, setDetail] = useState<CommercialGetPayload | null>(null);
  const [periods, setPeriods] = useState<PayoutPeriodRow[]>([]);
  const [exceptions, setExceptions] = useState<PayoutExceptionRow[]>([]);
  const [prepareRuns, setPrepareRuns] = useState<PrepareRunRow[]>([]);
  const [loading, setLoading] = useState(false);
  const [periodsLoading, setPeriodsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [actionMsg, setActionMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const [plan, setPlan] = useState<'standard' | 'fast'>('standard');
  const [effectiveFrom, setEffectiveFrom] = useState('');
  const [note, setNote] = useState('');
  const [confirmText, setConfirmText] = useState('');

  /** Manual bank completion draft — never used for Stripe Connect payout.paid. */
  const [markPaidPeriodId, setMarkPaidPeriodId] = useState<string | null>(null);
  const [markPaidReference, setMarkPaidReference] = useState('');
  const [markPaidNote, setMarkPaidNote] = useState('');
  const [markPaidConfirm, setMarkPaidConfirm] = useState('');

  /** P8.3 pilot isolation — preview + dry-run authorization only (no READY period). */
  type PilotPreview = {
    ok?: boolean;
    error?: string;
    supplier_display_name?: string | null;
    stripe_connected_account_id?: string | null;
    connect_account_livemode?: boolean | null;
    connect_onboarding_status?: string | null;
    connect_payouts_enabled?: boolean | null;
    selected_public_reference?: string | null;
    amount_minor?: number;
    currency?: string;
    commission_bps?: number | null;
    selected_count?: number;
    excluded_count?: number;
    eligible_other_count?: number;
    expected_period_key?: string;
    blockers?: string[];
    ready_for_prepare_authorization?: boolean;
    pilot_prepare_enabled?: boolean;
    note?: string;
  };
  const [pilotPreview, setPilotPreview] = useState<PilotPreview | null>(null);
  const [pilotConfirmRef, setPilotConfirmRef] = useState('');
  const [pilotConfirmAmount, setPilotConfirmAmount] = useState('');
  const [pilotDryRunMsg, setPilotDryRunMsg] = useState<string | null>(null);

  const loadPeriods = useCallback(async () => {
    if (!isSupabaseConfigured()) return;
    setPeriodsLoading(true);
    try {
      const [periodsData, exceptionsData, prepareRunsData] = await Promise.all([
        invokeAdminEdgeFunction<{ items: PayoutPeriodRow[] }>({
          action: 'payout_periods_list',
        }),
        invokeAdminEdgeFunction<{ items: PayoutExceptionRow[] }>({
          action: 'payout_exceptions_list',
        }).catch(() => ({ items: [] as PayoutExceptionRow[] })),
        invokeAdminEdgeFunction<{ items: PrepareRunRow[] }>({
          action: 'prepare_runs_list',
        }).catch(() => ({ items: [] as PrepareRunRow[] })),
      ]);
      setPeriods(Array.isArray(periodsData.items) ? periodsData.items : []);
      setExceptions(Array.isArray(exceptionsData.items) ? exceptionsData.items : []);
      setPrepareRuns(Array.isArray(prepareRunsData.items) ? prepareRunsData.items : []);
    } catch {
      setPeriods([]);
      setExceptions([]);
      setPrepareRuns([]);
    } finally {
      setPeriodsLoading(false);
    }
  }, []);

  const resolveException = async (id: string) => {
    setBusy(true);
    setActionMsg(null);
    try {
      await invokeAdminEdgeFunction({
        action: 'payout_exception_resolve',
        payoutExceptionId: id,
        exceptionStatus: 'resolved',
      });
      setActionMsg('Exception resolved (does not unblock other suppliers’ payouts).');
      await loadPeriods();
    } catch (e) {
      setActionMsg(e instanceof Error ? e.message : 'Could not resolve exception');
    } finally {
      setBusy(false);
    }
  };

  const loadSupplier = useCallback(async (id: string) => {
    const sid = id.trim();
    if (!sid) {
      setError('Enter a supplier user ID.');
      return;
    }
    setLoading(true);
    setError(null);
    setActionMsg(null);
    try {
      const data = await invokeAdminEdgeFunction<CommercialGetPayload>({
        action: 'commercial_terms_get',
        supplierId: sid,
      });
      setDetail(data);
      setLoadedId(sid);
      if (data.current?.plan_code === 'fast') setPlan('fast');
      else setPlan('standard');
    } catch (e) {
      setDetail(null);
      setLoadedId('');
      setError(e instanceof Error ? e.message : 'Could not load commercial terms');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (isSupabaseConfigured()) void loadPeriods();
  }, [loadPeriods]);

  const applyTerms = async () => {
    if (!loadedId) {
      setActionMsg('Load a supplier first.');
      return;
    }
    if (confirmText.trim().toUpperCase() !== 'CONFIRM') {
      setActionMsg('Type CONFIRM to apply commercial terms.');
      return;
    }
    setBusy(true);
    setActionMsg(null);
    try {
      const def = COMMERCIAL_PLANS[plan];
      const effectiveIso = effectiveFrom.trim()
        ? new Date(effectiveFrom).toISOString()
        : undefined;
      await invokeAdminEdgeFunction({
        action: 'commercial_terms_set',
        supplierId: loadedId,
        commercialPlanCode: plan,
        commercialCommissionBps: def.commissionBps,
        commercialPayoutCadence: def.payoutCadence,
        commercialEffectiveFrom: effectiveIso,
        commercialNote: note.trim() || undefined,
        commercialConfirm: true,
      });
      setActionMsg(`Applied ${def.label} (${formatBpsAsPercent(def.commissionBps)}).`);
      setConfirmText('');
      setNote('');
      await loadSupplier(loadedId);
    } catch (e) {
      setActionMsg(e instanceof Error ? e.message : 'Could not set terms');
    } finally {
      setBusy(false);
    }
  };

  const prepareDue = async () => {
    if (!loadedId) {
      setActionMsg('Load a supplier first. Preparation runs for that supplier only.');
      return;
    }
    setBusy(true);
    setActionMsg(null);
    try {
      const data = await invokeAdminEdgeFunction<{
        ok?: boolean;
        periods_touched?: number;
        items_included?: number;
        settled_zero_periods?: number;
      }>({ action: 'prepare_due_payouts', supplierId: loadedId });
      setActionMsg(
        `Prepared this supplier only: ${data.periods_touched ?? 0} period(s), ${data.items_included ?? 0} earning item(s), ${data.settled_zero_periods ?? 0} settled at zero. No bank transfer.`
      );
      await loadPeriods();
    } catch (e) {
      setActionMsg(e instanceof Error ? e.message : 'Prepare failed');
    } finally {
      setBusy(false);
    }
  };

  const loadPilotPreview = async () => {
    setBusy(true);
    setPilotDryRunMsg(null);
    setActionMsg(null);
    try {
      const data = await invokeAdminEdgeFunction<PilotPreview>({
        action: 'pilot_payout_preview',
        pilotLabel: 'p81_rn_first_live',
      });
      setPilotPreview(data);
      if (data.selected_public_reference) setPilotConfirmRef(data.selected_public_reference);
      if (data.amount_minor != null) setPilotConfirmAmount(String(data.amount_minor));
      setActionMsg(
        data.ok
          ? 'Pilot preview loaded (read-only — no earnings reserved).'
          : `Pilot preview failed: ${data.error ?? 'unknown'}`
      );
    } catch (e) {
      setPilotPreview(null);
      setActionMsg(e instanceof Error ? e.message : 'Pilot preview failed');
    } finally {
      setBusy(false);
    }
  };

  const authorizePilotDryRun = async () => {
    const ref = pilotConfirmRef.trim();
    const amount = Number(pilotConfirmAmount);
    if (!ref || !Number.isFinite(amount) || amount <= 0) {
      setPilotDryRunMsg('Enter exact booking reference and amount (minor units) to authorize dry-run.');
      return;
    }
    setBusy(true);
    setPilotDryRunMsg(null);
    try {
      const data = await invokeAdminEdgeFunction<{
        ok?: boolean;
        dry_run?: boolean;
        allocated?: boolean;
        error?: string;
        note?: string;
        eligible_other_count?: number;
        would_amount_minor?: number;
      }>({
        action: 'pilot_payout_prepare',
        pilotLabel: 'p81_rn_first_live',
        pilotConfirmBookingRef: ref,
        pilotConfirmAmountMinor: amount,
        pilotDryRun: true,
      });
      setPilotDryRunMsg(
        data.ok
          ? `Dry-run authorized: would allocate €${((data.would_amount_minor ?? amount) / 100).toFixed(2)} only; reject ${data.eligible_other_count ?? '?'} other eligible. READY period NOT created.`
          : `Dry-run rejected: ${data.error ?? 'unknown'}`
      );
    } catch (e) {
      setPilotDryRunMsg(e instanceof Error ? e.message : 'Pilot dry-run failed');
    } finally {
      setBusy(false);
    }
  };

  const openMarkPaid = (periodId: string) => {
    setMarkPaidPeriodId(periodId);
    setMarkPaidReference('');
    setMarkPaidNote('');
    setMarkPaidConfirm('');
    setActionMsg(null);
  };

  const cancelMarkPaid = () => {
    setMarkPaidPeriodId(null);
    setMarkPaidReference('');
    setMarkPaidNote('');
    setMarkPaidConfirm('');
  };

  const markPaid = async () => {
    if (!markPaidPeriodId) return;
    const paymentReference = markPaidReference.trim();
    if (paymentReference.length < 4) {
      setActionMsg('Payment reference required (bank transfer ID, statement ref, or remittance note).');
      return;
    }
    if (/^po_/i.test(paymentReference) || /^stripe_connect/i.test(paymentReference)) {
      setActionMsg(
        'Do not enter a Stripe payout id here. Manual mark-paid records a bank payment only — Connect bank confirmation comes from payout.paid webhooks.'
      );
      return;
    }
    if (markPaidConfirm.trim().toUpperCase() !== 'CONFIRM MANUAL BANK') {
      setActionMsg('Type CONFIRM MANUAL BANK to record a manual bank payout (not a Stripe Connect payout).');
      return;
    }
    setBusy(true);
    setActionMsg(null);
    try {
      await invokeAdminEdgeFunction({
        action: 'mark_payout_period_paid',
        payoutPeriodId: markPaidPeriodId,
        payoutPaymentReference: paymentReference,
        payoutNote:
          markPaidNote.trim() ||
          'Manual bank payout recorded via admin commercial panel (not Stripe Connect)',
      });
      setActionMsg('Manual bank payout recorded on period (paid_via=manual_admin). No Stripe money movement.');
      cancelMarkPaid();
      await loadPeriods();
      if (loadedId) await loadSupplier(loadedId);
    } catch (e) {
      setActionMsg(e instanceof Error ? e.message : 'Could not mark paid');
    } finally {
      setBusy(false);
    }
  };

  const econ = detail?.economicsMinor;
  const status = detail?.earningStatusMinor ?? {};

  return (
    <div className="space-y-4">
      <AdminCheckoutAccessPanel />
      <div className="tv-card p-4 sm:p-5">
        <div className="flex items-start gap-3 mb-3">
          <div className="w-9 h-9 rounded-lg bg-finland/10 flex items-center justify-center shrink-0">
            <Percent className="w-4 h-4 text-finland" aria-hidden />
          </div>
          <div className="flex-1 min-w-0">
            <h2 className="font-display text-lg text-ink tracking-tight">Commercial terms & payouts</h2>
            <p className="text-sm text-ink-muted mt-1 leading-relaxed">
              STANDARD 15% monthly · FAST 18% twice-monthly. Changing terms requires CONFIRM and an effective
              date. Preparation creates READY periods only — no bank transfer.
            </p>
          </div>
        </div>

        <div className="flex flex-wrap gap-2 items-end">
          <label className="block min-w-[16rem] flex-1">
            <span className="text-xs font-medium text-ink-muted">Supplier user ID</span>
            <input
              type="text"
              value={supplierId}
              onChange={(e) => setSupplierId(e.target.value)}
              className="tv-input mt-1 w-full text-sm font-mono"
              placeholder="uuid"
            />
          </label>
          <button
            type="button"
            onClick={() => void loadSupplier(supplierId)}
            disabled={loading || !isSupabaseConfigured()}
            className="tv-btn-secondary text-sm inline-flex items-center gap-2 disabled:opacity-50"
          >
            {loading ? <Loader2 className="w-4 h-4 animate-spin" aria-hidden /> : <RefreshCw className="w-4 h-4" aria-hidden />}
            Load terms
          </button>
          <button
            type="button"
            onClick={() => void prepareDue()}
            disabled={busy || !loadedId || !isSupabaseConfigured()}
            className="tv-btn-secondary text-sm disabled:opacity-50"
          >
            Prepare due payouts
          </button>
          <button
            type="button"
            onClick={() => void loadPilotPreview()}
            disabled={busy || !isSupabaseConfigured()}
            className="tv-btn-secondary text-sm disabled:opacity-50"
          >
            Pilot preview
          </button>
        </div>

        {error ? (
          <div className="mt-4">
            <NoticeCallout title="Could not load" tone="danger">
              {error}
            </NoticeCallout>
          </div>
        ) : null}
        {actionMsg ? (
          <div className="mt-4">
            <NoticeCallout title="Commercial action" tone="success">
              {actionMsg}
            </NoticeCallout>
          </div>
        ) : null}

        {pilotPreview ? (
          <div className="mt-4 rounded-lg border border-black/[0.08] bg-black/[0.02] p-4 space-y-3">
            <p className="text-[11px] uppercase tracking-[0.14em] text-ink-faint">
              P8.3 pilot isolation preview · read-only
            </p>
            {!pilotPreview.ok ? (
              <p className="text-sm text-red-700">{pilotPreview.error ?? 'Preview failed'}</p>
            ) : (
              <>
                <dl className="grid grid-cols-2 sm:grid-cols-3 gap-3 text-sm">
                  <div>
                    <dt className="text-[10px] uppercase tracking-[0.12em] text-ink-faint">Supplier</dt>
                    <dd className="mt-0.5 font-semibold">{pilotPreview.supplier_display_name ?? '—'}</dd>
                  </div>
                  <div>
                    <dt className="text-[10px] uppercase tracking-[0.12em] text-ink-faint">LIVE Connect</dt>
                    <dd className="mt-0.5 font-mono text-xs">
                      {pilotPreview.stripe_connected_account_id ?? '—'}
                      {pilotPreview.connect_account_livemode === true ? ' · LIVE' : ''}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-[10px] uppercase tracking-[0.12em] text-ink-faint">Selected booking</dt>
                    <dd className="mt-0.5 font-semibold">{pilotPreview.selected_public_reference ?? '—'}</dd>
                  </div>
                  <div>
                    <dt className="text-[10px] uppercase tracking-[0.12em] text-ink-faint">Commission</dt>
                    <dd className="mt-0.5 tabular-nums">
                      {pilotPreview.commission_bps != null
                        ? formatBpsAsPercent(pilotPreview.commission_bps)
                        : '—'}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-[10px] uppercase tracking-[0.12em] text-ink-faint">Supplier payout</dt>
                    <dd className="mt-0.5 font-semibold tabular-nums">
                      {majorFromMinor(pilotPreview.amount_minor ?? 0, pilotPreview.currency ?? 'EUR')}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-[10px] uppercase tracking-[0.12em] text-ink-faint">Expected period</dt>
                    <dd className="mt-0.5 font-mono text-xs">{pilotPreview.expected_period_key ?? '—'}</dd>
                  </div>
                  <div>
                    <dt className="text-[10px] uppercase tracking-[0.12em] text-ink-faint">Selected / excluded</dt>
                    <dd className="mt-0.5 tabular-nums">
                      {pilotPreview.selected_count ?? 0} / {pilotPreview.excluded_count ?? 0}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-[10px] uppercase tracking-[0.12em] text-ink-faint">Other eligible (unallocated)</dt>
                    <dd className="mt-0.5 tabular-nums">{pilotPreview.eligible_other_count ?? 0}</dd>
                  </div>
                  <div>
                    <dt className="text-[10px] uppercase tracking-[0.12em] text-ink-faint">Connect status</dt>
                    <dd className="mt-0.5 text-xs">
                      {pilotPreview.connect_onboarding_status ?? '—'}
                      {pilotPreview.connect_payouts_enabled ? ' · payouts on' : ' · payouts off'}
                    </dd>
                  </div>
                </dl>
                {Array.isArray(pilotPreview.blockers) && pilotPreview.blockers.length > 0 ? (
                  <NoticeCallout title="Safety blockers" tone="danger">
                    {pilotPreview.blockers.join(', ')}
                  </NoticeCallout>
                ) : (
                  <p className="text-xs text-ink-muted">No safety blockers on preview gates.</p>
                )}
                <p className="text-xs text-ink-muted">
                  Preview is not authorization. Confirm exact booking ref + amount for dry-run only.
                  Live READY preparation stays disabled (pilot_prepare_enabled=
                  {pilotPreview.pilot_prepare_enabled ? '1' : '0'}).
                </p>
                <div className="flex flex-wrap gap-2 items-end">
                  <label className="block min-w-[10rem]">
                    <span className="text-xs font-medium text-ink-muted">Confirm booking ref</span>
                    <input
                      type="text"
                      value={pilotConfirmRef}
                      onChange={(e) => setPilotConfirmRef(e.target.value)}
                      className="tv-input mt-1 w-full text-sm font-mono"
                      placeholder="TV-…"
                    />
                  </label>
                  <label className="block min-w-[8rem]">
                    <span className="text-xs font-medium text-ink-muted">Confirm amount (minor)</span>
                    <input
                      type="text"
                      value={pilotConfirmAmount}
                      onChange={(e) => setPilotConfirmAmount(e.target.value)}
                      className="tv-input mt-1 w-full text-sm font-mono"
                      placeholder="8500"
                    />
                  </label>
                  <button
                    type="button"
                    onClick={() => void authorizePilotDryRun()}
                    disabled={busy || !isSupabaseConfigured()}
                    className="tv-btn-secondary text-sm disabled:opacity-50"
                  >
                    Authorize dry-run (no READY)
                  </button>
                </div>
                {pilotDryRunMsg ? (
                  <p className="text-sm text-ink-muted">{pilotDryRunMsg}</p>
                ) : null}
              </>
            )}
          </div>
        ) : null}
      </div>

      {detail ? (
        <div className="tv-card p-4 sm:p-5 space-y-4">
          <div>
            <p className="text-[11px] uppercase tracking-[0.14em] text-ink-faint">Current plan</p>
            {detail.current ? (
              <p className="mt-1 font-display text-xl text-ink tracking-tight">
                {detail.current.plan_code.toUpperCase()} ·{' '}
                {formatBpsAsPercent(detail.current.commission_bps)} ·{' '}
                {detail.current.payout_cadence === 'semimonthly' ? 'Twice-monthly' : 'Monthly'}
              </p>
            ) : (
              <p className="mt-1 text-sm text-ink-muted">No active terms (legacy until assigned).</p>
            )}
            {detail.current ? (
              <p className="mt-1 text-xs text-ink-muted">
                Effective since {new Date(detail.current.effective_from).toLocaleString()}
                {detail.current.note ? ` · ${detail.current.note}` : ''}
              </p>
            ) : null}
          </div>

          <dl className="grid grid-cols-2 sm:grid-cols-3 gap-3 border-t border-black/[0.06] pt-4">
            <div>
              <dt className="text-[10px] uppercase tracking-[0.12em] text-ink-faint">GMV (remaining)</dt>
              <dd className="mt-0.5 text-sm font-semibold tabular-nums">
                {formatMoney(fromMinorUnits(econ?.gmv ?? 0), 'EUR')}
              </dd>
            </div>
            <div>
              <dt className="text-[10px] uppercase tracking-[0.12em] text-ink-faint">Platform commission</dt>
              <dd className="mt-0.5 text-sm font-semibold tabular-nums">
                {formatMoney(fromMinorUnits(econ?.commission ?? 0), 'EUR')}
              </dd>
            </div>
            <div>
              <dt className="text-[10px] uppercase tracking-[0.12em] text-ink-faint">Supplier earnings</dt>
              <dd className="mt-0.5 text-sm font-semibold tabular-nums">
                {formatMoney(fromMinorUnits(econ?.supplierEarn ?? 0), 'EUR')}
              </dd>
            </div>
            <div>
              <dt className="text-[10px] uppercase tracking-[0.12em] text-ink-faint">Pending</dt>
              <dd className="mt-0.5 text-sm font-semibold tabular-nums">
                {formatMoney(fromMinorUnits(status.pending ?? 0), 'EUR')}
              </dd>
            </div>
            <div>
              <dt className="text-[10px] uppercase tracking-[0.12em] text-ink-faint">Eligible</dt>
              <dd className="mt-0.5 text-sm font-semibold tabular-nums">
                {formatMoney(fromMinorUnits(status.eligible ?? 0), 'EUR')}
              </dd>
            </div>
            <div>
              <dt className="text-[10px] uppercase tracking-[0.12em] text-ink-faint">Paid</dt>
              <dd className="mt-0.5 text-sm font-semibold tabular-nums">
                {formatMoney(fromMinorUnits(status.paid ?? 0), 'EUR')}
              </dd>
            </div>
          </dl>
          <p className="text-xs text-ink-faint">
            Economics above sum remaining snapshot minors for this supplier (multi-currency not blended in UI —
            EUR label is display-only when mixed).
          </p>

          <div className="border-t border-black/[0.06] pt-4 space-y-3">
            <h3 className="font-display text-base text-ink">Change commercial terms</h3>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <label className="block">
                <span className="text-xs font-medium text-ink-muted">Plan</span>
                <select
                  value={plan}
                  onChange={(e) => setPlan(e.target.value as 'standard' | 'fast')}
                  className="tv-input mt-1 w-full text-sm"
                >
                  <option value="standard">STANDARD — 15% · Monthly (1st)</option>
                  <option value="fast">FAST — 18% · Twice-monthly (1st & 15th)</option>
                </select>
              </label>
              <label className="block">
                <span className="text-xs font-medium text-ink-muted">Effective from (optional ISO)</span>
                <input
                  type="datetime-local"
                  value={effectiveFrom}
                  onChange={(e) => setEffectiveFrom(e.target.value)}
                  className="tv-input mt-1 w-full text-sm"
                />
              </label>
              <label className="block sm:col-span-2">
                <span className="text-xs font-medium text-ink-muted">Internal note</span>
                <input
                  type="text"
                  value={note}
                  onChange={(e) => setNote(e.target.value)}
                  className="tv-input mt-1 w-full text-sm"
                  maxLength={2000}
                />
              </label>
              <label className="block sm:col-span-2">
                <span className="text-xs font-medium text-ink-muted">Type CONFIRM to apply</span>
                <input
                  type="text"
                  value={confirmText}
                  onChange={(e) => setConfirmText(e.target.value)}
                  className="tv-input mt-1 w-full text-sm"
                  autoComplete="off"
                />
              </label>
            </div>
            <button
              type="button"
              onClick={() => void applyTerms()}
              disabled={busy}
              className="tv-btn-primary text-sm disabled:opacity-50"
            >
              Apply terms (audit recorded)
            </button>
          </div>

          {detail.history.length > 0 ? (
            <div className="border-t border-black/[0.06] pt-4">
              <h3 className="font-display text-base text-ink mb-2">Terms history</h3>
              <ul className="space-y-2 text-sm">
                {detail.history.map((h) => (
                  <li key={h.id} className="text-ink-muted">
                    <span className="font-medium text-ink">{h.plan_code}</span> ·{' '}
                    {formatBpsAsPercent(h.commission_bps)} · {h.payout_cadence} · {h.status}
                    <span className="text-ink-faint">
                      {' '}
                      · from {new Date(h.effective_from).toLocaleDateString()}
                      {h.effective_until
                        ? ` → ${new Date(h.effective_until).toLocaleDateString()}`
                        : ' → open'}
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
        </div>
      ) : null}

      <AdminStripeDiscrepancySection />

      <div className="tv-card p-4 sm:p-5">
        <div className="flex items-start gap-3 mb-3">
          <div className="w-9 h-9 rounded-lg bg-finland/10 flex items-center justify-center shrink-0">
            <Wallet className="w-4 h-4 text-finland" aria-hidden />
          </div>
          <div className="flex-1 min-w-0">
            <h2 className="font-display text-lg text-ink tracking-tight">Payout periods</h2>
            <p className="text-sm text-ink-muted mt-1">
              READY / PAID preparation ledger. Mark paid records a manual bank payment only — it never
              confirms Stripe Connect transfers or bank payouts.
            </p>
          </div>
          <button
            type="button"
            onClick={() => void loadPeriods()}
            disabled={periodsLoading}
            className="tv-btn-ghost text-sm"
          >
            Refresh
          </button>
        </div>

        {markPaidPeriodId ? (
          <div className="mb-4 rounded-lg border border-black/[0.08] bg-black/[0.02] p-4 space-y-3">
            <p className="text-sm font-medium text-ink">Record manual bank payment</p>
            <p className="text-xs text-ink-muted leading-relaxed">
              Requires a real bank remittance reference. Stripe Connect payout confirmation is webhook-only (
              <code className="text-[11px]">payout.paid</code> → <code className="text-[11px]">paid_via=stripe_connect_payout</code>
              ). Gated by <code className="text-[11px]">payout_execution_enabled</code>.
            </p>
            <label className="block">
              <span className="text-xs font-medium text-ink-muted">Payment reference</span>
              <input
                type="text"
                value={markPaidReference}
                onChange={(e) => setMarkPaidReference(e.target.value)}
                className="tv-input mt-1 w-full text-sm font-mono"
                placeholder="Bank transfer / remittance ID"
                autoComplete="off"
              />
            </label>
            <label className="block">
              <span className="text-xs font-medium text-ink-muted">Note (optional)</span>
              <input
                type="text"
                value={markPaidNote}
                onChange={(e) => setMarkPaidNote(e.target.value)}
                className="tv-input mt-1 w-full text-sm"
                placeholder="Operator note"
              />
            </label>
            <label className="block">
              <span className="text-xs font-medium text-ink-muted">Type CONFIRM MANUAL BANK</span>
              <input
                type="text"
                value={markPaidConfirm}
                onChange={(e) => setMarkPaidConfirm(e.target.value)}
                className="tv-input mt-1 w-full text-sm font-mono"
                placeholder="CONFIRM MANUAL BANK"
                autoComplete="off"
              />
            </label>
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => void markPaid()}
                disabled={busy}
                className="tv-btn-secondary text-sm disabled:opacity-50"
              >
                Record manual bank paid
              </button>
              <button type="button" onClick={cancelMarkPaid} disabled={busy} className="tv-btn-ghost text-sm">
                Cancel
              </button>
            </div>
          </div>
        ) : null}

        {!periodsLoading && periods.length === 0 ? (
          <EmptyState
            icon={Wallet}
            title="No payout periods yet"
            body="Run Prepare due payouts on a run day (1st / 15th) after earnings are eligible."
          />
        ) : (
          <ul className="divide-y divide-black/[0.06]">
            {periods.map((p) => (
              <li key={p.id} className="py-3 flex flex-wrap items-center justify-between gap-2">
                <div className="min-w-0">
                  <p className="text-sm font-medium text-ink">
                    {p.status.toUpperCase()} · {majorFromMinor(p.amount_minor, p.currency)} · {p.item_count}{' '}
                    booking{p.item_count === 1 ? '' : 's'}
                    {p.paid_via ? (
                      <span className="text-xs font-normal text-ink-muted"> · via {p.paid_via}</span>
                    ) : null}
                    {p.connect_lifecycle ? (
                      <span className="text-xs font-normal text-ink-muted"> · {p.connect_lifecycle}</span>
                    ) : null}
                  </p>
                  <p className="text-xs text-ink-muted font-mono mt-0.5">
                    {p.supplier_id.slice(0, 8)}… · {p.period_key} · {p.cadence} · {p.currency}
                  </p>
                </div>
                {p.status === 'ready' ? (
                  <button
                    type="button"
                    onClick={() => openMarkPaid(p.id)}
                    disabled={busy || markPaidPeriodId !== null}
                    className="tv-btn-secondary text-sm disabled:opacity-50"
                  >
                    Record manual bank paid
                  </button>
                ) : null}
              </li>
            ))}
          </ul>
        )}
      </div>

      <div className="tv-card p-4 sm:p-5 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="font-display text-lg text-ink tracking-tight">Prepare audit trail</h2>
          <button
            type="button"
            onClick={() => void loadPeriods()}
            disabled={periodsLoading || !isSupabaseConfigured()}
            className="tv-btn-ghost text-sm disabled:opacity-50"
          >
            Refresh
          </button>
        </div>
        <p className="text-sm text-ink-muted">
          Every preparation attempt (scheduler, admin, or manual) is logged. Preparation never initiates a bank
          transfer. Auto-prepare stays behind <code className="text-xs">payout_auto_prepare_enabled</code>.
        </p>
        {prepareRuns.length === 0 ? (
          <p className="text-sm text-ink-muted">No prepare runs recorded yet.</p>
        ) : (
          <ul className="divide-y divide-black/[0.06]">
            {prepareRuns.slice(0, 20).map((run) => (
              <li key={run.id} className="py-3">
                <p className="text-sm font-medium text-ink">
                  {run.ok ? 'OK' : 'FAILED'} · {run.triggered_by} · UTC day {run.utc_day}
                  {run.auto_prepare_enabled ? ' · auto-flag on' : ''}
                </p>
                <p className="text-xs text-ink-muted mt-0.5">
                  {new Date(run.created_at).toLocaleString()}
                  {run.trigger_note ? ` · ${run.trigger_note}` : ''}
                  {run.error_message ? ` · ${run.error_message}` : ''}
                </p>
                {run.result && typeof run.result === 'object' ? (
                  <p className="text-xs font-mono text-ink-faint mt-1 truncate">
                    periods={String((run.result as { periods_touched?: number }).periods_touched ?? '—')}
                    {' · '}
                    items={String((run.result as { items_included?: number }).items_included ?? '—')}
                    {' · '}
                    below_threshold=
                    {String((run.result as { skipped_below_threshold?: number }).skipped_below_threshold ?? '—')}
                  </p>
                ) : null}
              </li>
            ))}
          </ul>
        )}
      </div>

      <div className="tv-card p-4 sm:p-5 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="font-display text-lg text-ink tracking-tight">Payout exceptions</h2>
          <button
            type="button"
            onClick={() => void loadPeriods()}
            disabled={periodsLoading || !isSupabaseConfigured()}
            className="tv-btn-ghost text-sm disabled:opacity-50"
          >
            Refresh
          </button>
        </div>
        <p className="text-sm text-ink-muted">
          Open Connect transfer / bank payout exceptions. Resolving one supplier does not pause others.
          Routine TEST transfers never require admin approval.
        </p>
        {exceptions.length === 0 ? (
          <p className="text-sm text-ink-muted">No open exceptions.</p>
        ) : (
          <ul className="divide-y divide-black/[0.06] border border-black/[0.06] rounded-lg overflow-hidden">
            {exceptions.map((ex) => (
              <li key={ex.id} className="flex flex-wrap items-start justify-between gap-3 px-3 py-2.5 text-sm">
                <div className="min-w-0">
                  <p className="font-semibold text-ink">{ex.reason_code}</p>
                  <p className="text-xs text-ink-muted mt-0.5">
                    {ex.supplier_id ? `Supplier ${ex.supplier_id.slice(0, 8)}…` : 'Platform'}
                    {ex.payout_period_id ? ` · period ${ex.payout_period_id.slice(0, 8)}…` : ''}
                    {' · '}
                    {new Date(ex.created_at).toLocaleString()}
                  </p>
                  {ex.detail ? <p className="text-xs text-ink-muted mt-1 break-all">{ex.detail}</p> : null}
                </div>
                <button
                  type="button"
                  className="tv-btn-secondary text-xs shrink-0 disabled:opacity-50"
                  disabled={busy}
                  onClick={() => void resolveException(ex.id)}
                >
                  Resolve
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>

      <TourPaymentLedgerReconcile />

      <TourPayoutReadiness />

      <BookingFinancialInvestigation />
    </div>
  );
}

type TourReconcileRow = {
  booking_id?: string;
  public_reference?: string | null;
  payment_status?: string | null;
  currency?: string | null;
  amount_paid_major?: number | null;
  amount_paid_minor?: number | null;
  checkout_session_id?: string | null;
  payment_intent_id?: string | null;
  gross_minor?: number | null;
  commission_minor?: number | null;
  supplier_minor?: number | null;
  earning_status?: string | null;
  earning_amount_minor?: number | null;
  latest_stripe_refund_id?: string | null;
  flags?: string[];
  reconciliation_status?: string;
};

type TourReconcilePayload = {
  ok?: boolean;
  error?: string;
  row_count?: number;
  discrepancy_count?: number;
  generated_at?: string;
  rows?: TourReconcileRow[];
};

function TourPaymentLedgerReconcile() {
  const [onlyDisc, setOnlyDisc] = useState(true);
  const [bookingFilter, setBookingFilter] = useState('');
  const [data, setData] = useState<TourReconcilePayload | null>(null);
  const [loading, setLoading] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);

  const run = async () => {
    setLoading(true);
    setMsg(null);
    try {
      const payload = await invokeAdminEdgeFunction<TourReconcilePayload>({
        action: 'tour_payment_ledger_reconcile',
        reconcileLimit: 100,
        reconcileOnlyDiscrepancies: onlyDisc,
        reconcileBookingId: bookingFilter.trim() || undefined,
      });
      setData(payload);
      if (!payload.ok) setMsg(payload.error ?? 'Reconcile failed');
    } catch (e) {
      setData(null);
      setMsg(e instanceof Error ? e.message : 'Reconcile failed');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="rounded-2xl border border-border bg-surface p-5 space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="font-display text-lg text-ink tracking-tight">Tour payment ledger reconcile</h2>
          <p className="text-sm text-ink-muted mt-1">
            Read-only Tour check across Stripe payment refs, gross/commission/supplier split, and
            earnings. Flags discrepancies — does not change financial records.
          </p>
        </div>
        <button
          type="button"
          className="tv-btn-primary text-sm inline-flex items-center gap-2 disabled:opacity-50"
          disabled={loading || !isSupabaseConfigured}
          onClick={() => void run()}
        >
          {loading ? <Loader2 className="w-4 h-4 animate-spin" /> : <RefreshCw className="w-4 h-4" />}
          Run report
        </button>
      </div>

      <div className="flex flex-wrap items-end gap-3">
        <label className="text-sm text-ink space-y-1">
          <span className="text-ink-muted">Booking ID (optional)</span>
          <input
            className="tv-input block min-w-[16rem]"
            value={bookingFilter}
            onChange={(e) => setBookingFilter(e.target.value)}
            placeholder="uuid"
          />
        </label>
        <label className="inline-flex items-center gap-2 text-sm text-ink">
          <input
            type="checkbox"
            checked={onlyDisc}
            onChange={(e) => setOnlyDisc(e.target.checked)}
          />
          Discrepancies only
        </label>
      </div>

      {msg ? (
        <NoticeCallout title="Tour reconcile" tone="warn">
          {msg}
        </NoticeCallout>
      ) : null}

      {data?.ok ? (
        <div className="space-y-3">
          <p className="text-sm text-ink-muted">
            Rows {data.row_count ?? 0} · discrepancies {data.discrepancy_count ?? 0}
            {data.generated_at ? ` · ${data.generated_at}` : ''}
          </p>
          {(data.rows ?? []).length === 0 ? (
            <EmptyState title="No rows" body="No Tour discrepancies matched this filter." />
          ) : (
            <div className="overflow-x-auto">
              <table className="min-w-full text-left text-xs">
                <thead className="text-ink-muted border-b border-border">
                  <tr>
                    <th className="py-2 pr-3 font-medium">Ref</th>
                    <th className="py-2 pr-3 font-medium">Pay</th>
                    <th className="py-2 pr-3 font-medium">Stripe</th>
                    <th className="py-2 pr-3 font-medium">Gross / Comm / Net</th>
                    <th className="py-2 pr-3 font-medium">Earning</th>
                    <th className="py-2 pr-3 font-medium">Refund</th>
                    <th className="py-2 pr-3 font-medium">Status</th>
                    <th className="py-2 font-medium">Flags</th>
                  </tr>
                </thead>
                <tbody>
                  {(data.rows ?? []).map((row) => {
                    const disc = row.reconciliation_status === 'discrepancy';
                    return (
                      <tr
                        key={row.booking_id}
                        className={`border-b border-border/70 ${disc ? 'bg-amber-50/60' : ''}`}
                      >
                        <td className="py-2 pr-3 align-top">
                          <div className="font-medium text-ink">{row.public_reference ?? '—'}</div>
                          <div className="text-[10px] text-ink-muted break-all">{row.booking_id}</div>
                        </td>
                        <td className="py-2 pr-3 align-top">
                          <div>{row.payment_status ?? '—'}</div>
                          <div className="text-ink-muted">
                            {formatMoney(
                              typeof row.amount_paid_minor === 'number'
                                ? fromMinorUnits(row.amount_paid_minor)
                                : Number(row.amount_paid_major ?? 0),
                              row.currency ?? 'EUR'
                            )}
                          </div>
                        </td>
                        <td className="py-2 pr-3 align-top text-[10px] break-all max-w-[10rem]">
                          <div>{row.payment_intent_id ?? '—'}</div>
                          <div className="text-ink-muted">{row.checkout_session_id ?? ''}</div>
                        </td>
                        <td className="py-2 pr-3 align-top whitespace-nowrap">
                          {typeof row.gross_minor === 'number'
                            ? `${row.gross_minor} / ${row.commission_minor ?? '—'} / ${row.supplier_minor ?? '—'}`
                            : '—'}
                        </td>
                        <td className="py-2 pr-3 align-top">
                          <div>{row.earning_status ?? '—'}</div>
                          <div className="text-ink-muted">{row.earning_amount_minor ?? '—'}</div>
                        </td>
                        <td className="py-2 pr-3 align-top text-[10px] break-all max-w-[8rem]">
                          {row.latest_stripe_refund_id ?? '—'}
                        </td>
                        <td className="py-2 pr-3 align-top font-medium">
                          {disc ? (
                            <span className="text-amber-800">discrepancy</span>
                          ) : (
                            <span className="text-emerald-700">ok</span>
                          )}
                        </td>
                        <td className="py-2 align-top">
                          {(row.flags ?? []).length ? (
                            <ul className="space-y-0.5">
                              {(row.flags ?? []).map((f) => (
                                <li key={f} className="text-amber-900">
                                  {f}
                                </li>
                              ))}
                            </ul>
                          ) : (
                            '—'
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      ) : null}
    </div>
  );
}

type TourPayoutReadinessSupplier = {
  supplier_id?: string;
  currency?: string;
  total_earned_minor?: number;
  pending_not_eligible_minor?: number;
  eligible_for_payout_minor?: number;
  held_disputed_minor?: number;
  already_paid_minor?: number;
  item_count?: number;
  ready_count?: number;
  blocking_reasons?: string[];
};

type TourPayoutReadinessItem = {
  earning_item_id?: string | null;
  booking_id?: string;
  public_reference?: string | null;
  supplier_id?: string | null;
  currency?: string | null;
  amount_minor?: number | null;
  earning_status?: string | null;
  booking_status?: string | null;
  payment_status?: string | null;
  bucket?: string;
  ready?: boolean;
  blocking_reasons?: string[];
  reconcile_flags?: string[];
  service_completed_at?: string | null;
  eligible_at?: string | null;
};

type TourPayoutReadinessPayload = {
  ok?: boolean;
  error?: string;
  generated_at?: string;
  supplier_count?: number;
  item_count?: number;
  ready_count?: number;
  held_count?: number;
  missing_policies?: string[];
  suppliers?: TourPayoutReadinessSupplier[];
  items?: TourPayoutReadinessItem[];
};

function TourPayoutReadiness() {
  const [supplierFilter, setSupplierFilter] = useState('');
  const [bookingFilter, setBookingFilter] = useState('');
  const [selectedSupplier, setSelectedSupplier] = useState<string | null>(null);
  const [data, setData] = useState<TourPayoutReadinessPayload | null>(null);
  const [loading, setLoading] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);

  const run = async () => {
    setLoading(true);
    setMsg(null);
    try {
      const payload = await invokeAdminEdgeFunction<TourPayoutReadinessPayload>({
        action: 'tour_payout_readiness',
        payoutReadinessLimit: 200,
        payoutReadinessSupplierId: supplierFilter.trim() || undefined,
        payoutReadinessBookingId: bookingFilter.trim() || undefined,
      });
      setData(payload);
      setSelectedSupplier(null);
      if (!payload.ok) setMsg(payload.error ?? 'Payout readiness failed');
    } catch (e) {
      setData(null);
      setMsg(e instanceof Error ? e.message : 'Payout readiness failed');
    } finally {
      setLoading(false);
    }
  };

  const drillItems = (data?.items ?? []).filter((item) =>
    selectedSupplier ? item.supplier_id === selectedSupplier : true
  );

  return (
    <div className="rounded-2xl border border-border bg-surface p-5 space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="font-display text-lg text-ink tracking-tight">Tour payout readiness</h2>
          <p className="text-sm text-ink-muted mt-1">
            Read-only Tour payout readiness across eligibility, ledger reconcile, and holds. Does not
            execute payouts or change financial records.
          </p>
        </div>
        <button
          type="button"
          className="tv-btn-primary text-sm inline-flex items-center gap-2 disabled:opacity-50"
          disabled={loading || !isSupabaseConfigured}
          onClick={() => void run()}
        >
          {loading ? <Loader2 className="w-4 h-4 animate-spin" /> : <RefreshCw className="w-4 h-4" />}
          Run report
        </button>
      </div>

      <div className="flex flex-wrap items-end gap-3">
        <label className="text-sm text-ink space-y-1">
          <span className="text-ink-muted">Supplier ID (optional)</span>
          <input
            className="tv-input block min-w-[16rem]"
            value={supplierFilter}
            onChange={(e) => setSupplierFilter(e.target.value)}
            placeholder="uuid"
          />
        </label>
        <label className="text-sm text-ink space-y-1">
          <span className="text-ink-muted">Booking ID (optional)</span>
          <input
            className="tv-input block min-w-[16rem]"
            value={bookingFilter}
            onChange={(e) => setBookingFilter(e.target.value)}
            placeholder="uuid"
          />
        </label>
      </div>

      {msg ? (
        <NoticeCallout title="Tour payout readiness" tone="warn">
          {msg}
        </NoticeCallout>
      ) : null}

      {data?.ok ? (
        <div className="space-y-4">
          <p className="text-sm text-ink-muted">
            Suppliers {data.supplier_count ?? 0} · items {data.item_count ?? 0} · ready{' '}
            {data.ready_count ?? 0} · held {data.held_count ?? 0}
            {data.generated_at ? ` · ${data.generated_at}` : ''}
          </p>

          {(data.missing_policies ?? []).length > 0 ? (
            <NoticeCallout title="Missing payout policies" tone="warn">
              <ul className="mt-1 space-y-0.5 text-xs">
                {(data.missing_policies ?? []).map((p) => (
                  <li key={p}>{p}</li>
                ))}
              </ul>
            </NoticeCallout>
          ) : null}

          {(data.suppliers ?? []).length === 0 ? (
            <EmptyState title="No rows" body="No Tour payout readiness rows matched this filter." />
          ) : (
            <div className="overflow-x-auto">
              <table className="min-w-full text-left text-xs">
                <thead className="text-ink-muted border-b border-border">
                  <tr>
                    <th className="py-2 pr-3 font-medium">Supplier</th>
                    <th className="py-2 pr-3 font-medium">Currency</th>
                    <th className="py-2 pr-3 font-medium">Eligible</th>
                    <th className="py-2 pr-3 font-medium">Pending</th>
                    <th className="py-2 pr-3 font-medium">Held</th>
                    <th className="py-2 pr-3 font-medium">Paid</th>
                    <th className="py-2 font-medium">Blocking</th>
                  </tr>
                </thead>
                <tbody>
                  {(data.suppliers ?? []).map((row) => {
                    const active = selectedSupplier === row.supplier_id;
                    return (
                      <tr
                        key={`${row.supplier_id}-${row.currency}`}
                        className={`border-b border-border/70 cursor-pointer ${
                          active ? 'bg-sky-50/70' : ''
                        }`}
                        onClick={() =>
                          setSelectedSupplier((prev) =>
                            prev === row.supplier_id ? null : row.supplier_id ?? null
                          )
                        }
                      >
                        <td className="py-2 pr-3 align-top break-all max-w-[12rem]">
                          {row.supplier_id ?? '—'}
                        </td>
                        <td className="py-2 pr-3 align-top">{row.currency ?? '—'}</td>
                        <td className="py-2 pr-3 align-top whitespace-nowrap">
                          {majorFromMinor(row.eligible_for_payout_minor ?? 0, row.currency ?? 'EUR')}
                        </td>
                        <td className="py-2 pr-3 align-top whitespace-nowrap">
                          {majorFromMinor(
                            row.pending_not_eligible_minor ?? 0,
                            row.currency ?? 'EUR'
                          )}
                        </td>
                        <td className="py-2 pr-3 align-top whitespace-nowrap">
                          {majorFromMinor(row.held_disputed_minor ?? 0, row.currency ?? 'EUR')}
                        </td>
                        <td className="py-2 pr-3 align-top whitespace-nowrap">
                          {majorFromMinor(row.already_paid_minor ?? 0, row.currency ?? 'EUR')}
                        </td>
                        <td className="py-2 align-top">
                          {(row.blocking_reasons ?? []).length ? (
                            <ul className="space-y-0.5">
                              {(row.blocking_reasons ?? []).slice(0, 6).map((r) => (
                                <li key={r} className="text-amber-900">
                                  {r}
                                </li>
                              ))}
                            </ul>
                          ) : (
                            '—'
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}

          {selectedSupplier ? (
            <div className="space-y-2">
              <h3 className="text-sm font-medium text-ink">
                Drill-down · {selectedSupplier.slice(0, 8)}…
              </h3>
              {drillItems.length === 0 ? (
                <EmptyState title="No bookings" body="No Tour earnings for this supplier in the report." />
              ) : (
                <div className="overflow-x-auto">
                  <table className="min-w-full text-left text-xs">
                    <thead className="text-ink-muted border-b border-border">
                      <tr>
                        <th className="py-2 pr-3 font-medium">Ref</th>
                        <th className="py-2 pr-3 font-medium">Amount</th>
                        <th className="py-2 pr-3 font-medium">Statuses</th>
                        <th className="py-2 pr-3 font-medium">Bucket</th>
                        <th className="py-2 font-medium">Blocks</th>
                      </tr>
                    </thead>
                    <tbody>
                      {drillItems.map((item) => (
                        <tr
                          key={`${item.booking_id}-${item.earning_item_id ?? 'orphan'}`}
                          className={`border-b border-border/70 ${
                            item.bucket === 'held' ? 'bg-amber-50/60' : ''
                          }`}
                        >
                          <td className="py-2 pr-3 align-top">
                            <div className="font-medium text-ink">
                              {item.public_reference ?? '—'}
                            </div>
                            <div className="text-[10px] text-ink-muted break-all">
                              {item.booking_id}
                            </div>
                          </td>
                          <td className="py-2 pr-3 align-top whitespace-nowrap">
                            {majorFromMinor(item.amount_minor ?? 0, item.currency ?? 'EUR')}
                          </td>
                          <td className="py-2 pr-3 align-top">
                            <div>{item.payment_status ?? '—'}</div>
                            <div className="text-ink-muted">{item.earning_status ?? '—'}</div>
                          </td>
                          <td className="py-2 pr-3 align-top font-medium">{item.bucket ?? '—'}</td>
                          <td className="py-2 align-top">
                            {(item.blocking_reasons ?? []).length ? (
                              <ul className="space-y-0.5">
                                {(item.blocking_reasons ?? []).map((r) => (
                                  <li key={r} className="text-amber-900">
                                    {r}
                                  </li>
                                ))}
                              </ul>
                            ) : (
                              '—'
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

type InvestigationPayload = {
  ok?: boolean;
  error?: string;
  booking?: Record<string, unknown>;
  snapshot?: Record<string, unknown> | null;
  earning_item?: Record<string, unknown> | null;
  ledger?: Record<string, unknown>[];
  holds?: { id: string; reason_code: string; active: boolean; note: string | null }[];
  disputes?: Record<string, unknown>[];
  refund_instructions?: Record<string, unknown>[];
  payout_period?: Record<string, unknown> | null;
  supplier_recovery_minor?: number;
  blocks_payout?: boolean;
  payout_hold_hours?: number;
};

function BookingFinancialInvestigation() {
  const [bookingId, setBookingId] = useState('');
  const [data, setData] = useState<InvestigationPayload | null>(null);
  const [loading, setLoading] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [holdReason, setHoldReason] = useState('manual_review');
  const [holdNote, setHoldNote] = useState('');
  const [refundReason, setRefundReason] = useState('');
  const [refundConfirmOpen, setRefundConfirmOpen] = useState(false);

  const investigate = async () => {
    const id = bookingId.trim();
    if (!id) {
      setMsg('Enter a booking ID.');
      return;
    }
    setLoading(true);
    setMsg(null);
    try {
      const payload = await invokeAdminEdgeFunction<InvestigationPayload>({
        action: 'booking_financial_investigation',
        investigateBookingId: id,
      });
      setData(payload);
      if (!payload.ok) setMsg(payload.error ?? 'Investigation failed');
    } catch (e) {
      setData(null);
      setMsg(e instanceof Error ? e.message : 'Investigation failed');
    } finally {
      setLoading(false);
    }
  };

  const setHold = async () => {
    if (!bookingId.trim() || holdNote.trim().length < 3) {
      setMsg('Hold requires booking ID and a note (≥3 chars).');
      return;
    }
    setBusy(true);
    setMsg(null);
    try {
      await invokeAdminEdgeFunction({
        action: 'financial_hold_set',
        investigateBookingId: bookingId.trim(),
        financialHoldReason: holdReason,
        financialHoldNote: holdNote.trim(),
      });
      setMsg('Financial hold set.');
      setHoldNote('');
      await investigate();
    } catch (e) {
      setMsg(e instanceof Error ? e.message : 'Could not set hold');
    } finally {
      setBusy(false);
    }
  };

  const releaseHold = async (holdId: string) => {
    setBusy(true);
    setMsg(null);
    try {
      await invokeAdminEdgeFunction({
        action: 'financial_hold_release',
        financialHoldId: holdId,
        financialHoldNote: 'Released from admin commercial investigation',
      });
      setMsg('Hold released.');
      await investigate();
    } catch (e) {
      setMsg(e instanceof Error ? e.message : 'Could not release hold');
    } finally {
      setBusy(false);
    }
  };

  const prepareRefund = async () => {
    if (!bookingId.trim() || refundReason.trim().length < 3) {
      setMsg('Prepare refund requires booking ID and reason (≥3 chars).');
      return;
    }
    setRefundConfirmOpen(false);
    setBusy(true);
    setMsg(null);
    try {
      const result = await invokeAdminEdgeFunction<{
        ok?: boolean;
        id?: string;
        amount_minor?: number;
        executes_stripe?: boolean;
      }>({
        action: 'prepare_refund_instruction',
        investigateBookingId: bookingId.trim(),
        refundKind: 'full',
        refundReason: refundReason.trim(),
      });
      setMsg(
        `Refund instruction prepared (${result.id ?? 'ok'}). executes_stripe=${String(
          result.executes_stripe ?? false
        )}. Issue the refund in Stripe TEST Dashboard.`
      );
      setRefundReason('');
      await investigate();
    } catch (e) {
      setMsg(e instanceof Error ? e.message : 'Could not prepare refund');
    } finally {
      setBusy(false);
    }
  };

  const snap = data?.snapshot;
  const item = data?.earning_item;
  const booking = data?.booking;

  return (
    <div className="tv-card p-4 sm:p-5 space-y-4">
      <div>
        <h2 className="font-display text-lg text-ink tracking-tight">Booking financial investigation</h2>
        <p className="text-sm text-ink-muted mt-1">
          Reconstruct gross, refunds, commission, supplier entitlement, payout, holds, disputes, and
          recovery. Refund prepare does not call Stripe.
        </p>
      </div>
      <div className="flex flex-wrap gap-2 items-end">
        <label className="block min-w-[16rem] flex-1">
          <span className="text-xs font-medium text-ink-muted">Booking ID</span>
          <input
            type="text"
            value={bookingId}
            onChange={(e) => setBookingId(e.target.value)}
            className="tv-input mt-1 w-full text-sm font-mono"
          />
        </label>
        <button
          type="button"
          onClick={() => void investigate()}
          disabled={loading || !isSupabaseConfigured()}
          className="tv-btn-secondary text-sm disabled:opacity-50"
        >
          {loading ? <Loader2 className="w-4 h-4 animate-spin" aria-hidden /> : null}
          Investigate
        </button>
      </div>
      {msg ? (
        <NoticeCallout title="Investigation" tone="info">
          {msg}
        </NoticeCallout>
      ) : null}
      {data?.ok && booking ? (
        <div className="space-y-3 text-sm">
          <dl className="grid grid-cols-2 sm:grid-cols-3 gap-3">
            <div>
              <dt className="text-[10px] uppercase tracking-[0.12em] text-ink-faint">Status</dt>
              <dd className="font-medium">{String(booking.status)}</dd>
            </div>
            <div>
              <dt className="text-[10px] uppercase tracking-[0.12em] text-ink-faint">Payment</dt>
              <dd className="font-medium">{String(booking.payment_status)}</dd>
            </div>
            <div>
              <dt className="text-[10px] uppercase tracking-[0.12em] text-ink-faint">Refund choice</dt>
              <dd className="font-medium">{String(booking.refund_choice ?? '—')}</dd>
            </div>
            <div>
              <dt className="text-[10px] uppercase tracking-[0.12em] text-ink-faint">Dispute</dt>
              <dd className="font-medium">{String(booking.dispute_status ?? 'none')}</dd>
            </div>
            <div>
              <dt className="text-[10px] uppercase tracking-[0.12em] text-ink-faint">Blocks payout</dt>
              <dd className="font-medium">{data.blocks_payout ? 'YES' : 'no'}</dd>
            </div>
            <div>
              <dt className="text-[10px] uppercase tracking-[0.12em] text-ink-faint">Hold hours</dt>
              <dd className="font-medium">{String(data.payout_hold_hours ?? '—')}</dd>
            </div>
          </dl>
          {snap ? (
            <p className="text-ink-muted">
              Snapshot: gross {String(snap.gross_minor)} · commission {String(snap.commission_minor)} ·
              supplier {String(snap.supplier_minor)} · remaining gross{' '}
              {String(snap.remaining_gross_minor)} / commission {String(snap.remaining_commission_minor)}{' '}
              / supplier {String(snap.remaining_supplier_minor)} (minor units)
            </p>
          ) : (
            <p className="text-ink-muted">No commercial snapshot (legacy possible).</p>
          )}
          {item ? (
            <p className="text-ink-muted">
              Earning item: status {String(item.status)} · amount_minor {String(item.amount_minor)} ·
              eligible_at {String(item.eligible_at ?? '—')}
            </p>
          ) : null}
          <p className="text-ink-muted">
            Supplier recovery minor (sum abs): {String(data.supplier_recovery_minor ?? 0)}
            {data.payout_period
              ? ` · Payout period ${String((data.payout_period as { status?: string }).status)} ${String(
                  (data.payout_period as { period_key?: string }).period_key
                )}`
              : ''}
          </p>
          <div className="border-t border-black/[0.06] pt-3 space-y-2">
            <p className="font-medium text-ink">Set financial hold</p>
            <div className="flex flex-wrap gap-2">
              <select
                value={holdReason}
                onChange={(e) => setHoldReason(e.target.value)}
                className="tv-input text-sm"
              >
                <option value="manual_review">manual_review</option>
                <option value="refund_investigation">refund_investigation</option>
                <option value="chargeback">chargeback</option>
                <option value="fraud_review">fraud_review</option>
                <option value="verification">verification</option>
                <option value="negative_balance">negative_balance</option>
                <option value="other">other</option>
              </select>
              <input
                type="text"
                value={holdNote}
                onChange={(e) => setHoldNote(e.target.value)}
                placeholder="Reason note"
                className="tv-input text-sm flex-1 min-w-[12rem]"
              />
              <button
                type="button"
                onClick={() => void setHold()}
                disabled={busy}
                className="tv-btn-secondary text-sm disabled:opacity-50"
              >
                Set hold
              </button>
            </div>
            {(data.holds ?? []).filter((h) => h.active).map((h) => (
              <div key={h.id} className="flex flex-wrap items-center gap-2 text-xs text-ink-muted">
                <span>
                  ACTIVE {h.reason_code}
                  {h.note ? ` — ${h.note}` : ''}
                </span>
                <button
                  type="button"
                  onClick={() => void releaseHold(h.id)}
                  disabled={busy}
                  className="tv-btn-ghost text-xs"
                >
                  Release
                </button>
              </div>
            ))}
          </div>
          <div className="border-t border-black/[0.06] pt-3 space-y-2">
            <p className="font-medium text-ink">Prepare refund instruction (no Stripe call)</p>
            <div className="flex flex-wrap gap-2">
              <input
                type="text"
                value={refundReason}
                onChange={(e) => setRefundReason(e.target.value)}
                placeholder="Audit reason"
                className="tv-input text-sm flex-1 min-w-[12rem]"
              />
              <button
                type="button"
                onClick={() => {
                  if (!bookingId.trim() || refundReason.trim().length < 3) {
                    setMsg('Prepare refund requires booking ID and reason (≥3 chars).');
                    return;
                  }
                  setRefundConfirmOpen(true);
                }}
                disabled={busy}
                className="tv-btn-secondary text-sm disabled:opacity-50"
              >
                Prepare full refund
              </button>
            </div>
          </div>
          <details className="text-xs text-ink-muted">
            <summary className="cursor-pointer">Ledger ({(data.ledger ?? []).length})</summary>
            <pre className="mt-2 overflow-auto max-h-48 whitespace-pre-wrap">
              {JSON.stringify(data.ledger ?? [], null, 2)}
            </pre>
          </details>
        </div>
      ) : null}
      <ConfirmDialog
        open={refundConfirmOpen}
        title="Prepare a refund instruction?"
        description="This records a ready instruction only. It does not execute a Stripe refund."
        confirmLabel="Prepare instruction"
        destructive
        busy={busy}
        onConfirm={() => void prepareRefund()}
        onCancel={() => {
          if (!busy) setRefundConfirmOpen(false);
        }}
      />
    </div>
  );
}
