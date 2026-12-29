import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { defaultPermissions, tabAllowed } from './admin-team';
import { actionAllowed } from '../../supabase/functions/_shared/admin-permissions.ts';

const root = resolve(__dirname, '../..');

function read(path: string): string {
  return readFileSync(resolve(root, path), 'utf8');
}

describe('admin authorization hardening', () => {
  it('keeps invited staff out of panel helpers until activation', () => {
    const sql = read('supabase/migrations/20261229215728_admin_security_authorization_hardening.sql');
    expect(sql).toContain("s.status = 'active'");
    expect(sql).not.toContain("s.status in ('invited', 'active')");
    for (const file of [
      'supabase/functions/admin-team/index.ts',
      'supabase/functions/admin-supplier-verification/index.ts',
      'supabase/functions/admin-supplier-announcements/index.ts',
      'supabase/functions/admin-inquiries/index.ts',
    ]) {
      expect(read(file)).toContain("status !== 'active'");
      expect(read(file)).not.toContain("status !== 'invited'");
    }
    expect(read('supabase/functions/admin-customer-directory/index.ts')).toContain("status !== 'active'");
    expect(read('supabase/functions/admin-supplier-directory/index.ts')).toContain("status !== 'active'");
    expect(read('supabase/functions/admin-team/index.ts')).toContain("body.action === 'activate'");
  });

  it('lets finance investigate and prepare refunds without commercial or execution controls', () => {
    expect(tabAllowed('finance', defaultPermissions('finance'))).toBe(true);
    expect(tabAllowed('commercial', defaultPermissions('finance'))).toBe(false);
    expect(tabAllowed('bookings', defaultPermissions('finance'))).toBe(true);
    expect(actionAllowed('booking_financial_investigation', 'finance', defaultPermissions('finance'))).toBe(true);
    expect(actionAllowed('prepare_refund_instruction', 'finance', defaultPermissions('finance'))).toBe(true);
    expect(actionAllowed('financial_hold_set', 'finance', defaultPermissions('finance'))).toBe(false);
    expect(actionAllowed('record_supplier_payout', 'finance', defaultPermissions('finance'))).toBe(false);
    expect(actionAllowed('commercial_terms_set', 'finance', defaultPermissions('finance'))).toBe(false);
    expect(read('src/components/admin/BookingFinancesPanel.tsx')).toContain('canPrepareRefund');
    expect(read('src/components/admin/AdminFinancePanel.tsx')).toContain('BookingFinancesPanel');
    expect(read('src/data/admin-finance-dashboard.ts')).toContain('finance_processing_fees_list');
    expect(read('src/data/admin-finance-dashboard.ts')).toContain('finance_ledger_list');
    expect(read('src/data/admin-finance-dashboard.ts')).not.toContain('admin-stripe-reconcile');
    expect(read('src/components/admin/BookingFinancesPanel.tsx')).toContain('Stripe processing fee');
    expect(read('src/components/admin/AdminFinancePanel.tsx')).toContain('adminRoleCanUseOwnerControls');
    expect(read('src/lib/admin-team.ts')).toContain("commercial: 'financial_settings'");
    expect(read('src/components/admin/AdminShell.tsx')).toContain("tabAllowed('bookings', permissions)");
  });

  it('restores booking-message insert denial and revokes anonymous sensitive execute', () => {
    const sql = read('supabase/migrations/20261229215728_admin_security_authorization_hardening.sql');
    expect(sql).toContain('No direct message inserts');
    expect(sql).toContain('revoke all on function public.post_booking_message(uuid, text) from public, anon');
    expect(sql).toContain('revoke all on function public.promote_paid_checkout_booking');
    expect(sql).toContain('supplier_account_can_receive_announcements');
    expect(sql).not.toContain("n.audience = 'all'");
  });

  it('keeps MFA enforcement optional and records sensitive admin actions', () => {
    expect(read('src/components/admin/AdminMfaBanner.tsx')).toContain('Set it up when you are ready');
    expect(read('supabase/functions/_shared/admin-mfa.ts')).toContain("=== 'required'");
    expect(read('supabase/functions/admin-supplier-verification/index.ts')).toContain('recordAdminAudit');
    expect(read('supabase/functions/admin-inquiries/index.ts')).toContain('recordAdminAudit');
    expect(read('supabase/functions/admin-customer-directory/index.ts')).toContain('recordAdminAudit');
    expect(read('supabase/functions/admin-supplier-announcements/index.ts')).toContain('recordAdminAudit');
    expect(read('supabase/functions/_shared/admin-audit.ts')).toContain('access_token');
  });
});
