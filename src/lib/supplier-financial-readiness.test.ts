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

  it('still reports missing bank details when Stripe has no bank account', () => {
    const readiness = classifySupplierFinancialReadiness({
      verification_status: 'verified',
      stripe_connected_account_id: 'acct_test',
      connect_onboarding_status: 'restricted',
      connect_payouts_enabled: false,
      connect_details_submitted: true,
      payout_iban_last4: null,
      connect_account_livemode: true,
      stripe_transfers_status: 'inactive',
      connect_requirements_currently_due: ['external_account'],
    });
    expect(readiness.bankDetailsSubmitted).toBe(false);
    expect(readiness.reasons.join(' ')).toMatch(/Bank details/);
    expect(readiness.financiallyReady).toBe(false);
  });

  it('treats a Stripe-configured bank as submitted even when last four is absent', () => {
    const readiness = classifySupplierFinancialReadiness({
      verification_status: 'verified',
      stripe_connected_account_id: 'acct_test',
      connect_onboarding_status: 'complete',
      connect_payouts_enabled: true,
      connect_details_submitted: true,
      payout_iban_last4: null,
      connect_account_livemode: true,
      stripe_transfers_status: 'active',
      connect_requirements_currently_due: [],
    });
    expect(readiness.bankDetailsSubmitted).toBe(true);
    expect(readiness.reasons.join(' ')).not.toMatch(/Bank details/);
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
