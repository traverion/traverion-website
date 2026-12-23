/**
 * Supplier payout statement math. Every total is integer minor units.
 * Missing snapshots are left blank rather than estimated.
 */

export type PayoutStatementBookingInput = {
  bookingId: string;
  reference: string;
  experience: string;
  itemAmountMinor: number;
  grossMinor: number | null;
  remainingGrossMinor: number | null;
  remainingCommissionMinor: number | null;
  remainingSupplierMinor: number | null;
  commissionBps: number | null;
};

export type PayoutStatementLedgerInput = {
  kind: string;
  amount: number | string;
  source_id?: string | null;
  booking_id?: string | null;
};

export type PayoutBookingLine = {
  bookingId: string;
  reference: string;
  experience: string;
  originalBookingRevenueMinor: number | null;
  customerRefundsMinor: number | null;
  remainingBookingRevenueMinor: number | null;
  platformCommissionMinor: number | null;
  supplierEarningsMinor: number;
  commissionBps: number | null;
};

export type SupplierPayoutReconciliation = {
  bookings: PayoutBookingLine[];
  originalBookingRevenueMinor: number | null;
  customerRefundsMinor: number | null;
  remainingBookingRevenueMinor: number | null;
  platformCommissionMinor: number | null;
  supplierEarningsMinor: number;
  previousNegativeBalanceMinor: number;
  recoveryAppliedMinor: number;
  otherAdjustmentsMinor: number;
  finalPayableMinor: number;
  outstandingDebtMinor: number;
  reconciles: boolean;
};

function majorToMinor(amount: number | string): number {
  const n = Number(amount);
  if (!Number.isFinite(n)) return 0;
  return Math.round(n * 100);
}

function sumKnown(values: Array<number | null>): number | null {
  if (values.some((value) => value == null)) return null;
  return values.reduce<number>((sum, value) => sum + (value as number), 0);
}

export function recoveryAppliedMinorForPeriod(
  ledger: PayoutStatementLedgerInput[],
  periodId: string
): number {
  const source = `payout-debt-apply:${periodId}`;
  return ledger
    .filter((row) => row.kind.trim().toLowerCase() === 'supplier_recovery' && String(row.source_id ?? '') === source)
    .reduce((sum, row) => sum + Math.max(0, majorToMinor(row.amount)), 0);
}

export function outstandingRecoveryDebtMinor(ledger: PayoutStatementLedgerInput[]): number {
  const net = ledger
    .filter((row) => row.kind.trim().toLowerCase() === 'supplier_recovery')
    .reduce((sum, row) => sum + majorToMinor(row.amount), 0);
  return Math.max(0, -net);
}

export function otherPeriodAdjustmentsMinor(
  ledger: PayoutStatementLedgerInput[],
  bookingIds: Set<string>
): number {
  return ledger
    .filter((row) => {
      const kind = row.kind.trim().toLowerCase();
      if (kind === 'booking_earnings' || kind === 'refund' || kind === 'platform_commission' || kind === 'supplier_recovery' || kind === 'payout') {
        return false;
      }
      const source = String(row.source_id ?? '');
      if (kind === 'adjustment' && (source.endsWith(':commission') || source.endsWith(':commission_rev'))) {
        return false;
      }
      if (row.booking_id && !bookingIds.has(row.booking_id)) return false;
      if (kind === 'adjustment' && source.endsWith(':supplier') && row.booking_id && bookingIds.has(row.booking_id)) {
        return false;
      }
      return kind === 'adjustment' || kind === 'cancellation_penalty' || kind === 'cancellation_fee';
    })
    .reduce((sum, row) => sum + majorToMinor(row.amount), 0);
}

export function buildSupplierPayoutReconciliation(input: {
  periodId: string;
  periodAmountMinor: number;
  bookings: PayoutStatementBookingInput[];
  ledger: PayoutStatementLedgerInput[];
}): SupplierPayoutReconciliation {
  const bookingIds = new Set(input.bookings.map((row) => row.bookingId));
  const bookings = input.bookings.map((row) => {
    const original = row.grossMinor;
    const remaining = row.remainingGrossMinor;
    const refunds =
      original != null && remaining != null ? Math.max(0, original - remaining) : null;
    return {
      bookingId: row.bookingId,
      reference: row.reference,
      experience: row.experience,
      originalBookingRevenueMinor: original,
      customerRefundsMinor: refunds,
      remainingBookingRevenueMinor: remaining,
      platformCommissionMinor: row.remainingCommissionMinor,
      supplierEarningsMinor: row.itemAmountMinor,
      commissionBps: row.commissionBps,
    };
  });

  const supplierEarningsMinor = bookings.reduce((sum, row) => sum + row.supplierEarningsMinor, 0);
  const recoveryAppliedMinor = recoveryAppliedMinorForPeriod(input.ledger, input.periodId);
  const outstandingDebtMinor = outstandingRecoveryDebtMinor(input.ledger);
  const previousNegativeBalanceMinor = recoveryAppliedMinor + outstandingDebtMinor;
  const otherAdjustmentsMinor = otherPeriodAdjustmentsMinor(input.ledger, bookingIds);
  const finalPayableMinor = Number(input.periodAmountMinor) || 0;
  const expected = supplierEarningsMinor - recoveryAppliedMinor + otherAdjustmentsMinor;

  return {
    bookings,
    originalBookingRevenueMinor: sumKnown(bookings.map((row) => row.originalBookingRevenueMinor)),
    customerRefundsMinor: sumKnown(bookings.map((row) => row.customerRefundsMinor)),
    remainingBookingRevenueMinor: sumKnown(bookings.map((row) => row.remainingBookingRevenueMinor)),
    platformCommissionMinor: sumKnown(bookings.map((row) => row.platformCommissionMinor)),
    supplierEarningsMinor,
    previousNegativeBalanceMinor,
    recoveryAppliedMinor,
    otherAdjustmentsMinor,
    finalPayableMinor,
    outstandingDebtMinor,
    reconciles: expected === finalPayableMinor,
  };
}
