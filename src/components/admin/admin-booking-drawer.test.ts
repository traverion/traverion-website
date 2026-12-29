import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

describe('Admin booking details', () => {
  it('organizes the drawer into operations tabs and hides technical fields by default', () => {
    const src = readFileSync(resolve(__dirname, 'AdminBookingDrawer.tsx'), 'utf8');
    expect(src).toContain("['overview', 'Overview']");
    expect(src).toContain("['payments', 'Payments']");
    expect(src).toContain("['activity', 'Activity']");
    expect(src).toContain("['actions', 'Actions']");
    expect(src).toContain('Customer paid');
    expect(src).toContain('Supplier earnings');
    expect(src).toContain('Payout status');
    expect(src).toContain('Cancel this booking');
    expect(src).toContain('Reschedule this booking');
    expect(src).toContain('Technical details');
    expect(src).toContain('Pickup pending');
  });

  it('reads customer phone from traveler notes and supplier phone from supplier sources', () => {
    const src = readFileSync(resolve(__dirname, 'AdminBookingDrawer.tsx'), 'utf8');
    expect(src).toContain('guestPhoneFromBookingNotes(booking.special_requests)');
    expect(src).toContain('customerRequestNotes(booking?.special_requests)');
    expect(src).toContain('detail?.supplier?.contact_phone');
    expect(src).toContain('displayBookingContactPhoneFromPurchase(snapshot, booking.payment_status)');
    expect(src).not.toMatch(/const phone = booking \? displayBookingContactPhoneFromPurchase/);
  });
});
