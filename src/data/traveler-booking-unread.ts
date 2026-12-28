import { supabase } from '../lib/supabase';
import { createInflightCache } from '../lib/inflight-dedupe';
import { countTravelerUnreadByBooking } from '../lib/traveler-booking-unread';
import { isSupportCaseSystemMessage } from './supabase-support-cases';

const travelerUnreadCache = createInflightCache<Map<string, number>>({ ttlMs: 4_000 });

export function invalidateTravelerUnreadMessageCache(): void {
  travelerUnreadCache.invalidate();
}

async function fetchTravelerBookingIds(): Promise<string[]> {
  const client = supabase;
  if (!client) return [];
  const {
    data: { session },
  } = await client.auth.getSession();
  if (!session?.user) {
    throw new Error('Sign in to load unread messages.');
  }
  const { data, error } = await client.from('bookings').select('id');
  if (error) throw new Error(error.message);
  return [...new Set((data ?? []).map((row) => String(row.id ?? '').trim()).filter(Boolean))];
}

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
      .select('booking_id, sender_role, body, read_by_traveler_at')
      .in('booking_id', chunk)
      .in('sender_role', ['supplier', 'system'])
      .is('read_by_traveler_at', null);
    if (error) throw new Error(error.message);
    const visible = (data ?? []).filter(
      (row) => !isSupportCaseSystemMessage(row.sender_role, row.body)
    );
    const chunkCounts = countTravelerUnreadByBooking(visible);
    for (const [bookingId, count] of chunkCounts) counts.set(bookingId, count);
  }
  return counts;
}

/** One shared unread scan for header chrome and My bookings. */
export async function fetchTravelerAccountUnreadCounts(
  userId: string
): Promise<Map<string, number>> {
  const uid = userId.trim();
  if (!uid) return new Map();
  return travelerUnreadCache.get(uid, async () => {
    const ids = await fetchTravelerBookingIds();
    return fetchTravelerUnreadMessageCounts(ids);
  });
}
