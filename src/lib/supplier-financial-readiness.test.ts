import { describe, expect, it } from 'vitest';
import { classifySupplierFinancialReadiness } from './supplier-financial-readiness';

describe('supplier financial readiness', () => {
  it('requires Stripe readiness in addition to Traverion approval', () => {
    const ready = classifySupplierFinancialReadiness({
      verification_status: 'verified',
      stripe_connected_account_id: 'acct_test',
      connect_onboarding_status: 'complete',
      connect_payouts_enabled: true,
      connect_details_submitted: true,
      payout_iban_last4: '1234',
      connect_account_livemode: true,
      stripe_transfers_status: 'active',
    });
    expect(ready.financiallyReady).toBe(true);

    const approvedOnly = classifySupplierFinancialReadiness({
      verification_status: 'verified',
      connect_onboarding_status: 'not_started',
    });
    expect(approvedOnly.financiallyReady).toBe(false);
    expect(approvedOnly.reasons.join(' ')).toMatch(/Stripe/);
  });

  it('blocks archived and suspended supplier profiles', () => {
    const archived = classifySupplierFinancialReadiness({
      verification_status: 'verified',
      stripe_connected_account_id: 'acct_test',
      connect_onboarding_status: 'complete',
      connect_payouts_enabled: true,
      connect_details_submitted: true,
      payout_iban_last4: '1234',
      connect_account_livemode: true,
      stripe_transfers_status: 'active',
      archived_at: '2026-01-01T00:00:00.000Z',
    });
    expect(archived.financiallyReady).toBe(false);
    expect(archived.reasons.join(' ')).toMatch(/archived/);
  });

  it('blocks closed and restricted accounts', () => {
    expect(
      classifySupplierFinancialReadiness({
        verification_status: 'verified',
        stripe_connected_account_id: 'acct_test',
        connect_onboarding_status: 'complete',
        connect_payouts_enabled: true,
        connect_disabled_reason: 'account_closed',
        connect_account_livemode: true,
      }).accountClosed
    ).toBe(true);
  });
});
