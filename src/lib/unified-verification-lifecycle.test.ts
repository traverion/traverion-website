import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { liveCustomCreateAllowed } from '../../supabase/functions/_shared/live-custom-onboarding-gate';
import {
  stripeRecipientVerificationBlockers,
  stripeRecipientVerificationComplete,
} from '../../supabase/functions/_shared/stripe-recipient-verification';
import { supplierVerificationState } from './supplier-verification-state';

const root = resolve(__dirname, '../..');
const admin = readFileSync(resolve(root, 'supabase/functions/admin-supplier-verification/index.ts'), 'utf8');
const webhook = readFileSync(resolve(root, 'supabase/functions/stripe-webhook/index.ts'), 'utf8');
const connect = readFileSync(resolve(root, 'supabase/functions/connect-supplier-onboarding/index.ts'), 'utf8');
const flow = readFileSync(resolve(root, 'src/components/supplier/SupplierOnboardingFlow.tsx'), 'utf8');

const readyRecipient = {
  stripe_connected_account_id: 'acct_ready',
  connect_details_submitted: true,
  connect_payouts_enabled: true,
  connect_onboarding_status: 'complete',
  connect_disabled_reason: null,
  connect_requirements_currently_due: [],
  connect_requirements_past_due: [],
  connect_account_livemode: true,
};

