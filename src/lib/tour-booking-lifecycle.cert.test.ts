import { describe, expect, it } from 'vitest';
import { bookingOccupiesInventory, tourCheckoutOccupiedGuests } from './booking-hold';
import { travelerSelfCancelRefundChoice } from './cancellation-policy';
import { splitGrossByCommissionBps, splitRemainingGross } from './commercial-money';
import { stripeWebhookReplayDecision } from './stripe-webhook-replay';
import { wallTimeInZoneToUtcMs } from './tour-departure-cutoff';

const NOW = Date.parse('2026-06-01T08:00:00.000Z');

describe('tour booking lifecycle', () => {
  it('keeps 15% with the supplier on the remainder, including after a partial refund', () => {
    const full = splitGrossByCommissionBps(10000, 1500);
    expect(full.commissionMinor).toBe(1500);
    expect(full.supplierMinor).toBe(8500);
    const partial = splitRemainingGross(6000, 1500);
    expect(partial.commissionMinor).toBe(900);
    expect(partial.supplierMinor).toBe(5100);
    expect(partial.commissionMinor + partial.supplierMinor).toBe(6000);
  });

  it('releases an expired hold and keeps a live hold and a paid seat', () => {
    expect(
      bookingOccupiesInventory(
        { payment_status: 'pending', hold_expires_at: '2026-06-01T07:59:00.000Z' },
        NOW,
      ),
    ).toBe(false);
    expect(
      bookingOccupiesInventory(
        { payment_status: 'pending', hold_expires_at: '2026-06-01T09:00:00.000Z' },
        NOW,
      ),
    ).toBe(true);
    expect(bookingOccupiesInventory({ payment_status: 'paid' }, NOW)).toBe(true);
    expect(bookingOccupiesInventory({ status: 'cancelled', payment_status: 'paid' }, NOW)).toBe(false);
  });

  it('protects the last seat on a departure', () => {
    const rows = [
      {
        id: 'paid',
        booking_date: '2026-06-13',
        guests: 1,
        start_time: '10:00',
        payment_status: 'paid',
      },
      {
        id: 'expired',
        booking_date: '2026-06-13',
        guests: 1,
        start_time: '10:00',
        payment_status: 'pending',
        hold_expires_at: '2026-06-01T07:00:00.000Z',
      },
    ];
    const occupied = tourCheckoutOccupiedGuests(rows, '2026-06-13', null, NOW, '10:00');
    expect(occupied).toBe(1);
    const capacity = 1;
    expect(occupied >= capacity).toBe(true);
  });

  it('treats a processed webhook as terminal and a stale or failed one as reclaimable', () => {
    expect(stripeWebhookReplayDecision({ status: 'processed', nowMs: NOW })).toBe('terminal');
    expect(stripeWebhookReplayDecision({ status: 'ignored', nowMs: NOW })).toBe('terminal');
    expect(stripeWebhookReplayDecision({ status: 'failed', nowMs: NOW })).toBe('claim');
    expect(
      stripeWebhookReplayDecision({
        status: 'received',
        receivedAt: '2026-06-01T07:59:30.000Z',
        nowMs: NOW,
      }),
    ).toBe('in_flight');
    expect(
      stripeWebhookReplayDecision({
        status: 'received',
        receivedAt: '2026-06-01T07:57:00.000Z',
        nowMs: NOW,
      }),
    ).toBe('claim');
  });

  it('closes the tour cancellation window on the exact deadline and opens one millisecond before', () => {
    const start = wallTimeInZoneToUtcMs('2026-06-15', '10:00', 'Europe/Helsinki');
    expect(start).not.toBeNull();
    const deadline = (start ?? 0) - 24 * 60 * 60 * 1000;
    const base = {
      bookingDate: '2026-06-15',
      startTimeHm: '10:00',
      departureTimezone: 'Europe/Helsinki',
      paymentStatus: 'paid',
      freeCancelHours: 24,
    };
    expect(travelerSelfCancelRefundChoice({ ...base, nowMs: deadline })).toBe('no_refund');
    expect(travelerSelfCancelRefundChoice({ ...base, nowMs: deadline - 1 })).toBe('full_refund');
  });

  it('does not invent a departure during a daylight-saving gap', () => {
    expect(wallTimeInZoneToUtcMs('2026-03-29', '03:30', 'Europe/Helsinki')).toBeNull();
    expect(
      travelerSelfCancelRefundChoice({
        bookingDate: '2026-03-29',
        startTimeHm: '03:30',
        departureTimezone: 'Europe/Helsinki',
        paymentStatus: 'paid',
        freeCancelHours: 24,
        nowMs: Date.parse('2026-03-01T00:00:00.000Z'),
      }),
    ).toBe('no_refund');
  });
});
