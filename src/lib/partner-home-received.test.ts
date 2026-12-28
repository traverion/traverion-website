import { describe, expect, it } from 'vitest';
import {
  partnerHomeBookingCountsAsReceived,
  partnerHomeBookingReceivedOnDay,
} from './partner-home-received';

describe('Partner Home bookings received today', () => {
  it('uses the experience-local created day', () => {
    expect(
      partnerHomeBookingReceivedOnDay(
        {
          created_at: '2026-12-28T16:12:00.000Z',
          purchase_snapshot: { departureTimezone: 'Europe/Helsinki' },
        },
        '2026-12-28'
      )
    ).toBe(true);
    expect(
      partnerHomeBookingReceivedOnDay(
        {
          created_at: '2026-12-28T22:30:00.000Z',
          purchase_snapshot: { departureTimezone: 'Europe/Helsinki' },
        },
        '2026-12-28'
      )
    ).toBe(false);
  });

  it('counts paid and live checkout bookings, not cancelled rows', () => {
    expect(
      partnerHomeBookingCountsAsReceived({
        status: 'confirmed',
        payment_status: 'paid',
        amount_paid: 0.5,
      } as { status: string; payment_status: string; amount_paid: number })
    ).toBe(true);
    expect(
      partnerHomeBookingCountsAsReceived({
        status: 'cancelled',
        payment_status: 'paid',
      })
    ).toBe(false);
  });
});
