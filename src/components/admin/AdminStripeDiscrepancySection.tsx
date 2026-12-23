import { useState } from 'react';
import { Scale } from 'lucide-react';
import { supabase } from '../../lib/supabase';

type Finding = {
  id: string;
  booking_id: string;
  code: string;
  detail: string | null;
  stripe_amount_minor: number | null;
  traverion_amount_minor: number | null;
  created_at: string;
};

type ProcessingFee = {
  booking_id: string;
  currency: string;
  charge_currency?: string | null;
  fee_currency?: string | null;
  stripe_fee_minor: number;
  commission_minor: number;
  platform_revenue_after_fee_minor: number | null;
  exchange_rate?: number | null;
  conversion_required?: boolean | null;
  refund_fee_returned_minor?: number | null;
};

type Comparison = {
  ok?: boolean;
  error?: string;
  pending?: boolean;
  feeMinor?: number | null;
  feeCurrency?: string | null;
  chargeCurrency?: string | null;
  exchangeRate?: number | null;
  conversionRequired?: boolean | null;
  commissionMinor?: number;
  supplierMinor?: number;
  platformRevenueAfterFeeMinor?: number | null;
  amountMinor?: number | null;
};

type LoadResult = {
  installed?: boolean;
  findings?: Finding[];
  processingFees?: ProcessingFee[];
  comparison?: Comparison | null;
  note?: string;
  error?: string;
};

export default function AdminStripeDiscrepancySection() {
  const [loading, setLoading] = useState(false);
  const [bookingId, setBookingId] = useState('');
  const [result, setResult] = useState<LoadResult | null>(null);

  const load = async (compare: boolean) => {
    setLoading(true);
    try {
      if (!supabase) {
        setResult({
          installed: false,
          note: 'Stripe comparison is not active in this session. Payout execution stays off.',
        });
        return;
      }
      const { data: sessionData } = await supabase.auth.getSession();
      const token = sessionData.session?.access_token;
      if (!token) {
        setResult({ installed: false, note: 'Sign in again to load Stripe discrepancies.' });
        return;
      }
      const { data, error } = await supabase.functions.invoke<LoadResult>('admin-stripe-reconcile', {
        body: compare && bookingId.trim() ? { bookingId: bookingId.trim() } : { action: 'list' },
        headers: { Authorization: `Bearer ${token}` },
      });
      if (error || !data) {
        setResult({
          installed: false,
          note: 'Stripe comparison is not active on this database. An unresolved discrepancy blocks settlement once the comparison is installed. Payout execution stays off.',
        });
        return;
      }
      setResult(data);
    } catch {
      setResult({
        installed: false,
        note: 'Stripe comparison is not active on this database. Payout execution stays off.',
      });
    } finally {
      setLoading(false);
    }
  };

  const findings = result?.findings ?? [];

  return (
    <div className="tv-card p-4 sm:p-5">
      <div className="flex items-start gap-3 mb-3">
        <div className="w-9 h-9 rounded-lg bg-finland/10 flex items-center justify-center shrink-0">
          <Scale className="w-4 h-4 text-finland" aria-hidden />
        </div>
        <div className="flex-1 min-w-0">
          <h2 className="font-display text-lg text-ink tracking-tight">Stripe discrepancies</h2>
          <p className="text-sm text-ink-muted mt-1">
            Compares Stripe charge, refund, fee, and transfer amounts with the Traverion ledger.
            An open discrepancy keeps that booking out of settlement. This does not move money.
          </p>
        </div>
        <button type="button" onClick={() => void load(false)} disabled={loading} className="tv-btn-ghost text-sm">
          {loading ? 'Loading' : 'Load'}
        </button>
      </div>
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <input
          value={bookingId}
          onChange={(event) => setBookingId(event.target.value)}
          placeholder="Booking id"
          className="tv-input min-w-[16rem] flex-1 text-sm"
          aria-label="Booking id to compare"
        />
        <button type="button" onClick={() => void load(true)} disabled={loading || !bookingId.trim()} className="tv-btn-ghost text-sm">
          Compare booking
        </button>
      </div>
      {result?.note ? <p className="text-sm text-ink-muted">{result.note}</p> : null}
      {result?.error ? <p className="text-sm text-ink">{result.error}</p> : null}
      {result?.comparison ? (
        <p className="mt-2 text-sm text-ink">
          {result.comparison.error
            ? result.comparison.error
            : result.comparison.pending
              ? 'Stripe fee is not available yet. Supplier earnings were not changed.'
              : `Gross ${result.comparison.amountMinor ?? '—'} ${result.comparison.chargeCurrency ?? ''} · commission ${result.comparison.commissionMinor ?? '—'} · supplier ${result.comparison.supplierMinor ?? '—'} · fee ${result.comparison.feeMinor ?? '—'} ${result.comparison.feeCurrency ?? ''} · platform after fee ${result.comparison.platformRevenueAfterFeeMinor ?? (result.comparison.conversionRequired ? 'conversion required' : '—')}`}
        </p>
      ) : null}
      {(result?.processingFees ?? []).length > 0 ? (
        <ul className="mt-3 space-y-2">
          {(result?.processingFees ?? []).map((row) => (
            <li key={row.booking_id} className="rounded-lg border border-black/[0.08] px-3 py-2 text-sm">
              <span className="font-medium text-ink">Fee {row.stripe_fee_minor} {(row.fee_currency ?? '').toUpperCase()}</span>
              <span className="text-ink-muted"> · charge {(row.charge_currency ?? row.currency).toUpperCase()} · commission {row.commission_minor} · platform after fee {row.platform_revenue_after_fee_minor ?? (row.conversion_required ? 'conversion required' : '—')} · booking {row.booking_id}</span>
            </li>
          ))}
        </ul>
      ) : null}
      {findings.length > 0 ? (
        <ul className="mt-3 space-y-2">
          {findings.map((row) => (
            <li key={row.id} className="rounded-lg border border-black/[0.08] px-3 py-2 text-sm">
              <span className="font-medium text-ink">{row.code}</span>
              <span className="text-ink-muted"> · booking {row.booking_id}</span>
              {row.detail ? <p className="text-ink-muted mt-1">{row.detail}</p> : null}
            </li>
          ))}
        </ul>
      ) : result?.installed ? (
        <p className="mt-3 text-sm text-ink-muted">No unresolved Stripe discrepancies.</p>
      ) : null}
    </div>
  );
}
