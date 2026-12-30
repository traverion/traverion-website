import { fromMinorUnits, toMinorUnits } from './commercial-money';
import { bookingPaymentWasCollected, isPaidPaymentStatus, normalizePaymentStatus } from './payment-states';
import { convertFeeMinor } from './stripe-processing-fee';

export type FinanceDatePreset = 'today' | 'last_7' | 'last_30' | 'this_month' | 'this_year' | 'custom';

export type FinanceDateRange = {
  preset: FinanceDatePreset;
  from: string;
  to: string;
};

export type FinanceBookingRow = {
  id: string;
  public_reference?: string | null;
  listing_title?: string | null;
  supplier_id?: string | null;
  supplier_name?: string | null;
  guest_name?: string | null;
  status?: string | null;
  payment_status?: string | null;
  amount_paid?: number | string | null;
  original_amount_paid?: number | string | null;
  refunded_amount?: number | string | null;
  currency?: string | null;
  refund_choice?: string | null;
  created_at?: string | null;
};

export type FinanceSnapshotRow = {
  booking_id: string;
  supplier_id: string;
  currency: string;
  gross_minor: number;
  commission_minor: number;
  supplier_minor: number;
  remaining_gross_minor: number;
  remaining_commission_minor: number;
  remaining_supplier_minor: number;
  settled_at?: string | null;
};

export type FinanceFeeRow = {
  booking_id: string;
  currency?: string | null;
  charge_currency?: string | null;
  fee_currency?: string | null;
  stripe_fee_minor: number;
  commission_minor?: number | null;
  platform_revenue_after_fee_minor?: number | null;
  conversion_required?: boolean | null;
  refund_fee_returned_minor?: number | null;
  exchange_rate?: number | null;
  recorded_at?: string | null;
};

export type FinanceEarningItemRow = {
  booking_id: string;
  supplier_id: string;
  currency: string;
  amount_minor: number;
  status: string;
  payout_period_id?: string | null;
};

export type FinancePayoutPeriodRow = {
  id: string;
  supplier_id: string;
  currency: string;
  status: string;
  amount_minor: number;
  period_key?: string | null;
  scheduled_for?: string | null;
  paid_at?: string | null;
  created_at?: string | null;
};

export type FinanceLedgerRow = {
  supplier_id?: string | null;
  booking_id?: string | null;
  kind: string;
  amount: number;
  currency: string;
  created_at?: string | null;
  source_id?: string | null;
};

export type FinanceSupplierName = {
  id: string;
  display_name?: string | null;
};

export type CurrencyAmount = {
  currency: string;
  minor: number;
};

export type FinanceTransaction = {
  id: string;
  at: string | null;
  currency: string;
  kind:
    | 'customer_payment'
    | 'refund'
    | 'commission'
    | 'supplier_entitlement'
    | 'processing_fee'
    | 'cancellation_fee'
    | 'payout'
    | 'supplier_debt';
  label: string;
  reference: string;
  supplierName: string;
  minor: number;
  bookingId?: string | null;
};

export type SupplierBalanceRow = {
  supplierId: string;
  supplierName: string;
  currency: string;
  awaitingClearanceMinor: number;
  eligibleMinor: number;
  scheduledMinor: number;
  completedMinor: number;
  debtMinor: number | null;
};

export type CurrencyFinanceOverview = {
  currency: string;
  customerPaymentsMinor: number;
  refundsMinor: number;
  supplierEarningsMinor: number | null;
  outstandingSupplierMinor: number | null;
  availableSupplierPayoutsMinor: number;
  commissionRevenueMinor: number | null;
  cancellationFeeRevenueMinor: number | null;
  otherPlatformFeesMinor: number | null;
  processingFeesMinor: number | null;
  processingFeesIncomplete: boolean;
  netTraverionEarningsMinor: number | null;
  earningsAfterFeesMinor: number | null;
  awaitingClearanceMinor: number;
  eligibleMinor: number;
  scheduledMinor: number;
  completedPayoutsMinor: number;
  supplierDebtMinor: number | null;
};

