import { fromMinorUnits } from './commercial-money';

export type BookingFinancesInvestigation = {
  booking?: Record<string, unknown> | null;
  snapshot?: Record<string, unknown> | null;
  earning_item?: Record<string, unknown> | null;
  ledger?: Array<Record<string, unknown>> | null;
  holds?: Array<{ id?: string; reason_code?: string; active?: boolean; note?: string | null }> | null;
  disputes?: Array<Record<string, unknown>> | null;
  refund_instructions?: Array<Record<string, unknown>> | null;
  payout_period?: Record<string, unknown> | null;
  supplier_recovery_minor?: number | null;
  blocks_payout?: boolean | null;
  payout_hold_hours?: number | null;
  processing_fee?: {
    stripe_fee_minor?: number | null;
    refund_fee_returned_minor?: number | null;
    fee_currency?: string | null;
    currency?: string | null;
    conversion_required?: boolean | null;
  } | null;
  processing_fee_unavailable?: boolean | null;
};

export type BookingFinancesSummary = {
  currency: string;
  customerPaidMinor: number | null;
  commissionMinor: number | null;
  supplierEarningsMinor: number | null;
  refundedMinor: number | null;
  supplierRecoveryMinor: number;
  stripeFeeMinor: number | null;
  payoutStatus: string;
  reason: string;
  holdingPeriodHours: number | null;
  automaticEligibility: string;
  manualHold: string;
  dispute: string;
  reference: string;
  customerName: string;
  supplierName: string;
};

const OPEN_DISPUTE = new Set(['open', 'needs_response', 'under_review', 'lost']);

function num(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value)) return Math.round(value);
  if (typeof value === 'string' && value.trim() && Number.isFinite(Number(value))) return Math.round(Number(value));
  return null;
}

function majorToMinor(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value)) return Math.round(value * 100);
  if (typeof value === 'string' && value.trim() && Number.isFinite(Number(value))) return Math.round(Number(value) * 100);
  return null;
}

function text(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}

