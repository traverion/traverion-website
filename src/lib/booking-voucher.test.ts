import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { bookingVoucherFileStem } from './booking-voucher';

describe('Traverion booking voucher', () => {
  it('builds a stable PDF filename from the booking reference', () => {
    expect(bookingVoucherFileStem('TV-GBWACTPY')).toBe('Traverion-voucher-TV-GBWACTPY');
  });

  it('keeps the voucher template and both traveler surfaces on the same actions', () => {
    const voucher = readFileSync(resolve(__dirname, '../components/BookingVoucher.tsx'), 'utf8');
    const trips = readFileSync(resolve(__dirname, '../pages/MyBookings.tsx'), 'utf8');
    const confirm = readFileSync(resolve(__dirname, '../pages/BookingConfirmationPage.tsx'), 'utf8');
    for (const label of [
      'Booking voucher',
      'Traveler',
      'Traveler phone',
      'Booking status',
      'Date',
      'Time',
      'Duration',
      'Participants',
      'Operator',
      'Payment status',
      'Total paid',
      'Cancellation policy',
    ]) {
      expect(voucher).toContain(label);
    }
    expect(voucher).toContain('tv-voucher__logo');
    expect(voucher).toContain('model.supportContact');
    expect(voucher).toContain('model.cancelledNotice');
    expect(voucher).not.toContain('max-height: 297mm');
    expect(voucher).not.toContain('overflow: hidden');
    expect(trips).toContain('BookingVoucherActions');
    expect(confirm).toContain('BookingVoucherActions');
    expect(trips).not.toContain('window.print()');
    expect(confirm).not.toContain('window.print()');
  });

  it('reads traveler phone from booking notes and operator contact from the purchase snapshot', () => {
    const modelSrc = readFileSync(resolve(__dirname, 'booking-voucher.ts'), 'utf8');
    expect(modelSrc).toContain('guestPhoneFromBookingNotes(booking.special_requests)');
    expect(modelSrc).toContain('displayBookingContactPhoneFromPurchase');
    expect(modelSrc).toContain('travelerPhone:');
    expect(modelSrc).toContain('operatorContact:');
    expect(modelSrc).toContain('fetchMyBookingById');
    expect(modelSrc).toContain('TRAVERION_VOUCHER_SUPPORT_CONTACT');
    expect(modelSrc).toContain('This booking is cancelled. This voucher is not valid for travel.');
    expect(modelSrc).not.toContain('resolution_note');
    expect(modelSrc).not.toContain('payment_intent_id');
    expect(modelSrc).not.toContain('support_case');
    expect(modelSrc).not.toContain('support case');
    expect(modelSrc).toContain('reconstructedOriginal');
  });
});
