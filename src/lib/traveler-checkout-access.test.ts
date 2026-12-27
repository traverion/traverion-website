import { describe, expect, it } from 'vitest';
import {
  travelerCheckoutAllowsPayment,
  travelerCheckoutModeFromInt,
  travelerCheckoutRefusalMessage,
} from './traveler-checkout-access';

describe('traveler checkout access', () => {
  it('fails closed for unknown modes', () => {
    expect(travelerCheckoutModeFromInt(null)).toBe('closed');
    expect(travelerCheckoutModeFromInt(9)).toBe('closed');
    expect(travelerCheckoutAllowsPayment({ mode: 'closed', allowed: true })).toBe(false);
  });

  it('allows restricted checkout only for authorized travelers', () => {
    expect(travelerCheckoutAllowsPayment({ mode: 'restricted', allowed: false })).toBe(false);
    expect(travelerCheckoutAllowsPayment({ mode: 'restricted', allowed: true })).toBe(true);
    expect(travelerCheckoutRefusalMessage('restricted')).toMatch(/authorized travelers/);
  });

  it('allows public checkout', () => {
    expect(travelerCheckoutModeFromInt(2)).toBe('public');
    expect(travelerCheckoutAllowsPayment({ mode: 'public', allowed: false })).toBe(true);
  });
});
