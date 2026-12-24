/**
 * Printable voucher copy from an authorized booking row.
 * Status comes from reservation and payment state, never from URL parameters.
 */

import { bookingIsCancelledTrip } from './trip-views';
import { travelerPaymentLabel, customerPaymentStatusLabel } from './payment-states';
import { bookingLifecycleLabel } from './status-language';
import { travelerPickupPresentation } from './traveler-pickup-presentation';

export function bookingVoucherStatus(booking: {
  status?: string | null;
  payment_status?: string | null;
  amount_paid?: number | string | null;
  original_amount_paid?: number | string | null;
  refunded_amount?: number | string | null;
  refund_choice?: string | null;
  auto_refund_status?: string | null;
}): { reservation: string; payment: string; notice: string | null } {
  const reservation = bookingIsCancelledTrip(booking)
    ? 'Cancelled'
    : bookingLifecycleLabel(booking.status, booking.payment_status);
  const payment = customerPaymentStatusLabel(travelerPaymentLabel(booking));
  if (bookingIsCancelledTrip(booking)) {
    return {
      reservation,
      payment,
      notice: 'This reservation is cancelled. This voucher is not valid for travel.',
    };
  }
  if (payment === 'Refund completed' || payment === 'Refunded') {
    return {
      reservation,
      payment: 'Refund completed',
      notice: 'Payment for this reservation has been refunded.',
    };
  }
  if (payment === 'Partially refunded') {
    return {
      reservation,
      payment,
      notice: 'A partial refund is recorded on this reservation.',
    };
  }
  return { reservation, payment, notice: null };
}

export function bookingVoucherPickupLines(input: {
  purchaseSnapshot?: unknown;
  specialRequests?: string | null;
  meetingPoint?: string | null;
  pickupInstructions?: string | null;
}): string[] {
  const pickup = travelerPickupPresentation(input);
  const lines = [pickup.value ? `${pickup.heading}: ${pickup.value}` : ''];
  if (pickup.detail) lines.push(pickup.detail);
  const instructions = (input.pickupInstructions ?? '').trim();
  if (instructions) lines.push(instructions);
  return lines.filter(Boolean);
}
