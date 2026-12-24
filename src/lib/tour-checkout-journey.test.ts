import { describe, expect, it } from 'vitest';
import {
  shouldOpenCheckoutOnContact,
  tourCheckoutContactContinueLabel,
  tourCheckoutStepAfterContact,
  tourCheckoutVisibleSteps,
} from './tour-checkout-journey';

describe('tour checkout journey', () => {
  it('consolidates a complete product-page selection into three traveler steps', () => {
    expect(tourCheckoutVisibleSteps({ pickupMode: 'pickup', bookingEditOpen: false }).map((s) => s.label)).toEqual([
      'Your details',
      'Pickup',
      'Review & payment',
    ]);
    expect(tourCheckoutVisibleSteps({ pickupMode: 'pickup', bookingEditOpen: false }).at(-1)?.compactLabel).toBe('Review');
    expect(tourCheckoutVisibleSteps({ pickupMode: 'none', bookingEditOpen: false }).map((s) => s.label)).toEqual([
      'Your details',
      'Review & payment',
    ]);
    expect(tourCheckoutContactContinueLabel('pickup')).toBe('Continue to pickup');
    expect(tourCheckoutContactContinueLabel('none')).toBe('Review booking');
    expect(tourCheckoutStepAfterContact('none')).toBe('confirm');
  });

  it('keeps booking edit available without skipping incomplete selections', () => {
    expect(tourCheckoutVisibleSteps({ pickupMode: 'meet', bookingEditOpen: true }).map((s) => s.id)).toEqual([
      'review',
      'contact',
      'pickup',
      'confirm',
    ]);
    expect(
      shouldOpenCheckoutOnContact({
        urlStep: 'review',
        hasVariant: true,
        date: '2026-12-28',
        bookingEditOpen: false,
      })
    ).toBe(true);
    expect(
      shouldOpenCheckoutOnContact({
        urlStep: 'review',
        hasVariant: true,
        date: '2026-12-28',
        bookingEditOpen: true,
      })
    ).toBe(false);
    expect(
      shouldOpenCheckoutOnContact({
        urlStep: 'contact',
        hasVariant: true,
        date: '',
        bookingEditOpen: false,
      })
    ).toBe(false);
  });
});
