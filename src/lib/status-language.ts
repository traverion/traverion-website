/**
 * Canonical labels. Payment, booking, and cancellation are separate domains.
 * Do not mix “Confirmed” with “Paid” unless both are true.
 */

import { unpaidCheckoutSessionIsLive } from './booking-hold';
import { stayRequestLifecycleLabel, type StayRequestApprovalRow } from './stay-request-approval';

export type BookingLifecycle = 'pending_payment' | 'confirmed' | 'cancelled' | 'completed';

export function bookingLifecycleLabel(
  status: string | null | undefined,
  paymentStatus?: string | null,
  hold?: { hold_expires_at?: string | null; created_at?: string | null } | null,
  approval?: Pick<StayRequestApprovalRow, 'approval_status' | 'approval_expires_at'> | null
): string {
  const st = (status ?? '').trim().toLowerCase();
  const pay = (paymentStatus ?? '').trim().toLowerCase();
  if (st === 'cancelled') return 'Cancelled';
  // Compensation refunds keep the reservation confirmed. Payment status is shown separately.
  if (st === 'confirmed' && (pay === 'paid' || pay === 'complete' || pay === 'succeeded' || pay === 'refunded')) {
    return 'Confirmed';
  }
  if (pay === 'failed') return 'Payment failed';
  if (
    pay === 'authorized' ||
    (approval?.approval_status &&
      ['pending', 'accepted', 'declined', 'expired', 'withdrawn'].includes(
        String(approval.approval_status).toLowerCase()
      ))
  ) {
    return stayRequestLifecycleLabel({
      status,
      payment_status: paymentStatus,
      approval_status: approval?.approval_status,
      approval_expires_at: approval?.approval_expires_at,
      hold_expires_at: hold?.hold_expires_at,
    });
  }
  if (st === 'pending' || pay === 'pending') {
    if (pay === 'pending' && hold) {
      const live = unpaidCheckoutSessionIsLive({
        status,
        payment_status: paymentStatus,
        hold_expires_at: hold.hold_expires_at,
        created_at: hold.created_at,
      });
      if (live) return 'Checkout hold';
      if (hold.hold_expires_at || hold.created_at) return 'Checkout expired';
    }
    return 'Payment pending';
  }
  if (st === 'confirmed') return 'Confirmed';
  return 'Payment pending';
}

export function cancellationRequestLabel(status: string | null | undefined): string {
  const s = (status ?? '').trim().toLowerCase();
  if (s === 'requested') return 'Awaiting response';
  if (s === 'accepted') return 'Accepted';
  if (s === 'declined') return 'Declined';
  if (s === 'expired') return 'Review window passed';
  if (s === 'resolved') return 'Resolved';
  return 'None';
}
