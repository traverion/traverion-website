import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

describe('Admin booking customer phone mapping', () => {
  it('reads the traveler phone from booking notes and never the operator snapshot phone', () => {
    const src = readFileSync(resolve(__dirname, 'AdminBookingDrawer.tsx'), 'utf8');
    expect(src).toContain('guestPhoneFromBookingNotes(booking.special_requests)');
    expect(src).toContain('customerRequestNotes');
    expect(src).not.toMatch(/const phone = booking \? displayBookingContactPhoneFromPurchase/);
  });
});
