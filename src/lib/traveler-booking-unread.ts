/** Traveler unread inbound messages: supplier or system rows the guest has not opened. */

export const TRAVELER_BOOKING_UNREAD_EVENT = 'traverion:traveler-booking-unread';

export function notifyTravelerBookingUnreadChanged(): void {
  if (typeof window === 'undefined') return;
  window.dispatchEvent(new Event(TRAVELER_BOOKING_UNREAD_EVENT));
}

export function travelerBookingMessageIsUnread(row: {
  sender_role?: string | null;
  read_by_traveler_at?: string | null;
} | null | undefined): boolean {
  if (!row) return false;
  const role = String(row.sender_role ?? '').trim();
  return (role === 'supplier' || role === 'system') && !row.read_by_traveler_at;
}

export function countTravelerUnreadByBooking(
  rows: Array<{
    booking_id?: string | null;
    sender_role?: string | null;
    read_by_traveler_at?: string | null;
  }>
): Map<string, number> {
  const counts = new Map<string, number>();
  for (const row of rows) {
    const bookingId = String(row.booking_id ?? '').trim();
    if (!bookingId || !travelerBookingMessageIsUnread(row)) continue;
    counts.set(bookingId, (counts.get(bookingId) ?? 0) + 1);
  }
  return counts;
}

export function formatTravelerUnreadBadge(count: number): string {
  if (!Number.isFinite(count) || count <= 0) return '';
  return count > 9 ? '9+' : String(Math.floor(count));
}

export function totalTravelerUnreadMessages(
  counts: Map<string, number> | Record<string, number>
): number {
  const values = counts instanceof Map ? counts.values() : Object.values(counts);
  let total = 0;
  for (const count of values) {
    if (Number.isFinite(count) && count > 0) total += Math.floor(count);
  }
  return total;
}

export function travelerUnreadMessagesLabel(count: number): string {
  if (!Number.isFinite(count) || count <= 0) return '';
  const n = Math.floor(count);
  return n === 1 ? '1 unread message' : `${n} unread messages`;
}
