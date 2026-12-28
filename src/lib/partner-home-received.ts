import { resolveLifecycleTimezone, ymdInTimeZone } from './booking-lifecycle-calendar';
import { isCollectedBooking } from './payment-states';
import { partnerBookingIsActiveUnpaidCheckout, partnerBookingIsOperatingTrip } from './trip-views';

export type PartnerHomeReceivedBooking = {
  created_at?: string | null;
  status?: string | null;
  payment_status?: string | null;
  amount_paid?: number | null;
  refund_choice?: string | null;
  hold_expires_at?: string | null;
  purchase_snapshot?: unknown;
};

/** True when the booking was created on the experience-local calendar day. */
export function partnerHomeBookingReceivedOnDay(
  booking: PartnerHomeReceivedBooking,
  dayIso: string
): boolean {
  const createdMs = booking.created_at ? Date.parse(booking.created_at) : NaN;
  if (!Number.isFinite(createdMs)) return false;
  const tz = resolveLifecycleTimezone(booking.purchase_snapshot);
  return ymdInTimeZone(createdMs, tz) === dayIso;
}

export function partnerHomeBookingCountsAsReceived(booking: PartnerHomeReceivedBooking): boolean {
  const status = (booking.status ?? '').trim().toLowerCase();
  if (status === 'cancelled') return false;
  return (
    isCollectedBooking(booking) ||
    partnerBookingIsOperatingTrip(booking) ||
    partnerBookingIsActiveUnpaidCheckout(booking)
  );
}
