/**
 * Traveler booking money lines. Original capture, refunds, and net collected
 * stay visible together. Missing amounts are left blank rather than estimated.
 */

export type TravelerBookingMoneyInput = {
  currency?: string | null;
  payment_status?: string | null;
  original_amount_paid?: number | string | null;
  amount_paid?: number | string | null;
  refunded_amount?: number | string | null;
};

export type TravelerBookingMoneyBreakdown = {
  originalMajor: number | null;
  refundedMajor: number;
  netMajor: number | null;
  showRefundBreakdown: boolean;
};

function asMajor(value: number | string | null | undefined): number | null {
  if (value == null || value === '') return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

export function travelerBookingMoneyBreakdown(
  booking: TravelerBookingMoneyInput
): TravelerBookingMoneyBreakdown | null {
  const original = asMajor(booking.original_amount_paid);
  const net = asMajor(booking.amount_paid);
  const refunded = asMajor(booking.refunded_amount) ?? 0;
  if (original == null && net == null && refunded <= 0) return null;
  return {
    originalMajor: original ?? (refunded > 0 && net != null ? net + refunded : net),
    refundedMajor: refunded,
    netMajor: net,
    showRefundBreakdown: refunded > 0,
  };
}
