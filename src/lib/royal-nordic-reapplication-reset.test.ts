import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const root = resolve(__dirname, '../..');
const migration = readFileSync(resolve(root, 'supabase/migrations/362_royal_nordic_reapplication_reset.sql'), 'utf8');
const connect = readFileSync(resolve(root, 'supabase/functions/connect-supplier-onboarding/index.ts'), 'utf8');
const archive = readFileSync(resolve(root, 'supabase/migrations/20261121193000_supplier_archive.sql'), 'utf8');

describe('Royal Nordic reapplication reset', () => {
  it('lets archive keep historical bookings and still blocks upcoming paid obligations', () => {
    expect(migration).toContain('upcoming paid bookings');
    expect(migration).toContain("payment_status, ''))) in ('paid', 'complete', 'succeeded')");
    expect(migration).toContain('booking_financial_holds');
    expect(migration).not.toContain('This supplier has bookings. Archive is blocked while booking history is attached.');
    expect(archive).toContain('archive_released_email');
  });

  it('reauthorizes a retained live Connect account instead of creating a duplicate', () => {
    expect(migration).toContain('retained_connect_account_for_reapplication');
    expect(migration).toContain("action', 'reauthorize'");
    expect(migration).toContain('reauthorize_retained_connect_account');
    expect(migration).toContain('Does not approve the new supplier');
    expect(migration).toContain('company_registration_number');
    expect(connect).toContain("claim.action === 'reauthorize'");
    expect(connect).toContain('reauthorize_retained_connect_account');
    expect(connect).toContain('A second live account was not created.');
  });

  it('keeps the reset backup inaccessible to public clients', () => {
    expect(migration).toContain('internal.royal_nordic_reset_backup');
    expect(migration).toContain('revoke all on table internal.royal_nordic_reset_backup from public, anon, authenticated');
  });
});
