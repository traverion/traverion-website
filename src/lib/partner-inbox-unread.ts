import { bookingPaymentWasCollected } from './payment-states';
import {
  isHumanBookingMessageSender,
  partnerInboxListsBooking,
} from './messaging-authorization';

/** Same unread conversation rule Inbox and Home already use. */
export function partnerInboxLastMessageIsUnread(
  last:
    | {
        sender_role?: string | null;
        read_by_supplier_at?: string | null;
      }
    | null
    | undefined
): boolean {
  return Boolean(last && last.sender_role === 'traveler' && !last.read_by_supplier_at);
}

/** Paid conversations plus Request-to-Book holds, matching Inbox list collection. */
export function partnerInboxBookingIsCollectedOrHold(row: {
  payment_status?: string | null;
  approval_status?: string | null;
}): boolean {
  if (bookingPaymentWasCollected(row.payment_status)) return true;
  const pay = String(row.payment_status ?? '').toLowerCase();
  const approval = String(row.approval_status ?? 'pending').toLowerCase();
  return pay === 'authorized' && (approval === 'pending' || !row.approval_status);
}

export function countPartnerInboxUnreadConversations(
  bookings: Array<{
    id: string;
    status?: string | null;
    payment_status?: string | null;
    approval_status?: string | null;
  }>,
  lastByBooking: ReadonlyMap<
    string,
    { sender_role?: string | null; read_by_supplier_at?: string | null }
  >
): number {
  let unread = 0;
  for (const booking of bookings) {
    if (!partnerInboxBookingIsCollectedOrHold(booking)) continue;
    const last = lastByBooking.get(booking.id);
    if (!partnerInboxLastMessageIsUnread(last)) continue;
    if (
      !partnerInboxListsBooking(
        {
          status: booking.status,
          payment_status: booking.payment_status,
          approval_status: booking.approval_status,
        },
        isHumanBookingMessageSender(last?.sender_role)
      )
    ) {
      continue;
    }
    unread += 1;
  }
  return unread;
}

export function formatPartnerInboxUnreadBadge(count: number): string {
  if (!Number.isFinite(count) || count <= 0) return '';
  return count > 9 ? '9+' : String(Math.floor(count));
}

export const PARTNER_INBOX_UNREAD_EVENT = 'traverion:partner-inbox-unread';

export function notifyPartnerInboxUnreadChanged(): void {
  if (typeof window === 'undefined') return;
  window.dispatchEvent(new Event(PARTNER_INBOX_UNREAD_EVENT));
}
