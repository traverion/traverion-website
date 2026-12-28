import { supabase } from '../lib/supabase';
import { countTravelerUnreadByBooking } from '../lib/traveler-booking-unread';

/** Unread inbound message counts for the signed-in traveler's bookings. */
export async function fetchTravelerUnreadMessageCounts(
  bookingIds: string[]
): Promise<Map<string, number>> {
  const client = supabase;
  const ids = [...new Set(bookingIds.map((id) => id.trim()).filter(Boolean))];
  const counts = new Map<string, number>();
  if (!client || ids.length === 0) return counts;

  const chunkSize = 40;
  for (let i = 0; i < ids.length; i += chunkSize) {
    const chunk = ids.slice(i, i + chunkSize);
    const { data, error } = await client
      .from('booking_messages')
      .select('booking_id, sender_role, read_by_traveler_at')
      .in('booking_id', chunk)
      .in('sender_role', ['supplier', 'system'])
      .is('read_by_traveler_at', null);
    if (error) throw new Error(error.message);
    const chunkCounts = countTravelerUnreadByBooking(data ?? []);
    for (const [bookingId, count] of chunkCounts) counts.set(bookingId, count);
  }
  return counts;
}
