/**
 * Operational booking list for an expanded Partner Calendar tour departure.
 * Uses occupying inventory rules, then keeps confirmed bookings only.
 */

import { bookingOccupiesInventory } from './booking-hold';
import {
  partnerHomeParticipantBreakdown,
  partnerHomeParticipantLabel,
} from './partner-home-schedule-groups';
import {
  partnerUnifiedBookingsForTourDeparture,
  type PartnerUnifiedCalendarBooking,
  type PartnerUnifiedCalendarEvent,
} from './partner-unified-calendar';
import { travelerPickupAddressFromRecord } from './pickup-area';
import { resolvePartnerPickupCopy } from './pickup-completeness';
import { isPurchaseSnapshot } from './purchase-snapshot';
import { partnerBookingLifecycleLabel } from './partner-bookings-desk';
import { materializedBookingOptions, parseListingExtras } from '../types/listingExtras';
import type { TourPackage } from '../types/tour';

export type PartnerUnifiedDepartureBooking = PartnerUnifiedCalendarBooking & {
  guest_name?: string | null;
  status?: string | null;
};

export function partnerUnifiedIsConfirmedDepartureBooking(
  booking: PartnerUnifiedDepartureBooking,
  nowMs: number = Date.now()
): boolean {
  const status = (booking.status ?? '').trim().toLowerCase();
  const pay = (booking.payment_status ?? '').trim().toLowerCase();
  if (status === 'cancelled' || status === 'failed' || status === 'expired') return false;
  if (pay === 'failed' || pay === 'expired' || pay === 'cancelled') return false;
  if (!bookingOccupiesInventory(booking, nowMs)) return false;
  return (
    status === 'confirmed' ||
    status === 'completed' ||
    pay === 'paid' ||
    pay === 'complete' ||
    pay === 'succeeded'
  );
}

export function partnerUnifiedConfirmedBookingsForTourDeparture<B extends PartnerUnifiedDepartureBooking>(
  bookings: B[],
  event: Pick<
    PartnerUnifiedCalendarEvent,
    'listingId' | 'ymd' | 'timeHm' | 'optionId' | 'optionLabel' | 'scheduleId'
  >,
  nowMs: number = Date.now()
): B[] {
  return partnerUnifiedBookingsForTourDeparture(bookings, event, nowMs).filter((booking) =>
    partnerUnifiedIsConfirmedDepartureBooking(booking, nowMs)
  );
}

export function partnerUnifiedDepartureBookingReference(
  booking: Pick<PartnerUnifiedDepartureBooking, 'public_reference' | 'booking_number' | 'id'>
): string {
  const reference = (booking.public_reference ?? '').trim();
  if (reference) return reference;
  if (booking.booking_number != null && Number.isFinite(Number(booking.booking_number))) {
    return `#${booking.booking_number}`;
  }
  return 'Booking';
}

export function partnerUnifiedDeparturePickupLabel(
  booking: PartnerUnifiedDepartureBooking,
  listing: Pick<TourPackage, 'meetingPoint' | 'pickupInstructions' | 'listingExtras'>
): string {
  const traveler = travelerPickupAddressFromRecord({
    snapshot: booking.purchase_snapshot,
    specialRequests: booking.special_requests,
  }).trim();
  if (traveler) return traveler;
  const extras = parseListingExtras(listing.listingExtras as unknown);
  const copy = resolvePartnerPickupCopy({
    purchaseSnapshot: booking.purchase_snapshot,
    bookingOptionId: booking.booking_option_id,
    specialRequests: booking.special_requests,
    listingMeetingPoint: listing.meetingPoint,
    listingPickupInstructions: listing.pickupInstructions,
    bookingOptions: isPurchaseSnapshot(booking.purchase_snapshot)
      ? null
      : materializedBookingOptions(extras.bookingOptions),
  });
  return copy.meetingPoint.trim() || 'Pickup details pending';
}

export function partnerUnifiedDepartureBookingStatusLabel(
  booking: Pick<PartnerUnifiedDepartureBooking, 'status'>
): string {
  return partnerBookingLifecycleLabel(booking.status);
}

export type PartnerUnifiedDepartureSummary = {
  bookingCount: number;
  participants: number;
  adults: number;
  children: number;
  booked: number;
  capacity: number | null;
  remaining: number | null;
};

export function partnerUnifiedDepartureSummary(
  bookings: PartnerUnifiedDepartureBooking[],
  event: Pick<PartnerUnifiedCalendarEvent, 'bookedCount' | 'capacityCount' | 'remainingCount'>
): PartnerUnifiedDepartureSummary {
  const breakdown = partnerHomeParticipantBreakdown(bookings);
  const booked =
    event.bookedCount != null && Number.isFinite(event.bookedCount)
      ? event.bookedCount
      : breakdown.total;
  const capacity =
    event.capacityCount != null && Number.isFinite(event.capacityCount) ? event.capacityCount : null;
  const remaining =
    event.remainingCount != null && Number.isFinite(event.remainingCount)
      ? event.remainingCount
      : capacity != null
        ? Math.max(0, capacity - booked)
        : null;
  return {
    bookingCount: bookings.length,
    participants: breakdown.total,
    adults: breakdown.adults,
    children: breakdown.children,
    booked,
    capacity,
    remaining,
  };
}

export function partnerUnifiedDepartureSummaryLines(summary: PartnerUnifiedDepartureSummary): {
  guests: string;
  booked: string | null;
} {
  const guests = [
    `${summary.bookingCount} booking${summary.bookingCount === 1 ? '' : 's'}`,
    `${summary.participants} guest${summary.participants === 1 ? '' : 's'}`,
    summary.adults > 0 ? `${summary.adults} adult${summary.adults === 1 ? '' : 's'}` : null,
    summary.children > 0 ? `${summary.children} child${summary.children === 1 ? '' : 'ren'}` : null,
  ]
    .filter(Boolean)
    .join(' · ');
  const booked =
    summary.capacity != null ? `${summary.booked}/${summary.capacity} booked` : null;
  return { guests, booked };
}

export function partnerUnifiedViewBookingsLabel(count: number): string {
  return `View bookings (${count})`;
}

export function partnerUnifiedDepartureParticipantLabel(
  booking: PartnerUnifiedDepartureBooking
): string {
  return partnerHomeParticipantLabel(partnerHomeParticipantBreakdown([booking]));
}
