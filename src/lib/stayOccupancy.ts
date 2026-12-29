import { bookingOccupiesInventory, type InventoryHoldRow } from './booking-hold';

/** Stay nights are [check-in, check-out) — checkout night is not occupied. */

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

/** Hard cap for night iteration — picker, quotes, and browse must stay aligned (no silent truncate). */
export const STAY_MAX_OCCUPIED_NIGHTS = 400;

export function addCalendarDays(iso: string, days: number): string {
  const [y, m, d] = iso.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + days));
  return dt.toISOString().slice(0, 10);
}

export function parseStayCheckOutFromNotes(notes: string | null | undefined): string | null {
  if (!notes) return null;
  for (const raw of notes.split(/\n+/)) {
    const m = raw.trim().match(/^check_out:\s*(\d{4}-\d{2}-\d{2})/i);
    if (m?.[1] && ISO_DATE.test(m[1])) return m[1];
  }
  return null;
}

export function nightsOccupiedByStay(checkIn: string, checkOut: string): string[] {
  if (!ISO_DATE.test(checkIn) || !ISO_DATE.test(checkOut) || checkOut <= checkIn) return [];
  const out: string[] = [];
  let cur = checkIn;
  while (cur < checkOut) {
    out.push(cur);
    cur = addCalendarDays(cur, 1);
    if (out.length > STAY_MAX_OCCUPIED_NIGHTS) break;
  }
  return out;
}

/** Half-open ranges [in, out) overlap when each start is before the other end. */
export function stayDateRangesOverlap(aIn: string, aOut: string, bIn: string, bOut: string): boolean {
  if (!ISO_DATE.test(aIn) || !ISO_DATE.test(aOut) || !ISO_DATE.test(bIn) || !ISO_DATE.test(bOut)) return false;
  return aIn < bOut && bIn < aOut;
}

/** Catalog filter: stay is bookable for [checkIn, checkOut) when no occupied range overlaps. */
export function stayAvailableForRequestedNights(
  checkIn: string,
  checkOut: string,
  occupiedRanges: { checkIn: string; checkOut: string }[]
): boolean {
  if (!ISO_DATE.test(checkIn) || !ISO_DATE.test(checkOut) || checkOut <= checkIn) return false;
  return !occupiedRanges.some((r) => stayDateRangesOverlap(checkIn, checkOut, r.checkIn, r.checkOut));
}

export function stayRangeFromBooking(booking: {
  booking_date?: string | null;
  check_out?: string | null;
  nights?: number | null;
  special_requests?: string | null;
  purchase_snapshot?: unknown;
}): { checkIn: string; checkOut: string } | null {
  const checkIn = (booking.booking_date ?? '').trim();
  if (!ISO_DATE.test(checkIn)) return null;
  const fromColumn = (booking.check_out ?? '').trim();
  const nights = Math.floor(Number(booking.nights ?? 0));
  const fromNights =
    Number.isFinite(nights) && nights >= 1 ? addCalendarDays(checkIn, nights) : null;
  const snap =
    booking.purchase_snapshot && typeof booking.purchase_snapshot === 'object'
      ? (booking.purchase_snapshot as { checkOut?: unknown }).checkOut
      : null;
  const fromSnap = typeof snap === 'string' ? snap.trim() : '';
  const snapOk = fromSnap && ISO_DATE.test(fromSnap) && fromSnap > checkIn ? fromSnap : null;
  const columnOk = fromColumn && fromColumn > checkIn ? fromColumn : null;
  const nightsOk = fromNights && fromNights > checkIn ? fromNights : null;
  // Phase 1564: exclusive check-out = latest of column, nights-derived, snapshot
  // (stale short column must not under-count paid purchase_snapshot / nights).
  const candidates = [columnOk, nightsOk, snapOk].filter((d): d is string => Boolean(d));
  const checkOut =
    candidates.length > 0
      ? candidates.reduce((a, b) => (a > b ? a : b))
      : addCalendarDays(checkIn, 1);
  return { checkIn, checkOut };
}

/** Flatten half-open stay ranges into occupied night ISO dates. */
export function occupiedNightsFromStayRanges(
  ranges: { checkIn: string; checkOut: string }[]
): string[] {
  return ranges.flatMap((r) => nightsOccupiedByStay(r.checkIn, r.checkOut));
}

/** Partner closed this night. Occupancy is paid + live holds, not listing_availability.booked. */
export function stayNightIsOperatorBlocked(capacity: number): boolean {
  return !Number.isFinite(capacity) || capacity <= 0;
}

export type PartnerStayDayKind = 'occupied' | 'blocked' | 'available';

/** Partner stay cell: occupying bookings first, then operator block (capacity 0). */
export function partnerStayDayKind(params: {
  occupying: boolean;
  capacity: number | null | undefined;
}): PartnerStayDayKind {
  if (params.occupying) return 'occupied';
  if (params.capacity != null && stayNightIsOperatorBlocked(params.capacity)) return 'blocked';
  return 'available';
}

/** Partner calendar occupancy: paid, compensation-refunded confirmed, and live holds. Cancelled and failed do not occupy. */
export function partnerStayCalendarOccupiesNight(
  row: InventoryHoldRow,
  nowMs: number = Date.now()
): boolean {
  return bookingOccupiesInventory(row, nowMs);
}

export type StayCheckoutOccupancyRow = InventoryHoldRow & {
  id?: string | null;
  booking_date?: string | null;
  check_out?: string | null;
  nights?: number | null;
  special_requests?: string | null;
  purchase_snapshot?: unknown;
};

/**
 * Checkout stay overlap: paid + live holds only.
 * Refunded, cancelled, and failed bookings must not block a new checkout.
 */
export function stayCheckoutNightsAlreadyBooked(
  rows: StayCheckoutOccupancyRow[],
  checkIn: string,
  checkOut: string,
  excludeBookingId?: string | null,
  nowMs: number = Date.now()
): boolean {
  for (const row of rows) {
    if (excludeBookingId && String(row.id ?? '') === excludeBookingId) continue;
    if (!bookingOccupiesInventory(row, nowMs)) continue;
    const range = stayRangeFromBooking({
      booking_date: typeof row.booking_date === 'string' ? row.booking_date : null,
      check_out: typeof row.check_out === 'string' ? row.check_out : null,
      nights: row.nights ?? null,
      special_requests: typeof row.special_requests === 'string' ? row.special_requests : null,
      purchase_snapshot: row.purchase_snapshot,
    });
    if (range && stayDateRangesOverlap(checkIn, checkOut, range.checkIn, range.checkOut)) return true;
  }
  return false;
}
