import { useCallback, useEffect, useMemo, useState } from 'react';
import { invokeAdminEdgeFunction } from '../../lib/adminEdgeFunction';
import { formatFinanceMinor } from '../../lib/admin-finance-dashboard';
import { connectPayoutPresentationStatus } from '../../lib/connect-payout-status';
import NoticeCallout from '../NoticeCallout';

type PeriodRow = {
  id: string;
  supplier_id: string;
  currency: string;
  status: string;
  amount_minor: number;
  period_key: string;
  scheduled_for: string | null;
  paid_at: string | null;
  connect_lifecycle?: string | null;
  approved_at?: string | null;
};

type JobRow = {
  id: string;
  job_name: string;
  ok: boolean;
  http_status: number | null;
  error_message: string | null;
  started_at: string;
};

type OverdueRow = {
  booking_id: string;
  public_reference: string | null;
  hours_overdue: number | null;
};

type RecoveryRow = {
  id: string;
  supplier_id: string;
  currency: string;
  outstanding_minor: number;
  status: string;
  platform_exposure_minor: number;
};

type ExceptionRow = {
  id: string;
  payout_period_id: string | null;
  reason_code: string;
  detail: string | null;
};

type ReversalRow = {
  id: string;
  payout_period_id: string | null;
  amount_minor: number;
  currency?: string | null;
  status: string;
  error_message: string | null;
};

type Overview = {
  periods: PeriodRow[];
  jobs: JobRow[] | null;
  overdue: OverdueRow[] | null;
  recoveries: RecoveryRow[] | null;
  exceptions?: ExceptionRow[] | null;
  reversals?: ReversalRow[] | null;
  jobsUnavailable?: boolean;
  overdueUnavailable?: boolean;
  recoveriesUnavailable?: boolean;
  reversalsUnavailable?: boolean;
  livePilot?: {
    execution_enabled?: boolean;
    live_hard_block?: boolean;
    authorizations?: Array<{ id: string; status: string; max_amount_minor: number; currency: string; expires_at: string }>;
  } | null;
};

type PeriodDetail = {
  period: PeriodRow & {
    period_start?: string | null;
    period_end?: string | null;
    approval_note?: string | null;
    item_count?: number | null;
  };
  items: Array<{ id: string; booking_id: string; amount_minor: number }>;
  bookings: Array<{ id: string; public_reference: string | null; booking_date: string | null; payment_status: string | null; service_fulfillment_status: string | null }>;
  snapshots: Array<{ booking_id: string; gross_minor: number; commission_minor: number; supplier_minor: number; commission_bps: number; currency: string }>;
  transfer_attempts: Array<{ id: string; attempt_number: number; status: string; stripe_transfer_id: string | null; error_message: string | null }>;
  bank_payouts: Array<{ id: string; status: string; stripe_payout_id: string | null; failure_message: string | null }>;
  exceptions: Array<{ id: string; reason_code: string; detail: string | null; status: string }>;
  preflight: { ok?: boolean; reasons?: string[]; error?: string };
  identity: { ok?: boolean; reasons?: string[]; stripe_connected_account_id?: string | null };
};

function blockedReasons(detail: PeriodDetail | null): string[] {
  if (!detail) return [];
  const reasons = [
    ...(Array.isArray(detail.preflight?.reasons) ? detail.preflight.reasons : []),
    ...(Array.isArray(detail.identity?.reasons) ? detail.identity.reasons : []),
  ];
  return [...new Set(reasons)];
}

