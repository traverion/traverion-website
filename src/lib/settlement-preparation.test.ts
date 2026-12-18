import { describe, expect, it } from 'vitest';
import { prepareMonthlySettlement, type SettlementCandidate } from './settlement-preparation';

const NOW = Date.parse('2026-07-02T00:00:00.000Z');

function item(overrides: Partial<SettlementCandidate> & Pick<SettlementCandidate, 'bookingId'>): SettlementCandidate {
  return {
    supplierMinor: 8500,
    eligibleAt: '2026-07-01T00:00:00.000Z',
    serviceCompletedAt: '2026-06-30T18:00:00.000Z',
    status: 'eligible',
    blocked: false,
    ...overrides,
  };
}

describe('monthly settlement preparation', () => {
  it('includes only completed eligible supplier earnings and never executes a transfer', () => {
    const result = prepareMonthlySettlement({
      nowMs: NOW,
      payoutExecutionEnabled: true,
      items: [
        item({ bookingId: 'done' }),
        item({ bookingId: 'future', serviceCompletedAt: '2026-07-03T00:00:00.000Z' }),
        item({ bookingId: 'held', eligibleAt: '2026-07-05T00:00:00.000Z' }),
        item({ bookingId: 'pending', status: 'pending' }),
        item({ bookingId: 'blocked', blocked: true }),
        item({ bookingId: 'refunded', status: 'reversed', supplierMinor: 0 }),
        item({ bookingId: 'already', status: 'included' }),
        item({ bookingId: 'paid', status: 'paid' }),
      ],
    });
    expect(result.includedBookingIds).toEqual(['done']);
    expect(result.supplierGrossMinor).toBe(8500);
    expect(result.netMinor).toBe(8500);
    expect(result.duplicateSkipped).toEqual(['already', 'paid']);
    expect(result.transferExecuted).toBe(false);
    expect(result.excluded.map((row) => row.reason)).toEqual([
      'service_not_completed',
      'hold_not_elapsed',
      'not_eligible',
      'not_eligible',
      'no_payable_amount',
    ]);
  });

  it('nets a negative supplier balance down to zero and does not pay it out', () => {
    const result = prepareMonthlySettlement({
      nowMs: NOW,
      recoveryDebtMinor: 10000,
      items: [item({ bookingId: 'done', supplierMinor: 8500 })],
    });
    expect(result.supplierGrossMinor).toBe(8500);
    expect(result.debtAppliedMinor).toBe(8500);
    expect(result.netMinor).toBe(0);
    expect(result.transferExecuted).toBe(false);
  });
});
