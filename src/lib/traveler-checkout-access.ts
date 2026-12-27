/**
 * Traveler checkout access copy and mode helpers.
 * The payment decision is made by create-booking-checkout-session.
 */

export type TravelerCheckoutMode = 'closed' | 'restricted' | 'public';

export function travelerCheckoutModeFromInt(value: unknown): TravelerCheckoutMode {
  const n = typeof value === 'number' ? value : Number(value);
  if (n === 2) return 'public';
  if (n === 1) return 'restricted';
  return 'closed';
}

export function travelerCheckoutRefusalMessage(mode: TravelerCheckoutMode): string {
  if (mode === 'restricted') {
    return 'Checkout is limited to authorized travelers.';
  }
  return 'Checkout is temporarily closed.';
}

export function travelerCheckoutAllowsPayment(params: {
  mode: TravelerCheckoutMode;
  allowed: boolean;
}): boolean {
  if (params.mode === 'public') return true;
  if (params.mode === 'restricted') return params.allowed === true;
  return false;
}
