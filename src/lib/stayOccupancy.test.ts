import { describe, expect, it } from 'vitest';
import {
  nightsOccupiedByStay,
  parseStayCheckOutFromNotes,
  stayDateRangesOverlap,
  stayNightIsOperatorBlocked,
  stayRangeFromBooking,
  occupiedNightsFromStayRanges,
  partnerStayDayKind,
  partnerStayCalendarOccupiesNight,
  stayCheckoutNightsAlreadyBooked,
  stayAvailableForRequestedNights,
} from './stayOccupancy';
import { bookingOccupiesInventory } from './booking-hold';
import { stayNightIsOperatorBlocked as checkoutStayNightIsOperatorBlocked, stayCheckoutNightsAlreadyBooked as checkoutStayNightsAlreadyBooked } from '../../supabase/functions/_shared/booking-quote';

describe('stay occupancy', () => {
  it('occupies nights exclusive of check-out', () => {
    expect(nightsOccupiedByStay('2026-09-10', '2026-09-13')).toEqual([
      '2026-09-10',
      '2026-09-11',
      '2026-09-12',
    ]);
  });

  it('parses check_out from booking notes', () => {
    expect(parseStayCheckOutFromNotes('Guest phone: +1\n\ncheck_out: 2026-09-13')).toBe('2026-09-13');
    expect(parseStayCheckOutFromNotes('no dates')).toBeNull();
  });

  it('detects overlapping stay ranges and allows back-to-back check-out/check-in', () => {
    expect(stayDateRangesOverlap('2026-09-10', '2026-09-13', '2026-09-12', '2026-09-14')).toBe(true);
    expect(stayDateRangesOverlap('2026-09-10', '2026-09-13', '2026-09-13', '2026-09-15')).toBe(false);
  });

  it('prefers a first-class check_out column over notes', () => {
    expect(
      stayRangeFromBooking({
        booking_date: '2026-09-10',
        check_out: '2026-09-14',
        special_requests: 'check_out: 2026-09-12',
      })
    ).toEqual({ checkIn: '2026-09-10', checkOut: '2026-09-14' });
  });

  it('treats a stay booking without check_out as one night', () => {
    expect(stayRangeFromBooking({ booking_date: '2026-09-10', special_requests: null })).toEqual({
      checkIn: '2026-09-10',
      checkOut: '2026-09-11',
    });
  });

  it('uses nights when check_out and notes are missing', () => {
    expect(
      stayRangeFromBooking({ booking_date: '2026-09-10', nights: 3, special_requests: null })
    ).toEqual({
      checkIn: '2026-09-10',
      checkOut: '2026-09-13',
    });
  });

  it('prefers nights over traveler notes when check_out column is null (Phase 1330)', () => {
    expect(
      stayRangeFromBooking({
        booking_date: '2026-09-10',
        nights: 3,
        special_requests: 'check_out: 2026-09-11',
      })
    ).toEqual({
      checkIn: '2026-09-10',
      checkOut: '2026-09-13',
    });
  });

  it('Phase 1524: notes-only check_out: does not expand occupancy (SQL +1 parity)', () => {
    expect(
      stayRangeFromBooking({
        booking_date: '2026-09-10',
        special_requests: 'check_out: 2026-09-12',
      })
    ).toEqual({
      checkIn: '2026-09-10',
      checkOut: '2026-09-11',
    });
  });

  it('Phase 1524: purchase_snapshot.checkOut used when column and nights missing', () => {
    expect(
      stayRangeFromBooking({
        booking_date: '2026-09-10',
        purchase_snapshot: { checkOut: '2026-09-14' },
      })
    ).toEqual({
      checkIn: '2026-09-10',
      checkOut: '2026-09-14',
    });
  });

  it('Phase 1554: longer snapshot beats stale short nights when check_out null', () => {
    expect(
      stayRangeFromBooking({
        booking_date: '2026-12-01',
        check_out: null,
        nights: 2,
        purchase_snapshot: { checkOut: '2026-12-05' },
      })
    ).toEqual({
      checkIn: '2026-12-01',
      checkOut: '2026-12-05',
    });
    // Longer nights still win when snapshot is shorter.
    expect(
      stayRangeFromBooking({
        booking_date: '2026-12-01',
        nights: 5,
        purchase_snapshot: { checkOut: '2026-12-03' },
      })
    ).toEqual({
      checkIn: '2026-12-01',
      checkOut: '2026-12-06',
    });
  });

  it('treats capacity 0 as an operator block, not listing_availability.booked', () => {
    expect(stayNightIsOperatorBlocked(0)).toBe(true);
    expect(stayNightIsOperatorBlocked(1)).toBe(false);
    expect(stayNightIsOperatorBlocked(8)).toBe(false);
    expect(checkoutStayNightIsOperatorBlocked(0)).toBe(stayNightIsOperatorBlocked(0));
    expect(checkoutStayNightIsOperatorBlocked(1)).toBe(stayNightIsOperatorBlocked(1));
  });

  it('marks partner stay days from occupying bookings, not the booked column', () => {
    expect(partnerStayDayKind({ occupying: true, capacity: 1 })).toBe('occupied');
    expect(partnerStayDayKind({ occupying: true, capacity: 0 })).toBe('occupied');
    expect(partnerStayDayKind({ occupying: false, capacity: 0 })).toBe('blocked');
    expect(partnerStayDayKind({ occupying: false, capacity: 1 })).toBe('available');
    expect(partnerStayDayKind({ occupying: false, capacity: null })).toBe('available');
  });

  it('keeps partner stay nights occupied after a compensation refund until cancelled', () => {
    const refunded = { status: 'confirmed', payment_status: 'refunded' };
    expect(partnerStayCalendarOccupiesNight(refunded)).toBe(true);
    expect(bookingOccupiesInventory(refunded)).toBe(true);
    expect(
      partnerStayDayKind({
        occupying: partnerStayCalendarOccupiesNight(refunded),
        capacity: 1,
      })
    ).toBe('occupied');
    expect(
      partnerStayCalendarOccupiesNight({ status: 'confirmed', payment_status: 'paid' })
    ).toBe(true);
  });

  it('does not paint refunded stay nights on the public calendar ranges', () => {
    const publicRanges = [{ checkIn: '2026-09-20', checkOut: '2026-09-22' }];
    const nights = occupiedNightsFromStayRanges(publicRanges);
    expect(nights).toEqual(['2026-09-20', '2026-09-21']);
    expect(nights).not.toContain('2026-10-10');
    expect(nights).not.toContain('2026-10-11');
  });

  it('filters catalog stays that overlap occupied nights for requested dates', () => {
    const occupied = [{ checkIn: '2026-09-20', checkOut: '2026-09-22' }];
    expect(stayAvailableForRequestedNights('2026-09-20', '2026-09-22', occupied)).toBe(false);
    expect(stayAvailableForRequestedNights('2026-09-21', '2026-09-23', occupied)).toBe(false);
    expect(stayAvailableForRequestedNights('2026-09-22', '2026-09-24', occupied)).toBe(true);
    expect(stayAvailableForRequestedNights('2026-09-18', '2026-09-20', occupied)).toBe(true);
    expect(stayAvailableForRequestedNights('2026-09-20', '2026-09-20', occupied)).toBe(false);
  });

  it('keeps stay nights booked after a compensation refund until the reservation is cancelled', () => {
    const now = Date.parse('2026-09-09T12:00:00.000Z');
    const stayBookings = [
      {
        id: '6',
        status: 'confirmed',
        payment_status: 'paid',
        booking_date: '2026-09-20',
        check_out: '2026-09-22',
      },
      {
        id: '13',
        status: 'confirmed',
        payment_status: 'refunded',
        booking_date: '2026-10-10',
        check_out: '2026-10-12',
      },
      {
        id: '12',
        status: 'pending',
        payment_status: 'failed',
        booking_date: '2026-10-10',
        check_out: '2026-10-12',
      },
    ];
    expect(stayCheckoutNightsAlreadyBooked(stayBookings, '2026-10-10', '2026-10-12', null, now)).toBe(true);
    expect(stayCheckoutNightsAlreadyBooked(stayBookings, '2026-09-20', '2026-09-22', null, now)).toBe(true);
    expect(checkoutStayNightsAlreadyBooked(stayBookings, '2026-10-10', '2026-10-12', null, now)).toBe(
      stayCheckoutNightsAlreadyBooked(stayBookings, '2026-10-10', '2026-10-12', null, now)
    );
    expect(checkoutStayNightsAlreadyBooked(stayBookings, '2026-09-20', '2026-09-22', null, now)).toBe(
      stayCheckoutNightsAlreadyBooked(stayBookings, '2026-09-20', '2026-09-22', null, now)
    );
  });

  it('blocks checkout using nights when check_out is missing', () => {
    const now = Date.parse('2026-09-09T12:00:00.000Z');
    const stayBookings = [
      {
        id: 'n1',
        status: 'confirmed',
        payment_status: 'paid',
        booking_date: '2026-11-01',
        nights: 3,
      },
    ];
    expect(stayCheckoutNightsAlreadyBooked(stayBookings, '2026-11-02', '2026-11-03', null, now)).toBe(true);
    expect(stayCheckoutNightsAlreadyBooked(stayBookings, '2026-11-04', '2026-11-05', null, now)).toBe(false);
    expect(checkoutStayNightsAlreadyBooked(stayBookings, '2026-11-02', '2026-11-03', null, now)).toBe(true);
  });

  it('Phase 1540: snapshot-only competitor occupies full purchased range', () => {
    const now = Date.parse('2026-09-09T12:00:00.000Z');
    const stayBookings = [
      {
        id: 'snap1',
        status: 'confirmed',
        payment_status: 'paid',
        booking_date: '2026-12-01',
        check_out: null,
        nights: null,
        purchase_snapshot: { checkOut: '2026-12-05' },
      },
    ];
    // Without snapshot, range would be +1 → 2026-12-02 and miss 12-03..12-04.
    expect(stayCheckoutNightsAlreadyBooked(stayBookings, '2026-12-03', '2026-12-06', null, now)).toBe(true);
    expect(stayCheckoutNightsAlreadyBooked(stayBookings, '2026-12-05', '2026-12-07', null, now)).toBe(false);
    expect(checkoutStayNightsAlreadyBooked(stayBookings, '2026-12-03', '2026-12-06', null, now)).toBe(true);
  });

  it('Phase 1564: short column + long snapshot occupies full paid range', () => {
    const now = Date.parse('2026-09-09T12:00:00.000Z');
    const stayBookings = [
      {
        id: 'short-col',
        status: 'confirmed',
        payment_status: 'paid',
        booking_date: '2026-12-01',
        check_out: '2026-12-03',
        nights: 2,
        purchase_snapshot: { checkOut: '2026-12-05' },
      },
    ];
    expect(stayRangeFromBooking(stayBookings[0])).toEqual({
      checkIn: '2026-12-01',
      checkOut: '2026-12-05',
    });
    expect(stayCheckoutNightsAlreadyBooked(stayBookings, '2026-12-03', '2026-12-06', null, now)).toBe(true);
    expect(stayCheckoutNightsAlreadyBooked(stayBookings, '2026-12-05', '2026-12-07', null, now)).toBe(false);
  });
});
