import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

describe('Retried checkout after a declined card', () => {
  it('promotes a failed payment while the hold is still live', () => {
    const sql = readFileSync(
      resolve(process.cwd(), 'supabase/migrations/347_retry_failed_checkout_live_hold.sql'),
      'utf8'
    );
    expect(sql).toContain("payment_status in ('pending', 'failed')");
    expect(sql).toContain('v_row.hold_expires_at is null');
    expect(sql).toContain('v_row.hold_expires_at <= now()');
    expect(sql).not.toMatch(/payment_status,\s*''\)\)\s*=\s*'failed'\s*\n\s*or v_row\.hold_expires_at/);
  });
});
