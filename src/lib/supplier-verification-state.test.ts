import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  partnerStatusDotTone,
  payoutAvailabilityCopy,
  supplierBankAccountCopy,
  supplierOperationalIndicators,
  supplierVerificationState,
} from './supplier-verification-state';

const verifiedAccount = {
  verification_status: 'verified',
  stripe_connected_account_id: 'acct_test',
  connect_details_submitted: true,
  connect_payouts_enabled: true,
  connect_onboarding_status: 'complete',
  connect_account_livemode: true,
  connect_requirements_currently_due: [],
  connect_requirements_past_due: [],
};

describe('supplier verification state', () => {
  it('is not verified before anything has been submitted', () => {
    const view = supplierVerificationState({});
    expect(view.status).toBe('not_verified');
    expect(view.title).toBe('Not verified');
    expect(view.actionLabel).toBe('Start verification');
  });

  it('does not treat the default pending status as a submitted review', () => {
    const view = supplierVerificationState({ verification_status: 'pending' });
    expect(view.status).toBe('not_verified');
    expect(view.title).toBe('Not verified');
  });

  it('asks for action when requirements are still open', () => {
    const view = supplierVerificationState({
      ...verifiedAccount,
      connect_payouts_enabled: false,
      connect_onboarding_status: 'restricted',
      connect_requirements_currently_due: ['external_account', 'tos_acceptance.date'],
    });
    expect(view.status).toBe('action_required');
    expect(view.summary).toBe('Bank account required · Accept payout terms');
    expect(view.requirements).toContain('Bank account required');
    expect(view.requirements).toContain('Accept payout terms');
  });

  it('keeps a submitted application pending while the recipient is still being provisioned', () => {
    const view = supplierVerificationState({
      verification_status: 'pending',
      verification_submitted_at: '2026-11-22T00:00:00.000Z',
      company_legal_name: 'Nordic Oy',
      connect_details_submitted: false,
      connect_payouts_enabled: false,
    });
    expect(view.status).toBe('verification_pending');
    expect(view.title).toBe('Not verified');
    expect(view.summary).toBe('Your application is under review.');
    expect(view.actionLabel).toBeNull();
    expect(view.requirements).toEqual([]);
  });

  it('shows the staff reason when a submitted application needs a correction', () => {
    const view = supplierVerificationState({
      verification_status: 'rejected',
      verification_submitted_at: '2026-11-22T00:00:00.000Z',
      business_verification_feedback: 'Replace the registration document.',
      company_legal_name: 'Nordic Oy',
    });
    expect(view.status).toBe('action_required');
    expect(view.requirements[0]).toBe('Replace the registration document.');
  });

  it('stays pending after submission even when payout checks are still open', () => {
    const view = supplierVerificationState({
      verification_status: 'pending',
      verification_submitted_at: '2026-11-22T00:00:00.000Z',
      company_legal_name: 'Nordic Oy',
      stripe_connected_account_id: 'acct_test',
      connect_requirements_currently_due: ['external_account'],
    });
    expect(view.status).toBe('action_required');
    expect(view.title).toBe('Not verified');
    expect(view.requirements.length).toBeGreaterThan(0);
  });

  it('keeps a committed verification in place while the payout mirror catches up', () => {
    const view = supplierVerificationState({
      ...verifiedAccount,
      connect_payouts_enabled: false,
      connect_onboarding_status: 'pending',
    });
    expect(view.status).toBe('verified');
    expect(view.title).toBe('Verified');
    expect(view.actionLabel).toBeNull();
    expect(view.requirements).toEqual([]);
  });

  it('is verified only when Traverion has approved and Stripe verification is complete', () => {
    const view = supplierVerificationState(verifiedAccount);
    expect(view.status).toBe('verified');
    expect(view.title).toBe('Verified');
    expect(view.summary).toBe('Your business is verified. Payouts stay subject to Traverion’s payout controls.');
    expect(view.actionLabel).toBeNull();
  });

  it('does not treat an open requirement as verified, including on a test account', () => {
    const testAccount = supplierVerificationState({ ...verifiedAccount, connect_account_livemode: false });
    expect(testAccount.status).toBe('verified');
    expect(testAccount.title).toBe('Verified');
    expect(supplierOperationalIndicators({ ...verifiedAccount, connect_account_livemode: false }, true).payouts.operational).toBe(
      false
    );
    expect(
      supplierVerificationState({
        ...verifiedAccount,
        connect_requirements_currently_due: ['external_account'],
      }).status
    ).toBe('action_required');
  });

  it('does not present a closed payout account as approved or operational', () => {
    const closed = {
      ...verifiedAccount,
      connect_onboarding_status: 'rejected',
      connect_payouts_enabled: false,
      connect_charges_enabled: false,
      connect_disabled_reason: 'account_closed',
    };
    expect(supplierVerificationState(closed).status).toBe('verified');
    const view = supplierOperationalIndicators(closed, true);
    expect(view.account.operational).toBe(true);
    expect(view.payouts.operational).toBe(false);
    expect(view.payouts.detail).toBe('This payout account is closed.');
    expect(payoutAvailabilityCopy('verified', true, true)).toBe('This payout account is closed.');
    expect(supplierBankAccountCopy(closed).label).toBe('Closed');
  });

  it('does not promise payouts while financial gates are closed', () => {
    expect(payoutAvailabilityCopy('verified', false)).toBe(
      'Your payout account is approved. Payouts are not available yet.'
    );
    expect(payoutAvailabilityCopy('verification_pending', true)).toBe(
      'Payouts are not available until verification is complete.'
    );
  });

  it('marks the account operational without marking payouts operational while gates are closed', () => {
    const view = supplierOperationalIndicators(verifiedAccount, false);
    expect(view.account.operational).toBe(true);
    expect(view.account.headline).toBe('Verified');
    expect(view.account.actionLabel).toBeNull();
    expect(view.payouts.operational).toBe(false);
    expect(view.payouts.kind).toBe('closed');
    expect(view.payouts.detail).toBe('Your payout account is approved. Payouts are not available yet.');
    expect(view.payouts.actionLabel).toBeNull();
  });

  it('marks payouts operational only when verification, provider capability, and gates all allow it', () => {
    const open = supplierOperationalIndicators(verifiedAccount, true);
    expect(open.account.operational).toBe(true);
    expect(open.payouts.operational).toBe(true);
    expect(open.payouts.headline).toBe('Payouts operational');
    expect(supplierOperationalIndicators({ ...verifiedAccount, connect_payouts_enabled: false }, true).payouts.operational).toBe(
      false
    );
  });

  it('keeps pending and restricted accounts non-operational without a false payout approval', () => {
    const pending = supplierOperationalIndicators(
      {
        verification_status: 'pending',
        verification_submitted_at: '2026-11-22T00:00:00.000Z',
        stripe_connected_account_id: 'acct_test',
        connect_details_submitted: true,
        connect_payouts_enabled: false,
        connect_onboarding_status: 'pending',
        connect_requirements_currently_due: [],
        connect_requirements_past_due: [],
      },
      true
    );
    expect(pending.account.headline).toBe('Not verified');
    expect(pending.account.operational).toBe(false);
    expect(pending.account.kind).toBe('pending');
    expect(pending.account.actionLabel).toBeNull();
    expect(pending.payouts.operational).toBe(false);
    expect(pending.payouts.kind).not.toBe('ready');

    const restricted = supplierOperationalIndicators(
      {
        ...verifiedAccount,
        connect_payouts_enabled: false,
        connect_onboarding_status: 'restricted',
        connect_requirements_currently_due: ['external_account'],
      },
      true
    );
    expect(restricted.account.kind).toBe('restricted');
    expect(restricted.account.actionLabel).toBe('Take action');
    expect(restricted.payouts.operational).toBe(false);
    expect(restricted.payouts.kind).toBe('restricted');
  });

  it('colors status dots from the existing operational kind', () => {
    expect(partnerStatusDotTone('ready')).toBe('ready');
    expect(partnerStatusDotTone('pending')).toBe('pending');
    expect(partnerStatusDotTone('action')).toBe('alert');
    expect(partnerStatusDotTone('restricted')).toBe('alert');
    expect(partnerStatusDotTone('closed')).toBe('alert');

    const pending = supplierOperationalIndicators(
      {
        verification_status: 'pending',
        verification_submitted_at: '2026-11-22T00:00:00.000Z',
        stripe_connected_account_id: 'acct_test',
        connect_details_submitted: true,
        connect_payouts_enabled: false,
        connect_onboarding_status: 'pending',
        connect_requirements_currently_due: [],
        connect_requirements_past_due: [],
      },
      true
    );
    expect(partnerStatusDotTone(pending.account.kind)).toBe('pending');
    expect(partnerStatusDotTone(pending.payouts.kind)).toBe('pending');
    expect(pending.account.headline).toBe('Not verified');
    expect(pending.payouts.headline).toBe('Payouts not operational');

    const gated = supplierOperationalIndicators(verifiedAccount, false);
    expect(partnerStatusDotTone(gated.account.kind)).toBe('ready');
    expect(partnerStatusDotTone(gated.payouts.kind)).toBe('alert');
  });

  it('asks the supplier to continue only when verification has not started or still needs their input', () => {
    expect(supplierOperationalIndicators({}, false).account.actionLabel).toBe('Take action');
    expect(supplierOperationalIndicators({}, false).account.kind).toBe('action');
  });

  it('keeps a request for changes pending so it is not stored as a rejection', () => {
    const src = readFileSync('supabase/functions/admin-supplier-verification/index.ts', 'utf8');
    const start = src.indexOf("if (body.action === 'reject_business' || body.action === 'request_changes_business')");
    const end = src.indexOf("if (body.action === 'approve_payout')");
    const block = src.slice(start, end);
    expect(block).toContain("const afterStatus = isRequestChanges ? 'pending' : 'rejected'");
    expect(block).toContain('verification_status: afterStatus');
    expect(block).not.toContain("verification_status: 'rejected'");
  });

  it('shows the saved last four digits when the full account number is encrypted', () => {
    expect(supplierBankAccountCopy({ payout_iban: null, payout_iban_last4: '0785' }).label).toBe('•••• 0785');
    expect(supplierBankAccountCopy({ payout_iban: null, payout_iban_last4: '0785' }).status).toBe('on_file');
  });

  it('does not treat a connected account with an empty legacy bank field as an approved account number', () => {
    expect(supplierBankAccountCopy({ ...verifiedAccount, payout_iban: '' }).label).toBe('Connected');
    expect(supplierBankAccountCopy({ ...verifiedAccount, payout_iban: '' }).number).toBeNull();
    expect(
      supplierBankAccountCopy({
        ...verifiedAccount,
        connect_payouts_enabled: false,
        connect_onboarding_status: 'pending',
        payout_iban: null,
      }).label
    ).toBe('Not confirmed');
    expect(supplierBankAccountCopy({ payout_iban: null }).label).toBe('Not added');
  });
});