export default function AdminPayoutWorkspace({ owner }: { owner: boolean }) {
  const [data, setData] = useState<Overview | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [statusFilter, setStatusFilter] = useState('all');
  const [periodFilter, setPeriodFilter] = useState('all');
  const [currencyFilter, setCurrencyFilter] = useState('all');
  const [query, setQuery] = useState('');
  const [busyId, setBusyId] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [detail, setDetail] = useState<PeriodDetail | null>(null);
  const [detailError, setDetailError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setError(null);
    try {
      const payload = await invokeAdminEdgeFunction<Overview>({ action: 'payout_ops_overview' });
      try {
        const pilot = await invokeAdminEdgeFunction<Overview['livePilot']>({ action: 'live_payout_pilot_status' });
        setData({ ...payload, livePilot: pilot });
      } catch {
        setData(payload);
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not load payout operations');
      setData(null);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const periods = useMemo(() => {
    const q = query.trim().toLowerCase();
    return (data?.periods ?? []).filter((row) => {
      if (statusFilter !== 'all' && row.status !== statusFilter) return false;
      if (periodFilter !== 'all' && row.period_key !== periodFilter) return false;
      if (currencyFilter !== 'all' && row.currency !== currencyFilter) return false;
      if (!q) return true;
      return `${row.period_key} ${row.supplier_id} ${row.currency}`.toLowerCase().includes(q);
    });
  }, [currencyFilter, data, periodFilter, query, statusFilter]);

  const periodKeys = useMemo(
    () => [...new Set((data?.periods ?? []).map((row) => row.period_key).filter(Boolean))].sort(),
    [data]
  );
  const currencies = useMemo(
    () => [...new Set((data?.periods ?? []).map((row) => row.currency).filter(Boolean))].sort(),
    [data]
  );
  const currencyByPeriod = useMemo(
    () => new Map((data?.periods ?? []).map((row) => [row.id, row.currency])),
    [data]
  );

  const openDetail = async (periodId: string) => {
    setSelectedId(periodId);
    setDetailError(null);
    try {
      const payload = await invokeAdminEdgeFunction<PeriodDetail>({
        action: 'payout_period_detail',
        payoutPeriodId: periodId,
      });
      setDetail(payload);
    } catch (e) {
      setDetail(null);
      setDetailError(e instanceof Error ? e.message : 'Could not load payout details');
    }
  };

  const approve = async (periodId: string) => {
    setBusyId(periodId);
    setMessage(null);
    try {
      await invokeAdminEdgeFunction({ action: 'approve_payout_period', payoutPeriodId: periodId });
      setMessage('Payout period approved. No money was moved.');
      await load();
      if (selectedId === periodId) await openDetail(periodId);
    } catch (e) {
      setMessage(e instanceof Error ? e.message : 'Could not approve payout');
    } finally {
      setBusyId(null);
    }
  };

  return (
    <section className="space-y-3">
      <div className="rounded-lg border border-[#e5e7eb] bg-white p-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-sm font-semibold">Payout operations</h2>
          <button type="button" className="tv-btn-secondary h-8 px-3 text-[13px]" onClick={() => void load()}>
            Refresh
          </button>
        </div>
        <p className="mt-1 text-[12px] text-[#71717a]">
          Prepared is not approved. Approved is not transferred. Transferred is not paid to bank.
        </p>
        <p className="mt-1 text-[12px] text-[#71717a]">
          Live payout pilot: {data?.livePilot?.execution_enabled ? 'execution gate on' : 'disabled'}.
          {' '}Hard block remains in place. One supplier, one account, one approved period, one amount.
        </p>
        {owner ? (
          <button
            type="button"
            className="tv-btn-secondary mt-2 h-8 px-3 text-[13px]"
            onClick={() => {
              void invokeAdminEdgeFunction({ action: 'live_payout_pilot_disable', livePilotNote: 'Owner emergency disable' })
                .then(() => load())
                .catch((e) => setMessage(e instanceof Error ? e.message : 'Could not disable live pilot'));
            }}
          >
            Emergency disable live pilot
          </button>
        ) : null}
        {error ? <NoticeCallout title="Payout operations unavailable" tone="danger">{error}</NoticeCallout> : null}
        {message ? <p className="mt-2 text-[13px] text-[#073b83]">{message}</p> : null}
        <div className="mt-3 flex flex-wrap gap-2">
          <input className="tv-input h-8 text-[13px]" placeholder="Search period or supplier" value={query} onChange={(e) => setQuery(e.target.value)} />
          <select className="tv-input h-8 text-[13px]" value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)} aria-label="Payout status">
            {['all', 'ready', 'approved', 'processing', 'paid', 'failed', 'cancelled'].map((status) => (
              <option key={status} value={status}>{status === 'all' ? 'All statuses' : status}</option>
            ))}
          </select>
          <select className="tv-input h-8 text-[13px]" value={periodFilter} onChange={(e) => setPeriodFilter(e.target.value)} aria-label="Settlement period">
            <option value="all">All periods</option>
            {periodKeys.map((key) => <option key={key} value={key}>{key}</option>)}
          </select>
          <select className="tv-input h-8 text-[13px]" value={currencyFilter} onChange={(e) => setCurrencyFilter(e.target.value)} aria-label="Currency">
            <option value="all">All currencies</option>
            {currencies.map((code) => <option key={code} value={code}>{code}</option>)}
          </select>
        </div>
        <div className="mt-3 overflow-x-auto">
          <table className="min-w-full text-left text-[13px]">
            <thead className="border-b border-[#e5e7eb] text-[12px] text-[#52525b]">
              <tr>
                <th className="py-2 pr-3 font-medium">Period</th>
                <th className="py-2 pr-3 font-medium">Amount</th>
                <th className="py-2 pr-3 font-medium">Status</th>
                <th className="py-2 font-medium">Action</th>
              </tr>
            </thead>
            <tbody>
              {periods.map((row) => (
                <tr key={row.id} className="border-b border-[#f4f4f5]">
                  <td className="py-2 pr-3">
                    <button type="button" className="font-medium text-[#073b83]" onClick={() => void openDetail(row.id)}>
                      {row.period_key}
                    </button>
                    <div className="text-[12px] text-[#71717a]">{row.currency}</div>
                  </td>
                  <td className="py-2 pr-3 tabular-nums">{formatFinanceMinor(row.amount_minor, row.currency)}</td>
                  <td className="py-2 pr-3">
                    {connectPayoutPresentationStatus({
                      periodStatus: row.status,
                      paidAt: row.paid_at,
                      connectLifecycle: row.connect_lifecycle,
                    })}
                  </td>
                  <td className="py-2">
                    {owner && row.status === 'ready' ? (
                      <button type="button" className="text-[13px] font-medium text-[#073b83]" disabled={busyId === row.id} onClick={() => void approve(row.id)}>
                        Approve
                      </button>
                    ) : row.status === 'ready' ? (
                      'Owner approval required'
                    ) : (
                      '—'
                    )}
                  </td>
                </tr>
              ))}
              {periods.length === 0 ? (
                <tr><td className="py-3 text-[#71717a]" colSpan={4}>No payout periods in this view.</td></tr>
              ) : null}
            </tbody>
          </table>
        </div>
      </div>

      {selectedId ? (
        <div className="rounded-lg border border-[#e5e7eb] bg-white p-3">
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-sm font-semibold">Payout details and preparation preview</h3>
            <button type="button" className="text-[13px] text-[#073b83]" onClick={() => { setSelectedId(null); setDetail(null); }}>Close</button>
          </div>
          {detailError ? <NoticeCallout title="Payout details unavailable" tone="danger">{detailError}</NoticeCallout> : null}
          {detail ? (
            <div className="mt-3 space-y-3 text-[13px]">
              <p>
                {detail.period.period_key} · {formatFinanceMinor(detail.period.amount_minor, detail.period.currency)} ·{' '}
                {connectPayoutPresentationStatus({
                  periodStatus: detail.period.status,
                  paidAt: detail.period.paid_at,
                  connectLifecycle: detail.period.connect_lifecycle,
                })}
              </p>
              {blockedReasons(detail).length > 0 ? (
                <NoticeCallout title="This payout is blocked" tone="warn">
                  {blockedReasons(detail).join(', ')}
                </NoticeCallout>
              ) : (
                <p className="text-[#52525b]">No current transfer block is recorded for this period.</p>
              )}
              <div>
                <h4 className="font-medium">Included bookings</h4>
                <ul className="mt-1 space-y-1">
                  {detail.items.map((item) => {
                    const booking = detail.bookings.find((row) => row.id === item.booking_id);
                    const snap = detail.snapshots.find((row) => row.booking_id === item.booking_id);
                    return (
                      <li key={item.id}>
                        {booking?.public_reference || 'Booking'} · {formatFinanceMinor(item.amount_minor, detail.period.currency)}
                        {snap ? ` · gross ${formatFinanceMinor(snap.gross_minor, snap.currency)} · commission ${formatFinanceMinor(snap.commission_minor, snap.currency)}` : ' · commercial snapshot unavailable'}
                      </li>
                    );
                  })}
                  {detail.items.length === 0 ? <li className="text-[#71717a]">No included bookings.</li> : null}
                </ul>
              </div>
              <div>
                <h4 className="font-medium">Stripe references and execution history</h4>
                <p className="text-[#71717a]">
                  Connected account {detail.identity?.stripe_connected_account_id ? `${detail.identity.stripe_connected_account_id.slice(0, 8)}…` : 'unavailable'}
                </p>
                <ul className="mt-1 space-y-1">
                  {detail.transfer_attempts.map((row) => (
                    <li key={row.id}>
                      Transfer attempt {row.attempt_number} · {row.status}
                      {row.stripe_transfer_id ? ` · ${row.stripe_transfer_id}` : ''}
                      {row.error_message ? ` · ${row.error_message}` : ''}
                    </li>
                  ))}
                  {detail.bank_payouts.map((row) => (
                    <li key={row.id}>
                      Bank payout · {row.status}
                      {row.stripe_payout_id ? ` · ${row.stripe_payout_id}` : ''}
                      {row.failure_message ? ` · ${row.failure_message}` : ''}
                    </li>
                  ))}
                  {detail.transfer_attempts.length === 0 && detail.bank_payouts.length === 0 ? (
                    <li className="text-[#71717a]">No transfer or bank payout has been executed.</li>
                  ) : null}
                </ul>
              </div>
              {detail.exceptions.length > 0 ? (
                <div>
                  <h4 className="font-medium">Failure explanations</h4>
                  <ul className="mt-1 space-y-1">
                    {detail.exceptions.map((row) => (
                      <li key={row.id}>{row.reason_code}{row.detail ? ` · ${row.detail}` : ''}</li>
                    ))}
                  </ul>
                </div>
              ) : null}
            </div>
          ) : null}
        </div>
      ) : null}

      <div className="grid gap-3 lg:grid-cols-3">
        <div className="rounded-lg border border-[#e5e7eb] bg-white p-3">
          <h3 className="text-sm font-semibold">Overdue tour completion</h3>
          {data?.overdueUnavailable ? <p className="mt-2 text-[13px] text-[#71717a]">Unavailable</p> : null}
          <ul className="mt-2 space-y-1 text-[13px]">
            {(data?.overdue ?? []).slice(0, 8).map((row) => (
              <li key={row.booking_id}>{row.public_reference || 'Booking'} · {row.hours_overdue ?? '—'}h overdue</li>
            ))}
            {data && !data.overdueUnavailable && (data.overdue ?? []).length === 0 ? <li className="text-[#71717a]">None</li> : null}
          </ul>
        </div>
        <div className="rounded-lg border border-[#e5e7eb] bg-white p-3">
          <h3 className="text-sm font-semibold">Outstanding recoveries</h3>
          {data?.recoveriesUnavailable ? <p className="mt-2 text-[13px] text-[#71717a]">Unavailable</p> : null}
          <ul className="mt-2 space-y-1 text-[13px]">
            {(data?.recoveries ?? []).filter((row) => row.outstanding_minor > 0).slice(0, 8).map((row) => (
              <li key={row.id}>
                {formatFinanceMinor(row.outstanding_minor, row.currency)} · {row.status}
                {row.platform_exposure_minor > 0 ? ` · exposure ${formatFinanceMinor(row.platform_exposure_minor, row.currency)}` : ''}
              </li>
            ))}
            {data && !data.recoveriesUnavailable && (data.recoveries ?? []).filter((row) => row.outstanding_minor > 0).length === 0 ? (
              <li className="text-[#71717a]">None</li>
            ) : null}
          </ul>
        </div>
        <div className="rounded-lg border border-[#e5e7eb] bg-white p-3">
          <h3 className="text-sm font-semibold">Scheduled jobs</h3>
          {data?.jobsUnavailable ? <p className="mt-2 text-[13px] text-[#71717a]">Unavailable</p> : null}
          <ul className="mt-2 space-y-1 text-[13px]">
            {(data?.jobs ?? []).slice(0, 8).map((row) => (
              <li key={row.id}>
                {row.job_name} · {row.ok ? 'ok' : 'failed'}
                {row.error_message ? ` · ${row.error_message}` : ''}
              </li>
            ))}
            {data && !data.jobsUnavailable && (data.jobs ?? []).length === 0 ? <li className="text-[#71717a]">No recorded runs yet</li> : null}
          </ul>
        </div>
      </div>
      <div className="rounded-lg border border-[#e5e7eb] bg-white p-3">
        <h3 className="text-sm font-semibold">Transfer reversals</h3>
        {data?.reversalsUnavailable ? <p className="mt-2 text-[13px] text-[#71717a]">Unavailable</p> : null}
        <ul className="mt-2 space-y-1 text-[13px]">
          {(data?.reversals ?? []).slice(0, 8).map((row) => (
            <li key={row.id}>
              {formatFinanceMinor(row.amount_minor, currencyByPeriod.get(row.payout_period_id ?? '') || 'EUR')} · {row.status}
              {row.error_message ? ` · ${row.error_message}` : ''}
            </li>
          ))}
          {data && !data.reversalsUnavailable && (data.reversals ?? []).length === 0 ? <li className="text-[#71717a]">None</li> : null}
        </ul>
      </div>
    </section>
  );
}
