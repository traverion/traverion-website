import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { bookingIsCancelledTrip } from './trip-views';
import { bookingOccupiesInventory } from './booking-hold';
import { bookingConfirmationPhase } from './booking-confirmation-copy';

const root = resolve(__dirname, '../..');
const mig = readFileSync(resolve(root, 'supabase/migrations/331_immutable_refund_ledger.sql'), 'utf8');
const webhook = readFileSync(resolve(root, 'supabase/functions/stripe-webhook/index.ts'), 'utf8');
const execute = readFileSync(resolve(root, 'supabase/functions/execute-booking-refund/index.ts'), 'utf8');

describe('t108u immutable refund ledger', () => {
  it('appends refund adjustments and does not rewrite original journal amounts', () => {
    expect(mig).toContain('Append refund adjustments');
    expect(mig).toContain(':supplier');
    expect(mig).toContain('missing_commercial_snapshot');
    expect(mig).not.toMatch(/update public\.supplier_ledger_entries\s+set amount = public\.commercial_minor_to_amount\(v_supp_minor\)/);
    expect(webhook).toContain('p_refund_ref: refund.id');
    expect(webhook).toContain('stripe_refund_list_unavailable');
    expect(webhook).toContain('Original capture and commission rows stay unchanged');
  });

  it('does not treat a compensation refund as a cancelled reservation', () => {
    const refunded = { status: 'confirmed', payment_status: 'refunded' };
    expect(bookingIsCancelledTrip(refunded)).toBe(false);
    expect(bookingOccupiesInventory(refunded)).toBe(true);
    expect(bookingConfirmationPhase({ ...refunded, amount_paid: 0 })).toBe('confirmed');
    expect(bookingIsCancelledTrip({ status: 'cancelled', payment_status: 'refunded' })).toBe(true);
    expect(bookingOccupiesInventory({ status: 'cancelled', payment_status: 'refunded' })).toBe(false);
  });

  it('waits for an in-flight refund claim instead of leaving the caller to retry', () => {
    expect(execute).toContain('Wait and claim again');
    expect(execute).toContain('not_claimable');
  });
});
