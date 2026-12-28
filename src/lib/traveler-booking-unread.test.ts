import { describe, expect, it } from 'vitest';
import {
  countTravelerUnreadByBooking,
  formatTravelerUnreadBadge,
  totalTravelerUnreadMessages,
  travelerBookingMessageIsUnread,
  travelerUnreadMessagesLabel,
} from './traveler-booking-unread';

describe('traveler unread booking messages', () => {
  it('counts unread supplier and system messages and ignores traveler rows', () => {
    expect(travelerBookingMessageIsUnread({ sender_role: 'supplier', read_by_traveler_at: null })).toBe(true);
    expect(travelerBookingMessageIsUnread({ sender_role: 'system', read_by_traveler_at: null })).toBe(true);
    expect(travelerBookingMessageIsUnread({ sender_role: 'traveler', read_by_traveler_at: null })).toBe(false);
    expect(
      travelerBookingMessageIsUnread({ sender_role: 'supplier', read_by_traveler_at: '2026-12-28T17:00:00Z' })
    ).toBe(false);

    const counts = countTravelerUnreadByBooking([
      { booking_id: 'a', sender_role: 'supplier', read_by_traveler_at: null },
      { booking_id: 'a', sender_role: 'system', read_by_traveler_at: null },
      { booking_id: 'a', sender_role: 'traveler', read_by_traveler_at: null },
      { booking_id: 'b', sender_role: 'supplier', read_by_traveler_at: '2026-12-28T17:00:00Z' },
    ]);
    expect(counts.get('a')).toBe(2);
    expect(counts.get('b')).toBeUndefined();
  });

  it('formats the badge and hides zero', () => {
    expect(formatTravelerUnreadBadge(0)).toBe('');
    expect(formatTravelerUnreadBadge(3)).toBe('3');
    expect(formatTravelerUnreadBadge(12)).toBe('9+');
  });

  it('aggregates unread messages across bookings', () => {
    expect(totalTravelerUnreadMessages({ a: 2, b: 1, c: 0 })).toBe(3);
    expect(totalTravelerUnreadMessages(new Map([['a', 2], ['b', 4]]))).toBe(6);
    expect(travelerUnreadMessagesLabel(0)).toBe('');
    expect(travelerUnreadMessagesLabel(1)).toBe('1 unread message');
    expect(travelerUnreadMessagesLabel(3)).toBe('3 unread messages');
  });
});
