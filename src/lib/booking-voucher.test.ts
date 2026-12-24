import { describe, expect, it } from 'vitest';
import { bookingVoucherPickupLines, bookingVoucherStatus } from './booking-voucher';

describe('booking voucher', () => {
  it('keeps reservation and payment status separate', () => {
    expect(
      bookingVoucherStatus({
        status: 'confirmed',
        payment_status: 'paid',
        amount_paid: 29,
        original_amount_paid: 49,
        refunded_amount: 20,
      })
    ).toEqual({
      reservation: 'Confirmed',
      payment: 'Partially refunded',
      notice: 'A partial refund is recorded on this reservation.',
    });
  });

  it('marks cancelled and fully refunded vouchers as not valid for travel', () => {
    const cancelled = bookingVoucherStatus({
      status: 'cancelled',
      payment_status: 'refunded',
      amount_paid: 0,
      refunded_amount: 49,
    });
    expect(cancelled.reservation).toBe('Cancelled');
    expect(cancelled.notice).toMatch(/not valid for travel/);
  });

  it('keeps a compensation refund confirmed and labels the payment refunded', () => {
    const compensated = bookingVoucherStatus({
      status: 'confirmed',
      payment_status: 'refunded',
      amount_paid: 0,
      refunded_amount: 49,
    });
    expect(compensated.reservation).toBe('Confirmed');
    expect(compensated.payment).toBe('Refund completed');
  });

  it('does not present a free-text place of stay as a verified pickup', () => {
    const lines = bookingVoucherPickupLines({
      purchaseSnapshot: {
        listingTitle: 'Tour',
        capturedAt: 't',
        fulfillment: 'pickup',
        travelerPickupDeferred: true,
      },
      specialRequests: 'Place of stay: Arctic Hotel',
    });
    expect(lines.join(' ')).toContain('Place of stay: Arctic Hotel');
    expect(lines.join(' ')).toMatch(/not a verified pickup address/i);
  });
});
