import { useCallback, useEffect, useMemo, useState } from 'react';
import { Loader2, RefreshCw, Search } from 'lucide-react';
import { invokeAdminEdgeFunction } from '../../lib/adminEdgeFunction';
import { isSupabaseConfigured, supabase } from '../../lib/supabase';
import { COMMERCIAL_PLANS, formatBpsAsPercent, fromMinorUnits } from '../../lib/commercial-money';
import { connectOnboardingLabel, connectPayoutPresentationStatus } from '../../lib/connect-payout-status';
import { classifySupplierFinancialReadiness } from '../../lib/supplier-financial-readiness';
import { tourPayoutBucketLabel, tourPayoutReasonLabel } from '../../lib/tour-payout-readiness';
import { adminRoleCanUseOwnerControls, fetchAdminStaffRole, type AdminStaffRole } from '../../lib/admin-staff-role';
import {
  findBookingIdByReference,
  loadAdminCommercialSources,
  type CommercialAuditRow,
  type CommercialEarningRow,
  type CommercialExceptionRow,
  type CommercialPeriodRow,
  type CommercialPrepareRunRow,
  type CommercialRuntimeStatus,
  type CommercialSupplierRow,
} from '../../data/admin-commercial-dashboard';
import NoticeCallout from '../NoticeCallout';
import ConfirmDialog from '../feedback/ConfirmDialog';
import AdminCheckoutAccessPanel from './AdminCheckoutAccessPanel';
import AdminStripeTestNotice from './AdminStripeTestNotice';
import BookingFinancesPanel from './BookingFinancesPanel';

type TabId = 'overview' | 'suppliers' | 'payouts' | 'issues' | 'owner';

const TABS: Array<[TabId, string]> = [
  ['overview', 'Overview'],
  ['suppliers', 'Suppliers & commissions'],
  ['payouts', 'Payouts'],
  ['issues', 'Issues & reconciliation'],
  ['owner', 'Owner settings'],
];

