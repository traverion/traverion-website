import { useCallback, useEffect, useMemo, useState } from 'react';
import { Download, Loader2, RefreshCw, Search } from 'lucide-react';
import { invokeAdminEdgeFunction } from '../../lib/adminEdgeFunction';
import { isSupabaseConfigured } from '../../lib/supabase';
import { SUPPORTED_CURRENCIES, formatMoney } from '../../lib/money';
import { csvSafeCell } from '../../lib/csv-export';
import { loadAdminFinanceSources } from '../../data/admin-finance-dashboard';
import {
  buildFinanceDashboard,
  financeDateRange,
  formatFinanceMinor,
  type FinanceDatePreset,
  type FinanceDashboardModel,
  type FinanceTransaction,
} from '../../lib/admin-finance-dashboard';
import AdminStripeTestNotice from './AdminStripeTestNotice';
import AdminStripeDiscrepancySection from './AdminStripeDiscrepancySection';
import AdminPayoutWorkspace from './AdminPayoutWorkspace';
import BookingFinancesPanel from './BookingFinancesPanel';
import NoticeCallout from '../NoticeCallout';
import { adminRoleCanUseOwnerControls, fetchAdminAccess } from '../../lib/admin-staff-role';
import type { AdminPermission, AdminRole } from '../../lib/admin-team';

type RecordPayoutPayload = { ok: true; id: string };
type MetricKey =
  | 'all'
  | 'customer_payment'
  | 'refund'
  | 'supplier_entitlement'
  | 'commission'
  | 'cancellation_fee'
  | 'processing_fee'
  | 'payout'
  | 'supplier_debt';

const PRESETS: Array<[FinanceDatePreset, string]> = [
  ['today', 'Today'],
  ['last_7', 'Last 7 days'],
  ['last_30', 'Last 30 days'],
  ['this_month', 'This month'],
  ['this_year', 'This year'],
  ['custom', 'Custom'],
];

const emptyPayoutForm = {
  supplierId: '',
  amount: '',
  currency: 'EUR',
  periodStart: '',
  periodEnd: '',
  status: 'paid' as 'paid' | 'pending',
  note: '',
};

function RecordPayoutForm({ onRecorded }: { onRecorded: () => void }) {
  const [form, setForm] = useState(emptyPayoutForm);
  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);

  const submit = useCallback(async () => {
    setFormError(null);
    setSuccess(null);
    const supplierId = form.supplierId.trim();
    const amount = Number(form.amount);
    if (!supplierId) return setFormError('Supplier user ID is required.');
    if (!Number.isFinite(amount) || amount <= 0) return setFormError('Amount must be a positive number.');
    if (!form.periodStart || !form.periodEnd) return setFormError('Period start and end are required.');
    if (form.periodEnd < form.periodStart) return setFormError('Period end cannot be before period start.');
    setSubmitting(true);
    try {
      await invokeAdminEdgeFunction<RecordPayoutPayload>({
        action: 'record_supplier_payout',
        payoutSupplierId: supplierId,
        payoutAmount: amount,
        payoutCurrency: form.currency,
        payoutPeriodStart: form.periodStart,
        payoutPeriodEnd: form.periodEnd,
        payoutStatus: form.status,
        payoutNote: form.note.trim() || null,
      });
      setSuccess(`Recorded ${formatMoney(amount, form.currency)} as ${form.status}.`);
      setForm(emptyPayoutForm);
      onRecorded();
    } catch (e) {
      setFormError(e instanceof Error ? e.message : 'Could not record payout');
    } finally {
      setSubmitting(false);
    }
  }, [form, onRecorded]);

  return (
    <div className="mt-3 grid gap-2 sm:grid-cols-2">
      <input className="tv-input text-sm" placeholder="Supplier user ID" value={form.supplierId} onChange={(e) => setForm((f) => ({ ...f, supplierId: e.target.value }))} />
      <select className="tv-input text-sm" value={form.status} onChange={(e) => setForm((f) => ({ ...f, status: e.target.value as 'paid' | 'pending' }))}>
        <option value="paid">Paid</option>
        <option value="pending">Pending</option>
      </select>
      <input className="tv-input text-sm" type="number" min="0" step="0.01" placeholder="Amount" value={form.amount} onChange={(e) => setForm((f) => ({ ...f, amount: e.target.value }))} />
      <select className="tv-input text-sm" value={form.currency} onChange={(e) => setForm((f) => ({ ...f, currency: e.target.value }))}>
        {SUPPORTED_CURRENCIES.map((code) => <option key={code} value={code}>{code}</option>)}
      </select>
      <input className="tv-input text-sm" type="date" aria-label="Period start" value={form.periodStart} onChange={(e) => setForm((f) => ({ ...f, periodStart: e.target.value }))} />
      <input className="tv-input text-sm" type="date" aria-label="Period end" value={form.periodEnd} onChange={(e) => setForm((f) => ({ ...f, periodEnd: e.target.value }))} />
      <input className="tv-input text-sm sm:col-span-2" placeholder="Note" value={form.note} onChange={(e) => setForm((f) => ({ ...f, note: e.target.value }))} />
      {formError ? <p className="text-[13px] text-red-800 sm:col-span-2">{formError}</p> : null}
      {success ? <p className="text-[13px] text-emerald-800 sm:col-span-2">{success}</p> : null}
      <button type="button" className="tv-btn-primary h-9 px-3 text-[13px] sm:col-span-2" disabled={submitting} onClick={() => void submit()}>
        {submitting ? 'Recording…' : 'Record a payout'}
      </button>
    </div>
  );
}