export function formatBookingMoney(minor: number | null | undefined, currency = 'EUR'): string {
  if (minor == null || !Number.isFinite(minor)) return 'Unavailable';
  return new Intl.NumberFormat('en-GB', {
    style: 'currency',
    currency,
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(fromMinorUnits(Math.round(minor)));
}

export function bookingFinancesPayoutStatus(earningStatus: string | null | undefined): string {
  const status = String(earningStatus ?? '').trim().toLowerCase();
  if (status === 'pending') return 'Pending';
  if (status === 'eligible') return 'Available';
  if (status === 'included') return 'In payout';
  if (status === 'paid') return 'Paid';
  if (status === 'reversed') return 'Reversed';
  return 'Unavailable';
}

export function summarizeBookingFinances(
  payload: BookingFinancesInvestigation,
  names?: { customerName?: string | null; supplierName?: string | null }
): BookingFinancesSummary {
  const booking = payload.booking ?? {};
  const snapshot = payload.snapshot ?? {};
  const earning = payload.earning_item ?? {};
  const currency = text(snapshot.currency) || text(booking.currency) || 'EUR';
  const originalPaidMinor = majorToMinor(booking.original_amount_paid);
  const remainingPaidMinor = majorToMinor(booking.amount_paid);
  const refundedMinor = majorToMinor(booking.refunded_amount) ?? 0;
  const customerPaidMinor =
    originalPaidMinor != null && originalPaidMinor > 0
      ? originalPaidMinor
      : remainingPaidMinor != null
        ? remainingPaidMinor + Math.max(0, refundedMinor)
        : originalPaidMinor ??
          num(snapshot.gross_minor) ??
          num(snapshot.remaining_gross_minor);
  const commissionMinor = num(snapshot.remaining_commission_minor) ?? num(snapshot.commission_minor);
  const supplierEarningsMinor =
    num(snapshot.remaining_supplier_minor) ?? num(snapshot.supplier_minor) ?? num(earning.amount_minor);
  const supplierRecoveryMinor = num(payload.supplier_recovery_minor) ?? 0;
  const fee = payload.processing_fee;
  const stripeFeeMinor =
    payload.processing_fee_unavailable === true || !fee
      ? null
      : (() => {
          const recorded = num(fee.stripe_fee_minor);
          if (recorded == null) return null;
          return recorded - Math.max(0, num(fee.refund_fee_returned_minor) ?? 0);
        })();
  const earningStatus = text(earning.status) || null;
  const fulfillment = text(booking.service_fulfillment_status).toLowerCase();
  const disputeStatus = text(booking.dispute_status).toLowerCase();
  const activeHold = (payload.holds ?? []).find((hold) => hold.active);
  const holdHours = num(payload.payout_hold_hours);

  let reason = 'Ready for the next payout run';
  if (OPEN_DISPUTE.has(disputeStatus) || fulfillment === 'disputed') {
    reason = 'Payment dispute';
  } else if (activeHold) {
    reason = 'Manual payout hold';
  } else if (fulfillment === 'no_show' || text(booking.status).toLowerCase() === 'no_show') {
    reason = 'No-show, payout stays on hold';
  } else if (text(booking.payment_status).toLowerCase() === 'refunded' || earningStatus === 'reversed') {
    reason = 'Refunded or reversed';
  } else if (fulfillment !== 'completed') {
    reason = 'Awaiting service completion';
  } else if (earningStatus === 'pending') {
    reason = 'Holding period still open';
  } else if (earningStatus === 'paid') {
    reason = 'Already paid';
  } else if (earningStatus === 'included') {
    reason = 'Already included in a payout';
  } else if (payload.blocks_payout) {
    reason = 'Payout is blocked';
  }

  let automaticEligibility = 'Not yet eligible';
  if (earningStatus === 'eligible') automaticEligibility = 'Eligible for automatic payout';
  else if (earningStatus === 'included' || earningStatus === 'paid') automaticEligibility = 'Already moved into payout';
  else if (earningStatus === 'reversed') automaticEligibility = 'Not payable';
  else if (payload.blocks_payout || reason === 'Awaiting service completion' || reason === 'Holding period still open') {
    automaticEligibility = 'Waiting';
  }

  return {
    currency,
    customerPaidMinor,
    commissionMinor,
    supplierEarningsMinor,
    refundedMinor,
    supplierRecoveryMinor,
    stripeFeeMinor,
    payoutStatus: bookingFinancesPayoutStatus(earningStatus),
    reason,
    holdingPeriodHours: holdHours,
    automaticEligibility,
    manualHold: activeHold ? holdReasonLabel(activeHold.reason_code) : 'None',
    dispute: OPEN_DISPUTE.has(disputeStatus) ? 'Open dispute' : 'None',
    reference: text(booking.public_reference) || 'Booking',
    customerName: names?.customerName?.trim() || text(booking.guest_name) || 'Customer',
    supplierName: names?.supplierName?.trim() || 'Supplier',
  };
}

export function holdReasonLabel(code: string | null | undefined): string {
  const value = String(code ?? '').trim().toLowerCase();
  if (value === 'manual_review') return 'Manual review';
  if (value === 'refund_investigation') return 'Refund review';
  if (value === 'chargeback') return 'Chargeback';
  if (value === 'fraud_review') return 'Fraud review';
  if (value === 'verification') return 'Verification';
  if (value === 'negative_balance') return 'Negative balance';
  if (value === 'other') return 'Other';
  if (value === 'customer_support_case') return 'Support case';
  return 'Manual payout hold';
}

export function transactionHistoryLabel(kind: string | null | undefined): string {
  const value = String(kind ?? '').trim().toLowerCase();
  if (value === 'booking_earnings') return 'Supplier earnings recorded';
  if (value === 'platform_commission') return 'Traverion commission';
  if (value === 'refund') return 'Refund';
  if (value === 'supplier_recovery') return 'Supplier recovery';
  if (value === 'payout') return 'Payout';
  if (value === 'cancellation_penalty') return 'Cancellation fee';
  if (value === 'adjustment') return 'Adjustment';
  return 'Financial entry';
}

export function bookingFinancesHistory(
  ledger: Array<Record<string, unknown>> | null | undefined,
  currency = 'EUR'
): Array<{ id: string; label: string; amount: string; when: string }> {
  return (ledger ?? []).map((row, index) => {
    const amountMinor = majorToMinor(row.amount);
    const created = text(row.created_at);
    return {
      id: text(row.id) || `entry-${index}`,
      label: transactionHistoryLabel(text(row.kind)),
      amount: formatBookingMoney(amountMinor == null ? null : Math.abs(amountMinor), text(row.currency) || currency),
      when: created ? new Date(created).toLocaleString('en-GB') : 'Date unavailable',
    };
  });
}
