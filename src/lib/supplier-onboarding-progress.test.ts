import { describe, expect, it } from 'vitest';
import {
  mergeSupplierSetupProgress,
  onboardingLanesVerified,
  partnerOnboardingPresence,
  remoteOnboardingScreenShouldApply,
  supplierOnboardingSnapshot,
  supplierSetupCompletionCopy,
  supplierSetupMenuLabel,
  supplierSetupProgressSummary,
  supplierReviewSubmissionOpen,
  supplierSetupResumeHref,
  setupProgressIsStale,
} from './supplier-onboarding-progress';

const verifiedCompany = {
  verification_status: 'verified',
  company_legal_name: 'Example Oy',
  company_registration_document_path: 'docs/file.pdf',
  stripe_connected_account_id: 'acct_test',
  connect_details_submitted: false,
  connect_payouts_enabled: false,
};

describe('supplier onboarding progress', () => {
  it('resumes at the first open identity requirement, not company confirmation', () => {
    const snapshot = supplierOnboardingSnapshot({
      ...verifiedCompany,
      connect_requirements_currently_due: ['directors.dob.day', 'directors.first_name', 'external_account', 'tos_acceptance.date'],
      payout_wizard_draft: { step: 'business', rep: { first_name: 'Ada', last_name: 'Lovelace' }, markers: {} },
    });
    expect(snapshot.company.status).toBe('verified');
    expect(snapshot.identity.status).toBe('action_required');
    expect(snapshot.identity.detail).toBe('Director date of birth');
    expect(snapshot.payout.status).toBe('action_required');
    expect(snapshot.nextScreen).toBe('person');
    expect(snapshot.actionable).toBe(true);
    expect(supplierSetupMenuLabel(snapshot)).toBe('Director date of birth');
  });

  it('asks for the bank account without repeating terms when only the bank is open', () => {
    const snapshot = supplierOnboardingSnapshot({
      ...verifiedCompany,
      connect_requirements_currently_due: ['external_account'],
      payout_wizard_draft: { rep: { first_name: 'Ada', last_name: 'Lovelace' }, tos_accepted_intent: true },
    });
    expect(snapshot.nextScreen).toBe('bank');
    expect(snapshot.payout.detail).toBe('Bank account required');
    expect(snapshot.identity.status).not.toBe('action_required');
  });

  it('says verification pending when nothing is left for the supplier to send', () => {
    const snapshot = supplierOnboardingSnapshot({
      ...verifiedCompany,
      connect_details_submitted: true,
      connect_requirements_currently_due: [],
      connect_requirements_past_due: [],
    });
    expect(snapshot.actionable).toBe(false);
    expect(snapshot.nextScreen).toBe('status');
    expect(snapshot.identity.status).toBe('pending_verification');
    expect(supplierSetupMenuLabel(snapshot)).toBe('Verification pending');
  });

  it('treats an enabled payout account with no open requirements as verified', () => {
    const snapshot = supplierOnboardingSnapshot({
      ...verifiedCompany,
      connect_details_submitted: true,
      connect_payouts_enabled: true,
      connect_onboarding_status: 'complete',
      connect_requirements_currently_due: [],
      connect_requirements_past_due: [],
    });
    expect(onboardingLanesVerified(snapshot)).toBe(true);
    expect(snapshot.nextScreen).toBe('status');
    expect(snapshot.actionable).toBe(false);
    expect(supplierSetupMenuLabel(snapshot)).toBeNull();
  });

  it('resumes a saved company at the bookmarked step', () => {
    const snapshot = supplierOnboardingSnapshot({
      verification_status: 'pending',
      verification_submitted_at: null,
      company_legal_name: 'Example Oy',
      company_registration_number: '1234567-8',
      setup_progress: { screen: 'person' },
    });
    expect(snapshot.company.status).toBe('saved');
    expect(snapshot.nextScreen).toBe('person');
    expect(snapshot.company.detail.toLowerCase()).not.toContain('verified');
  });

  it('restores an early saved step before the company name is stored', () => {
    const profile = {
      verification_status: 'pending',
      verification_submitted_at: null,
      company_legal_name: null,
      setup_progress: { screen: 'address' },
    };
    const snapshot = supplierOnboardingSnapshot(profile);
    expect(snapshot.nextScreen).toBe('address');
    expect(supplierSetupResumeHref(profile)).toBe('/partner/onboarding?phase=business&screen=address');
    const progress = supplierSetupProgressSummary(profile);
    expect(progress?.title).toBe('Business address');
    expect(progress && progress.index > 1).toBe(true);
    expect(partnerOnboardingPresence(profile)).toMatchObject({ kind: 'setup', action: 'Continue setup' });
  });

  it('shows verification pending after submission and clears reminders after approval', () => {
    const pending = {
      verification_status: 'pending',
      verification_submitted_at: '2026-11-22T00:00:00.000Z',
      company_legal_name: 'Example Oy',
    };
    expect(partnerOnboardingPresence(pending)).toMatchObject({
      kind: 'pending',
      title: 'Verification pending',
    });
    expect(partnerOnboardingPresence({
      verification_status: 'verified',
      company_legal_name: 'Example Oy',
      stripe_connected_account_id: 'acct_live',
      connect_details_submitted: true,
      connect_payouts_enabled: true,
      connect_onboarding_status: 'complete',
      connect_account_livemode: true,
      connect_requirements_currently_due: [],
      connect_requirements_past_due: [],
    })).toEqual({ kind: 'clear' });
    expect(partnerOnboardingPresence(null)).toEqual({ kind: 'clear' });
  });

  it('merges setup progress without dropping the saved step or copying bank details', () => {
    const merged = mergeSupplierSetupProgress(
      { screen: 'address', phase: 'business', iban: 'FI211234' },
      { phase: 'documents', payout_iban: 'secret', updated_at: '2026-12-10T00:00:00.000Z' }
    );
    expect(merged.screen).toBe('address');
    expect(merged.phase).toBe('documents');
    expect(merged).not.toHaveProperty('iban');
    expect(merged).not.toHaveProperty('payout_iban');
    expect(setupProgressIsStale('2026-12-10T00:00:02.000Z', '2026-12-10T00:00:01.000Z')).toBe(true);
    expect(setupProgressIsStale('2026-12-10T00:00:01.000Z', '2026-12-10T00:00:02.000Z')).toBe(false);
  });

  it('applies a newer step from another tab only when this tab has nothing unsent', () => {
    expect(remoteOnboardingScreenShouldApply({
      remoteUpdatedAt: '2026-12-10T00:00:02.000Z',
      localUpdatedAt: '2026-12-10T00:00:01.000Z',
      remoteScreen: 'contact',
      localScreen: 'address',
      dirty: false,
    })).toBe(true);
    expect(remoteOnboardingScreenShouldApply({
      remoteUpdatedAt: '2026-12-10T00:00:02.000Z',
      localUpdatedAt: '2026-12-10T00:00:01.000Z',
      remoteScreen: 'contact',
      localScreen: 'address',
      dirty: true,
    })).toBe(false);
    expect(remoteOnboardingScreenShouldApply({
      remoteUpdatedAt: '2026-12-10T00:00:01.000Z',
      localUpdatedAt: '2026-12-10T00:00:02.000Z',
      remoteScreen: 'company',
      localScreen: 'address',
      dirty: false,
    })).toBe(false);
  });

  it('keeps a default pending profile on the company step until it is submitted', () => {
    const snapshot = supplierOnboardingSnapshot({
      verification_status: 'pending',
      verification_submitted_at: null,
      company_legal_name: null,
    });
    expect(snapshot.company.status).toBe('not_started');
    expect(snapshot.nextScreen).toBe('company');
    expect(snapshot.actionable).toBe(true);
    expect(supplierSetupMenuLabel(snapshot)).not.toBe('Verification pending');
  });

  it('waits for review only after a submission timestamp exists', () => {
    const snapshot = supplierOnboardingSnapshot({
      verification_status: 'pending',
      verification_submitted_at: '2026-11-21T12:00:00.000Z',
      company_legal_name: 'Example Oy',
    });
    expect(snapshot.company.status).toBe('pending_verification');
    expect(snapshot.nextScreen).toBe('status');
    expect(snapshot.actionable).toBe(false);
  });

  it('does not present a pending review as completed setup', () => {
    const pending = supplierSetupCompletionCopy(false, 'Verification sent', 'This is not an approval.');
    expect(pending.title).toBe('Verification sent');
    expect(pending.message.toLowerCase()).not.toContain('approved');
    expect(supplierSetupCompletionCopy(true, 'Verification sent', 'This is not an approval.').title).toBe(
      'Setup completed!',
    );
  });

  it('does not call a rejected company verified', () => {
    const snapshot = supplierOnboardingSnapshot({
      verification_status: 'rejected',
      business_verification_feedback: 'Replace the document',
    });
    expect(snapshot.company.status).toBe('rejected');
    expect(snapshot.nextScreen).toBe('documents');
  });

  it('sends a new supplier to Company and a submitted supplier home', () => {
    expect(supplierSetupResumeHref(null)).toBe('/partner/onboarding?phase=business&screen=company');
    expect(
      supplierSetupResumeHref({
        verification_status: 'pending',
        verification_submitted_at: '2026-11-22T00:00:00.000Z',
        company_legal_name: 'Example Oy',
      })
    ).toBeNull();
    expect(
      supplierSetupResumeHref({
        verification_status: 'pending',
        verification_submitted_at: '2026-11-22T00:00:00.000Z',
        company_legal_name: 'Example Oy',
        stripe_connected_account_id: 'acct_live',
        connect_details_submitted: true,
        connect_requirements_currently_due: [],
        connect_requirements_past_due: [],
      })
    ).toBeNull();
    expect(
      supplierSetupResumeHref({
        verification_status: 'verified',
        company_legal_name: 'Example Oy',
      })
    ).toBe('/partner/onboarding?phase=payout&screen=bank');
    expect(
      supplierSetupResumeHref({
        verification_status: 'verified',
        verification_submitted_at: '2026-11-30T22:59:15.000Z',
        company_legal_name: 'Example Oy',
        stripe_connected_account_id: 'acct_live',
        connect_details_submitted: false,
        connect_payouts_enabled: false,
        connect_onboarding_status: 'restricted',
        connect_requirements_currently_due: [],
        connect_requirements_past_due: [
          'identity.attestations.terms_of_service.account.date',
          'identity.attestations.terms_of_service.account.ip',
        ],
      })
    ).toBe('/partner/onboarding?phase=status&screen=status');
    expect(
      supplierSetupResumeHref({
        verification_status: 'verified',
        company_legal_name: 'Example Oy',
        stripe_connected_account_id: 'acct_live',
        connect_details_submitted: true,
        connect_payouts_enabled: true,
        connect_onboarding_status: 'complete',
        connect_account_livemode: true,
        connect_requirements_currently_due: [],
        connect_requirements_past_due: [],
      })
    ).toBeNull();
    expect(
      supplierSetupResumeHref({
        verification_status: 'verified',
        verification_submitted_at: '2026-11-30T22:59:15.000Z',
        company_legal_name: 'Example Oy',
        stripe_connected_account_id: 'acct_live',
        connect_details_submitted: false,
        connect_payouts_enabled: false,
        connect_onboarding_status: 'pending',
        connect_requirements_currently_due: [],
        connect_requirements_past_due: [],
      })
    ).toBeNull();
    expect(
      supplierReviewSubmissionOpen({
        screen: 'status',
        verificationStatus: 'verified',
        submitted: true,
        correctionOpen: false,
        agreementDue: true,
      })
    ).toBe(true);
    expect(
      supplierReviewSubmissionOpen({
        screen: 'status',
        verificationStatus: 'verified',
        submitted: true,
        correctionOpen: false,
        agreementDue: false,
      })
    ).toBe(false);
    expect(
      supplierReviewSubmissionOpen({
        screen: 'status',
        verificationStatus: 'pending',
        submitted: true,
        correctionOpen: false,
        agreementDue: false,
        recipientMissing: true,
      })
    ).toBe(false);
    expect(
      supplierSetupResumeHref({
        verification_status: 'pending',
        verification_submitted_at: '2026-11-22T00:00:00.000Z',
        business_verification_feedback: 'Replace the registration document.',
        company_legal_name: 'Example Oy',
      })
    ).toBe('/partner/onboarding?phase=documents&screen=documents');
    expect(
      supplierSetupResumeHref({
        verification_status: null,
        company_legal_name: 'Example Oy',
        setup_progress: { screen: 'person', exited: true },
      })
    ).toBe('/partner/onboarding?phase=representative&screen=person');
  });
});
