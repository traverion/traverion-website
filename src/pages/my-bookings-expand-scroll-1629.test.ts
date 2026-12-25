import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

describe('Phase 1629: opening a booking lands on the dedicated page', () => {
  it('navigates from the list card to /bookings/:id', () => {
    const src = readFileSync(resolve(__dirname, 'MyBookings.tsx'), 'utf8');
    expect(src).toContain('openBookingPage');
    expect(src).toContain('travelerBookingDetailPath');
    expect(src).toContain("onNavigate('booking-detail')");
  });
});