export type FinanceDashboardModel = {
  range: FinanceDateRange;
  currencies: string[];
  overviewByCurrency: Record<string, CurrencyFinanceOverview>;
  suppliers: SupplierBalanceRow[];
  transactions: FinanceTransaction[];
  chart: Array<{ day: string; currency: string; paymentsMinor: number; commissionMinor: number; earningsMinor: number | null }>;
  missingFeeBookingIds: string[];
  missingSnapshotBookingIds: string[];
  ledgerAvailable: boolean;
  feesAvailable: boolean;
  bookingBreakdowns: FinanceBookingBreakdown[];
};

export type FinanceBookingBreakdown = {
  bookingId: string;
  reference: string;
  supplierName: string;
  currency: string;
  customerPaidMinor: number | null;
  supplierEarningsMinor: number | null;
  commissionMinor: number | null;
  processingFeeMinor: number | null;
  otherPlatformFeesMinor: number | null;
  earningsAfterFeesMinor: number | null;
  feePending: boolean;
};

function recordedFeeInChargeCurrency(
  fee: FinanceFeeRow,
  booking?: FinanceBookingRow
): { currency: string; minor: number } | null {
  const raw = Number(fee.stripe_fee_minor) - Math.max(0, Number(fee.refund_fee_returned_minor) || 0);
  if (!Number.isFinite(raw)) return null;
  const chargeCurrency = currencyCode(fee.charge_currency || booking?.currency || fee.currency);
  const feeCurrency = currencyCode(fee.fee_currency || fee.currency);
  const converted = convertFeeMinor({
    feeMinor: raw,
    feeCurrency,
    targetCurrency: chargeCurrency,
    exchangeRate: fee.exchange_rate ?? null,
  });
  if (converted == null) return null;
  return { currency: chargeCurrency, minor: converted };
}

function currencyCode(raw: string | null | undefined): string {
  return (raw ?? '').trim().toUpperCase() || 'EUR';
}

