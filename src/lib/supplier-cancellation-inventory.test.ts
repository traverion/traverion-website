import { describe, expect, it } from 'vitest';
import { buildCancellationCandidate } from './supplier-cancellation-workflow';
import {
  cancellationInventorySummary,
  planCancellationInventoryBlocks,
} from './supplier-cancellation-inventory';
import { cancellationShouldCloseAvailability } from './supplier-cancellation-workflow';

function row(partial: {
  id: string;
  family?: 'tour' | 'stay' | 'rental';
  date?: string;
  startHm?: string;
  endDate?: string;
  listingId?: string;
}) {
  return buildCancellationCandidate({
    id: partial.id,
    reference: partial.id,
    listingId: partial.listingId ?? 'listing-1',
    listingTitle: 'Northern Lights',
    family: partial.family ?? 'tour',
    paymentStatus: 'paid',
    status: 'confirmed',
    amountPaid: 50,
    date: partial.date ?? '2026-12-29',
    startHm: partial.startHm ?? '18:30',
    endDate: partial.endDate,
    guests: 2,
  });
}

describe('cancellation inventory blocks', () => {
  it('releases capacity for an individual booking cancel', () => {
    const pool = [row({ id: 'a' }), row({ id: 'b', startHm: '20:00' })];
    expect(cancellationShouldCloseAvailability({
      pool,
      selectedIds: ['a'],
      scope: 'individual',
    })).toBe(false);
    expect(planCancellationInventoryBlocks({
      pool,
      succeededIds: ['a'],
      closeFullDepartures: false,
    })).toEqual({ tourSlots: [], stayNights: [], rentalBlocks: [] });
    expect(cancellationInventorySummary(
      { tourSlots: [], stayNights: [], rentalBlocks: [] },
      false
    )).toContain('stays open');
    expect(cancellationInventorySummary(
      { tourSlots: [{ listingId: 'listing-1', date: '2026-12-29', startHm: '18:30' }], stayNights: [], rentalBlocks: [] },
      true
    )).toContain('New bookings will be blocked immediately');
  });

  it('closes a departure only when every booking on it is cancelled', () => {
    const pool = [
      row({ id: 'a' }),
      row({ id: 'a2' }),
      row({ id: 'b', startHm: '20:00' }),
    ];
    expect(cancellationShouldCloseAvailability({
      pool,
      selectedIds: ['a'],
      scope: 'individual',
    })).toBe(false);
    expect(cancellationShouldCloseAvailability({
      pool,
      selectedIds: ['a', 'a2'],
      scope: 'departure',
    })).toBe(true);
    expect(planCancellationInventoryBlocks({
      pool,
      succeededIds: ['a', 'a2'],
      closeFullDepartures: true,
    })).toEqual({
      tourSlots: [{ listingId: 'listing-1', date: '2026-12-29', startHm: '18:30' }],
      stayNights: [],
      rentalBlocks: [],
    });
    expect(planCancellationInventoryBlocks({
      pool,
      succeededIds: ['a'],
      closeFullDepartures: true,
    }).tourSlots).toEqual([]);
  });

  it('closes a one-booking departure only when the supplier cancels the departure', () => {
    const pool = [row({ id: 'solo' })];
    expect(cancellationShouldCloseAvailability({
      pool,
      selectedIds: ['solo'],
      scope: 'individual',
    })).toBe(false);
    expect(cancellationShouldCloseAvailability({
      pool,
      selectedIds: ['solo'],
      scope: 'departure',
    })).toBe(true);
  });

  it('leaves a stay night open when another stay still occupies it', () => {
    const pool = [
      row({ id: 'stay-a', family: 'stay', startHm: '', endDate: '2026-12-31' }),
      row({ id: 'stay-b', family: 'stay', startHm: '', date: '2026-12-30', endDate: '2027-01-01' }),
    ];
    const plan = planCancellationInventoryBlocks({
      pool,
      succeededIds: ['stay-a'],
      closeFullDepartures: true,
    });
    expect(plan.stayNights.map((night) => night.date)).toEqual(['2026-12-29']);
  });
});
