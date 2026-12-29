import { useEffect, useState } from 'react';
import { Loader2, Search } from 'lucide-react';
import { invokeAdminEdgeFunction } from '../../lib/adminEdgeFunction';
import { adminRoleCanUseOwnerControls, fetchAdminAccess, type AdminStaffRole } from '../../lib/admin-staff-role';
import type { AdminPermission } from '../../lib/admin-team';
import {
  bookingFinancesHistory,
  formatBookingMoney,
  holdReasonLabel,
  summarizeBookingFinances,
  type BookingFinancesInvestigation,
} from '../../lib/booking-finances';
import type { CommercialSupplierRow } from '../../data/admin-commercial-dashboard';
import ConfirmDialog from '../feedback/ConfirmDialog';

type BookingMatch = {
  id: string;
  public_reference?: string | null;
  guest_name?: string | null;
  guest_email?: string | null;
  supplier_name?: string | null;
  supplier_id?: string | null;
};

const HOLD_REASONS = [
  ['manual_review', 'Manual review'],
  ['refund_investigation', 'Refund review'],
  ['chargeback', 'Chargeback'],
  ['fraud_review', 'Fraud review'],
  ['verification', 'Verification'],
  ['negative_balance', 'Negative balance'],
  ['other', 'Other'],
] as const;

async function searchBookings(query: string, suppliers: CommercialSupplierRow[]): Promise<BookingMatch[]> {
  const q = query.trim();
  if (!q) return [];
  const payload = await invokeAdminEdgeFunction<{ items?: BookingMatch[] }>({
    action: 'bookings_list',
    bookingSearch: q,
    bookingPage: 1,
    bookingPageSize: 10,
  });
  const matches = [...(payload.items ?? [])];
  const email = q.toLowerCase();
  if (email.includes('@')) {
    const supplierHits = suppliers.filter((row) => (row.email ?? '').toLowerCase().includes(email));
    for (const supplier of supplierHits.slice(0, 3)) {
      const extra = await invokeAdminEdgeFunction<{ items?: BookingMatch[] }>({
        action: 'bookings_list',
        bookingSupplierId: supplier.id,
        bookingPage: 1,
        bookingPageSize: 10,
      });
      for (const item of extra.items ?? []) {
        if (!matches.some((row) => row.id === item.id)) {
          matches.push({ ...item, supplier_name: item.supplier_name || supplier.display_name || supplier.company_legal_name });
        }
      }
    }
  }
  return matches;
}

