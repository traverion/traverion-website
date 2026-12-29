import { describe, expect, it } from 'vitest';
import {
  bookingCountsTowardCustomer,
  bookingSpendMajor,
  customerCountLabel,
  guestPhoneFromNotes,
  isInternalCustomerAccount,
} from './admin-customer-directory';

describe('Admin customer directory', () => {
  it('uses singular and plural labels', () => {
    expect(customerCountLabel(1, 'customer')).toBe('1 customer');
    expect(customerCountLabel(2, 'booking')).toBe('2 bookings');
  });

  it('does not count failed payments as confirmed bookings or spending', () => {
    expect(bookingCountsTowardCustomer({ status: 'cancelled', payment_status: 'failed' })).toBe(false);
    expect(bookingSpendMajor({ status: 'cancelled', payment_status: 'failed', amount_paid: 0.5 })).toBe(0);
    expect(bookingCountsTowardCustomer({ status: 'confirmed', payment_status: 'paid' })).toBe(true);
    expect(bookingSpendMajor({ status: 'confirmed', payment_status: 'paid', amount_paid: 0.5, refunded_amount: 0 })).toBe(0.5);
  });

  it('keeps the booking guest phone separate from other contact numbers', () => {
    expect(guestPhoneFromNotes('Guest phone: +358458803060\n\nParticipants: 1 Adult')).toBe('+358458803060');
  });

  it('excludes an internal account unless it has a legitimate booking', () => {
    expect(isInternalCustomerAccount({ email: 'info.traverion@gmail.com', displayName: 'Traverion Admin' })).toBe(true);
    expect(isInternalCustomerAccount({ email: 'info.traverion@gmail.com', hasLegitimateBooking: true })).toBe(false);
  });
});
