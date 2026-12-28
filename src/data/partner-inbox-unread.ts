import { fetchBookingsForSupplier } from './supabase-bookings';
import { fetchLatestBookingMessages } from './supabase-booking-ops';
import { PARTNER_INBOX_MESSAGE_FETCH_CAP } from '../lib/partner-inbox-cap';
import {
  countPartnerInboxUnreadConversations,
  partnerInboxBookingIsCollectedOrHold,
} from '../lib/partner-inbox-unread';

/**
 * Unread Inbox conversation count using the same paid/hold scan, latest human
 * message, and unread rule as Partner Inbox.
 */
export async function fetchPartnerInboxUnreadConversationCount(
  supplierId: string
): Promise<number> {
  const uid = supplierId.trim();
  if (!uid) return 0;
  const rows = await fetchBookingsForSupplier(uid, { limit: PARTNER_INBOX_MESSAGE_FETCH_CAP });
  const collected = rows.filter(partnerInboxBookingIsCollectedOrHold);
  const latest = await fetchLatestBookingMessages(
    collected.slice(0, PARTNER_INBOX_MESSAGE_FETCH_CAP).map((booking) => booking.id)
  );
  return countPartnerInboxUnreadConversations(collected, latest);
}