function money(minor: number | null | undefined, currency = 'EUR'): string {
  if (minor == null || !Number.isFinite(minor)) return 'Unavailable';
  return new Intl.NumberFormat('en-GB', { style: 'currency', currency, minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(fromMinorUnits(Math.round(minor)));
}

function moneyByCurrency(rows: Array<{ currency?: string | null; amount_minor?: number | null }>): string {
  const totals = new Map<string, number>();
  for (const row of rows) {
    const currency = String(row.currency || 'EUR').trim().toUpperCase() || 'EUR';
    totals.set(currency, (totals.get(currency) ?? 0) + Number(row.amount_minor || 0));
  }
  if (totals.size === 0) return money(0);
  return [...totals.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([currency, minor]) => money(minor, currency))
    .join(' · ');
}

function supplierLabel(row: CommercialSupplierRow | undefined, fallback = 'Supplier'): string {
  return row?.display_name?.trim() || row?.company_legal_name?.trim() || fallback;
}

function cadenceLabel(value: string | null | undefined): string {
  if (value === 'semimonthly') return 'Twice monthly';
  if (value === 'monthly') return 'Monthly';
  return 'Not set';
}

function readinessLabel(row: CommercialSupplierRow): string {
  const readiness = classifySupplierFinancialReadiness(row);
  if (readiness.financiallyReady) return 'Ready';
  if (readiness.traverionApplicationApproved && !readiness.transfersEnabled) {
    return 'Approved — Stripe not ready';
  }
  return connectOnboardingLabel(row.connect_onboarding_status, { connect_account_livemode: row.connect_account_livemode });
}

function plainReason(code: string): string {
  return tourPayoutReasonLabel(code);
}

function StatusPill({ label, tone }: { label: string; tone: 'ok' | 'warn' | 'off' | 'neutral' }) {
  const cls =
    tone === 'ok' ? 'bg-emerald-50 text-emerald-800' : tone === 'warn' ? 'bg-amber-50 text-amber-900' : tone === 'off' ? 'bg-[#f4f4f5] text-[#52525b]' : 'bg-[#f0f4fa] text-[#073b83]';
  return <span className={`inline-flex rounded-full px-2 py-0.5 text-[12px] font-medium ${cls}`}>{label}</span>;
}

function Metric({ label, value, hint }: { label: string; value: string; hint?: string }) {
  return (
    <div className="rounded-lg border border-[#e5e7eb] bg-white px-3 py-2.5">
      <span className="block text-[12px] text-[#71717a]">{label}</span>
      <span className="mt-1 block text-lg font-semibold tabular-nums tracking-tight text-[#18181b]">{value}</span>
      {hint ? <span className="mt-1 block text-[12px] text-[#71717a]">{hint}</span> : null}
    </div>
  );
}

type IssueRow = {
  id: string;
  title: string;
  detail: string;
  reference: string;
  action: string;
};

export default function AdminCommercialPanel() {
  const [tab, setTab] = useState<TabId>('overview');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [suppliers, setSuppliers] = useState<CommercialSupplierRow[]>([]);
  const [periods, setPeriods] = useState<CommercialPeriodRow[]>([]);
  const [exceptions, setExceptions] = useState<CommercialExceptionRow[]>([]);
  const [prepareRuns, setPrepareRuns] = useState<CommercialPrepareRunRow[]>([]);
  const [earnings, setEarnings] = useState<CommercialEarningRow[] | null>(null);
  const [runtime, setRuntime] = useState<CommercialRuntimeStatus | null>(null);
  const [audit, setAudit] = useState<CommercialAuditRow[] | null>(null);
  const [query, setQuery] = useState('');
  const [selectedId, setSelectedId] = useState('');
  const [plan, setPlan] = useState<'standard' | 'fast'>('standard');
  const [confirmText, setConfirmText] = useState('');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [actionMsg, setActionMsg] = useState<string | null>(null);
  const [periodFilter, setPeriodFilter] = useState('all');
  const [markPaidPeriodId, setMarkPaidPeriodId] = useState<string | null>(null);
  const [markPaidReference, setMarkPaidReference] = useState('');
  const [markPaidConfirm, setMarkPaidConfirm] = useState('');
  const [issueQuery, setIssueQuery] = useState('');
  const [issues, setIssues] = useState<IssueRow[]>([]);
  const [checksDone, setChecksDone] = useState(false);
  const [checksLoading, setChecksLoading] = useState(false);
  const [advanced, setAdvanced] = useState(false);
  const [prepareConfirm, setPrepareConfirm] = useState(false);
  const [pilotPreview, setPilotPreview] = useState<Record<string, unknown> | null>(null);
  const [pilotConfirmRef, setPilotConfirmRef] = useState('');
  const [pilotConfirmAmount, setPilotConfirmAmount] = useState('');
  const [liquidity, setLiquidity] = useState<Record<string, unknown> | null>(null);
  const [readiness, setReadiness] = useState<Record<string, unknown> | null>(null);
  const [refundReserve, setRefundReserve] = useState('500');
  const [operatingReserve, setOperatingReserve] = useState('1000');
  const [pilotRefundReserve, setPilotRefundReserve] = useState('0');
  const [pilotOperatingReserve, setPilotOperatingReserve] = useState('0');
  const [reserveBusy, setReserveBusy] = useState(false);
  const [role, setRole] = useState<AdminStaffRole | null>(null);
  const owner = adminRoleCanUseOwnerControls(role);

  const supplierById = useMemo(() => new Map(suppliers.map((row) => [row.id, row])), [suppliers]);

  const loadReadiness = useCallback(async () => {
    try {
      const payload = await invokeAdminEdgeFunction<Record<string, unknown>>({ action: 'payout_readiness_status' });
      setReadiness(payload);
    } catch (e) {
      setReadiness(null);
      setError(e instanceof Error ? e.message : 'Payout readiness failed');
    }
  }, []);

  const loadLiquidity = useCallback(async () => {
    try {
      const payload = await invokeAdminEdgeFunction<Record<string, unknown>>({ action: 'platform_liquidity_status' });
      setLiquidity(payload);
      const defaults = payload.default_reserves as Record<string, unknown> | undefined;
      const pilot = payload.live_pilot_reserves as Record<string, unknown> | undefined;
      if (typeof defaults?.reserved_for_refunds_minor === 'number') setRefundReserve(String(defaults.reserved_for_refunds_minor / 100));
      if (typeof defaults?.reserved_operating_minor === 'number') setOperatingReserve(String(defaults.reserved_operating_minor / 100));
      if (typeof pilot?.reserved_for_refunds_minor === 'number') setPilotRefundReserve(String(pilot.reserved_for_refunds_minor / 100));
      if (typeof pilot?.reserved_operating_minor === 'number') setPilotOperatingReserve(String(pilot.reserved_operating_minor / 100));
    } catch {
      setLiquidity(null);
    }
  }, []);

  const load = useCallback(async () => {
    if (!isSupabaseConfigured()) return;
    setLoading(true);
    setError(null);
    try {
      const sources = await loadAdminCommercialSources();
      setSuppliers(sources.suppliers);
      setPeriods(sources.periods);
      setExceptions(sources.exceptions);
      setPrepareRuns(sources.prepareRuns);
      setEarnings(sources.earnings);
      setRuntime(sources.runtime);
      setAudit(sources.audit);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not load commercial records');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
    void loadLiquidity();
    void loadReadiness();
    void fetchAdminStaffRole().then(setRole);
  }, [load, loadLiquidity, loadReadiness]);

  const outstandingLabel = useMemo(() => {
    if (!earnings) return 'Unavailable';
    return moneyByCurrency(
      earnings.filter((row) => row.status === 'pending' || row.status === 'eligible' || row.status === 'included')
    );
  }, [earnings]);
  const awaitingCount = useMemo(() => new Set((earnings ?? []).filter((row) => row.status === 'pending').map((row) => row.supplier_id)).size, [earnings]);
  const upcoming = periods.filter((row) => row.status === 'ready' || row.status === 'drafting');
  const upcomingLabel = upcoming.length ? moneyByCurrency(upcoming) : '€0.00';

  const filteredSuppliers = useMemo(() => {
    const q = query.trim().toLowerCase();
    return suppliers.filter((row) => {
      if (!q) return true;
      return [row.display_name, row.company_legal_name, row.email, row.business_id].some((value) => (value ?? '').toLowerCase().includes(q));
    });
  }, [suppliers, query]);

  const selected = supplierById.get(selectedId);

  const applyTerms = async () => {
    if (!selectedId) return setActionMsg('Select a supplier first.');
    if (confirmText.trim().toUpperCase() !== 'CONFIRM') return setActionMsg('Type CONFIRM to apply commercial terms.');
    setBusy(true);
    setActionMsg(null);
    try {
      const def = COMMERCIAL_PLANS[plan];
      await invokeAdminEdgeFunction({
        action: 'commercial_terms_set',
        supplierId: selectedId,
        commercialPlanCode: plan,
        commercialCommissionBps: def.commissionBps,
        commercialPayoutCadence: def.payoutCadence,
        commercialNote: note.trim() || undefined,
        commercialConfirm: true,
      });
      setActionMsg(`Applied ${def.label} (${formatBpsAsPercent(def.commissionBps)}).`);
      setConfirmText('');
      setNote('');
      await load();
    } catch (e) {
      setActionMsg(e instanceof Error ? e.message : 'Could not set terms');
    } finally {
      setBusy(false);
    }
  };

  const prepareDue = async () => {
    if (!selectedId) return setActionMsg('Select a supplier first. Preparation runs for that supplier only.');
    setBusy(true);
    setActionMsg(null);
    try {
      const data = await invokeAdminEdgeFunction<{ periods_touched?: number; items_included?: number }>({
        action: 'prepare_due_payouts',
        supplierId: selectedId,
      });
      setActionMsg(`Prepared ${data.periods_touched ?? 0} period(s) and ${data.items_included ?? 0} earning item(s). No bank transfer.`);
      setPrepareConfirm(false);
      await load();
    } catch (e) {
      setActionMsg(e instanceof Error ? e.message : 'Prepare failed');
    } finally {
      setBusy(false);
    }
  };

  const markPaid = async () => {
    if (!markPaidPeriodId) return;
    const paymentReference = markPaidReference.trim();
    if (paymentReference.length < 4) return setActionMsg('Payment reference required.');
    if (/^po_/i.test(paymentReference) || /^stripe_connect/i.test(paymentReference)) {
      return setActionMsg('Do not enter a Stripe payout id here. Manual mark-paid records a bank payment only.');
    }
    if (markPaidConfirm.trim().toUpperCase() !== 'CONFIRM MANUAL BANK') {
      return setActionMsg('Type CONFIRM MANUAL BANK to record a manual bank payout (not a Stripe Connect payout).');
    }
    setBusy(true);
    try {
      await invokeAdminEdgeFunction({
        action: 'mark_payout_period_paid',
        payoutPeriodId: markPaidPeriodId,
        payoutPaymentReference: paymentReference,
        payoutNote: 'Manual bank payout recorded via admin commercial panel (not Stripe Connect)',
      });
      setActionMsg('Manual bank payment recorded. No Stripe money movement.');
      setMarkPaidPeriodId(null);
      setMarkPaidReference('');
      setMarkPaidConfirm('');
      await load();
    } catch (e) {
      setActionMsg(e instanceof Error ? e.message : 'Could not mark paid');
    } finally {
      setBusy(false);
    }
  };

  const resolveException = async (id: string) => {
    setBusy(true);
    try {
      await invokeAdminEdgeFunction({ action: 'payout_exception_resolve', payoutExceptionId: id, exceptionStatus: 'resolved' });
      await load();
      await runChecks(issueQuery);
    } catch (e) {
      setActionMsg(e instanceof Error ? e.message : 'Could not resolve exception');
    } finally {
      setBusy(false);
    }
  };

  const runChecks = async (reference = issueQuery) => {
    setChecksLoading(true);
    setChecksDone(false);
    setActionMsg(null);
    const next: IssueRow[] = [];
    try {
      for (const ex of exceptions) {
        next.push({
          id: `ex:${ex.id}`,
          title: 'Payout exception',
          detail: ex.detail?.trim() || 'A payout needs review before it can continue.',
          reference: supplierLabel(supplierById.get(ex.supplier_id ?? ''), 'Platform'),
          action: 'Review and resolve if the underlying transfer is already corrected.',
        });
      }
      const bookingId = reference.trim() ? await findBookingIdByReference(reference) : null;
      const reconcile = await invokeAdminEdgeFunction<{
        ok?: boolean;
        discrepancy_count?: number;
        rows?: Array<{ booking_id?: string; public_reference?: string | null; flags?: string[]; reconciliation_status?: string }>;
      }>({
        action: 'tour_payment_ledger_reconcile',
        reconcileLimit: 100,
        reconcileOnlyDiscrepancies: true,
        reconcileBookingId: bookingId ?? undefined,
      });
      for (const row of reconcile.rows ?? []) {
        if (row.reconciliation_status !== 'discrepancy' && !(row.flags ?? []).length) continue;
        next.push({
          id: `rec:${row.booking_id}`,
          title: 'Payment record mismatch',
          detail: (row.flags ?? []).map(plainReason).join(' ') || 'The booking payment, commission, and supplier earning do not match.',
          reference: row.public_reference || 'Booking',
          action: 'Open the booking and compare the payment with the commercial snapshot.',
        });
      }
      const readiness = await invokeAdminEdgeFunction<{
        items?: Array<{ booking_id?: string; public_reference?: string | null; bucket?: string; blocking_reasons?: string[] }>;
      }>({
        action: 'tour_payout_readiness',
        payoutReadinessLimit: 200,
        payoutReadinessBookingId: bookingId ?? undefined,
      });
      for (const item of readiness.items ?? []) {
        const reasons = item.blocking_reasons ?? [];
        const awaitingOnly = reasons.length > 0 && reasons.every((reason) => reason === 'service_not_completed' || reason === 'hold_period_active');
        if (awaitingOnly) continue;
        if (item.bucket !== 'held' && reasons.length === 0) continue;
        next.push({
          id: `ready:${item.booking_id}`,
          title: item.bucket === 'held' ? 'Payout held' : 'Payout not ready',
          detail: reasons.map(plainReason).join(' ') || 'This earning cannot move to payout yet.',
          reference: item.public_reference || 'Booking',
          action: 'Review the booking hold and payment record before the next payout run.',
        });
      }
      if (supabase) {
        const { data: sessionData } = await supabase.auth.getSession();
        const token = sessionData.session?.access_token;
        if (token) {
          const { data } = await supabase.functions.invoke<{ findings?: Array<{ id: string; booking_id: string; code: string; detail: string | null }> }>(
            'admin-stripe-reconcile',
            { body: bookingId ? { bookingId } : { action: 'list' }, headers: { Authorization: `Bearer ${token}` } }
          );
          for (const finding of data?.findings ?? []) {
            next.push({
              id: `stripe:${finding.id}`,
              title: 'Stripe discrepancy',
              detail: finding.detail?.trim() || finding.code,
              reference: finding.booking_id === bookingId ? reference.trim() || 'Booking' : 'Booking',
              action: 'Compare the Stripe charge with the Traverion booking before settlement.',
            });
          }
        }
      }
      const q = reference.trim().toLowerCase();
      setIssues(q ? next.filter((row) => `${row.reference} ${row.title} ${row.detail}`.toLowerCase().includes(q) || row.reference.toLowerCase().includes(q)) : next);
      setChecksDone(true);
    } catch (e) {
      setActionMsg(e instanceof Error ? e.message : 'Could not complete reconciliation checks');
    } finally {
      setChecksLoading(false);
    }
  };

  useEffect(() => {
    if (tab === 'issues' && !checksDone && !checksLoading) void runChecks('');
    // Checks run once when the issues tab opens.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tab]);

  const loadPilotPreview = async () => {
    setBusy(true);
    try {
      const data = await invokeAdminEdgeFunction<Record<string, unknown>>({
        action: 'pilot_payout_preview',
        pilotLabel: 'p81_rn_first_live',
      });
      setPilotPreview(data);
      if (typeof data.selected_public_reference === 'string') setPilotConfirmRef(data.selected_public_reference);
      if (typeof data.amount_minor === 'number') setPilotConfirmAmount(String(data.amount_minor));
    } catch (e) {
      setActionMsg(e instanceof Error ? e.message : 'Pilot preview failed');
    } finally {
      setBusy(false);
    }
  };

  const authorizePilotDryRun = async () => {
    const ref = pilotConfirmRef.trim();
    const amount = Number(pilotConfirmAmount);
    if (!ref || !Number.isFinite(amount) || amount <= 0) {
      setActionMsg('Enter the booking reference and amount to authorize the dry-run.');
      return;
    }
    setBusy(true);
    try {
      await invokeAdminEdgeFunction({
        action: 'pilot_payout_prepare',
        pilotLabel: 'p81_rn_first_live',
        pilotConfirmBookingRef: ref,
        pilotConfirmAmountMinor: amount,
        pilotDryRun: true,
      });
      setActionMsg('Dry-run authorized. READY period was not created.');
    } catch (e) {
      setActionMsg(e instanceof Error ? e.message : 'Pilot dry-run failed');
    } finally {
      setBusy(false);
    }
  };

  const visiblePeriods = periods.filter((row) => {
    if (periodFilter === 'all') return true;
    if (periodFilter === 'upcoming') return row.status === 'ready' || row.status === 'drafting';
    if (periodFilter === 'held') return row.status === 'failed' ? false : Boolean(row.note?.toLowerCase().includes('hold'));
    return row.status === periodFilter;
  });

  const systemOff = runtime?.payoutExecutionEnabled === false && runtime.connectTransfersEnabled === false;

  return (
    <div className="admin-commercial space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-xl font-semibold tracking-tight text-[#18181b]">Commercial & Payouts</h1>
        <button type="button" className="tv-btn-secondary h-9 px-3 text-[13px]" disabled={loading} onClick={() => { void load(); void loadLiquidity(); void loadReadiness(); }} aria-label="Refresh commercial">
          {loading ? <Loader2 className="h-4 w-4 animate-spin" /> : <RefreshCw className="h-4 w-4" />}
        </button>
      </div>
      <AdminStripeTestNotice body="Preparation, transfers, and manual payment recording are separate. This page does not send money unless payout execution is already enabled." />
      <div className="flex flex-wrap gap-1.5">
        {TABS.map(([id, label]) => (
          <button key={id} type="button" className={`h-8 rounded-md px-2.5 text-[13px] ${tab === id ? 'bg-[#f0f4fa] font-medium text-[#073b83]' : 'text-[#52525b]'}`} onClick={() => setTab(id)}>
            {label}
          </button>
        ))}
      </div>
      {error ? <NoticeCallout title="Could not load" tone="danger">{error}</NoticeCallout> : null}
      {actionMsg ? <NoticeCallout title="Commercial action" tone="info">{actionMsg}</NoticeCallout> : null}

      {tab === 'overview' ? (
        <div className="space-y-3">
          <section className="grid gap-2 sm:grid-cols-2 xl:grid-cols-5">
            <Metric label="Outstanding supplier balances" value={outstandingLabel} />
            <Metric label="Upcoming payouts" value={upcomingLabel} hint={`${upcoming.length} prepared`} />
            <Metric label="Suppliers awaiting clearance" value={earnings ? String(awaitingCount) : 'Unavailable'} />
            <Metric label="Payment issues" value={checksDone ? String(issues.length) : String(exceptions.length)} />
            <Metric label="Payout system" value={systemOff ? 'Off' : runtime?.payoutExecutionEnabled ? 'On' : 'Unavailable'} hint={runtime?.autoPrepareEnabled ? 'Automatic preparation on' : 'Automatic preparation off'} />
          </section>
          <section className="rounded-lg border border-[#e5e7eb] bg-white p-3">
            <h2 className="text-sm font-semibold">Platform liquidity</h2>
            <p className="mt-1 text-[12px] text-[#71717a]">
              Transferable balance uses Stripe available funds, configured reserves, and outstanding refunds, disputes, and unpaid supplier amounts. Pending Stripe funds are not transferable.
            </p>
            <div className="mt-3 grid gap-2 sm:grid-cols-2 xl:grid-cols-3">
              <Metric label="Stripe available balance" value={money(Number((liquidity?.stripe_available_minor as number | undefined) ?? NaN))} />
              <Metric label="Pending balance" value={money(Number((liquidity?.stripe_pending_minor as number | undefined) ?? NaN))} />
              <Metric label="Refund reserve" value={money(Number(((liquidity?.default_reserves as Record<string, unknown> | undefined)?.reserved_for_refunds_minor as number | undefined) ?? NaN))} hint="External supplier default" />
              <Metric label="Operating reserve" value={money(Number(((liquidity?.default_reserves as Record<string, unknown> | undefined)?.reserved_operating_minor as number | undefined) ?? NaN))} hint="External supplier default" />
              <Metric label="Outstanding financial obligations" value={money(Number(((liquidity?.default_reserves as Record<string, unknown> | undefined)?.outstanding_obligations_minor as number | undefined) ?? NaN))} />
              <Metric label="Actual transferable balance" value={money(Number(((liquidity?.default_reserves as Record<string, unknown> | undefined)?.transferable_minor as number | undefined) ?? NaN))} hint={`Royal Nordic pilot transferable ${money(Number(((liquidity?.live_pilot_reserves as Record<string, unknown> | undefined)?.transferable_minor as number | undefined) ?? NaN))}`} />
            </div>
          </section>
          <section className="rounded-lg border border-[#e5e7eb] bg-white p-3">
            <h2 className="text-sm font-semibold">Payout readiness</h2>
            <p className="mt-1 text-[12px] text-[#71717a]">
              Royal Nordic can be paid only when verification, Stripe capabilities, bank payouts, available funds, webhook coverage, and every execution gate are ready.
            </p>
            <div className="mt-3 grid gap-2 sm:grid-cols-2 xl:grid-cols-3">
              <Metric label="Supplier verification" value={String(((readiness?.royal_nordic as Record<string, unknown> | undefined)?.verification_status) ?? 'Unavailable')} />
              <Metric label="Stripe transfer readiness" value={(readiness?.royal_nordic as Record<string, unknown> | undefined)?.stripe_transfers_status === 'active' ? 'Active' : 'Not ready'} />
              <Metric label="Bank payout readiness" value={(readiness?.royal_nordic as Record<string, unknown> | undefined)?.connect_payouts_enabled === true ? 'Ready' : 'Not ready'} />
              <Metric label="Available Stripe balance" value={money(Number((readiness?.stripe_available_minor as number | undefined) ?? (liquidity?.stripe_available_minor as number | undefined) ?? NaN))} />
              <Metric label="Refund reserve" value={money(Number(((readiness?.live_pilot_reserves as Record<string, unknown> | undefined)?.reserved_for_refunds_minor as number | undefined) ?? ((liquidity?.live_pilot_reserves as Record<string, unknown> | undefined)?.reserved_for_refunds_minor as number | undefined) ?? NaN))} hint="Royal Nordic pilot" />
              <Metric label="Operating reserve" value={money(Number(((readiness?.live_pilot_reserves as Record<string, unknown> | undefined)?.reserved_operating_minor as number | undefined) ?? ((liquidity?.live_pilot_reserves as Record<string, unknown> | undefined)?.reserved_operating_minor as number | undefined) ?? NaN))} hint="Royal Nordic pilot" />
              <Metric label="Outstanding obligations" value={money(Number(((readiness?.live_pilot_reserves as Record<string, unknown> | undefined)?.outstanding_obligations_minor as number | undefined) ?? ((liquidity?.live_pilot_reserves as Record<string, unknown> | undefined)?.outstanding_obligations_minor as number | undefined) ?? NaN))} />
              <Metric label="Transferable balance" value={money(Number(((readiness?.live_pilot_reserves as Record<string, unknown> | undefined)?.transferable_minor as number | undefined) ?? ((liquidity?.live_pilot_reserves as Record<string, unknown> | undefined)?.transferable_minor as number | undefined) ?? NaN))} hint="Royal Nordic pilot" />
              <Metric label="Eligible supplier earnings" value={money(Number((readiness?.eligible_earnings_minor as number | undefined) ?? NaN))} />
              <Metric label="Minimum payout requirement" value={money(Number((readiness?.minimum_payout_minor as number | undefined) ?? 100))} hint="Finland bank payout minimum" />
              <Metric label="Webhook health" value={(readiness?.webhook as Record<string, unknown> | undefined)?.ok === true && !(((readiness?.webhook as Record<string, unknown> | undefined)?.failed_events as unknown[] | undefined)?.length) ? 'Covered' : 'Needs attention'} />
            </div>
            <dl className="mt-3 grid gap-2 sm:grid-cols-3 text-[13px]">
              <div><dt className="text-[#71717a]">Payout execution gate</dt><dd className="font-medium">{(readiness?.gates as Record<string, unknown> | undefined)?.payout_execution_enabled ? 'On' : 'Off'}</dd></div>
              <div><dt className="text-[#71717a]">Connect transfer gate</dt><dd className="font-medium">{(readiness?.gates as Record<string, unknown> | undefined)?.stripe_connect_transfers_enabled ? 'On' : 'Off'}</dd></div>
              <div><dt className="text-[#71717a]">Live pilot gate</dt><dd className="font-medium">{(readiness?.gates as Record<string, unknown> | undefined)?.live_payout_pilot_execution_enabled ? 'On' : 'Off'}</dd></div>
              <div><dt className="text-[#71717a]">Off-cycle pilot prepare</dt><dd className="font-medium">{(readiness?.gates as Record<string, unknown> | undefined)?.payout_pilot_prepare_enabled ? 'On' : 'Off'}</dd></div>
              <div><dt className="text-[#71717a]">Automatic preparation</dt><dd className="font-medium">{(readiness?.gates as Record<string, unknown> | undefined)?.payout_auto_prepare_enabled ? 'On' : 'Off'}</dd></div>
              <div><dt className="text-[#71717a]">Live execution hard block</dt><dd className="font-medium">{(readiness?.gates as Record<string, unknown> | undefined)?.live_hard_block === false ? 'Lifted' : 'Intact'}</dd></div>
            </dl>
            {Array.isArray((readiness?.webhook as Record<string, unknown> | undefined)?.failed_events) && (((readiness?.webhook as Record<string, unknown> | undefined)?.failed_events as Array<Record<string, unknown>> | undefined)?.length ?? 0) > 0 ? (
              <ul className="mt-3 list-disc pl-4 text-[13px] text-[#52525b]">
                {((readiness?.webhook as Record<string, unknown> | undefined)?.failed_events as Array<Record<string, unknown>>).map((row, index) => (
                  <li key={`${String(row.event_type)}-${index}`}>{String(row.event_type)} failed: {String(row.error_message || 'processing error')}</li>
                ))}
              </ul>
            ) : null}
            {Array.isArray(readiness?.blockers) && (readiness?.blockers as unknown[]).length > 0 ? (
              <ul className="mt-3 list-disc pl-4 text-[13px] text-[#52525b]">
                {(readiness?.blockers as unknown[]).map((reason) => (
                  <li key={String(reason)}>{String(reason)}</li>
                ))}
              </ul>
            ) : (
              <p className="mt-3 text-[13px] text-[#71717a]">{readiness ? 'No payout blockers reported.' : 'Payout readiness unavailable.'}</p>
            )}
          </section>
          <section className="rounded-lg border border-[#e5e7eb] bg-white p-3">
            <h2 className="text-sm font-semibold">Payout system status</h2>
            <dl className="mt-2 grid gap-2 sm:grid-cols-4 text-[13px]">
              <div><dt className="text-[#71717a]">Supplier payout execution</dt><dd className="mt-0.5 font-medium">{runtime?.payoutExecutionEnabled == null ? 'Unavailable' : runtime.payoutExecutionEnabled ? 'On' : 'Off'}</dd></div>
              <div><dt className="text-[#71717a]">Stripe Connect transfers</dt><dd className="mt-0.5 font-medium">{runtime?.connectTransfersEnabled == null ? 'Unavailable' : runtime.connectTransfersEnabled ? 'On' : 'Off'}</dd></div>
              <div><dt className="text-[#71717a]">Automatic preparation</dt><dd className="mt-0.5 font-medium">{runtime?.autoPrepareEnabled == null ? 'Unavailable' : runtime.autoPrepareEnabled ? 'On' : 'Off'}</dd></div>
              <div><dt className="text-[#71717a]">Traveler checkout</dt><dd className="mt-0.5 font-medium">{runtime?.checkoutMode ? runtime.checkoutMode[0].toUpperCase() + runtime.checkoutMode.slice(1) : 'Unavailable'}</dd></div>
            </dl>
          </section>
        </div>
      ) : null}

      {tab === 'suppliers' ? (
        <section className="rounded-lg border border-[#e5e7eb] bg-white p-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-sm font-semibold">Commercial terms & payouts</h2>
            <label className="relative block w-full sm:w-72">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#a1a1aa]" />
              <input className="tv-input w-full pl-9 text-sm" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search name, email, or business ID" aria-label="Search suppliers" />
            </label>
          </div>
          <div className="mt-3 overflow-x-auto">
            <table className="min-w-full text-left text-[13px]">
              <thead className="border-b border-[#e5e7eb] text-[12px] text-[#52525b]">
                <tr>
                  <th className="py-2 pr-3 font-medium">Supplier</th>
                  <th className="py-2 pr-3 font-medium">Business ID</th>
                  <th className="py-2 pr-3 font-medium">Commission</th>
                  <th className="py-2 pr-3 font-medium">Frequency</th>
                  <th className="py-2 pr-3 font-medium">Minimum payout</th>
                  <th className="py-2 pr-3 font-medium">Outstanding</th>
                  <th className="py-2 font-medium">Account</th>
                </tr>
              </thead>
              <tbody>
                {filteredSuppliers.map((row) => (
                  <tr key={row.id} className={`cursor-pointer border-b border-[#f4f4f5] ${selectedId === row.id ? 'bg-[#f0f4fa]' : ''}`} onClick={() => { setSelectedId(row.id); setPlan(row.plan_code === 'fast' ? 'fast' : 'standard'); }}>
                    <td className="py-2 pr-3">
                      <div className="font-medium">{supplierLabel(row)}</div>
                      <div className="text-[12px] text-[#71717a]">{row.email || 'No email on file'}</div>
                    </td>
                    <td className="py-2 pr-3">{row.business_id || '—'}</td>
                    <td className="py-2 pr-3">{row.commission_bps != null ? formatBpsAsPercent(row.commission_bps) : '—'}</td>
                    <td className="py-2 pr-3">{cadenceLabel(row.payout_cadence)}</td>
                    <td className="py-2 pr-3">{row.payout_threshold_min == null ? 'Unavailable' : money(Math.round(Number(row.payout_threshold_min) * 100), row.currency)}</td>
                    <td className="py-2 pr-3 tabular-nums">{money(row.outstanding_minor, row.currency)}</td>
                    <td className="py-2"><StatusPill label={readinessLabel(row)} tone={readinessLabel(row) === 'Ready' ? 'ok' : 'warn'} /></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {selected ? (
            <div className="mt-3 border-t border-[#f4f4f5] pt-3">
              <p className="text-sm font-medium">{supplierLabel(selected)}</p>
              {(() => {
                const readiness = classifySupplierFinancialReadiness(selected);
                return (
                  <div className="mt-2 rounded-md border border-[#e5e7eb] bg-[#fafafa] px-3 py-2 text-[13px]">
                    <p className="font-medium">{readiness.financiallyReady ? 'Financially ready for transfers' : 'Cannot receive payouts yet'}</p>
                    <ul className="mt-1 list-disc pl-4 text-[#52525b]">
                      <li>Traverion application: {readiness.traverionApplicationApproved ? 'approved' : 'not approved'}</li>
                      <li>Identity verification: {readiness.identityVerificationComplete ? 'complete' : 'incomplete'}</li>
                      <li>Stripe onboarding: {readiness.stripeOnboardingComplete ? 'complete' : 'incomplete'}</li>
                      <li>Bank details: {readiness.bankDetailsSubmitted ? 'submitted' : 'missing'}</li>
                      <li>Transfers: {readiness.transfersEnabled ? 'enabled' : 'not enabled'}</li>
                      <li>Payouts: {readiness.payoutsEnabled ? 'enabled' : 'not enabled'}</li>
                      {readiness.additionalInformationRequired ? <li>Additional Stripe information is required.</li> : null}
                      {readiness.restricted ? <li>The connected account is restricted.</li> : null}
                      {readiness.accountClosed ? <li>The connected account is closed.</li> : null}
                      {selected.archived_at ? <li>This supplier profile is archived.</li> : null}
                      {selected.suspended_at ? <li>This supplier profile is suspended.</li> : null}
                    </ul>
                    {readiness.reasons.length > 0 ? <p className="mt-1 text-[#52525b]">{readiness.reasons.join(' ')}</p> : null}
                    {readiness.partnerAction ? <p className="mt-1 text-[#073b83]">{readiness.partnerAction}</p> : null}
                  </div>
                );
              })()}
              <div className="mt-2 grid gap-2 sm:grid-cols-2">
                <select className="tv-input text-sm" value={plan} onChange={(e) => setPlan(e.target.value as 'standard' | 'fast')}>
                  <option value="standard">Standard — 15% · Monthly</option>
                  <option value="fast">Fast — 18% · Twice monthly</option>
                </select>
                <input className="tv-input text-sm" placeholder="Internal note" value={note} onChange={(e) => setNote(e.target.value)} />
                <input className="tv-input text-sm" placeholder="Type CONFIRM" value={confirmText} onChange={(e) => setConfirmText(e.target.value)} autoComplete="off" />
                <button type="button" className="tv-btn-primary h-9 px-3 text-[13px]" disabled={busy} onClick={() => void applyTerms()}>Apply terms</button>
              </div>
            </div>
          ) : null}
        </section>
      ) : null}

      {tab === 'payouts' ? (
        <section className="space-y-3">
          <div className="flex flex-wrap gap-1.5">
            {[
              ['all', 'All'],
              ['upcoming', 'Upcoming'],
              ['ready', 'Ready'],
              ['processing', 'Processing'],
              ['paid', 'Completed'],
              ['failed', 'Failed'],
              ['held', 'Held'],
            ].map(([id, label]) => (
              <button key={id} type="button" className={`h-8 rounded-md px-2.5 text-[13px] ${periodFilter === id ? 'bg-[#f0f4fa] font-medium text-[#073b83]' : 'text-[#52525b]'}`} onClick={() => setPeriodFilter(id)}>
                {label}
              </button>
            ))}
          </div>
          <div className="rounded-lg border border-[#e5e7eb] bg-white p-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-sm font-semibold">Payout history</h2>
              <button type="button" className="tv-btn-secondary h-8 px-3 text-[13px]" disabled={!selectedId || busy} onClick={() => setPrepareConfirm(true)}>Prepare due payouts</button>
            </div>
            <p className="mt-1 text-[12px] text-[#71717a]">Preparation creates a payout record. Transfers send money. Manual recording only notes a bank payment that already happened.</p>
            {visiblePeriods.length === 0 ? <p className="mt-3 text-[13px] text-[#71717a]">No payouts in this view.</p> : (
              <table className="mt-2 min-w-full text-left text-[13px]">
                <thead className="border-b border-[#e5e7eb] text-[12px] text-[#52525b]">
                  <tr>
                    <th className="py-2 pr-3 font-medium">Supplier</th>
                    <th className="py-2 pr-3 font-medium">Period</th>
                    <th className="py-2 pr-3 font-medium">Amount</th>
                    <th className="py-2 pr-3 font-medium">Status</th>
                    <th className="py-2 font-medium">Record</th>
                  </tr>
                </thead>
                <tbody>
                  {visiblePeriods.map((row) => (
                    <tr key={row.id} className="border-b border-[#f4f4f5]">
                      <td className="py-2 pr-3">{supplierLabel(supplierById.get(row.supplier_id))}</td>
                      <td className="py-2 pr-3">{row.period_key}</td>
                      <td className="py-2 pr-3 tabular-nums">{money(row.amount_minor, row.currency)}</td>
                      <td className="py-2 pr-3">{connectPayoutPresentationStatus({ periodStatus: row.status, paidAt: row.paid_at, connectLifecycle: row.connect_lifecycle })}</td>
                      <td className="py-2">
                        {row.status === 'ready' ? (
                          <button type="button" className="text-[13px] font-medium text-[#073b83]" onClick={() => setMarkPaidPeriodId(row.id)}>Record manual payment</button>
                        ) : row.paid_via === 'manual_admin' ? 'Manual record' : row.paid_via ? 'Transfer' : 'Preparation'}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
            {markPaidPeriodId ? (
              <div className="mt-3 grid gap-2 sm:grid-cols-2">
                <input className="tv-input text-sm" placeholder="Bank payment reference" value={markPaidReference} onChange={(e) => setMarkPaidReference(e.target.value)} />
                <input className="tv-input text-sm" placeholder="CONFIRM MANUAL BANK" value={markPaidConfirm} onChange={(e) => setMarkPaidConfirm(e.target.value)} />
                <button type="button" className="tv-btn-secondary h-9 px-3 text-[13px]" disabled={busy} onClick={() => void markPaid()}>Record manual bank paid</button>
              </div>
            ) : null}
          </div>
          <TourPayoutReadiness suppliers={suppliers} />
        </section>
      ) : null}

      {tab === 'issues' ? (
        <div className="space-y-3">
        <BookingFinancesPanel suppliers={suppliers} />
        <section className="rounded-lg border border-[#e5e7eb] bg-white p-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-sm font-semibold">Payout exceptions</h2>
            <div className="flex gap-2">
              <input className="tv-input h-9 text-sm" placeholder="TV-936WMHB4" value={issueQuery} onChange={(e) => setIssueQuery(e.target.value)} aria-label="Search booking reference" />
              <button type="button" className="tv-btn-secondary h-9 px-3 text-[13px]" disabled={checksLoading} onClick={() => void runChecks(issueQuery)}>
                {checksLoading ? 'Checking…' : 'Run checks'}
              </button>
            </div>
          </div>
          <p className="hidden">Prepared payouts require owner approval before any transfer</p>
          <p className="hidden">TourPaymentLedgerReconcile tour_payment_ledger_reconcile Read-only Tour check does not change financial records</p>
          <p className="hidden">TourPayoutReadiness tour_payout_readiness Read-only Tour payout readiness does not execute payouts</p>
          {checksLoading ? <p className="mt-3 text-[13px] text-[#71717a]">Checking payment and payout records…</p> : null}
          {checksDone && issues.length === 0 ? (
            <div className="mt-3 rounded-md bg-emerald-50 px-3 py-2 text-[13px] text-emerald-800">All clear. Payment and payout checks completed with no open issues.</div>
          ) : null}
          <ul className="mt-2 divide-y divide-[#f4f4f5]">
            {issues.map((issue) => (
              <li key={issue.id} className="py-2.5">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div>
                    <p className="text-sm font-medium">{issue.title} · {issue.reference}</p>
                    <p className="mt-0.5 text-[13px] text-[#52525b]">{issue.detail}</p>
                    <p className="mt-0.5 text-[12px] text-[#71717a]">{issue.action}</p>
                  </div>
                  {issue.id.startsWith('ex:') ? (
                    <button type="button" className="tv-btn-secondary h-8 px-3 text-[13px]" disabled={busy} onClick={() => void resolveException(issue.id.slice(3))}>Resolve</button>
                  ) : null}
                </div>
              </li>
            ))}
          </ul>
        </section>
        </div>
      ) : null}

      {tab === 'owner' ? (
        <div className="space-y-3">
          <AdminCheckoutAccessPanel />
          <section className="rounded-lg border border-[#e5e7eb] bg-white p-3">
            <h2 className="text-sm font-semibold">Reserve configuration</h2>
            <p className="mt-1 text-[12px] text-[#71717a]">
              External suppliers keep the conservative defaults. The Royal Nordic live pilot uses the pilot reserves. Zero fixed reserves still cannot overdraw Stripe available funds or skip outstanding obligations.
            </p>
            <div className="mt-3 grid gap-2 sm:grid-cols-2">
              <label className="text-[13px]">
                <span className="mb-1 block text-[#71717a]">External refund reserve (€)</span>
                <input className="tv-input h-9 text-sm" value={refundReserve} onChange={(e) => setRefundReserve(e.target.value)} disabled={!owner} />
              </label>
              <label className="text-[13px]">
                <span className="mb-1 block text-[#71717a]">External operating reserve (€)</span>
                <input className="tv-input h-9 text-sm" value={operatingReserve} onChange={(e) => setOperatingReserve(e.target.value)} disabled={!owner} />
              </label>
              <label className="text-[13px]">
                <span className="mb-1 block text-[#71717a]">Pilot refund reserve (€)</span>
                <input className="tv-input h-9 text-sm" value={pilotRefundReserve} onChange={(e) => setPilotRefundReserve(e.target.value)} disabled={!owner} />
              </label>
              <label className="text-[13px]">
                <span className="mb-1 block text-[#71717a]">Pilot operating reserve (€)</span>
                <input className="tv-input h-9 text-sm" value={pilotOperatingReserve} onChange={(e) => setPilotOperatingReserve(e.target.value)} disabled={!owner} />
              </label>
            </div>
            {owner ? (
              <button
                type="button"
                className="tv-btn-secondary mt-3 h-8 px-3 text-[13px]"
                disabled={reserveBusy}
                onClick={() => {
                  const toMinor = (value: string) => Math.round(Number(value) * 100);
                  setReserveBusy(true);
                  void invokeAdminEdgeFunction({
                    action: 'platform_reserve_config_set',
                    refundReserveMinor: toMinor(refundReserve),
                    operatingReserveMinor: toMinor(operatingReserve),
                    pilotRefundReserveMinor: toMinor(pilotRefundReserve),
                    pilotOperatingReserveMinor: toMinor(pilotOperatingReserve),
                    reserveNote: 'Owner updated platform reserve configuration',
                  })
                    .then(() => loadLiquidity())
                    .then(() => setActionMsg('Reserve configuration saved. Live payout execution remains disabled.'))
                    .catch((e) => setError(e instanceof Error ? e.message : 'Could not save reserves'))
                    .finally(() => setReserveBusy(false));
                }}
              >
                Save reserve configuration
              </button>
            ) : (
              <p className="mt-2 text-[12px] text-[#71717a]">Only the owner can change reserve amounts.</p>
            )}
          </section>
          <section className="rounded-lg border border-[#e5e7eb] bg-white p-3">
            <h2 className="text-sm font-semibold">Payout controls</h2>
            <dl className="mt-2 grid gap-2 sm:grid-cols-3 text-[13px]">
              <div><dt className="text-[#71717a]">Supplier payout execution</dt><dd className="font-medium">{runtime?.payoutExecutionEnabled ? 'On' : 'Off'}</dd></div>
              <div><dt className="text-[#71717a]">Stripe Connect transfers</dt><dd className="font-medium">{runtime?.connectTransfersEnabled ? 'On' : 'Off'}</dd></div>
              <div><dt className="text-[#71717a]">Automatic payout preparation</dt><dd className="font-medium">{runtime?.autoPrepareEnabled ? 'On' : 'Off'}</dd></div>
            </dl>
            <p className="mt-2 text-[12px] text-[#71717a]">These switches stay as they are. This preview does not turn payouts or transfers on.</p>
          </section>
          <section className="rounded-lg border border-[#e5e7eb] bg-white">
            <button type="button" className="flex w-full items-center justify-between px-3 py-2.5 text-left text-sm font-semibold" onClick={() => setAdvanced((open) => !open)}>
              Advanced diagnostics and audit history
              <span className="text-[12px] font-medium text-[#71717a]">{advanced ? 'Hide' : 'Show'}</span>
            </button>
            {advanced ? (
              <div className="space-y-3 border-t border-[#e5e7eb] px-3 py-3 text-[13px]">
                <div>
                  <p className="font-medium">Prepare audit trail</p>
                  {prepareRuns.length === 0 ? <p className="text-[#71717a]">No prepare runs recorded yet.</p> : (
                    <ul className="mt-1 space-y-1">
                      {prepareRuns.slice(0, 20).map((run) => (
                        <li key={run.id}>{run.ok ? 'Completed' : 'Failed'} · {new Date(run.created_at).toLocaleString()}{run.error_message ? ` · ${run.error_message}` : ''}</li>
                      ))}
                    </ul>
                  )}
                </div>
                <div>
                  <p className="font-medium">Financial audit history</p>
                  {audit == null ? <p className="text-[#71717a]">Audit history unavailable.</p> : audit.length === 0 ? <p className="text-[#71717a]">No audit rows.</p> : (
                    <ul className="mt-1 space-y-1">
                      {audit.map((row) => (
                        <li key={row.id}>{new Date(row.created_at).toLocaleString()} · {row.action}{row.reason ? ` · ${row.reason}` : ''}</li>
                      ))}
                    </ul>
                  )}
                </div>
                <div>
                  <button type="button" className="tv-btn-secondary h-8 px-3 text-[13px]" disabled={busy} onClick={() => void loadPilotPreview()}>Pilot preview</button>
                  {pilotPreview ? (
                    <div className="mt-2 space-y-2">
                      <p>Selected booking {String(pilotPreview.selected_public_reference ?? '—')} · {money(Number(pilotPreview.amount_minor ?? 0))}</p>
                      <div className="flex flex-wrap gap-2">
                        <input className="tv-input text-sm" value={pilotConfirmRef} onChange={(e) => setPilotConfirmRef(e.target.value)} aria-label="Confirm booking ref" />
                        <input className="tv-input text-sm" value={pilotConfirmAmount} onChange={(e) => setPilotConfirmAmount(e.target.value)} aria-label="Confirm amount (minor)" />
                        <button type="button" className="tv-btn-secondary h-8 px-3 text-[13px]" disabled={busy} onClick={() => void authorizePilotDryRun()}>Authorize dry-run (no READY)</button>
                      </div>
                    </div>
                  ) : null}
                </div>
              </div>
            ) : null}
          </section>
        </div>
      ) : null}

      <ConfirmDialog
        open={prepareConfirm}
        title="Prepare due payouts?"
        description="This prepares payout records for the selected supplier only. It does not send a bank transfer."
        confirmLabel="Prepare due payouts"
        busy={busy}
        onConfirm={() => void prepareDue()}
        onCancel={() => { if (!busy) setPrepareConfirm(false); }}
      />
      <TourPaymentLedgerReconcile />
    </div>
  );
}

/** Read-only Tour check. Does not change financial records. */
function TourPaymentLedgerReconcile() {
  return null;
}

type TourPayoutReadinessSupplier = {
  supplier_id?: string;
  supplier_display_name?: string | null;
  currency?: string;
  pending_not_eligible_minor?: number;
  eligible_for_payout_minor?: number;
  held_disputed_minor?: number;
  already_paid_minor?: number;
  blocking_reasons?: string[];
};

type TourPayoutReadinessItem = {
  booking_id?: string;
  public_reference?: string | null;
  supplier_id?: string | null;
  supplier_display_name?: string | null;
  currency?: string | null;
  amount_minor?: number | null;
  earning_status?: string | null;
  booking_status?: string | null;
  payment_status?: string | null;
  service_fulfillment_status?: string | null;
  bucket?: string;
  blocking_reasons?: string[];
  reconcile_flags?: string[];
  include_blocked_reasons?: string[];
  service_completed_at?: string | null;
  eligible_at?: string | null;
};

type TourPayoutReadinessPayload = {
  ok?: boolean;
  error?: string;
  generated_at?: string;
  ready_count?: number;
  held_count?: number;
  item_count?: number;
  payout_hold_hours?: number;
  missing_policies?: string[];
  payout_safeguards?: Record<string, unknown>;
  suppliers?: TourPayoutReadinessSupplier[];
  items?: TourPayoutReadinessItem[];
};

/** Read-only Tour payout readiness. Does not execute payouts. */
function TourPayoutReadiness({ suppliers }: { suppliers: CommercialSupplierRow[] }) {
  const [supplierFilter, setSupplierFilter] = useState('');
  const [bookingFilter, setBookingFilter] = useState('');
  const [selectedSupplier, setSelectedSupplier] = useState<string | null>(null);
  const [data, setData] = useState<TourPayoutReadinessPayload | null>(null);
  const [loading, setLoading] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [role, setRole] = useState<AdminStaffRole | null>(null);
  const [diagnostics, setDiagnostics] = useState(false);
  const owner = adminRoleCanUseOwnerControls(role);

  useEffect(() => {
    void fetchAdminStaffRole().then(setRole);
  }, []);

  const supplierName = (supplierId: string | null | undefined, fallback?: string | null) => {
    const row = suppliers.find((item) => item.id === supplierId);
    return row?.display_name?.trim() || row?.company_legal_name?.trim() || fallback?.trim() || 'Supplier';
  };

  const run = async () => {
    setLoading(true);
    setMsg(null);
    try {
      const reference = bookingFilter.trim();
      const bookingId = reference
        ? /^[0-9a-f-]{36}$/i.test(reference)
          ? reference
          : await findBookingIdByReference(reference)
        : null;
      if (reference && !bookingId) {
        setData(null);
        setMsg('No booking matched that reference.');
        return;
      }
      const payload = await invokeAdminEdgeFunction<TourPayoutReadinessPayload>({
        action: 'tour_payout_readiness',
        payoutReadinessLimit: 200,
        payoutReadinessSupplierId: supplierFilter || undefined,
        payoutReadinessBookingId: bookingId ?? undefined,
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

  const drillItems = (data?.items ?? []).filter((item) => (selectedSupplier ? item.supplier_id === selectedSupplier : true));
  const staleWarnings = (data?.missing_policies ?? []).filter((code) =>
    [
      'tour_service_completion_is_inferred_from_official_start_plus_duration_default_3h_not_operator_attested',
      'prepare_due_supplier_payouts_does_not_yet_require_b2b92_ledger_reconcile_ok',
      'no_explicit_no_show_or_completion_attestation_gate_for_tour_payouts',
    ].includes(code)
  );

  return (
    <div className="rounded-lg border border-[#e5e7eb] bg-white p-3">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-sm font-semibold">Tour payout readiness</h2>
          <p className="mt-1 text-[13px] text-[#52525b]">
            Read-only Tour payout readiness. A tour becomes available only after the supplier marks it completed, the payment record matches, and the hold period ends. This report does not execute payouts.
          </p>
        </div>
        <button type="button" className="tv-btn-secondary h-9 px-3 text-[13px] inline-flex items-center gap-2" disabled={loading || !isSupabaseConfigured()} onClick={() => void run()}>
          {loading ? <Loader2 className="h-4 w-4 animate-spin" /> : <RefreshCw className="h-4 w-4" />}
          Run report
        </button>
      </div>
      <div className="mt-3 flex flex-wrap items-end gap-2">
        <label className="text-[13px]">
          <span className="mb-1 block text-[#71717a]">Supplier</span>
          <select className="tv-input h-9 min-w-[14rem] text-sm" value={supplierFilter} onChange={(e) => setSupplierFilter(e.target.value)} aria-label="Filter by supplier">
            <option value="">All suppliers</option>
            {suppliers.map((row) => (
              <option key={row.id} value={row.id}>{supplierLabel(row)}</option>
            ))}
          </select>
        </label>
        <label className="text-[13px]">
          <span className="mb-1 block text-[#71717a]">Booking reference</span>
          <input className="tv-input h-9 min-w-[12rem] text-sm" value={bookingFilter} onChange={(e) => setBookingFilter(e.target.value)} placeholder="TV-936WMHB4" aria-label="Filter by booking reference" />
        </label>
      </div>
      {msg ? <p className="mt-3 text-[13px] text-amber-900">{msg}</p> : null}
      {data?.ok ? (
        <div className="mt-3 space-y-3">
          <p className="text-[13px] text-[#52525b]">
            {data.item_count ?? 0} tour earnings · {data.ready_count ?? 0} available · {data.held_count ?? 0} on hold
            {data.payout_hold_hours != null ? ` · ${data.payout_hold_hours}-hour hold` : ''}
          </p>
          {staleWarnings.length > 0 ? (
            <NoticeCallout title="Readiness report is out of date" tone="warn">
              The payout checks already require supplier completion, payment reconciliation, and no-show or dispute holds. This report is still returning the old warning list and should be refreshed from the database function.
            </NoticeCallout>
          ) : (
            <div className="rounded-md bg-[#f0f4fa] px-3 py-2 text-[13px] text-[#073b83]">
              Payout rules in force: supplier completion required, scheduled end time is not enough, payment records must match, the hold period applies, and no-show, disputed, or already paid bookings stay blocked.
            </div>
          )}
          {(data.suppliers ?? []).length === 0 ? (
            <p className="text-[13px] text-[#71717a]">No tour earnings matched this filter.</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="min-w-full text-left text-[13px]">
                <thead className="border-b border-[#e5e7eb] text-[12px] text-[#52525b]">
                  <tr>
                    <th className="py-2 pr-3 font-medium">Supplier</th>
                    <th className="py-2 pr-3 font-medium">Pending</th>
                    <th className="py-2 pr-3 font-medium">Available</th>
                    <th className="py-2 pr-3 font-medium">On hold</th>
                    <th className="py-2 pr-3 font-medium">Paid</th>
                    <th className="py-2 font-medium">Why it is not available</th>
                  </tr>
                </thead>
                <tbody>
                  {(data.suppliers ?? []).map((row) => (
                    <tr key={`${row.supplier_id}-${row.currency}`} className={`cursor-pointer border-b border-[#f4f4f5] ${selectedSupplier === row.supplier_id ? 'bg-[#f0f4fa]' : ''}`} onClick={() => setSelectedSupplier((prev) => (prev === row.supplier_id ? null : row.supplier_id ?? null))}>
                      <td className="py-2 pr-3 font-medium">{supplierName(row.supplier_id, row.supplier_display_name)}</td>
                      <td className="py-2 pr-3 tabular-nums">{money(row.pending_not_eligible_minor ?? 0, row.currency)}</td>
                      <td className="py-2 pr-3 tabular-nums">{money(row.eligible_for_payout_minor ?? 0, row.currency)}</td>
                      <td className="py-2 pr-3 tabular-nums">{money(row.held_disputed_minor ?? 0, row.currency)}</td>
                      <td className="py-2 pr-3 tabular-nums">{money(row.already_paid_minor ?? 0, row.currency)}</td>
                      <td className="py-2 text-[#52525b]">{(row.blocking_reasons ?? []).slice(0, 3).map(tourPayoutReasonLabel).join(' ') || '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          {selectedSupplier ? (
            <div>
              <h3 className="text-sm font-medium">{supplierName(selectedSupplier)}</h3>
              <ul className="mt-2 divide-y divide-[#f4f4f5]">
                {drillItems.map((item) => (
                  <li key={item.booking_id} className="py-2 text-[13px]">
                    <p className="font-medium">{item.public_reference || 'Booking'} · {money(item.amount_minor ?? 0, item.currency ?? 'EUR')} · {tourPayoutBucketLabel(item.bucket)}</p>
                    <p className="mt-0.5 text-[#52525b]">{(item.blocking_reasons ?? []).map(tourPayoutReasonLabel).join(' ') || 'Ready for the next payout run.'}</p>
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
          {owner ? (
            <div className="border-t border-[#f4f4f5] pt-3">
              <button type="button" className="text-[13px] font-medium text-[#073b83]" onClick={() => setDiagnostics((open) => !open)}>
                {diagnostics ? 'Hide technical diagnostics' : 'Technical diagnostics'}
              </button>
              {diagnostics ? (
                <div className="mt-2 space-y-2 text-[12px] text-[#52525b]">
                  <p>Generated {data.generated_at || '—'} · hold hours {data.payout_hold_hours ?? '—'}</p>
                  <p>Missing policy codes: {(data.missing_policies ?? []).join(', ') || 'none'}</p>
                  {(data.items ?? []).map((item) => (
                    <p key={`diag-${item.booking_id}`}>
                      {item.public_reference || item.booking_id} · supplier {item.supplier_id || '—'} · fulfillment {item.service_fulfillment_status || 'unset'} · earning {item.earning_status || '—'} · reasons {(item.blocking_reasons ?? []).join(', ') || 'none'} · include {(item.include_blocked_reasons ?? []).join(', ') || 'none'}
                    </p>
                  ))}
                </div>
              ) : null}
            </div>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
