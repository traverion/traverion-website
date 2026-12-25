/**
 * Traveler My bookings list helpers: day labels, sort, pagination, and pickup lines.
 * Uses the experience timezone for Today / Tomorrow. Does not change booking data.
 */

import { bookingIsRental, bookingIsStayNight } from './pickup-completeness';
import { stayRangeFromBooking } from './stayOccupancy';
import {
  scheduleTodayIsoForBooking,
  sortTravelerCancelledTrips,
} from './trip-views';
import { addCalendarDaysYmd } from './booking-lifecycle-calendar';
import type { TravelerPickupPresentation } from './traveler-pickup-presentation';

export const TRAVELER_TRIP_PAGE_SIZE = 8;

export type TravelerTripSort = 'departure' | 'title';

export type TravelerTripListRow = {
  id: string;
  booking_date?: string | null;
  check_out?: string | null;
  nights?: number | null;
  special_requests?: string | null;
  purchase_snapshot?: unknown;
  start_time?: string | null;
};

export function travelerTripAnchorYmd(b: TravelerTripListRow): string {
  if (bookingIsStayNight(b)) {
    return stayRangeFromBooking(b)?.checkIn ?? (b.booking_date ?? '').trim();
  }
  return (b.booking_date ?? '').trim();
}

export function travelerTripDayLabel(
  b: TravelerTripListRow,
  nowMs: number = Date.now()
): 'Today' | 'Tomorrow' | null {
  const date = travelerTripAnchorYmd(b);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return null;
  const today = scheduleTodayIsoForBooking(b, nowMs);
  if (date === today) return 'Today';
  const tomorrow = addCalendarDaysYmd(today, 1);
  if (tomorrow && date === tomorrow) return 'Tomorrow';
  return null;
}

export function sortTravelerTripRows<T extends TravelerTripListRow>(
  rows: T[],
  view: 'upcoming' | 'past' | 'cancelled',
  sort: TravelerTripSort,
  titleOf: (row: T) => string
): T[] {
  if (sort === 'title') {
    return [...rows].sort((a, b) => titleOf(a).localeCompare(titleOf(b)));
  }
  if (view === 'cancelled') return sortTravelerCancelledTrips(rows);
  const dir = view === 'past' ? -1 : 1;
  return [...rows].sort((a, b) => {
    const dateCmp = dir * travelerTripAnchorYmd(a).localeCompare(travelerTripAnchorYmd(b));
    if (dateCmp !== 0) return dateCmp;
    return (a.start_time ?? '').localeCompare(b.start_time ?? '');
  });
}

export function featuredUpcomingTrip<T extends TravelerTripListRow>(
  upcoming: T[],
  nowMs: number = Date.now()
): T | null {
  const eligible = upcoming.filter((row) => {
    const date = travelerTripAnchorYmd(row);
    if (!date) return true;
    const today = scheduleTodayIsoForBooking(row, nowMs);
    return date >= today;
  });
  if (eligible.length === 0) return null;
  return sortTravelerTripRows(eligible, 'upcoming', 'departure', () => '')[0] ?? null;
}

export function travelerCardPickupLine(
  pickup: TravelerPickupPresentation,
  view: 'upcoming' | 'past' | 'cancelled'
): string | null {
  if (pickup.kind === 'none' || !pickup.value) return null;
  if (view !== 'upcoming') {
    if (pickup.kind === 'verified_pickup') return `Pickup was ${pickup.value}`;
    if (pickup.kind === 'place_of_stay') return `Place of stay was ${pickup.value}`;
    if (pickup.kind === 'meeting_point') return `Meeting point was ${pickup.value}`;
    if (pickup.kind === 'deferred' || pickup.kind === 'unconfirmed') return null;
  }
  if (pickup.kind === 'verified_pickup') return `Pickup · ${pickup.value}`;
  if (pickup.kind === 'place_of_stay') return `Place of stay · ${pickup.value}`;
  if (pickup.kind === 'meeting_point') return `Meeting point · ${pickup.value}`;
  if (pickup.kind === 'deferred' || pickup.kind === 'unconfirmed') {
    return pickup.value;
  }
  return pickup.value;
}

export function travelerCheckoutOccupiesInventory(b: {
  status?: string | null;
  payment_status?: string | null;
  hold_expires_at?: string | null;
  created_at?: string | null;
  purchase_snapshot?: unknown;
}, nowMs: number = Date.now()): boolean {
  if (bookingIsRental(b)) return false;
  const pay = (b.payment_status ?? 'pending').trim().toLowerCase();
  if (pay !== 'pending') return false;
  if ((b.status ?? '').trim().toLowerCase() === 'cancelled') return false;
  if (!b.hold_expires_at) return false;
  const exp = Date.parse(b.hold_expires_at);
  return Number.isFinite(exp) && exp > nowMs;
}

export function travelerCheckoutHoldCopy(
  b: {
    status?: string | null;
    payment_status?: string | null;
    hold_expires_at?: string | null;
    created_at?: string | null;
    purchase_snapshot?: unknown;
  },
  expiresAtMs: number | null,
  nowMs: number = Date.now()
): string {
  const occupies = travelerCheckoutOccupiesInventory(b, nowMs);
  const until =
    expiresAtMs != null
      ? new Date(expiresAtMs).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })
      : null;
  if (occupies && until) {
    return bookingIsStayNight(b)
      ? `Checkout open until ${until} · nights held until then`
      : `Checkout open until ${until} · spots held until then`;
  }
  if (until) return `Checkout open until ${until} · not reserved`;
  return occupies ? 'Checkout open · held until the window ends' : 'Checkout open · not reserved';
}
