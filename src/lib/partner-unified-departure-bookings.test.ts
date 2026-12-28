import { describe, expect, it } from 'vitest';
import {
  partnerUnifiedConfirmedBookingsForTourDeparture,
  partnerUnifiedDeparturePickupLabel,
  partnerUnifiedDepartureSummary,
  partnerUnifiedDepartureSummaryLines,
  partnerUnifiedIsConfirmedDepartureBooking,
  partnerUnifiedViewBookingsLabel,
} from './partner-unified-departure-bookings';

const event = {
  listingId: 'listing-1',
  ymd: '2026-12-29',
  timeHm: '18:30',
  optionId: 'opt-1',
  optionLabel: 'Small group',
  scheduleId: 'sch-1',
  bookedCount: 9,
  capacityCount: 16,
  remainingCount: 7,
};

function booking(
  id: string,
  extras: Record<string, unknown> = {}
): Parameters<typeof partnerUnifiedConfirmedBookingsForTourDeparture>[0][number] {
  return {
    id,
    listing_id: 'listing-1',
    booking_date: '2026-12-29',
    booking_option_id: 'opt-1',
    start_time: '18:30',
    guests: 2,
    status: 'confirmed',
    payment_status: 'paid',
    purchase_snapshot: {
      listingTitle: 'Northern Lights',
      capturedAt: '2026-12-01T00:00:00Z',
      optionId: 'opt-1',
      scheduleId: 'sch-1',
      startTimeHm: '18:30',
    },
    ...extras,
  };
}

describe('Partner Calendar departure bookings', () => {
  it('keeps confirmed bookings and drops failed, expired, and cancelled rows', () => {
    expect(partnerUnifiedIsConfirmedDepartureBooking(booking('ok'))).toBe(true);
    expect(
      partnerUnifiedIsConfirmedDepartureBooking(booking('cancelled', { status: 'cancelled' }))
    ).toBe(false);
    expect(
      partnerUnifiedIsConfirmedDepartureBooking(
        booking('failed', { status: 'pending', payment_status: 'failed' })
      )
    ).toBe(false);
    expect(
      partnerUnifiedIsConfirmedDepartureBooking(
        booking('expired', {
          status: 'pending',
          payment_status: 'pending',
          hold_expires_at: '2020-01-01T00:00:00Z',
        })
      )
    ).toBe(false);
  });

  it('lists only confirmed bookings for the matching departure identity', () => {
    const rows = partnerUnifiedConfirmedBookingsForTourDeparture(
      [
        booking('a', { guests: 4, guest_breakdown: [{ kind: 'adult', quantity: 3 }, { kind: 'child', quantity: 1 }] }),
        booking('b', { start_time: '21:00', purchase_snapshot: { listingTitle: 'Northern Lights', capturedAt: '2026-12-01T00:00:00Z', optionId: 'opt-1', scheduleId: 'sch-1', startTimeHm: '21:00' } }),
        booking('c', { booking_option_id: 'opt-2', purchase_snapshot: { listingTitle: 'Northern Lights', capturedAt: '2026-12-01T00:00:00Z', optionId: 'opt-2', scheduleId: 'sch-2', startTimeHm: '18:30' } }),
        booking('d', { status: 'cancelled' }),
      ],
      event
    );
    expect(rows.map((row) => row.id)).toEqual(['a']);
  });

  it('summarises confirmed guests and booked capacity', () => {
    const summary = partnerUnifiedDepartureSummary(
      [
        booking('a', {
          guests: 4,
          guest_breakdown: [
            { kind: 'adult', quantity: 3 },
            { kind: 'child', quantity: 1 },
          ],
        }),
        booking('b', {
          guests: 5,
          guest_breakdown: [
            { kind: 'adult', quantity: 4 },
            { kind: 'child', quantity: 1 },
          ],
        }),
      ],
      event
    );
    expect(partnerUnifiedDepartureSummaryLines(summary)).toEqual({
      guests: '2 bookings · 9 guests · 7 adults · 2 children',
      booked: '9/16 booked',
    });
    expect(partnerUnifiedViewBookingsLabel(2)).toBe('View bookings (2)');
  });

  it('prefers the latest saved pickup address', () => {
    expect(
      partnerUnifiedDeparturePickupLabel(
        booking('a', {
          special_requests: 'Place of stay: Old Hotel\nsupplier_pickup_address: Updated Harbour Hotel',
          purchase_snapshot: {
            listingTitle: 'Northern Lights',
            capturedAt: '2026-12-01T00:00:00Z',
            travelerPickupAddress: 'Original Pickup Street',
          },
        }),
        { meetingPoint: 'Town square', pickupInstructions: null, listingExtras: null }
      )
    ).toBe('Updated Harbour Hotel');
  });
});