describe('unified supplier verification lifecycle', () => {
  it('opens a live recipient on submission for an allowlisted pilot without prior Traverion approval', () => {
    expect(
      liveCustomCreateAllowed({
        platformMode: 'live',
        flagValue: 1,
        onboardingMode: 'pilot',
        businessVerified: false,
        supplierApproved: true,
        pilotApproved: true,
      }).allowed
    ).toBe(true);
    expect(
      liveCustomCreateAllowed({
        platformMode: 'live',
        flagValue: 1,
        onboardingMode: 'pilot',
        businessVerified: false,
        supplierApproved: false,
        pilotApproved: true,
      }).allowed
    ).toBe(false);
    expect(
      liveCustomCreateAllowed({
        platformMode: 'live',
        flagValue: 1,
        onboardingMode: 'pilot',
        businessVerified: false,
        supplierApproved: false,
        pilotApproved: true,
        applicationSubmitted: true,
      }).allowed
    ).toBe(true);
    expect(
      liveCustomCreateAllowed({
        platformMode: 'live',
        flagValue: 0,
        onboardingMode: 'public',
        businessVerified: false,
        supplierApproved: true,
        pilotApproved: true,
      }).allowed
    ).toBe(false);
  });

  it('approves only when Stripe verification is complete and keeps payout gates untouched', () => {
    expect(stripeRecipientVerificationComplete(readyRecipient, { requireLivemode: true })).toBe(true);
    expect(
      stripeRecipientVerificationBlockers(
        { ...readyRecipient, connect_onboarding_status: 'pending', connect_payouts_enabled: false },
        { requireLivemode: true }
      ).join(' ')
    ).toMatch(/Stripe/);
    const approveBlock = admin.slice(admin.indexOf("body.action === 'approve_business'"), admin.indexOf("body.action === 'reject_business'"));
    expect(approveBlock).toContain('business_approved_at');
    expect(approveBlock).toContain('stripeRecipientVerificationBlockers');
    expect(approveBlock).not.toContain('waiting_for_stripe_verification');
    expect(approveBlock).not.toContain('payout_execution_enabled');
    expect(approveBlock).not.toContain('stripe_connect_transfers_enabled');
    expect(admin).toContain("body.action === 'payout_readiness_status'");
    const approve = admin.slice(admin.indexOf("body.action === 'approve_business'"), admin.indexOf("body.action === 'reject_business'"));
    expect(approve).toContain('business_approved_at');
    expect(approve).toContain("verification_status: 'verified'");
    expect(approve).toContain('queueVerifiedConfirmation');
    expect(approve).not.toContain('process-supplier-onboarding');
    const mailer = admin.slice(admin.indexOf('async function queueVerifiedConfirmation'), admin.indexOf('\nserve('));
    expect(mailer).toContain('verificationEmailIdempotencyKey');
    expect(mailer).toContain('kickTransactionalDelivery');
    expect(approve).not.toContain('ensure_after_approval');
    expect(approve).not.toContain('connect-supplier-onboarding');
    expect(admin).not.toContain('ensure_after_approval');
    expect(admin).toContain('representative');
    expect(admin).toContain('recipient_recorded_on_stripe');
  });

  it('shows one supplier status and reuses saved details for the recipient submission', () => {
    const reviewing = supplierVerificationState({
      verification_status: 'pending',
      verification_submitted_at: '2026-12-01T00:00:00.000Z',
      stripe_connected_account_id: 'acct_ready',
      connect_details_submitted: true,
      connect_requirements_currently_due: ['individual.verification.pending_verification'],
      connect_requirements_past_due: [],
    });
    expect(reviewing.title).toBe('Pending');
    expect(reviewing.summary).toBe('Your application is under review.');
    expect(reviewing.actionLabel).toBeNull();
    expect(supplierVerificationState({ verification_status: 'verified', ...readyRecipient }).title).toBe('Verified');
    const submit = flow.slice(flow.indexOf('const completeSetup'), flow.indexOf('const onUpload'));
    expect(submit.indexOf('submitSupplierBusinessForReview')).toBeLessThan(submit.indexOf('queue_onboarding'));
    expect(submit).not.toContain('submitIdentity');
    expect(submit).toContain('fetchSupplierIdentityPrivate');
    const ensureAt = connect.indexOf('async function ensureConnectedAccount');
    const reuseAt = connect.indexOf('if (accountId)', ensureAt);
    const createAt = connect.indexOf('createAccountsV2Supplier({', ensureAt);
    expect(reuseAt).toBeGreaterThan(ensureAt);
    expect(createAt).toBeGreaterThan(reuseAt);
  });

  it('fills an existing recipient from stored onboarding and sends the agreement only after explicit acceptance', () => {
    const stored = connect.slice(connect.indexOf('let replaySaved'), connect.indexOf("return json({ success: false, error: 'Unknown action' }"));
    expect(stored).toContain('read_supplier_submission_secrets');
    expect(stored).toContain('business_details');
    expect(stored).toContain('fi_yt');
    expect(stored).toContain('external_account[account_number]');
    expect(stored).toContain('persons_provided');
    expect(stored).toContain('created_account: false');
    expect(stored).toContain('recordRecipientAgreement');
    expect(stored).toContain('Accept the recipient agreement to submit this application.');
    expect(stored).toContain('ensureConnectedAccount');
    expect(stored).not.toContain('createAccountsV2Supplier');
    expect(stored).toContain('Agree to the Traverion Supplier Terms.');
    expect(stored).toContain('supplier_terms_accepted !== true');
    expect(stored.indexOf('supplier_terms_accepted !== true')).toBeLessThan(stored.indexOf('ensureConnectedAccount'));
    expect(stored.indexOf('ensureConnectedAccount')).toBeLessThan(stored.indexOf('recordRecipientAgreement'));
    expect(stored.indexOf('supplier_terms_accepted !== true')).toBeLessThan(stored.indexOf('recordRecipientAgreement'));
    expect(stored.indexOf('supplierConsent')).toBeLessThan(stored.indexOf('recordRecipientAgreement'));
    expect(stored.indexOf('recordRecipientAgreement')).toBeLessThan(stored.indexOf("submitted.push('company')"));
    expect(admin).toContain('stripeRecipientVerificationBlockers');
  });

  it('synchronizes Stripe updates without approving or downgrading the supplier', () => {
    const sync = webhook.slice(webhook.indexOf('let mirror = mirrorConnectAccount'), webhook.indexOf('dueNow'));
    expect(sync).toContain('applyAuthoritativeV2Status');
    expect(sync).toContain('.update({ ...mirror, connect_last_synced_at:');
    expect(sync).toContain('connect_last_sync_error: null');
    expect(sync).not.toContain('verification_status');
    expect(sync).toContain('stale_connect_event');
    const closure = webhook.slice(
      webhook.indexOf("event.type === 'v2.core.account.closed'"),
      webhook.indexOf('closed_account_retained')
    );
    expect(closure).toContain('verification_status: supplier.verification_status ?? null');
    expect(closure).not.toContain("verification_status: 'verified'");
    expect(closure).not.toContain("verification_status: 'pending'");
    const patch = readFileSync(resolve(root, 'supabase/functions/_shared/accounts-v2-webhook.ts'), 'utf8');
    const patchBody = patch.slice(patch.indexOf('export function closedConnectPatch'), patch.indexOf('export function mirrorRetainsClosedAccount'));
    expect(patchBody).not.toContain('verification_status');
    expect(webhook).not.toContain('verification_action_required');
    const notify = readFileSync(resolve(root, 'supabase/functions/notify-supplier-event/index.ts'), 'utf8');
    const handler = notify.indexOf('const payload = (await req.json())');
    const guard = notify.indexOf("reason: 'staff_correction_only'", handler);
    expect(handler).toBeGreaterThan(0);
    expect(guard).toBeGreaterThan(handler);
    expect(notify.slice(handler, guard)).toContain("payload.eventType === 'verification_action_required'");
  });
});
