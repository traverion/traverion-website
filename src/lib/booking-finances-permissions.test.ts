import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  actionAllowed,
  defaultPermissions,
  type AdminRole,
} from '../../supabase/functions/_shared/admin-permissions';

const FINANCIAL_MUTATIONS = [
  'financial_hold_set',
  'financial_hold_release',
  'prepare_refund_instruction',
  'record_supplier_payout',
  'mark_payout_period_paid',
  'prepare_due_payouts',
  'pilot_payout_prepare',
  'approve_payout',
  'reject_payout',
  'commercial_terms_set',
  'traveler_checkout_set',
] as const;

const FINANCIAL_READS = [
  'finance_summary',
  'finance_processing_fees_list',
  'finance_ledger_list',
  'booking_financial_investigation',
  'tour_payout_readiness',
  'tour_payment_ledger_reconcile',
  'payout_periods_list',
  'payout_exceptions_list',
] as const;

function allowed(role: AdminRole, action: string): boolean {
  return actionAllowed(action, role, defaultPermissions(role));
}

describe('Batch E financial permission matrix', () => {
  it('lets the owner perform financial reads and mutations', () => {
    for (const action of [...FINANCIAL_READS, ...FINANCIAL_MUTATIONS]) {
      expect(allowed('owner', action), action).toBe(true);
    }
  });

  it('lets finance read reports and investigations and prepare refunds without execution', () => {
    expect(allowed('finance', 'finance_summary')).toBe(true);
    expect(allowed('finance', 'finance_processing_fees_list')).toBe(true);
    expect(allowed('finance', 'finance_ledger_list')).toBe(true);
    expect(allowed('finance', 'booking_financial_investigation')).toBe(true);
    expect(allowed('finance', 'tour_payout_readiness')).toBe(true);
    expect(allowed('finance', 'payout_periods_list')).toBe(true);
    expect(allowed('finance', 'prepare_refund_instruction')).toBe(true);
    expect(allowed('finance', 'financial_hold_set')).toBe(false);
    expect(allowed('finance', 'financial_hold_release')).toBe(false);
    expect(allowed('finance', 'record_supplier_payout')).toBe(false);
    expect(allowed('finance', 'prepare_due_payouts')).toBe(false);
    expect(allowed('finance', 'commercial_terms_set')).toBe(false);
    expect(allowed('finance', 'traveler_checkout_set')).toBe(false);
  });

  it('blocks operations, support, and content from financial mutations', () => {
    for (const role of ['operations', 'support', 'content'] as const) {
      for (const action of FINANCIAL_MUTATIONS) {
        expect(allowed(role, action), `${role}:${action}`).toBe(false);
      }
    }
  });

  it('blocks operations, support, and content from financial investigation reads', () => {
    for (const role of ['operations', 'support', 'content'] as const) {
      expect(allowed(role, 'booking_financial_investigation'), role).toBe(false);
      expect(allowed(role, 'finance_summary'), role).toBe(false);
      expect(allowed(role, 'finance_processing_fees_list'), role).toBe(false);
      expect(allowed(role, 'finance_ledger_list'), role).toBe(false);
      expect(allowed(role, 'tour_payout_readiness'), role).toBe(false);
    }
  });

  it('does not restore the outdated owner-only hold/refund gate', () => {
    const edge = readFileSync(
      join(process.cwd(), 'supabase/functions/admin-supplier-verification/index.ts'),
      'utf8'
    );
    const permissions = readFileSync(
      join(process.cwd(), 'supabase/functions/_shared/admin-permissions.ts'),
      'utf8'
    );
    expect(edge).toContain('actionAllowed');
    expect(edge).not.toContain("OWNER_ONLY_ACTIONS.has(body.action) && staffRole !== 'owner'");
    expect(permissions).toContain("financial_hold_set: 'owner'");
    expect(permissions).toContain("prepare_refund_instruction: 'refunds'");
    expect(permissions).toContain("record_supplier_payout: 'owner'");
    expect(permissions).toContain("booking_financial_investigation: 'investigations'");
  });

  it('keeps fee capture from blocking payment confirmation', () => {
    const webhook = readFileSync(
      join(process.cwd(), 'supabase/functions/stripe-webhook/index.ts'),
      'utf8'
    );
    const capture = readFileSync(
      join(process.cwd(), 'supabase/functions/_shared/capture-stripe-processing-fee.ts'),
      'utf8'
    );
    expect(webhook).toContain('captureFeeWithoutBlockingPayment');
    expect(webhook).toContain('promotePaidFromCheckoutSession');
    expect(capture).toContain('fee_capture_failed');
    expect(capture).toContain('balance_transaction_pending');
    expect(capture).toContain('Missing fee data stays pending. It is never stored as zero.');
  });
});
