import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

describe('Full refund keeps original capture and records net collected', () => {
  it('stripe-webhook full-refund update stores refunded_amount and zeroes net collected', () => {
    const src = readFileSync(
      resolve(__dirname, '../../supabase/functions/stripe-webhook/index.ts'),
      'utf8'
    );
    expect(src).toContain('fullRefundUpdate');
    expect(src).toContain('refunded_amount');
    expect(src).toContain('amount_paid: 0');
    expect(src).toContain("payment_status: 'refunded'");
    expect(src).not.toMatch(/fullRefundUpdate\.amount_paid\s*=\s*refundAmount/);
  });
});
