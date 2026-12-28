/**
 * Partner Home Sales KPI — customer gross and supplier net for the past 30 days.
 * Uses remaining_gross / remaining_supplier when commercial snapshots exist so refunds are reflected.
 */

import { isCollectedBooking } from './payment-states';
import { formatMoney, normalizeCurrency } from './money';

export type PartnerHomeSalesBooking = {
  id: string;
  created_at?: string | null;
  currency?: string | null;
  amount_paid?: number | null;
  status?: string | null;
  payment_status?: string | null;
  refund_choice?: string | null;
};

export type PartnerHomeSalesResult = {
  bookings: number;
  /** Major units by currency code */
  currencies: Array<[string, { revenue: number; net: number; count: number }]>;
  primary: [string, { revenue: number; net: number; count: number }] | null;
  label: string;
  netLabel: string;
  subtitle: string;
};

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * Past 30 days customer sales from successfully paid bookings.
 * Excludes unpaid/failed; uses remaining gross (refund-aware) when provided.
 */
export function computePartnerHomeSales30d(params: {
  bookings: PartnerHomeSalesBooking[];
  /** Major currency units keyed by booking id (from remaining_gross_minor). */
  remainingGrossByBookingId?: Record<string, number>;
  /** Major currency units keyed by booking id (from remaining_supplier_minor). */
  remainingNetByBookingId?: Record<string, number>;
  nowMs?: number;
}): PartnerHomeSalesResult {
  const nowMs = params.nowMs ?? Date.now();
  const cutoff = nowMs - 30 * DAY_MS;
  const grossMap = params.remainingGrossByBookingId ?? {};
  const netMap = params.remainingNetByBookingId ?? {};
  const collected = params.bookings.filter((b) => {
    if (!isCollectedBooking(b)) return false;
    const createdAt = b.created_at ? new Date(b.created_at).getTime() : NaN;
    return Number.isFinite(createdAt) && createdAt >= cutoff;
  });

  const byCurrency = new Map<string, { revenue: number; net: number; count: number }>();
  for (const b of collected) {
    const code = normalizeCurrency(b.currency);
    const cur = byCurrency.get(code) ?? { revenue: 0, net: 0, count: 0 };
    const fromSnap = Object.prototype.hasOwnProperty.call(grossMap, b.id)
      ? Number(grossMap[b.id])
      : NaN;
    const legacy = Number(b.amount_paid ?? 0);
    const amount = Number.isFinite(fromSnap) ? fromSnap : Number.isFinite(legacy) ? legacy : 0;
    const fromNet = Object.prototype.hasOwnProperty.call(netMap, b.id) ? Number(netMap[b.id]) : NaN;
    const net = Number.isFinite(fromNet) ? fromNet : amount;
    cur.revenue += amount;
    cur.net += net;
    cur.count += 1;
    byCurrency.set(code, cur);
  }

  const currencies = [...byCurrency.entries()].sort((a, b) => b[1].revenue - a[1].revenue);
  const primary = currencies[0] ?? null;
  const label = primary ? formatMoney(primary[1].revenue, primary[0]) : '—';
  const netLabel = primary ? formatMoney(primary[1].net, primary[0]) : '—';
  const subtitle =
    collected.length > 0
      ? `Past 30 days · ${collected.length} paid booking${collected.length === 1 ? '' : 's'}`
      : 'Past 30 days · No paid bookings';

  return {
    bookings: collected.length,
    currencies,
    primary,
    label,
    netLabel,
    subtitle,
  };
}
