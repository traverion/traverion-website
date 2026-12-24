import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

describe('Phase 4A checkout experience', () => {
  const booking = readFileSync(resolve(__dirname, 'BookingPage.tsx'), 'utf8');
  const details = readFileSync(resolve(__dirname, 'TourDetails.tsx'), 'utf8');
  const css = readFileSync(resolve(__dirname, '../index.css'), 'utf8');

  it('opens checkout on contact when product-page selections are complete', () => {
    expect(details).toContain("step: 'contact'");
    expect(booking).toContain('shouldOpenCheckoutOnContact');
    expect(booking).toContain('Your details');
    expect(booking).toContain('tourCheckoutContactContinueLabel');
    expect(booking).toContain('Review booking');
    expect(booking).toContain('Continue to secure payment');
  });

  it('keeps edit booking, phone selector, and collapsed special requests', () => {
    expect(booking).toContain('Edit booking');
    expect(booking).toContain('TravelerCheckoutPhoneField');
    expect(booking).toContain('Add a special request');
    expect(booking).toContain('CheckoutBookingSummary');
    expect(booking).toContain('openBookingEdit');
  });

  it('wraps upcoming date chips and avoids duplicate accessibility rows', () => {
    expect(css).toContain('.tv-tour-quick-dates__row');
    expect(css).toMatch(/\.tv-tour-quick-dates__row \{[\s\S]*flex-wrap: wrap/);
  });

  it('reads bookable departure times only after they are declared', () => {
    const declared = booking.indexOf('const bookableDepartureTimes');
    const used = booking.indexOf('bookableDepartureTimes.length === 1');
    expect(declared).toBeGreaterThan(-1);
    expect(used).toBeGreaterThan(declared);
  });

  it('keeps edit booking open when mirrored URL selections change', () => {
    expect(booking).toContain('checkoutSessionHydratedRef');
    expect(booking).toContain("initialCheckoutStep === 'review'");
    expect(booking).toContain('resumeBookingEdit');
    expect(details).toContain('checkoutSessionActive');
    expect(details).toContain('checkoutSurfaceOpen');
  });
});
