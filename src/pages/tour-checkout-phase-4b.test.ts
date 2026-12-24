import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

describe('Phase 4B pickup and payment conversion', () => {
  const booking = readFileSync(resolve(__dirname, 'BookingPage.tsx'), 'utf8');
  const details = readFileSync(resolve(__dirname, 'TourDetails.tsx'), 'utf8');
  const pickup = readFileSync(resolve(__dirname, '../components/checkout/CheckoutPickupStep.tsx'), 'utf8');
  const review = readFileSync(resolve(__dirname, '../components/checkout/CheckoutReviewStep.tsx'), 'utf8');
  const search = readFileSync(resolve(__dirname, '../components/checkout/PickupLocationSearch.tsx'), 'utf8');
  const progress = readFileSync(resolve(__dirname, '../components/checkout/CheckoutProgress.tsx'), 'utf8');
  const css = readFileSync(resolve(__dirname, '../index.css'), 'utf8');

  it('redesigns pickup search, map confirmation, and deferred pickup', () => {
    expect(pickup).toContain('Where should we pick you up?');
    expect(pickup).toContain('I’ll provide my pickup location later');
    expect(pickup).toContain('gestureHandling="cooperative"');
    expect(pickup).toContain('PICKUP_LOCATION_TO_BE_CONFIRMED');
    expect(search).toContain('Change location');
    expect(search).toContain('No matching hotel or address');
    expect(booking).toContain('CheckoutPickupStep');
    expect(booking).toContain('travelerPickupAllowed');
  });

  it('keeps review compact, consent required, and payment wording consistent', () => {
    expect(review).toContain('Review & payment');
    expect(review).toContain('Accept updated total');
    expect(review).toContain('Secure payment processed by Stripe');
    expect(review).toContain('Choose another date or departure');
    expect(booking).toContain('tourCheckoutPayButtonLabel');
    expect(booking).toContain('quoteChangePending');
    expect(booking).toContain('setConsentError(true)');
    expect(booking).not.toContain('Accept terms to pay');
    expect(booking).toContain('checkoutConsentAccepted: true');
  });

  it('uses a compact Review progress label and reopens incomplete mobile checkout', () => {
    expect(progress).toContain('compactLabel');
    expect(css).toContain('.tv-checkout-progress__label-compact');
    expect(details).toContain('checkoutRequestedFromUrl');
    expect(details).toContain('incompleteCheckoutSheetRef');
    expect(details).toContain('listingHasActiveCheckoutFlag');
    expect(details).toContain('Incomplete checkout');
  });
});
