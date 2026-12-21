import { describe, expect, it } from 'vitest';
import { checkoutAttemptKey } from '../../supabase/functions/_shared/checkout-attempt-key';

const base = {
  userId: 'user-1',
  listingId: 'listing-1',
  bookingDate: '2026-12-24',
  optionId: 'option-1',
  startTime: '18:30',
  checkOut: '',
  guests: 2,
  participantMix: { adult: 2 },
  totalMinor: 29800,
  currency: 'eur',
  pickup: 'deferred',
};

describe('checkout attempt key', () => {
  it('repeats the same attempt as the same key', async () => {
    const first = await checkoutAttemptKey(base);
    const second = await checkoutAttemptKey({ ...base, participantMix: { adult: 2 } });
    expect(first).toBe(second);
    expect(first).toMatch(/^[a-f0-9]{64}$/);
  });

  it('treats a changed party, departure, pickup or price as a different booking', async () => {
    const original = await checkoutAttemptKey(base);
    const cases = [
      { guests: 3, participantMix: { adult: 2, child: 1 } },
      { bookingDate: '2026-12-25' },
      { startTime: '20:00' },
      { pickup: 'place:ChIJrovaniemi' },
      { totalMinor: 42700 },
    ];
    for (const change of cases) {
      expect(await checkoutAttemptKey({ ...base, ...change })).not.toBe(original);
    }
  });

  it('ignores mix order and currency case', async () => {
    const a = await checkoutAttemptKey({ ...base, participantMix: { child: 1, adult: 1 }, currency: 'eur' });
    const b = await checkoutAttemptKey({ ...base, participantMix: { adult: 1, child: 1 }, currency: 'EUR' });
    expect(a).toBe(b);
  });
});
