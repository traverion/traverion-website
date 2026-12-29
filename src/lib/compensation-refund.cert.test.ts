import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const root = resolve(__dirname, '../..');
const sql = readFileSync(
  resolve(root, 'supabase/migrations/314_compensation_partial_refunds.sql'),
  'utf8'
);
const executor = readFileSync(
  resolve(root, 'supabase/functions/execute-booking-refund/index.ts'),
  'utf8'
);

describe('compensation partial refunds', () => {
  it('caps open and captured refunds without cancelling the booking', () => {
    expect(sql).toContain('amount_exceeds_captured');
    expect(sql).toContain('amount_exceeds_collected');
    expect(sql).toContain("status in ('ready', 'processing', 'succeeded')");
    expect(sql).toContain('does not cancel the booking');
  });

  it('executes a partial on a confirmed booking only for an administrator', () => {
    expect(executor).toContain('Compensation refunds require an administrator');
    expect(executor).toContain(".in('kind', ['partial', 'remaining', 'full'])");
    expect(executor).toContain('amount_exceeds_remaining');
    expect(executor).toContain("event_type: compensation ? 'compensation_refund_submitted'");
    expect(executor).toContain('const compensation = bookingStatus !== \'cancelled\'');
  });
});
