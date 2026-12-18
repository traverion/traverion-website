/**
 * Monthly settlement selection for the standard 15% plan.
 * This prepares a period. It never creates a Stripe transfer.
 */

export type SettlementCandidate = {
  bookingId: string;
  supplierMinor: number;
  eligibleAt: string | null;
  serviceCompletedAt: string | null;
  status: 'pending' | 'eligible' | 'included' | 'paid' | 'reversed';
  blocked: boolean;
};

export type SettlementPreparation = {
  includedBookingIds: string[];
  excluded: { bookingId: string; reason: string }[];
  supplierGrossMinor: number;
  debtAppliedMinor: number;
  netMinor: number;
  /** Duplicate prepare of an already included or paid row is skipped. */
  duplicateSkipped: string[];
  transferExecuted: false;
};

function atOrBefore(iso: string | null, nowMs: number): boolean {
  if (!iso) return false;
  const ms = Date.parse(iso);
  return Number.isFinite(ms) && ms <= nowMs;
}

export function prepareMonthlySettlement(input: {
  items: readonly SettlementCandidate[];
  nowMs: number;
  /** Supplier recovery debt, already a positive minor amount. */
  recoveryDebtMinor?: number;
  /** Ignored for execution. Preparation never sends money. */
  payoutExecutionEnabled?: boolean;
}): SettlementPreparation {
  const includedBookingIds: string[] = [];
  const excluded: { bookingId: string; reason: string }[] = [];
  const duplicateSkipped: string[] = [];
  let supplierGrossMinor = 0;

  for (const item of input.items) {
    if (item.status === 'included' || item.status === 'paid') {
      duplicateSkipped.push(item.bookingId);
      continue;
    }
    if (item.status === 'reversed' || item.supplierMinor <= 0) {
      excluded.push({ bookingId: item.bookingId, reason: 'no_payable_amount' });
      continue;
    }
    if (item.blocked || item.status !== 'eligible') {
      excluded.push({ bookingId: item.bookingId, reason: 'not_eligible' });
      continue;
    }
    if (!atOrBefore(item.serviceCompletedAt, input.nowMs)) {
      excluded.push({ bookingId: item.bookingId, reason: 'service_not_completed' });
      continue;
    }
    if (!atOrBefore(item.eligibleAt, input.nowMs)) {
      excluded.push({ bookingId: item.bookingId, reason: 'hold_not_elapsed' });
      continue;
    }
    includedBookingIds.push(item.bookingId);
    supplierGrossMinor += item.supplierMinor;
  }

  const debt = Math.max(0, Math.floor(input.recoveryDebtMinor ?? 0));
  const debtAppliedMinor = Math.min(debt, supplierGrossMinor);
  const netMinor = supplierGrossMinor - debtAppliedMinor;
  void input.payoutExecutionEnabled;

  return {
    includedBookingIds,
    excluded,
    supplierGrossMinor,
    debtAppliedMinor,
    netMinor,
    duplicateSkipped,
    transferExecuted: false,
  };
}