function Metric({
  label,
  value,
  active,
  onClick,
}: {
  label: string;
  value: string;
  active: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={`rounded-lg border px-3 py-2.5 text-left ${active ? 'border-[#073b83] bg-[#f0f4fa]' : 'border-[#e5e7eb] bg-white hover:bg-[#fafafa]'}`}
    >
      <span className="block text-[12px] text-[#71717a]">{label}</span>
      <span className="mt-1 block text-lg font-semibold tabular-nums tracking-tight text-[#18181b]">{value}</span>
    </button>
  );
}

function downloadCsv(rows: FinanceTransaction[]) {
  const header = ['date', 'type', 'reference', 'supplier', 'currency', 'amount'];
  const lines = rows.map((row) =>
    [
      row.at ?? '',
      row.label,
      row.reference,
      row.supplierName,
      row.currency,
      (row.minor / 100).toFixed(2),
    ].map(csvSafeCell).join(',')
  );
  const blob = new Blob([[header.join(','), ...lines].join('\n')], { type: 'text/csv;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = 'traverion-finance.csv';
  link.click();
  URL.revokeObjectURL(url);
}

export default function AdminFinancePanel() {
  const [preset, setPreset] = useState<FinanceDatePreset>('this_year');
  const [customFrom, setCustomFrom] = useState('');
  const [customTo, setCustomTo] = useState('');
  const [model, setModel] = useState<FinanceDashboardModel | null>(null);
  const [currency, setCurrency] = useState('EUR');
  const [metric, setMetric] = useState<MetricKey>('all');
  const [supplierQuery, setSupplierQuery] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [advanced, setAdvanced] = useState(false);
  const [role, setRole] = useState<AdminRole | null>(null);
  const [permissions, setPermissions] = useState<AdminPermission[]>([]);
  const owner = adminRoleCanUseOwnerControls(role);
  const canInvestigate = owner || permissions.includes('investigations');

  useEffect(() => {
    void fetchAdminAccess().then((access) => {
      setRole(access.role);
      setPermissions(access.permissions);
    });
  }, []);

  const load = useCallback(async () => {
    if (!isSupabaseConfigured()) return;
    setLoading(true);
    setError(null);
    try {
      const sources = await loadAdminFinanceSources();
      const next = buildFinanceDashboard({
        range: financeDateRange(preset, new Date(), customFrom, customTo),
        ...sources,
      });
      setModel(next);
      setCurrency((current) => (next.currencies.includes(current) ? current : next.currencies[0] || 'EUR'));
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not load finance');
      setModel(null);
    } finally {
      setLoading(false);
    }
  }, [preset, customFrom, customTo]);

  useEffect(() => {
    void load();
  }, [load]);

  const overview = model?.overviewByCurrency[currency];
  const transactions = useMemo(() => {
    const rows = (model?.transactions ?? []).filter((row) => row.currency === currency);
    return metric === 'all' ? rows : rows.filter((row) => row.kind === metric);
  }, [model, currency, metric]);
  const suppliers = useMemo(() => {
    const q = supplierQuery.trim().toLowerCase();
    return (model?.suppliers ?? []).filter((row) => row.currency === currency && (!q || row.supplierName.toLowerCase().includes(q)));
  }, [model, currency, supplierQuery]);
  const chart = (model?.chart ?? []).filter((point) => point.currency === currency);
  const maxChart = Math.max(...chart.map((point) => point.paymentsMinor), 1);

  return (
    <div className="admin-finance space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-xl font-semibold tracking-tight text-[#18181b]">Finance</h1>
        <div className="flex items-center gap-2">
          <button type="button" className="tv-btn-secondary h-9 px-3 text-[13px]" disabled={loading} onClick={() => void load()} aria-label="Refresh finance">
            {loading ? <Loader2 className="h-4 w-4 animate-spin" /> : <RefreshCw className="h-4 w-4" />}
          </button>
          <button type="button" className="tv-btn-secondary inline-flex h-9 items-center gap-1.5 px-3 text-[13px]" disabled={transactions.length === 0} onClick={() => downloadCsv(transactions)}>
            <Download className="h-4 w-4" /> CSV
          </button>
        </div>
      </div>

      <AdminStripeTestNotice body="These figures come from Traverion records. Stripe available and pending balances stay separate from platform earnings." />

      <div className="flex flex-wrap items-center gap-1.5">
        {PRESETS.map(([id, label]) => (
          <button key={id} type="button" className={`h-8 rounded-md px-2.5 text-[13px] ${preset === id ? 'bg-[#f0f4fa] font-medium text-[#073b83]' : 'text-[#52525b]'}`} onClick={() => setPreset(id)}>
            {label}
          </button>
        ))}
        {preset === 'custom' ? (
          <>
            <input className="tv-input h-8 text-[13px]" type="date" aria-label="From" value={customFrom} onChange={(e) => setCustomFrom(e.target.value)} />
            <input className="tv-input h-8 text-[13px]" type="date" aria-label="To" value={customTo} onChange={(e) => setCustomTo(e.target.value)} />
          </>
        ) : null}
        {(model?.currencies.length ?? 0) > 1 ? (
          <select className="tv-input h-8 text-[13px]" aria-label="Currency" value={currency} onChange={(e) => setCurrency(e.target.value)}>
            {model?.currencies.map((code) => <option key={code} value={code}>{code}</option>)}
          </select>
        ) : null}
      </div>

      {error ? <NoticeCallout title="Could not load finance" tone="danger">{error}</NoticeCallout> : null}
      {!loading && model && model.missingFeeBookingIds.length > 0 ? (
        <NoticeCallout title="Stripe processing fees are incomplete" tone="warn">
          {model.missingFeeBookingIds.length} paid booking{model.missingFeeBookingIds.length === 1 ? '' : 's'} {model.missingFeeBookingIds.length === 1 ? 'has' : 'have'} no recorded processing fee. Net earnings stay unavailable. Amounts are not estimated.
        </NoticeCallout>
      ) : null}
      {!loading && model && !model.feesAvailable ? (
        <NoticeCallout title="Processing fees unavailable" tone="warn">
          The fee ledger could not be read. Missing fees are not treated as zero.
        </NoticeCallout>
      ) : null}
      {!loading && model && model.missingSnapshotBookingIds.length > 0 ? (
        <NoticeCallout title="Commission records are incomplete" tone="warn">
          {model.missingSnapshotBookingIds.length} paid booking{model.missingSnapshotBookingIds.length === 1 ? '' : 's'} {model.missingSnapshotBookingIds.length === 1 ? 'has' : 'have'} no commercial snapshot. Commission and net earnings stay unavailable. Amounts are not estimated.
        </NoticeCallout>
      ) : null}
      {!loading && model && !model.ledgerAvailable ? (
        <NoticeCallout title="Cancellation fees and supplier debts need a ledger read" tone="warn">
          Cancellation fee revenue and outstanding supplier debts stay unavailable until Finance can read the supplier ledger. Amounts are not estimated.
        </NoticeCallout>
      ) : null}

      {overview ? (
        <section className="grid gap-2 sm:grid-cols-2 xl:grid-cols-4">
          <Metric label="Customer payments" value={formatFinanceMinor(overview.customerPaymentsMinor, currency)} active={metric === 'customer_payment'} onClick={() => setMetric('customer_payment')} />
          <Metric label="Supplier earnings" value={formatFinanceMinor(overview.supplierEarningsMinor, currency)} active={metric === 'supplier_entitlement'} onClick={() => setMetric('supplier_entitlement')} />
          <Metric label="Traverion gross commission" value={formatFinanceMinor(overview.commissionRevenueMinor, currency)} active={metric === 'commission'} onClick={() => setMetric('commission')} />
          <Metric label="Stripe processing costs" value={overview.processingFeesIncomplete ? 'Incomplete' : formatFinanceMinor(overview.processingFeesMinor, currency)} active={metric === 'processing_fee'} onClick={() => setMetric('processing_fee')} />
          <Metric label="Other platform fees" value={formatFinanceMinor(overview.otherPlatformFeesMinor, currency)} active={metric === 'cancellation_fee'} onClick={() => setMetric('cancellation_fee')} />
          <Metric label="Traverion earnings after fees" value={formatFinanceMinor(overview.earningsAfterFeesMinor, currency)} active={metric === 'commission'} onClick={() => setMetric('commission')} />
          <Metric label="Outstanding supplier liabilities" value={formatFinanceMinor(overview.outstandingSupplierMinor, currency)} active={metric === 'supplier_entitlement'} onClick={() => setMetric('supplier_entitlement')} />
          <Metric label="Available supplier payouts" value={formatFinanceMinor(overview.availableSupplierPayoutsMinor, currency)} active={metric === 'payout'} onClick={() => setMetric('payout')} />
          <div className="rounded-lg border border-[#e5e7eb] bg-white px-3 py-2.5">
            <span className="block text-[12px] text-[#71717a]">Stripe balance</span>
            <span className="mt-1 block text-[13px] font-medium text-[#52525b]">Unavailable. Available and pending Stripe balances are not platform earnings.</span>
          </div>
        </section>
      ) : null}

      {chart.length > 0 ? (
        <section className="rounded-lg border border-[#e5e7eb] bg-white p-3">
          <h2 className="text-sm font-semibold">Revenue and earnings</h2>
          <ul className="mt-3 flex h-28 items-end gap-3 overflow-x-auto">
            {chart.map((point) => (
              <li key={point.day} className="flex w-12 shrink-0 flex-col items-center gap-1">
                <div className="flex h-20 items-end gap-1">
                  <span className="block w-3 rounded-sm bg-[#073b83]" style={{ height: `${Math.max(4, (point.paymentsMinor / maxChart) * 100)}%` }} title={`Payments ${formatFinanceMinor(point.paymentsMinor, currency)}`} />
                  <span className="block w-3 rounded-sm bg-[#93c5fd]" style={{ height: `${Math.max(4, (point.commissionMinor / maxChart) * 100)}%` }} title={`Commission ${formatFinanceMinor(point.commissionMinor, currency)}`} />
                </div>
                <span className="text-[10px] text-[#71717a]">{point.day.slice(5)}</span>
              </li>
            ))}
          </ul>
          <p className="mt-2 text-[12px] text-[#71717a]">Navy is customer payments. Light blue is commission. Supplier balances are not included.</p>
        </section>
      ) : null}

      <section className="rounded-lg border border-[#e5e7eb] bg-white p-3">
        <h2 className="text-sm font-semibold">Booking breakdown</h2>
        <div className="mt-2 overflow-x-auto">
          <table className="min-w-full text-left text-[13px]">
            <thead className="border-b border-[#e5e7eb] text-[12px] text-[#52525b]">
              <tr>
                <th className="py-2 pr-3 font-medium">Booking</th>
                <th className="py-2 pr-3 font-medium">Customer paid</th>
                <th className="py-2 pr-3 font-medium">Supplier earnings</th>
                <th className="py-2 pr-3 font-medium">Commission</th>
                <th className="py-2 pr-3 font-medium">Stripe fee</th>
                <th className="py-2 font-medium">After fees</th>
              </tr>
            </thead>
            <tbody>
              {(model?.bookingBreakdowns ?? []).filter((row) => row.currency === currency).map((row) => (
                <tr key={row.bookingId} className="border-b border-[#f4f4f5] last:border-0">
                  <td className="py-2 pr-3 font-medium text-[#073b83]">{row.reference}</td>
                  <td className="py-2 pr-3 tabular-nums">{formatFinanceMinor(row.customerPaidMinor, row.currency)}</td>
                  <td className="py-2 pr-3 tabular-nums">{formatFinanceMinor(row.supplierEarningsMinor, row.currency)}</td>
                  <td className="py-2 pr-3 tabular-nums">{formatFinanceMinor(row.commissionMinor, row.currency)}</td>
                  <td className="py-2 pr-3 tabular-nums">{row.feePending ? 'Pending' : formatFinanceMinor(row.processingFeeMinor, row.currency)}</td>
                  <td className="py-2 tabular-nums">{formatFinanceMinor(row.earningsAfterFeesMinor, row.currency)}</td>
                </tr>
              ))}
              {(model?.bookingBreakdowns ?? []).filter((row) => row.currency === currency).length === 0 ? (
                <tr><td className="py-3 text-[#71717a]" colSpan={6}>No paid bookings in this period.</td></tr>
              ) : null}
            </tbody>
          </table>
        </div>
      </section>

      <section className="rounded-lg border border-[#e5e7eb] bg-white p-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-sm font-semibold">Supplier balances</h2>
          <label className="relative block w-full sm:w-64">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#a1a1aa]" />
            <input className="tv-input w-full pl-9 text-sm" value={supplierQuery} onChange={(e) => setSupplierQuery(e.target.value)} placeholder="Search suppliers" aria-label="Search suppliers" />
          </label>
        </div>
        {overview ? (
          <dl className="mt-3 grid gap-2 sm:grid-cols-5">
            {[
              ['Awaiting clearance', overview.awaitingClearanceMinor],
              ['Eligible for payout', overview.eligibleMinor],
              ['Scheduled payouts', overview.scheduledMinor],
              ['Completed payouts', overview.completedPayoutsMinor],
              ['Outstanding debts', overview.supplierDebtMinor],
            ].map(([label, value]) => (
              <div key={String(label)}>
                <dt className="text-[12px] text-[#71717a]">{label}</dt>
                <dd className="mt-0.5 text-sm font-semibold tabular-nums">{typeof value === 'number' || value == null ? formatFinanceMinor(value as number | null, currency) : value}</dd>
              </div>
            ))}
          </dl>
        ) : null}
        <div className="mt-3 overflow-x-auto">
          <table className="min-w-full text-left text-[13px]">
            <thead className="border-b border-[#e5e7eb] text-[12px] text-[#52525b]">
              <tr>
                <th className="py-2 pr-3 font-medium">Supplier</th>
                <th className="py-2 pr-3 font-medium">Awaiting</th>
                <th className="py-2 pr-3 font-medium">Eligible</th>
                <th className="py-2 pr-3 font-medium">Scheduled</th>
                <th className="py-2 pr-3 font-medium">Completed</th>
                <th className="py-2 font-medium">Debt</th>
              </tr>
            </thead>
            <tbody>
              {suppliers.map((row) => (
                <tr key={`${row.supplierId}-${row.currency}`} className="border-b border-[#f4f4f5] last:border-0">
                  <td className="py-2 pr-3">{row.supplierName}</td>
                  <td className="py-2 pr-3 tabular-nums">{formatFinanceMinor(row.awaitingClearanceMinor, row.currency)}</td>
                  <td className="py-2 pr-3 tabular-nums">{formatFinanceMinor(row.eligibleMinor, row.currency)}</td>
                  <td className="py-2 pr-3 tabular-nums">{formatFinanceMinor(row.scheduledMinor, row.currency)}</td>
                  <td className="py-2 pr-3 tabular-nums">{formatFinanceMinor(row.completedMinor, row.currency)}</td>
                  <td className="py-2 tabular-nums">{formatFinanceMinor(row.debtMinor, row.currency)}</td>
                </tr>
              ))}
              {suppliers.length === 0 ? <tr><td className="py-3 text-[#71717a]" colSpan={6}>No supplier balances in this period.</td></tr> : null}
            </tbody>
          </table>
        </div>
      </section>

      <section className="rounded-lg border border-[#e5e7eb] bg-white p-3">
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-sm font-semibold">Transactions</h2>
          {metric !== 'all' ? <button type="button" className="text-[13px] font-medium text-[#073b83]" onClick={() => setMetric('all')}>Show all</button> : null}
        </div>
        <div className="mt-2 overflow-x-auto">
          <table className="min-w-full text-left text-[13px]">
            <thead className="border-b border-[#e5e7eb] text-[12px] text-[#52525b]">
              <tr>
                <th className="py-2 pr-3 font-medium">Date</th>
                <th className="py-2 pr-3 font-medium">Type</th>
                <th className="py-2 pr-3 font-medium">Reference</th>
                <th className="py-2 pr-3 font-medium">Supplier</th>
                <th className="py-2 font-medium">Amount</th>
              </tr>
            </thead>
            <tbody>
              {transactions.map((row) => (
                <tr key={row.id} className="border-b border-[#f4f4f5] last:border-0">
                  <td className="py-2 pr-3 whitespace-nowrap">{row.at ? row.at.slice(0, 10) : '—'}</td>
                  <td className="py-2 pr-3">{row.label}</td>
                  <td className="py-2 pr-3 font-medium text-[#073b83]">{row.reference}</td>
                  <td className="py-2 pr-3">{row.supplierName}</td>
                  <td className="py-2 tabular-nums">{formatFinanceMinor(row.minor, row.currency)}</td>
                </tr>
              ))}
              {transactions.length === 0 ? <tr><td className="py-3 text-[#71717a]" colSpan={5}>No transactions in this period.</td></tr> : null}
            </tbody>
          </table>
        </div>
      </section>

      {canInvestigate || owner || permissions.includes('payouts') ? <AdminPayoutWorkspace owner={owner} /> : null}

      {canInvestigate ? <BookingFinancesPanel suppliers={[]} /> : null}

      <section className="rounded-lg border border-[#e5e7eb] bg-white">
        <button type="button" className="flex w-full items-center justify-between px-3 py-2.5 text-left text-sm font-semibold" onClick={() => setAdvanced((open) => !open)} aria-expanded={advanced}>
          Reconciliation and payout records
          <span className="text-[12px] font-medium text-[#71717a]">{advanced ? 'Hide' : 'Show'}</span>
        </button>
        {advanced ? (
          <div className="border-t border-[#e5e7eb] px-3 py-3">
            {owner ? (
              <>
                <p className="text-[13px] text-[#52525b]">Recording a payout does not send money. It records a transfer that already happened.</p>
                <RecordPayoutForm onRecorded={() => void load()} />
                <div className="mt-4">
                  <AdminStripeDiscrepancySection />
                </div>
              </>
            ) : (
              <p className="text-[13px] text-[#52525b]">Payout records are visible in the reports above. Recording a payout and Stripe reconciliation stay with the owner.</p>
            )}
          </div>
        ) : null}
      </section>
    </div>
  );
}
