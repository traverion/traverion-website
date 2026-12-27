import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  onboardingJobOutcome,
  onboardingRetryDelayMs,
  supplierSubmissionPersisted,
  verificationConfirmationEmail,
  verificationEmailIdempotencyKey,
  verificationFinalizePlan,
} from '../../supabase/functions/_shared/supplier-onboarding-job';

const root = resolve(__dirname, '../..');

describe('asynchronous supplier onboarding', () => {
  it('does not report success unless the application and job are both saved', () => {
    expect(supplierSubmissionPersisted({ applicationSaved: true, jobSaved: false })).toBe(false);
    expect(supplierSubmissionPersisted({ applicationSaved: false, jobSaved: true })).toBe(false);
    expect(supplierSubmissionPersisted({ applicationSaved: true, jobSaved: true })).toBe(true);
  });

  it('retries technical failures and waits through delayed Stripe review', () => {
    expect(onboardingJobOutcome({
      ok: false,
      technical: true,
      supplierDue: [],
      stripeComplete: false,
      traverionVerified: false,
    }).status).toBe('retry');
    expect(onboardingRetryDelayMs(1)).toBeLessThan(onboardingRetryDelayMs(4));
    const waiting = onboardingJobOutcome({
      ok: true,
      technical: false,
      supplierDue: ['individual.verification.pending_verification'],
      stripeComplete: false,
      traverionVerified: false,
    });
    expect(waiting.status).toBe('waiting');
    expect(waiting.sendVerificationEmail).toBe(false);
  });

  it('asks the supplier to act only for a real requirement and sends one verification email', () => {
    const due = onboardingJobOutcome({
      ok: true,
      technical: false,
      supplierDue: ['external_account'],
      stripeComplete: false,
      traverionVerified: true,
    });
    expect(due.status).toBe('action_required');
    expect(due.sendVerificationEmail).toBe(false);
    const ready = onboardingJobOutcome({
      ok: true,
      technical: false,
      supplierDue: [],
      stripeComplete: true,
      traverionVerified: true,
    });
    expect(ready.status).toBe('succeeded');
    expect(ready.sendVerificationEmail).toBe(false);
    const beforeApproval = onboardingJobOutcome({
      ok: true,
      technical: false,
      supplierDue: [],
      stripeComplete: true,
      traverionVerified: false,
    });
    expect(beforeApproval.status).toBe('succeeded');
    expect(beforeApproval.sendVerificationEmail).toBe(false);
    expect(verificationFinalizePlan({
      technicalFailure: true,
      businessApproved: true,
      stripeComplete: true,
      alreadyVerified: false,
      confirmationAlreadySent: false,
    })).toEqual({ commitVerified: false, sendConfirmationEmail: false });
    expect(verificationFinalizePlan({
      technicalFailure: false,
      businessApproved: true,
      stripeComplete: true,
      alreadyVerified: false,
      confirmationAlreadySent: true,
    })).toEqual({ commitVerified: true, sendConfirmationEmail: false });
    expect(verificationFinalizePlan({
      technicalFailure: false,
      businessApproved: true,
      stripeComplete: true,
      alreadyVerified: false,
      confirmationAlreadySent: false,
    })).toEqual({ commitVerified: true, sendConfirmationEmail: true });
    expect(verificationEmailIdempotencyKey('supplier-1')).toBe(verificationEmailIdempotencyKey('supplier-1'));
    expect(verificationEmailIdempotencyKey('supplier-1')).not.toBe(verificationEmailIdempotencyKey('supplier-2'));
  });

  it('keeps payout gates and staff verification out of the worker', () => {
    const worker = readFileSync(resolve(root, 'supabase/functions/process-supplier-onboarding/index.ts'), 'utf8');
    const connect = readFileSync(resolve(root, 'supabase/functions/connect-supplier-onboarding/index.ts'), 'utf8');
    const webhook = readFileSync(resolve(root, 'supabase/functions/stripe-webhook/index.ts'), 'utf8');
    expect(worker).toContain('verificationEmailIdempotencyKey');
    expect(worker).toContain('alreadyProvisioned');
    expect(worker).toContain('business_verified_email_sent_at');
    expect(worker).not.toContain('60 * 60 * 1000');
    const message = verificationConfirmationEmail('EM Global Oy', 'https://partner.traverion.com/partner');
    expect(message.subject).toBe('Your Traverion business is verified');
    expect(message.text).toContain('Payouts remain controlled separately');
    const admin = readFileSync(resolve(root, 'supabase/functions/admin-supplier-verification/index.ts'), 'utf8');
    const approve = admin.slice(admin.indexOf("body.action === 'approve_business'"), admin.indexOf("body.action === 'reject_business'"));
    expect(approve).toContain('queueVerifiedConfirmation');
    expect(approve).toContain('stripeRecipientVerificationBlockers');
    expect(approve).toContain("verification_status: 'verified'");
    expect(approve).not.toContain('sendResendEmail');
    expect(approve).not.toContain('await fetch');
    expect(approve).not.toContain('process-supplier-onboarding');
    expect(worker).toContain('stored_acceptance');
    expect(worker).toContain('provision_saved_application');
    expect(worker).toContain("rpc('supplier_onboarding_backfill_ids'");
    expect(worker).not.toContain('.limit(10)');
    expect(worker).toContain('gate_blocked');
    expect(connect).toContain('businessApproved');
    expect(connect).toContain('applicationSubmitted');
    expect(worker).toContain('business_approved_at');
    expect(worker).toContain("verification_status: 'verified'");
    expect(worker.indexOf('New applications stay unverified')).toBeLessThan(worker.indexOf("verification_status: 'verified'"));
    const stored = connect.slice(
      connect.indexOf("action === 'submit_stored_application'"),
      connect.indexOf("return json({ success: false, error: 'Unknown action' }")
    );
    expect(stored).toContain('ensureConnectedAccount({ businessApproved })');
    const earlyCreate = connect.slice(
      connect.indexOf("action === 'start_native_custom'"),
      connect.indexOf("action === 'submit_business'")
    );
    expect(earlyCreate).toContain('ensureConnectedAccount()');
    expect(earlyCreate).not.toContain('businessApproved: true');
    expect(connect).toContain('supplierTermsAcceptedAt');
    expect(worker).not.toContain('payout_execution_enabled');
    expect(webhook).toContain('supplier_onboarding_jobs');
    expect(webhook).not.toContain("verification_status: 'verified'");
    expect(webhook).not.toContain("'verification_complete'");
    expect(worker.indexOf('const technical')).toBeLessThan(worker.indexOf('verification_status: \'verified\''));
  });
});
