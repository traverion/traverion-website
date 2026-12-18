import { describe, expect, it } from 'vitest';
import { rentalCancelWindow } from './rental-cancel-window';
import { wallTimeInZoneToUtcMs } from './tour-departure-cutoff';

describe('rental cancellation window', () => {
  it('uses 24, 72, and 168 hours before the pickup instant', () => {
    const pickup = '2026-06-20T10:00:00.000Z';
    const pickupMs = Date.parse(pickup);
    for (const [preset, hours] of [
      ['flexible_24h', 24],
      ['moderate_72h', 72],
      ['firm_7d', 168],
    ] as const) {
      const deadline = pickupMs - hours * 60 * 60 * 1000;
      expect(
        rentalCancelWindow({ preset, pickupAt: pickup, nowMs: deadline - 1 }).withinWindow,
      ).toBe(true);
      expect(
        rentalCancelWindow({ preset, pickupAt: pickup, nowMs: deadline }).withinWindow,
      ).toBe(false);
    }
  });

  it('reads a local pickup in the listing timezone, including across the spring transition', () => {
    const pickupMs = wallTimeInZoneToUtcMs('2026-03-29', '10:00', 'Europe/Helsinki');
    const previousSameClock = wallTimeInZoneToUtcMs('2026-03-28', '10:00', 'Europe/Helsinki');
    expect(pickupMs).not.toBeNull();
    expect(previousSameClock).not.toBeNull();
    const decision = rentalCancelWindow({
      preset: 'flexible_24h',
      pickupAt: '2026-03-29T10:00',
      timeZone: 'Europe/Helsinki',
      nowMs: 0,
    });
    expect(decision.pickupMs).toBe(pickupMs);
    const deadline = (pickupMs ?? 0) - 24 * 60 * 60 * 1000;
    expect(deadline).toBe((previousSameClock ?? 0) - 60 * 60 * 1000);
    expect(rentalCancelWindow({
      preset: 'flexible_24h',
      pickupAt: '2026-03-29T10:00',
      timeZone: 'Europe/Helsinki',
      nowMs: deadline,
    }).withinWindow).toBe(false);
    expect(rentalCancelWindow({
      preset: 'flexible_24h',
      pickupAt: '2026-03-29T10:00',
      timeZone: 'Europe/Helsinki',
      nowMs: deadline - 1,
    }).withinWindow).toBe(true);
  });

  it('fails closed on a daylight-saving gap, an ambiguous hour, and an unknown policy', () => {
    const gap = rentalCancelWindow({
      preset: 'flexible_24h',
      pickupAt: '2026-03-29T03:30',
      timeZone: 'Europe/Helsinki',
      nowMs: Date.parse('2026-03-01T00:00:00.000Z'),
    });
    expect(gap.withinWindow).toBe(false);
    expect(gap.pickupMs).toBeNull();

    const overlap = rentalCancelWindow({
      preset: 'moderate_72h',
      pickupAt: '2026-10-25T03:30',
      timeZone: 'Europe/Helsinki',
      nowMs: Date.parse('2026-10-01T00:00:00.000Z'),
    });
    expect(overlap.withinWindow).toBe(false);
    expect(overlap.pickupMs).toBeNull();

    const unknown = rentalCancelWindow({
      preset: 'free_24h',
      pickupAt: '2026-06-20T10:00:00.000Z',
      nowMs: Date.parse('2026-06-01T00:00:00.000Z'),
    });
    expect(unknown.withinWindow).toBe(false);
    expect(unknown.error).toMatch(/recognized cancellation policy/i);
  });
});