export default function BookingFinancesPanel({ suppliers }: { suppliers: CommercialSupplierRow[] }) {
  const [query, setQuery] = useState('TV-936WMHB4');
  const [matches, setMatches] = useState<BookingMatch[]>([]);
  const [selected, setSelected] = useState<BookingMatch | null>(null);
  const [data, setData] = useState<BookingFinancesInvestigation | null>(null);
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [role, setRole] = useState<AdminStaffRole | null>(null);
  const [permissions, setPermissions] = useState<AdminPermission[]>([]);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [advanced, setAdvanced] = useState(false);
  const [holdOpen, setHoldOpen] = useState(false);
  const [holdReason, setHoldReason] = useState('manual_review');
  const [holdNote, setHoldNote] = useState('');
  const [holdConfirm, setHoldConfirm] = useState(false);
  const [refundOpen, setRefundOpen] = useState(false);
  const [refundReason, setRefundReason] = useState('');
  const [refundConfirm, setRefundConfirm] = useState(false);
  const owner = adminRoleCanUseOwnerControls(role);
  const canPrepareRefund = owner || permissions.includes('refunds');

  useEffect(() => {
    void fetchAdminAccess().then((access) => {
      setRole(access.role);
      setPermissions(access.permissions);
    });
  }, []);

  const loadBooking = async (match: BookingMatch) => {
    setLoading(true);
    setMsg(null);
    setHistoryOpen(false);
    setAdvanced(false);
    try {
      const payload = await invokeAdminEdgeFunction<BookingFinancesInvestigation & { ok?: boolean; error?: string }>({
        action: 'booking_financial_investigation',
        investigateBookingId: match.id,
      });
      if (payload.ok === false) {
        setData(null);
        setMsg(payload.error || 'Could not load booking finances.');
        return;
      }
      setSelected(match);
      setData(payload);
      setMatches([]);
    } catch (e) {
      setData(null);
      setMsg(e instanceof Error ? e.message : 'Could not load booking finances.');
    } finally {
      setLoading(false);
    }
  };

  const search = async () => {
    const q = query.trim();
    if (!q) {
      setMsg('Enter a booking reference, customer name, supplier name, or email.');
      return;
    }
    setLoading(true);
    setMsg(null);
    setData(null);
    setSelected(null);
    try {
      const found = await searchBookings(q, suppliers);
      if (found.length === 0) {
        setMatches([]);
        setMsg('No booking matched that search.');
        return;
      }
      const exact = found.find((row) => (row.public_reference ?? '').toUpperCase() === q.toUpperCase());
      if (exact || found.length === 1) {
        await loadBooking(exact ?? found[0]);
        return;
      }
      setMatches(found);
    } catch (e) {
      setMatches([]);
      setMsg(e instanceof Error ? e.message : 'Search failed.');
    } finally {
      setLoading(false);
    }
  };

  const placeHold = async () => {
    if (!selected || holdNote.trim().length < 3) {
      setMsg('Enter a hold note of at least 3 characters.');
      return;
    }
    setHoldConfirm(false);
    setBusy(true);
    setMsg(null);
    try {
      await invokeAdminEdgeFunction({
        action: 'financial_hold_set',
        investigateBookingId: selected.id,
        financialHoldReason: holdReason,
        financialHoldNote: holdNote.trim(),
      });
      setHoldNote('');
      setHoldOpen(false);
      setMsg('Payout placed on hold.');
      await loadBooking(selected);
    } catch (e) {
      setMsg(e instanceof Error ? e.message : 'Could not place the payout on hold.');
    } finally {
      setBusy(false);
    }
  };

  const prepareRefund = async () => {
    if (!selected || refundReason.trim().length < 3) {
      setMsg('Enter a refund reason of at least 3 characters.');
      return;
    }
    setRefundConfirm(false);
    setBusy(true);
    setMsg(null);
    try {
      await invokeAdminEdgeFunction({
        action: 'prepare_refund_instruction',
        investigateBookingId: selected.id,
        refundKind: 'full',
        refundReason: refundReason.trim(),
      });
      setRefundReason('');
      setRefundOpen(false);
      setMsg('Refund prepared. The customer has not been refunded.');
      await loadBooking(selected);
    } catch (e) {
      setMsg(e instanceof Error ? e.message : 'Could not prepare the refund.');
    } finally {
      setBusy(false);
    }
  };

  const summary = data
    ? summarizeBookingFinances(data, {
        customerName: selected?.guest_name,
        supplierName: selected?.supplier_name,
      })
    : null;
  const history = data ? bookingFinancesHistory(data.ledger, summary?.currency) : [];
  const activeHolds = (data?.holds ?? []).filter((hold) => hold.active);

  return (
    <section className="rounded-lg border border-[#e5e7eb] bg-white p-3">
      <h2 className="text-sm font-semibold">Booking finances</h2>
      <p className="mt-1 text-[13px] text-[#52525b]">
        Search by booking reference, customer name, supplier name, or email. This view does not send payouts or refunds.
      </p>
      <div className="mt-3 flex flex-wrap gap-2">
        <label className="relative block min-w-[16rem] flex-1">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#a1a1aa]" />
          <input
            className="tv-input h-9 w-full pl-9 text-sm"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') void search();
            }}
            placeholder="TV-936WMHB4, customer, supplier, or email"
            aria-label="Search booking finances"
          />
        </label>
        <button type="button" className="tv-btn-secondary h-9 px-3 text-[13px] inline-flex items-center gap-2" disabled={loading} onClick={() => void search()}>
          {loading ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
          Search
        </button>
      </div>
      {msg ? <p className="mt-3 text-[13px] text-[#52525b]">{msg}</p> : null}
      {matches.length > 0 ? (
        <ul className="mt-3 divide-y divide-[#f4f4f5]">
          {matches.map((match) => (
            <li key={match.id}>
              <button type="button" className="w-full py-2 text-left text-[13px]" onClick={() => void loadBooking(match)}>
                <span className="font-medium">{match.public_reference || 'Booking'}</span>
                <span className="text-[#52525b]"> · {match.guest_name || 'Customer'} · {match.supplier_name || 'Supplier'}</span>
              </button>
            </li>
          ))}
        </ul>
      ) : null}
      {summary ? (
        <div className="mt-4 space-y-3">
          <div>
            <p className="text-sm font-medium">{summary.reference}</p>
            <p className="text-[13px] text-[#52525b]">{summary.customerName} · {summary.supplierName}</p>
          </div>
          <dl className="grid gap-2 sm:grid-cols-2 text-[13px]">
            <div className="flex justify-between gap-3 border-b border-[#f4f4f5] py-1.5"><dt>Customer paid</dt><dd className="font-medium tabular-nums">{formatBookingMoney(summary.customerPaidMinor, summary.currency)}</dd></div>
            <div className="flex justify-between gap-3 border-b border-[#f4f4f5] py-1.5"><dt>Traverion commission</dt><dd className="font-medium tabular-nums">{formatBookingMoney(summary.commissionMinor, summary.currency)}</dd></div>
            <div className="flex justify-between gap-3 border-b border-[#f4f4f5] py-1.5"><dt>Supplier earnings</dt><dd className="font-medium tabular-nums">{formatBookingMoney(summary.supplierEarningsMinor, summary.currency)}</dd></div>
            <div className="flex justify-between gap-3 border-b border-[#f4f4f5] py-1.5"><dt>Refunded</dt><dd className="font-medium tabular-nums">{formatBookingMoney(summary.refundedMinor, summary.currency)}</dd></div>
            <div className="flex justify-between gap-3 border-b border-[#f4f4f5] py-1.5"><dt>Supplier recovery</dt><dd className="font-medium tabular-nums">{formatBookingMoney(summary.supplierRecoveryMinor, summary.currency)}</dd></div>
            <div className="flex justify-between gap-3 border-b border-[#f4f4f5] py-1.5"><dt>Stripe processing fee</dt><dd className="font-medium tabular-nums">{formatBookingMoney(summary.stripeFeeMinor, summary.currency)}</dd></div>
          </dl>
          <dl className="grid gap-2 sm:grid-cols-3 text-[13px]">
            <div><dt className="text-[#71717a]">Payout status</dt><dd className="font-medium">{summary.payoutStatus}</dd></div>
            <div><dt className="text-[#71717a]">Reason</dt><dd className="font-medium">{summary.reason}</dd></div>
            <div><dt className="text-[#71717a]">Holding period</dt><dd className="font-medium">{summary.holdingPeriodHours != null ? `${summary.holdingPeriodHours} hours` : 'Unavailable'}</dd></div>
          </dl>
          <div className="grid gap-2 sm:grid-cols-3 text-[13px]">
            <div className="rounded-md bg-[#f8fafc] px-3 py-2"><p className="text-[#71717a]">Automatic payout eligibility</p><p className="font-medium">{summary.automaticEligibility}</p></div>
            <div className="rounded-md bg-[#f8fafc] px-3 py-2"><p className="text-[#71717a]">Manual financial hold</p><p className="font-medium">{summary.manualHold}</p></div>
            <div className="rounded-md bg-[#f8fafc] px-3 py-2"><p className="text-[#71717a]">Dispute</p><p className="font-medium">{summary.dispute}</p></div>
          </div>
          {activeHolds.map((hold) => (
            <p key={hold.id} className="text-[13px] text-[#52525b]">
              Active hold: {holdReasonLabel(hold.reason_code)}{hold.note ? ` · ${hold.note}` : ''}
            </p>
          ))}
          <div className="flex flex-wrap gap-2">
            {owner ? (
              <button type="button" className="tv-btn-secondary h-9 px-3 text-[13px]" disabled={busy} onClick={() => setHoldOpen((open) => !open)}>
                Place payout on hold
              </button>
            ) : null}
            {canPrepareRefund ? (
              <button type="button" className="tv-btn-secondary h-9 px-3 text-[13px]" disabled={busy} onClick={() => setRefundOpen((open) => !open)}>
                Prepare refund
              </button>
            ) : null}
            <button type="button" className="tv-btn-secondary h-9 px-3 text-[13px]" onClick={() => setHistoryOpen((open) => !open)}>
              {historyOpen ? 'Hide transaction history' : 'View transaction history'}
            </button>
          </div>
          {owner && holdOpen ? (
            <div className="grid gap-2 sm:grid-cols-2">
              <select className="tv-input text-sm" value={holdReason} onChange={(e) => setHoldReason(e.target.value)} aria-label="Hold reason">
                {HOLD_REASONS.map(([value, label]) => (
                  <option key={value} value={value}>{label}</option>
                ))}
              </select>
              <input className="tv-input text-sm" value={holdNote} onChange={(e) => setHoldNote(e.target.value)} placeholder="Why this payout should stay on hold" aria-label="Hold note" />
              <button
                type="button"
                className="tv-btn-secondary h-9 px-3 text-[13px]"
                disabled={busy}
                onClick={() => {
                  if (holdNote.trim().length < 3) {
                    setMsg('Enter a hold note of at least 3 characters.');
                    return;
                  }
                  setHoldConfirm(true);
                }}
              >
                Confirm payout hold
              </button>
            </div>
          ) : null}
          {canPrepareRefund && refundOpen ? (
            <div className="grid gap-2 sm:grid-cols-2">
              <input className="tv-input text-sm" value={refundReason} onChange={(e) => setRefundReason(e.target.value)} placeholder="Refund reason" aria-label="Refund reason" />
              <button
                type="button"
                className="tv-btn-secondary h-9 px-3 text-[13px]"
                disabled={busy}
                onClick={() => {
                  if (refundReason.trim().length < 3) {
                    setMsg('Enter a refund reason of at least 3 characters.');
                    return;
                  }
                  setRefundConfirm(true);
                }}
              >
                Confirm refund preparation
              </button>
              <p className="sm:col-span-2 text-[12px] text-[#71717a]">Preparing a refund records the instruction only. It does not refund the customer.</p>
            </div>
          ) : null}
          {historyOpen ? (
            <ul className="divide-y divide-[#f4f4f5] text-[13px]">
              {history.length === 0 ? <li className="py-2 text-[#71717a]">No transaction history yet.</li> : null}
              {history.map((row) => (
                <li key={row.id} className="flex justify-between gap-3 py-2">
                  <span>{row.label}<span className="block text-[12px] text-[#71717a]">{row.when}</span></span>
                  <span className="tabular-nums">{row.amount}</span>
                </li>
              ))}
            </ul>
          ) : null}
          {owner ? (
            <div>
              <button type="button" className="text-[13px] font-medium text-[#073b83]" onClick={() => setAdvanced((open) => !open)}>
                {advanced ? 'Hide advanced details' : 'Advanced details'}
              </button>
              {advanced ? (
                <pre className="mt-2 max-h-48 overflow-auto whitespace-pre-wrap rounded-md bg-[#f8fafc] p-2 text-[11px] text-[#52525b]">
                  {JSON.stringify(
                    {
                      ledger: (data?.ledger ?? []).map((row) => ({
                        kind: row.kind,
                        amount: row.amount,
                        currency: row.currency,
                        created_at: row.created_at,
                      })),
                      earning_status: data?.earning_item?.status ?? null,
                      eligible_at: data?.earning_item?.eligible_at ?? null,
                      service_completed_at: data?.earning_item?.service_completed_at ?? null,
                      snapshot_remaining: data?.snapshot
                        ? {
                            gross: data.snapshot.remaining_gross_minor,
                            commission: data.snapshot.remaining_commission_minor,
                            supplier: data.snapshot.remaining_supplier_minor,
                          }
                        : null,
                    },
                    null,
                    2
                  )}
                </pre>
              ) : null}
            </div>
          ) : null}
        </div>
      ) : null}
      <ConfirmDialog
        open={holdConfirm}
        title="Place this payout on hold?"
        description="The supplier earning stays blocked until the hold is released. This does not send or reverse a payout."
        confirmLabel="Place payout on hold"
        busy={busy}
        onConfirm={() => void placeHold()}
        onCancel={() => {
          if (!busy) setHoldConfirm(false);
        }}
      />
      <ConfirmDialog
        open={refundConfirm}
        title="Prepare a refund?"
        description="This records a refund instruction only. It does not refund the customer."
        confirmLabel="Prepare refund"
        destructive
        busy={busy}
        onConfirm={() => void prepareRefund()}
        onCancel={() => {
          if (!busy) setRefundConfirm(false);
        }}
      />
    </section>
  );
}
