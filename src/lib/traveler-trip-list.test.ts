import { describe, expect, it } from 'vitest';
import {
  featuredUpcomingTrip,
  sortTravelerTripRows,
  travelerCardPickupLine,
  travelerCheckoutHoldCopy,
  travelerCheckoutOccupiesInventory,
  travelerTripDayLabel,
} from './traveler-trip-list';

const now = Date.parse('2026-12-25T10:00:00.000Z');

describe('traveler trip list helpers', () => {
  it('labels Today and Tomorrow in the experience timezone', () => {
    const booking = {
      id: 'a',
      booking_date: '2026-12-25',
      purchase_snapshot: { departureTimezone: 'Europe/Helsinki' },
    };
    expect(travelerTripDayLabel(booking, now)).toBe('Today');
    expect(
      travelerTripDayLabel({ ...booking, booking_date: '2026-12-26' }, now)
    ).toBe('Tomorrow');
    expect(
      travelerTripDayLabel({ ...booking, booking_date: '2026-12-27' }, now)
    ).toBeNull();
  });

  it('features the nearest upcoming trip and sorts past newest first', () => {
    const rows = [
      { id: 'later', booking_date: '2027-01-10', start_time: '18:30' },
      { id: 'soon', booking_date: '2026-12-30', start_time: '09:00' },
      { id: 'mid', booking_date: '2027-01-02', start_time: '18:30' },
    ];
    expect(featuredUpcomingTrip(rows, now)?.id).toBe('soon');
    expect(sortTravelerTripRows(rows, 'upcoming', 'departure', (r) => r.id).map((r) => r.id)).toEqual([
      'soon',
      'mid',
      'later',
    ]);
    expect(sortTravelerTripRows(rows, 'past', 'departure', (r) => r.id).map((r) => r.id)).toEqual([
      'later',
      'mid',
      'soon',
    ]);
  });

  it('does not present a place of stay as a verified pickup address', () => {
    expect(
      travelerCardPickupLine(
        {
          kind: 'place_of_stay',
          heading: 'Place of stay',
          value: 'Arctic City Hotel',
          detail: 'This is the place of stay you saved. It is not a verified pickup address.',
          directionsQuery: null,
        },
        'upcoming'
      )
    ).toBe('Place of stay · Arctic City Hotel');
    expect(
      travelerCardPickupLine(
        {
          kind: 'deferred',
          heading: 'Pickup location',
          value: 'Pickup location to be confirmed.',
          detail: null,
          directionsQuery: null,
        },
        'past'
      )
    ).toBeNull();
  });

  it('treats live tour checkout holds as occupying and rental checkouts as not reserved', () => {
    const tour = {
      status: 'pending',
      payment_status: 'pending',
      hold_expires_at: '2026-12-25T11:00:00.000Z',
      purchase_snapshot: { inventoryFamily: 'tour' },
    };
    const rental = {
      ...tour,
      purchase_snapshot: { inventoryFamily: 'rental' },
    };
    expect(travelerCheckoutOccupiesInventory(tour, now)).toBe(true);
    expect(travelerCheckoutOccupiesInventory(rental, now)).toBe(false);
    expect(travelerCheckoutHoldCopy(tour, Date.parse(tour.hold_expires_at), now)).toMatch(/spots held/);
    expect(travelerCheckoutHoldCopy(rental, Date.parse(rental.hold_expires_at), now)).toMatch(/not reserved/);
  });
});
