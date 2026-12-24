import { describe, expect, it } from 'vitest';
import {
  formatCheckoutPayMoney,
  tourCheckoutPayButtonLabel,
  tourCheckoutQuoteChangeCopy,
} from './tour-checkout-pay';

describe('tour checkout payment presentation', () => {
  it('keeps the secure payment label and appends the authoritative total', () => {
    expect(formatCheckoutPayMoney(298, 'EUR')).toMatch(/298[.,]00/);
    expect(
      tourCheckoutPayButtonLabel({
        submitting: false,
        capacityUnknown: false,
        capacitySoldOut: false,
        quoteChangePending: false,
        total: 298,
        currency: 'EUR',
        supabaseConfigured: true,
      })
    ).toBe(`Continue to secure payment — ${formatCheckoutPayMoney(298, 'EUR')}`);
  });

  it('does not invent a total or continue past a pending price change', () => {
    expect(
      tourCheckoutPayButtonLabel({
        submitting: false,
        capacityUnknown: false,
        capacitySoldOut: false,
        quoteChangePending: true,
        total: 298,
        currency: 'EUR',
        supabaseConfigured: true,
      })
    ).toBe('Review the updated total');
    expect(tourCheckoutQuoteChangeCopy('€160.00')).toContain('You were not charged.');
  });
});
