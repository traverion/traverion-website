import { describe, expect, it } from 'vitest';
import {
  countTravelerUnreadByBooking,
  formatTravelerUnreadBadge,
  travelerBookingMessageIsUnread,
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
});
