import { invokeAdminEdgeFunction } from '../lib/adminEdgeFunction';
import { supabase } from '../lib/supabase';
import type {
  FinanceBookingRow,
  FinanceEarningItemRow,
  FinanceFeeRow,
  FinanceLedgerRow,
  FinancePayoutPeriodRow,
  FinanceSnapshotRow,
  FinanceSupplierName,
} from '../lib/admin-finance-dashboard';

type BookingsListPayload = {
  items: FinanceBookingRow[];
  total: number;
  page: number;
  pageSize: number;
};

async function loadAllBookings(): Promise<FinanceBookingRow[]> {
  const items: FinanceBookingRow[] = [];
  let page = 1;
  let total = Infinity;
  while (items.length < total && page <= 40) {
    const payload = await invokeAdminEdgeFunction<BookingsListPayload>({
      action: 'bookings_list',
      bookingPage: page,
      bookingPageSize: 50,
      bookingSort: 'created_desc',
    });
    items.push(...(payload.items ?? []));
    total = payload.total ?? items.length;
    if ((payload.items ?? []).length === 0) break;
    page += 1;
  }
  return items;
}

async function loadTable<T>(table: string, columns: string): Promise<T[] | null> {
  if (!supabase) return null;
  const { data, error } = await supabase.from(table).select(columns).limit(5000);
  if (error) return null;
  return (data ?? []) as T[];
}

export async function loadAdminFinanceSources(): Promise<{
  bookings: FinanceBookingRow[];
  snapshots: FinanceSnapshotRow[] | null;
  fees: FinanceFeeRow[] | null;
  earningItems: FinanceEarningItemRow[] | null;
  payoutPeriods: FinancePayoutPeriodRow[];
  ledger: FinanceLedgerRow[] | null;
  suppliers: FinanceSupplierName[];
}> {
  const [bookings, snapshots, earningItems, payoutClient, suppliersPayload, periodsPayload] = await Promise.all([
    loadAllBookings(),
    loadTable<FinanceSnapshotRow>(
      'booking_commercial_snapshots',
      'booking_id, supplier_id, currency, gross_minor, commission_minor, supplier_minor, remaining_gross_minor, remaining_commission_minor, remaining_supplier_minor, settled_at'
    ),
    loadTable<FinanceEarningItemRow>(
      'supplier_earning_items',
      'booking_id, supplier_id, currency, amount_minor, status, payout_period_id'
    ),
    loadTable<FinancePayoutPeriodRow>(
      'supplier_payout_periods',
      'id, supplier_id, currency, status, amount_minor, period_key, scheduled_for, paid_at, created_at'
    ),
    invokeAdminEdgeFunction<{ items?: FinanceSupplierName[] }>({ action: 'suppliers_directory' }).catch(() => ({ items: [] })),
    invokeAdminEdgeFunction<{ items?: FinancePayoutPeriodRow[] }>({ action: 'payout_periods_list' }).catch(() => ({ items: [] })),
  ]);

  let fees: FinanceFeeRow[] | null = null;
  if (supabase) {
    const { data: sessionData } = await supabase.auth.getSession();
    const token = sessionData.session?.access_token;
    if (token) {
      const { data, error } = await supabase.functions.invoke<{
        processingFees?: FinanceFeeRow[] | null;
        processingFeesUnavailable?: boolean;
        installed?: boolean;
      }>('admin-stripe-reconcile', { body: { action: 'list' }, headers: { Authorization: `Bearer ${token}` } });
      if (!error && data && data.processingFeesUnavailable !== true && Array.isArray(data.processingFees)) {
        fees = data.processingFees;
      }
    }
  }

  // Admin JWTs cannot read supplier_ledger_entries. An empty RLS result is not zero revenue.
  const ledger: FinanceLedgerRow[] | null = null;

  return {
    bookings,
    snapshots,
    fees,
    earningItems,
    payoutPeriods: payoutClient ?? periodsPayload.items ?? [],
    ledger,
    suppliers: suppliersPayload.items ?? [],
  };
}
