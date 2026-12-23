import { describe, expect, it } from 'vitest';
import { travelerBookingMoneyBreakdown } from './traveler-booking-money';

describe('traveler booking money breakdown', () => {
  it('shows original, refunded, and net after a partial refund', () => {
    expect(
      travelerBookingMoneyBreakdown({
        original_amount_paid: 100,
        refunded_amount: 35,
        amount_paid: 65,
        payment_status: 'paid',
      })
    ).toEqual({
      originalMajor: 100,
      refundedMajor: 35,
      netMajor: 65,
      showRefundBreakdown: true,
    });
  });

  it('shows a zero net after a full compensation refund', () => {
    expect(
      travelerBookingMoneyBreakdown({
        original_amount_paid: 100,
        refunded_amount: 100,
        amount_paid: 0,
        payment_status: 'refunded',
      })
    ).toEqual({
      originalMajor: 100,
      refundedMajor: 100,
      netMajor: 0,
      showRefundBreakdown: true,
    });
  });

  it('does not invent a refund when none is recorded', () => {
    expect(
      travelerBookingMoneyBreakdown({
        original_amount_paid: 45,
        refunded_amount: 0,
        amount_paid: 45,
        payment_status: 'paid',
      })
    ).toMatchObject({ showRefundBreakdown: false, originalMajor: 45, netMajor: 45 });
  });
});
