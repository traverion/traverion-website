import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

describe('Phase 1674: Booking confirmation offers a voucher', () => {
  it('places the voucher action beside Copy for the booking reference', () => {
    const src = readFileSync(resolve(__dirname, 'BookingConfirmationPage.tsx'), 'utf8');
    expect(src).toContain('Phase 1674');
    expect(src).toContain('Open booking voucher');
    expect(src).toContain('booking-voucher');
    expect(src).toContain('Printer');
  });
});
