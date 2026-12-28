import { bookingOccupiesInventory, inventoryStartTimeHmFromBooking } from './booking-hold';
import { bookingIsRental, bookingIsStayNight } from './pickup-completeness';
import { listingOptionHasSchedules, optionCapacityForDepartureTime } from './listing-option-schedules';
import { findSlotOverride, resolveSlotCapacity } from './listing-slot-overrides';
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
  purchase_snapshot?: unknown;
};

export type PartnerHomeDepartureCapacity = {
  booked: number;
  capacity: number | null;
  status: 'open' | 'full' | 'unlimited' | 'unavailable';
};

export function partnerHomeDepartureStartHm(booking: PartnerHomeCapacityBooking): string {
  return (
    inventoryStartTimeHmFromBooking(booking) ||
    pgTimeToHm(booking.start_time) ||
    pgTimeToHm(booking.pickup_time) ||
    ''
  );
}

function occupyingGuests(booking: PartnerHomeCapacityBooking): number {
  const guests = Number(booking.guests);
  return Number.isFinite(guests) && guests > 0 ? guests : 1;
}

export function partnerHomeDepartureCapacity(input: {
  booking: PartnerHomeCapacityBooking;
  listing?: TourPackage | null;
  bookings: PartnerHomeCapacityBooking[];
  dayCapacity?: number | null;
  nowMs?: number;
}): PartnerHomeDepartureCapacity {
  const listing = input.listing;
  const nowMs = input.nowMs ?? Date.now();
  if (!listing) return { booked: 0, capacity: null, status: 'unavailable' };

  if (bookingIsRental(input.booking) || bookingIsStayNight(input.booking)) {
    return { booked: occupyingGuests(input.booking), capacity: null, status: 'unavailable' };
  }

  const extras = parseListingExtras(listing.listingExtras as unknown);
  const options = materializedBookingOptions(extras.bookingOptions);
  const option =
    (input.booking.booking_option_id
      ? options.find((row) => row.id === input.booking.booking_option_id)
      : null) ??
    options[0] ??
    null;
  const day = (input.booking.booking_date ?? '').trim();
  const start = partnerHomeDepartureStartHm(input.booking);
  const resolved = option
    ? optionCapacityForDepartureTime(option, day, start, extras.slotOverrides)
    : null;
  const scheduleCapacity = Number(
    resolved?.maxSpotsPerSlot ??
      (option && !listingOptionHasSchedules(option) ? option.maxSpotsPerSlot : NaN)
  );
  const override = findSlotOverride(extras.slotOverrides, day, start);
  let capacity: number | null =
    Number.isFinite(scheduleCapacity) && scheduleCapacity >= 1
      ? resolveSlotCapacity({ scheduleCapacity, override })
      : override?.capacity != null
        ? resolveSlotCapacity({ scheduleCapacity: 0, override })
        : null;

  if (input.dayCapacity != null && Number.isFinite(input.dayCapacity)) {
    const dayCap = Math.floor(input.dayCapacity);
    if (dayCap < 1) capacity = 0;
    else if (capacity == null) capacity = dayCap;
    else capacity = Math.min(capacity, dayCap);
  }

  const optionId = (input.booking.booking_option_id ?? '').trim();
  let booked = 0;
  for (const row of input.bookings) {
    if (row.listing_id !== input.booking.listing_id) continue;
    if ((row.booking_date ?? '').trim() !== day) continue;
    if (optionId && (row.booking_option_id ?? '').trim() && row.booking_option_id !== optionId) continue;
    if (start && partnerHomeDepartureStartHm(row) && partnerHomeDepartureStartHm(row) !== start) continue;
    if (!bookingOccupiesInventory(row, nowMs)) continue;
    booked += occupyingGuests(row);
  }

  if (capacity == null) return { booked, capacity: null, status: 'unavailable' };
  if (capacity < 1) return { booked, capacity: 0, status: 'full' };
  if (booked >= capacity) return { booked, capacity, status: 'full' };
  return { booked, capacity, status: 'open' };
}

export function partnerHomeBookedCapacityLabel(capacity: PartnerHomeDepartureCapacity): string {
  if (capacity.status === 'unavailable') return 'Capacity unavailable';
  if (capacity.status === 'unlimited') return 'Unlimited';
  if (capacity.status === 'full') return 'Full';
  return `${capacity.booked}/${capacity.capacity} booked`;
}

export function partnerHomeOccupancyRatio(capacity: PartnerHomeDepartureCapacity): number | null {
  if (capacity.capacity == null || capacity.capacity < 1) {
    return capacity.status === 'full' ? 1 : null;
  }
  return Math.min(1, Math.max(0, capacity.booked / capacity.capacity));
}

export function partnerHomeRemainingCapacity(input: {
  booking: PartnerHomeCapacityBooking;
  listing?: TourPackage | null;
  bookings: PartnerHomeCapacityBooking[];
  dayCapacity?: number | null;
  nowMs?: number;
}): number | null {
  const next = partnerHomeDepartureCapacity(input);
  if (next.capacity == null) return null;
  return Math.max(0, next.capacity - next.booked);
}

export function partnerHomeRemainingCapacityLabel(remaining: number | null): string | null {
  if (remaining == null) return null;
  if (remaining <= 0) return 'Full';
  return `${remaining} left`;
}
