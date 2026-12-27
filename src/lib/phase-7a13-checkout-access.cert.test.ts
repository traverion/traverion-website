import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const root = resolve(__dirname, '../..');

describe('Phase 7A.13 traveler checkout access control', () => {
  const mig = readFileSync(resolve(root, 'supabase/migrations/342_traveler_checkout_access_control.sql'), 'utf8');
  const edge = readFileSync(resolve(root, 'supabase/functions/create-booking-checkout-session/index.ts'), 'utf8');
  const webhook = readFileSync(resolve(root, 'supabase/functions/stripe-webhook/index.ts'), 'utf8');
  const bookingPage = readFileSync(resolve(root, 'src/pages/BookingPage.tsx'), 'utf8');
  const tourDetails = readFileSync(resolve(root, 'src/pages/TourDetails.tsx'), 'utf8');

  it('defaults checkout closed and keeps allowlist off client roles', () => {
    expect(mig).toContain("'traveler_checkout_mode'");
    expect(mig).toContain('traveler_checkout_allowlist');
    expect(mig).toContain('from public, anon, authenticated');
    expect(mig).toContain('grant execute on function public.traveler_checkout_allowed(uuid, text) to service_role');
    expect(mig).not.toContain('payout_execution_enabled');
  });

  it('enforces the gate on the checkout session function and leaves webhook promotion independent', () => {
    expect(edge).toContain("intent === 'traveler_checkout_capability'");
    expect(edge).toContain('traveler_checkout_allowed');
    expect(edge).toContain('travelerCheckoutRefusalMessage');
    expect(webhook).not.toContain('traveler_checkout_allowed');
    expect(webhook).not.toContain('traveler_checkout_mode');
  });

  it('keeps product pages able to load while checkout is closed', () => {
    expect(tourDetails).toContain('fetchTravelerCheckoutCapability');
    expect(tourDetails).toContain('travelerCheckoutRefusalMessage');
    expect(bookingPage).toContain('fetchTravelerCheckoutCapability');
    expect(bookingPage).toContain('travelerCheckout.allowed');
  });
});
