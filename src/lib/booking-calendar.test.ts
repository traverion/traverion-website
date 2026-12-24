import { describe, expect, it } from 'vitest';
import { bookingCalendarEligible, buildBookingIcs } from './booking-calendar';

const paidUpcoming = {
  status: 'confirmed',
  payment_status: 'paid',
  booking_date: '2026-12-28',
  purchase_snapshot: {
    listingTitle: 'Northern Lights',
    capturedAt: '2026-12-01T00:00:00.000Z',
    startTimeHm: '18:30',
    duration: '3 hours',
    departureTimezone: 'Europe/Helsinki',
    fulfillment: 'pickup',
    travelerPickupDeferred: true,
  },
};

describe('booking calendar', () => {
  it('offers a calendar only for eligible active reservations', () => {
    const now = Date.parse('2026-12-25T12:00:00.000Z');
    expect(bookingCalendarEligible(paidUpcoming, now)).toBe(true);
    expect(bookingCalendarEligible({ ...paidUpcoming, status: 'cancelled' }, now)).toBe(false);
    expect(bookingCalendarEligible({ ...paidUpcoming, payment_status: 'pending' }, now)).toBe(false);
    expect(bookingCalendarEligible({ ...paidUpcoming, payment_status: 'failed' }, now)).toBe(false);
    expect(bookingCalendarEligible({ ...paidUpcoming, booking_date: '2026-12-20' }, now)).toBe(false);
    expect(
      bookingCalendarEligible(
        { ...paidUpcoming, payment_status: 'refunded', status: 'confirmed' },
        now
      )
    ).toBe(true);
  });

  it('writes a timed event from the local departure, timezone, and duration', () => {
    const ics = buildBookingIcs(
      {
        ...paidUpcoming,
        id: 'booking-1',
        title: 'Northern Lights',
        public_reference: 'TV-TEST',
        special_requests: 'Place of stay: Arctic Hotel',
      },
      new Date('2026-12-25T10:00:00.000Z')
    );
    expect(ics).toContain('DTSTART:20261228T163000Z');
    expect(ics).toContain('DTEND:20261228T193000Z');
    expect(ics).toContain('SUMMARY:Northern Lights');
    expect(ics).toContain('Place of stay: Arctic Hotel');
    expect(ics).toContain('not a verified pickup address');
    expect(ics).not.toContain('LOCATION:Arctic Hotel');
    expect(ics).not.toContain('QR');
  });

  it('does not invent a duration and falls back when the local clock is a DST gap', () => {
    const missingDuration = buildBookingIcs({
      ...paidUpcoming,
      title: 'Northern Lights',
      purchase_snapshot: {
        ...paidUpcoming.purchase_snapshot,
        duration: null,
      },
    });
    expect(missingDuration).toContain('Duration was not published on this booking.');
    expect(missingDuration).toContain('DTSTART:20261228T163000Z');
    expect(missingDuration).toContain('DTEND:20261228T163000Z');

    const gap = buildBookingIcs({
      ...paidUpcoming,
      title: 'Northern Lights',
      booking_date: '2026-03-29',
      purchase_snapshot: {
        ...paidUpcoming.purchase_snapshot,
        startTimeHm: '03:30',
      },
    });
    expect(gap).toContain('DTSTART;VALUE=DATE:20260329');
    expect(gap).toContain('could not be placed on an exact clock time');
  });
});
