import { bookingOccupiesInventory } from './booking-hold';
import { partnerTourRemainingSpots } from './availability-ops';
import { bookingIsRental, bookingIsStayNight } from './pickup-completeness';
import { listingOptionHasSchedules, optionCapacityForDepartureTime } from './listing-option-schedules';
import { pgTimeToHm } from '../data/supabase-listings';
import { parseListingExtras, materializedBookingOptions } from '../types/listingExtras';
import type { TourPackage } from '../types/tour';
import type { PartnerScheduleBooking } from './trip-views';

export type PartnerHomeCapacityBooking = PartnerScheduleBooking & {
  listing_id?: string | null;
  guests?: number | null;
  start_time?: string | null;
  pickup_time?: string | null;
  booking_option_id?: string | null;
};

function tourStartHm(booking: PartnerHomeCapacityBooking): string {
  return pgTimeToHm(booking.start_time) || pgTimeToHm(booking.pickup_time) || '';
}

export function partnerHomeRemainingCapacity(input: {
  booking: PartnerHomeCapacityBooking;
  listing?: TourPackage | null;
  bookings: PartnerHomeCapacityBooking[];
  nowMs?: number;
}): number | null {
  const listing = input.listing;
  if (!listing) return null;
  if (bookingIsRental(input.booking) || bookingIsStayNight(input.booking)) return null;

  const extras = parseListingExtras(listing.listingExtras as unknown);
  const options = materializedBookingOptions(extras.bookingOptions);
  const option =
    (input.booking.booking_option_id
      ? options.find((row) => row.id === input.booking.booking_option_id)
      : null) ??
    options[0] ??
    null;
  const day = (input.booking.booking_date ?? '').trim();
  const start = tourStartHm(input.booking);
  const resolved = option ? optionCapacityForDepartureTime(option, day, start) : null;
  const capacity = Number(
    resolved?.maxSpotsPerSlot ??
      (option && !listingOptionHasSchedules(option) ? option.maxSpotsPerSlot : NaN)
  );
  if (!Number.isFinite(capacity) || capacity < 1) return null;
  const optionId = (input.booking.booking_option_id ?? '').trim();
  const nowMs = input.nowMs ?? Date.now();
  let occupying = 0;
  for (const row of input.bookings) {
    if (row.listing_id !== input.booking.listing_id) continue;
    if ((row.booking_date ?? '').trim() !== day) continue;
    if (optionId && (row.booking_option_id ?? '').trim() && row.booking_option_id !== optionId) continue;
    if (start && tourStartHm(row) && tourStartHm(row) !== start) continue;
    if (!bookingOccupiesInventory(row, nowMs)) continue;
    const guests = Number(row.guests);
    occupying += Number.isFinite(guests) && guests > 0 ? guests : 1;
  }
  return partnerTourRemainingSpots(capacity, occupying);
}

export function partnerHomeRemainingCapacityLabel(remaining: number | null): string | null {
  if (remaining == null) return null;
  if (remaining <= 0) return 'Fully booked';
  return `${remaining} left`;
}
