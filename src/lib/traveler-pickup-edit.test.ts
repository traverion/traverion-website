import { describe, expect, it } from 'vitest';
import { travelerPickupEditingClosed } from './traveler-pickup-edit';
import { shouldSendPickupLocationReminder } from './booking-lifecycle-calendar';
import { travelerPickupStatus } from './pickup-area';

describe('traveler pickup editing', () => {
  it('stays open before local departure and closes after start', () => {
    const open = travelerPickupEditingClosed({
      status: 'confirmed',
      paymentStatus: 'paid',
      bookingDate: '2026-12-28',
      startTimeHm: '18:30',
      departureTimezone: 'Europe/Helsinki',
      fulfillment: 'pickup',
      nowMs: Date.parse('2026-12-28T14:00:00.000Z'),
    });
    expect(open.closed).toBe(false);

    const closed = travelerPickupEditingClosed({
      status: 'confirmed',
      paymentStatus: 'paid',
      bookingDate: '2026-12-28',
      startTimeHm: '18:30',
      departureTimezone: 'Europe/Helsinki',
      fulfillment: 'pickup',
      nowMs: Date.parse('2026-12-28T17:00:00.000Z'),
    });
    expect(closed.closed).toBe(true);
  });

  it('does not use meeting-point experiences', () => {
    expect(
      travelerPickupStatus({
        fulfillment: 'meeting_point',
        snapshot: { fulfillment: 'meeting_point' },
      })
    ).toBe('not_applicable');
  });
});

describe('pickup location reminders', () => {
  const booking = {
    status: 'confirmed',
    payment_status: 'paid',
    booking_date: '2026-12-28',
    purchase_snapshot: {
      fulfillment: 'pickup',
      travelerPickupDeferred: true,
      departureTimezone: 'Europe/Helsinki',
    },
  };

  it('sends a same-day reminder when pickup is still missing', () => {
    expect(
      shouldSendPickupLocationReminder(booking, '0d', Date.parse('2026-12-28T08:00:00.000Z'))
    ).toBe(true);
  });

  it('stops after a valid pickup is saved', () => {
    expect(
      shouldSendPickupLocationReminder(
        {
          ...booking,
          purchase_snapshot: {
            ...booking.purchase_snapshot,
            travelerPickupAddress: 'Koskikatu 23, 96200 Rovaniemi, Finland',
            travelerPickupDeferred: false,
          },
        },
        '0d',
        Date.parse('2026-12-28T08:00:00.000Z')
      )
    ).toBe(false);
  });
});