function ymd(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function financeDateRange(
  preset: FinanceDatePreset,
  now = new Date(),
  customFrom?: string,
  customTo?: string
): FinanceDateRange {
  const today = ymd(now);
  if (preset === 'custom') {
    return { preset, from: customFrom || today, to: customTo || today };
  }
  if (preset === 'today') return { preset, from: today, to: today };
  if (preset === 'last_7') {
    const from = new Date(now);
    from.setDate(from.getDate() - 6);
    return { preset, from: ymd(from), to: today };
  }
  if (preset === 'last_30') {
    const from = new Date(now);
    from.setDate(from.getDate() - 29);
    return { preset, from: ymd(from), to: today };
  }
  if (preset === 'this_month') {
    return { preset, from: `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-01`, to: today };
  }
  return { preset: 'this_year', from: `${now.getFullYear()}-01-01`, to: today };
}

export function inFinanceRange(iso: string | null | undefined, range: FinanceDateRange): boolean {
  if (!iso) return false;
  const day = iso.slice(0, 10);
  return day >= range.from && day <= range.to;
}

function majorToMinor(value: number | string | null | undefined): number | null {
  if (value == null || value === '') return null;
  const n = Number(value);
  if (!Number.isFinite(n) || n < 0) return null;
  try {
    return toMinorUnits(n);
  } catch {
    return null;
  }
}

function paymentMinor(booking: FinanceBookingRow): number | null {
  return majorToMinor(booking.original_amount_paid ?? booking.amount_paid);
}

function refundMinor(booking: FinanceBookingRow): number {
  return majorToMinor(booking.refunded_amount) ?? 0;
}

function emptyOverview(currency: string, ledgerAvailable: boolean, feesAvailable: boolean): CurrencyFinanceOverview {
  return {
    currency,
    customerPaymentsMinor: 0,
    refundsMinor: 0,
    supplierEarningsMinor: 0,
    outstandingSupplierMinor: 0,
    availableSupplierPayoutsMinor: 0,
    commissionRevenueMinor: 0,
    cancellationFeeRevenueMinor: ledgerAvailable ? 0 : null,
    otherPlatformFeesMinor: ledgerAvailable ? 0 : null,
    processingFeesMinor: feesAvailable ? 0 : null,
    processingFeesIncomplete: false,
    netTraverionEarningsMinor: feesAvailable ? 0 : null,
    earningsAfterFeesMinor: feesAvailable ? 0 : null,
    awaitingClearanceMinor: 0,
    eligibleMinor: 0,
    scheduledMinor: 0,
    completedPayoutsMinor: 0,
    supplierDebtMinor: ledgerAvailable ? 0 : null,
  };
}

export function buildFinanceDashboard(input: {
  range: FinanceDateRange;
  bookings: FinanceBookingRow[];
  snapshots: FinanceSnapshotRow[] | null;
  fees: FinanceFeeRow[] | null;
  earningItems: FinanceEarningItemRow[] | null;
  payoutPeriods: FinancePayoutPeriodRow[];
  ledger: FinanceLedgerRow[] | null;
  suppliers: FinanceSupplierName[];
}): FinanceDashboardModel {
  const feesAvailable = input.fees != null;
  const ledgerAvailable = input.ledger != null;
  const snapshotsAvailable = input.snapshots != null;
  const supplierName = new Map(input.suppliers.map((row) => [row.id, row.display_name?.trim() || 'Supplier']));
  const snapshotByBooking = new Map((input.snapshots ?? []).map((row) => [row.booking_id, row]));
  const feeByBooking = new Map((input.fees ?? []).map((row) => [row.booking_id, row]));
  const bookingById = new Map(input.bookings.map((row) => [row.id, row]));

  const overview = new Map<string, CurrencyFinanceOverview>();
  const bucket = (currency: string) => {
    const code = currencyCode(currency);
    let row = overview.get(code);
    if (!row) {
      row = emptyOverview(code, ledgerAvailable, feesAvailable);
      overview.set(code, row);
    }
    return row;
  };
  bucket('EUR');

  const transactions: FinanceTransaction[] = [];
  const missingFeeBookingIds: string[] = [];
  const missingSnapshotBookingIds: string[] = [];
  const missingSnapshotCurrencies = new Set<string>();
  const paidBookingIdsInRange = new Set<string>();

  for (const booking of input.bookings) {
    if (!inFinanceRange(booking.created_at, input.range)) continue;
    const currency = currencyCode(booking.currency);
    const row = bucket(currency);
    const collectedOnce = bookingPaymentWasCollected(booking.payment_status);
    const paidAmount = paymentMinor(booking);
    if (collectedOnce && paidAmount != null && paidAmount > 0) {
      row.customerPaymentsMinor += paidAmount;
      paidBookingIdsInRange.add(booking.id);
      transactions.push({
        id: `pay:${booking.id}`,
        at: booking.created_at ?? null,
        currency,
        kind: 'customer_payment',
        label: 'Customer payment',
        reference: booking.public_reference?.trim() || booking.id.slice(0, 8),
        supplierName: booking.supplier_name?.trim() || supplierName.get(booking.supplier_id ?? '') || 'Supplier',
        minor: paidAmount,
        bookingId: booking.id,
      });
      const refunded = refundMinor(booking);
      if (refunded > 0) {
        row.refundsMinor += refunded;
        transactions.push({
          id: `refund:${booking.id}`,
          at: booking.created_at ?? null,
          currency,
          kind: 'refund',
          label: 'Refund',
          reference: booking.public_reference?.trim() || booking.id.slice(0, 8),
          supplierName: booking.supplier_name?.trim() || 'Supplier',
          minor: refunded,
          bookingId: booking.id,
        });
      }
      const snapshot = snapshotByBooking.get(booking.id);
      if (snapshotsAvailable && !snapshot) {
        missingSnapshotBookingIds.push(booking.id);
        missingSnapshotCurrencies.add(currency);
        row.supplierEarningsMinor = null;
      }
      if (snapshot && !missingSnapshotCurrencies.has(currency)) {
        row.supplierEarningsMinor = (row.supplierEarningsMinor ?? 0) + (Number(snapshot.remaining_supplier_minor) || 0);
      }
      if (feesAvailable && !feeByBooking.has(booking.id) && isPaidPaymentStatus(booking.payment_status)) {
        missingFeeBookingIds.push(booking.id);
        row.processingFeesIncomplete = true;
      }
    } else if (isPaidPaymentStatus(booking.payment_status) && paidAmount == null) {
      missingSnapshotBookingIds.push(booking.id);
    }
  }

  if (!snapshotsAvailable) {
    for (const row of overview.values()) {
      row.commissionRevenueMinor = null;
      row.supplierEarningsMinor = null;
    }
  }
  for (const snapshot of input.snapshots ?? []) {
    const booking = bookingById.get(snapshot.booking_id);
    const at = snapshot.settled_at || booking?.created_at;
    if (!inFinanceRange(at, input.range) && !paidBookingIdsInRange.has(snapshot.booking_id)) continue;
    const currency = currencyCode(snapshot.currency);
    const row = bucket(currency);
    row.commissionRevenueMinor = (row.commissionRevenueMinor ?? 0) + (Number(snapshot.remaining_commission_minor) || 0);
    transactions.push({
      id: `commission:${snapshot.booking_id}`,
      at: at ?? null,
      currency,
      kind: 'commission',
      label: 'Traverion commission',
      reference: booking?.public_reference?.trim() || snapshot.booking_id.slice(0, 8),
      supplierName: booking?.supplier_name?.trim() || supplierName.get(snapshot.supplier_id) || 'Supplier',
      minor: Number(snapshot.remaining_commission_minor) || 0,
      bookingId: snapshot.booking_id,
    });
  }

  if (input.fees) {
    for (const fee of input.fees) {
      const booking = bookingById.get(fee.booking_id);
      const at = fee.recorded_at || booking?.created_at;
      if (!inFinanceRange(at, input.range) && !paidBookingIdsInRange.has(fee.booking_id)) continue;
      const converted = recordedFeeInChargeCurrency(fee, booking);
      const chargeCurrency = currencyCode(fee.charge_currency || booking?.currency || fee.currency);
      const row = bucket(chargeCurrency);
      if (!converted) {
        row.processingFeesIncomplete = true;
        row.processingFeesMinor = null;
      } else if (row.processingFeesMinor != null) {
        row.processingFeesMinor += converted.minor;
      }
      if (fee.conversion_required && fee.platform_revenue_after_fee_minor == null) {
        row.processingFeesIncomplete = true;
      }
      if (converted) {
        transactions.push({
          id: `fee:${fee.booking_id}`,
          at: at ?? null,
          currency: converted.currency,
          kind: 'processing_fee',
          label: 'Stripe processing fee',
          reference: booking?.public_reference?.trim() || fee.booking_id.slice(0, 8),
          supplierName: booking?.supplier_name?.trim() || 'Supplier',
          minor: Math.max(0, converted.minor),
          bookingId: fee.booking_id,
        });
      }
    }
  }

  const supplierRows = new Map<string, SupplierBalanceRow>();
  const supplierBucket = (supplierId: string, currency: string) => {
    const key = `${supplierId}:${currencyCode(currency)}`;
    let row = supplierRows.get(key);
    if (!row) {
      row = {
        supplierId,
        supplierName: supplierName.get(supplierId) || 'Supplier',
        currency: currencyCode(currency),
        awaitingClearanceMinor: 0,
        eligibleMinor: 0,
        scheduledMinor: 0,
        completedMinor: 0,
        debtMinor: ledgerAvailable ? 0 : null,
      };
      supplierRows.set(key, row);
    }
    return row;
  };

  const earningItems = input.earningItems;
  if (!earningItems) {
    for (const row of overview.values()) row.outstandingSupplierMinor = null;
  }
  for (const item of earningItems ?? []) {
    const booking = bookingById.get(item.booking_id);
    if (booking && !inFinanceRange(booking.created_at, input.range) && !paidBookingIdsInRange.has(item.booking_id)) {
      continue;
    }
    const status = normalizePaymentStatus(item.status);
    if (status === 'reversed') continue;
    const amount = Number(item.amount_minor) || 0;
    const overviewRow = bucket(item.currency);
    const supplier = supplierBucket(item.supplier_id, item.currency);
    if (status === 'pending') {
      overviewRow.awaitingClearanceMinor += amount;
      supplier.awaitingClearanceMinor += amount;
    } else if (status === 'eligible') {
      overviewRow.eligibleMinor += amount;
      overviewRow.availableSupplierPayoutsMinor += amount;
      supplier.eligibleMinor += amount;
    } else if (status === 'included') {
      overviewRow.scheduledMinor += amount;
      supplier.scheduledMinor += amount;
    } else if (status === 'paid') {
      overviewRow.completedPayoutsMinor += amount;
      supplier.completedMinor += amount;
    }
    if (status === 'pending' || status === 'eligible' || status === 'included') {
      overviewRow.outstandingSupplierMinor = (overviewRow.outstandingSupplierMinor ?? 0) + amount;
    }
    transactions.push({
      id: `earn:${item.booking_id}`,
      at: booking?.created_at ?? null,
      currency: currencyCode(item.currency),
      kind: 'supplier_entitlement',
      label: 'Supplier balance',
      reference: booking?.public_reference?.trim() || item.booking_id.slice(0, 8),
      supplierName: supplier.supplierName,
      minor: amount,
      bookingId: item.booking_id,
    });
  }

  for (const period of input.payoutPeriods) {
    const at = period.paid_at || period.created_at || period.scheduled_for;
    if (!inFinanceRange(at, input.range) && period.status !== 'ready' && period.status !== 'processing') continue;
    if (period.status === 'cancelled' || period.status === 'failed' || period.status === 'drafting') continue;
    transactions.push({
      id: `payout:${period.id}`,
      at: at ?? null,
      currency: currencyCode(period.currency),
      kind: 'payout',
      label: period.status === 'paid' ? 'Completed payout' : 'Scheduled payout',
      reference: period.period_key || period.id.slice(0, 8),
      supplierName: supplierName.get(period.supplier_id) || 'Supplier',
      minor: Number(period.amount_minor) || 0,
    });
  }

  if (input.ledger) {
    const debtBySupplier = new Map<string, number>();
    for (const entry of input.ledger) {
      if (!inFinanceRange(entry.created_at, input.range) && entry.kind !== 'supplier_recovery') continue;
      const currency = currencyCode(entry.currency);
      const row = bucket(currency);
      const minor = Math.round(Number(entry.amount) * 100);
      if (entry.kind === 'cancellation_penalty') {
        const revenue = Math.abs(minor);
        row.cancellationFeeRevenueMinor = (row.cancellationFeeRevenueMinor ?? 0) + revenue;
        transactions.push({
          id: `cancel-fee:${entry.source_id || entry.booking_id || revenue}`,
          at: entry.created_at ?? null,
          currency,
          kind: 'cancellation_fee',
          label: 'Cancellation fee',
          reference: bookingById.get(entry.booking_id ?? '')?.public_reference?.trim() || 'Cancellation',
          supplierName: supplierName.get(entry.supplier_id ?? '') || 'Supplier',
          minor: revenue,
          bookingId: entry.booking_id,
        });
      }
      if (entry.kind === 'supplier_recovery') {
        const key = `${entry.supplier_id ?? ''}:${currency}`;
        debtBySupplier.set(key, (debtBySupplier.get(key) ?? 0) + minor);
      }
    }
    for (const [key, signed] of debtBySupplier) {
      const debt = Math.max(0, -signed);
      const [supplierId, currency] = key.split(':');
      const row = bucket(currency);
      row.supplierDebtMinor = (row.supplierDebtMinor ?? 0) + debt;
      const supplier = supplierBucket(supplierId, currency);
      supplier.debtMinor = debt;
      if (debt > 0) {
        transactions.push({
          id: `debt:${key}`,
          at: null,
          currency,
          kind: 'supplier_debt',
          label: 'Outstanding supplier debt',
          reference: supplier.supplierName,
          supplierName: supplier.supplierName,
          minor: debt,
        });
      }
    }
  }

  if (missingSnapshotBookingIds.length > 0) {
    for (const row of overview.values()) row.commissionRevenueMinor = null;
  }
  for (const code of missingSnapshotCurrencies) {
    const row = overview.get(code);
    if (!row) continue;
    row.commissionRevenueMinor = null;
    row.supplierEarningsMinor = null;
  }

  for (const row of overview.values()) {
    if (
      !feesAvailable ||
      !snapshotsAvailable ||
      row.processingFeesIncomplete ||
      row.commissionRevenueMinor == null ||
      row.processingFeesMinor == null ||
      missingSnapshotBookingIds.length > 0
    ) {
      row.netTraverionEarningsMinor = null;
      row.earningsAfterFeesMinor = null;
    } else {
      row.earningsAfterFeesMinor = row.commissionRevenueMinor - row.processingFeesMinor;
      row.netTraverionEarningsMinor = row.earningsAfterFeesMinor;
    }
  }

  const bookingBreakdowns: FinanceBookingBreakdown[] = [];
  for (const booking of input.bookings) {
    if (!inFinanceRange(booking.created_at, input.range)) continue;
    if (!bookingPaymentWasCollected(booking.payment_status) && !isPaidPaymentStatus(booking.payment_status)) continue;
    const snapshot = snapshotByBooking.get(booking.id);
    const fee = feeByBooking.get(booking.id);
    const converted = fee ? recordedFeeInChargeCurrency(fee, booking) : null;
    const commissionMinor = snapshot ? Number(snapshot.remaining_commission_minor) : null;
    const feePending = feesAvailable && !fee && isPaidPaymentStatus(booking.payment_status);
    bookingBreakdowns.push({
      bookingId: booking.id,
      reference: booking.public_reference?.trim() || 'Booking',
      supplierName: booking.supplier_name?.trim() || supplierName.get(booking.supplier_id ?? '') || 'Supplier',
      currency: currencyCode(booking.currency),
      customerPaidMinor: paymentMinor(booking),
      supplierEarningsMinor: snapshot ? Number(snapshot.remaining_supplier_minor) : null,
      commissionMinor,
      processingFeeMinor: converted ? converted.minor : null,
      otherPlatformFeesMinor: ledgerAvailable ? 0 : null,
      earningsAfterFeesMinor:
        fee?.platform_revenue_after_fee_minor != null
          ? Number(fee.platform_revenue_after_fee_minor)
          : commissionMinor != null && converted != null
            ? commissionMinor - converted.minor
            : null,
      feePending,
    });
  }

  const chartMap = new Map<string, { day: string; currency: string; paymentsMinor: number; commissionMinor: number; earningsMinor: number | null }>();
  for (const tx of transactions) {
    if (!tx.at) continue;
    const day = tx.at.slice(0, 10);
    const key = `${day}:${tx.currency}`;
    let point = chartMap.get(key);
    if (!point) {
      point = { day, currency: tx.currency, paymentsMinor: 0, commissionMinor: 0, earningsMinor: 0 };
      chartMap.set(key, point);
    }
    if (tx.kind === 'customer_payment') point.paymentsMinor += tx.minor;
    if (tx.kind === 'commission') point.commissionMinor += tx.minor;
    if (tx.kind === 'processing_fee' && point.earningsMinor != null) point.earningsMinor -= tx.minor;
    if (tx.kind === 'commission' && point.earningsMinor != null) point.earningsMinor += tx.minor;
    if (tx.kind === 'cancellation_fee' && point.earningsMinor != null) point.earningsMinor += tx.minor;
  }
  if (!feesAvailable || missingFeeBookingIds.length > 0) {
    for (const point of chartMap.values()) point.earningsMinor = null;
  }

  return {
    range: input.range,
    currencies: [...overview.keys()].sort((a, b) => (a === 'EUR' ? -1 : a.localeCompare(b))),
    overviewByCurrency: Object.fromEntries(overview),
    suppliers: [...supplierRows.values()].sort((a, b) => a.supplierName.localeCompare(b.supplierName)),
    transactions: transactions.sort((a, b) => String(b.at ?? '').localeCompare(String(a.at ?? ''))),
    chart: [...chartMap.values()].sort((a, b) => a.day.localeCompare(b.day)),
    missingFeeBookingIds,
    missingSnapshotBookingIds,
    ledgerAvailable,
    feesAvailable,
    bookingBreakdowns,
  };
}

export function formatFinanceMinor(minor: number | null | undefined, currency: string): string {
  if (minor == null || !Number.isFinite(minor)) return 'Unavailable';
  try {
    return new Intl.NumberFormat('en-GB', {
      style: 'currency',
      currency,
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    }).format(fromMinorUnits(Math.round(minor)));
  } catch {
    return `${currency} ${(minor / 100).toFixed(2)}`;
  }
}
