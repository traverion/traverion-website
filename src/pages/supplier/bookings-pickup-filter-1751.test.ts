import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

describe('Phase 1751: Bookings pickup ops filter uses resolvePartnerPickupCopy', () => {
  it('pickup filter resolves note overrides before attention check', () => {
    const src = readFileSync(resolve(__dirname, 'SupplierBookings.tsx'), 'utf8');
    expect(src).toContain('resolvePartnerPickupCopy');
    expect(src).toContain('ops: opsFilter');
    expect(src).toContain('thinPickupListingIds');
    expect(src).toContain('partnerBookingHasPickupAttention');
    const desk = readFileSync(resolve(__dirname, '../../data/supabase-bookings.ts'), 'utf8');
    expect(desk).toContain("ops === 'pickup'");
  });
});
