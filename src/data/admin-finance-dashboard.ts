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
  try {
    const feePayload = await invokeAdminEdgeFunction<{
      processingFees?: FinanceFeeRow[] | null;
      processingFeesUnavailable?: boolean;
    }>({ action: 'finance_processing_fees_list' });
    if (feePayload.processingFeesUnavailable !== true && Array.isArray(feePayload.processingFees)) {
      fees = feePayload.processingFees;
    }
  } catch {
    fees = null;
  }

  let ledger: FinanceLedgerRow[] | null = null;
  try {
    const ledgerPayload = await invokeAdminEdgeFunction<{
      ledger?: FinanceLedgerRow[] | null;
      ledgerUnavailable?: boolean;
    }>({ action: 'finance_ledger_list' });
    if (ledgerPayload.ledgerUnavailable !== true && Array.isArray(ledgerPayload.ledger)) {
      ledger = ledgerPayload.ledger;
    }
  } catch {
    ledger = null;
  }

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
