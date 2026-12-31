import { describe, expect, it } from 'vitest';
import {
  classifyConnectAdminStatus,
  isConnectAccountInaccessibleError,
  maskConnectAccountId,
  redactStripeSecrets,
  supplierConnectActionCopy,
} from '../../supabase/functions/_shared/stripe-connect-status';

describe('stripe connect admin status', () => {
  it('does not call a failed retained-account submission verification in progress', () => {
    const status = classifyConnectAdminStatus({
      verification_submitted_at: '2026-12-31T15:27:20.000Z',
      stripe_connected_account_id: null,
      connect_legacy_account_id: 'acct_retained',
      connect_disabled_reason: 'archived_non_live_connect_account',
      connect_requirements_currently_due: [],
      connect_requirements_past_due: [],
    });
    expect(status.code).toBe('submission_failed');
    expect(status.label).not.toMatch(/still verifying/i);
    expect(status.readyForApproval).toBe(false);
  });

  it('asks the supplier to correct identity, bank, terms, and documents', () => {
    expect(
      classifyConnectAdminStatus({
        stripe_connected_account_id: 'acct_live',
        connect_requirements_currently_due: ['individual.verification.document'],
      }).code
    ).toBe('identity_verification_required');
    expect(
      classifyConnectAdminStatus({
        stripe_connected_account_id: 'acct_live',
        connect_requirements_currently_due: ['external_account'],
      }).code
    ).toBe('bank_verification_required');
    expect(
      classifyConnectAdminStatus({
        stripe_connected_account_id: 'acct_live',
        connect_requirements_currently_due: ['tos_acceptance.date'],
      }).code
    ).toBe('terms_acceptance_required');
    expect(
      supplierConnectActionCopy({
        stripe_connected_account_id: 'acct_live',
        connect_requirements_currently_due: ['company.verification.document'],
      })?.actionLabel
    ).toBe('Update requested details');
  });

  it('masks account ids and recognizes inaccessible Stripe retrieves', () => {
    expect(maskConnectAccountId('acct_1UdHT6C7oDQnLYSF')).toBe('acct_1Ud…LYSF');
    expect(
      isConnectAccountInaccessibleError(
        "The provided key does not have access to account 'acct_123' (or that account does not exist)."
      )
    ).toBe(true);
    expect(redactStripeSecrets("The provided key 'sk_live_****************abcd' does not have access")).toBe(
      "The provided key 'sk_live_[redacted]' does not have access"
    );
  });

  it('opens approval only when live Stripe verification is complete', () => {
    expect(
      classifyConnectAdminStatus({
        stripe_connected_account_id: 'acct_live',
        connect_details_submitted: true,
        connect_payouts_enabled: true,
        connect_onboarding_status: 'complete',
        connect_account_livemode: true,
        connect_requirements_currently_due: [],
        connect_requirements_past_due: [],
      }).code
    ).toBe('ready_for_approval');
  });
});
