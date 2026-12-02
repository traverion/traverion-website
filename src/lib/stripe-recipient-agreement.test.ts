import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { emptyPayoutWizardDraft, validatePayoutWizardIdentity } from './payout-setup-wizard';
import { STRIPE_RECIPIENT_AGREEMENT, STRIPE_RECIPIENT_DISCLOSURE } from './stripe-recipient-agreement';

const root = resolve(__dirname, '../..');
const edge = readFileSync(
  resolve(root, 'supabase/functions/connect-supplier-onboarding/index.ts'),
  'utf8'
);
const wizard = readFileSync(
  resolve(root, 'src/components/supplier/PayoutSetupWizard.tsx'),
  'utf8'
);
const shared = readFileSync(
  resolve(root, 'supabase/functions/_shared/stripe-recipient-agreement.ts'),
  'utf8'
);
const client = readFileSync(resolve(root, 'src/lib/stripe-recipient-agreement.ts'), 'utf8');

describe('Stripe Recipient Agreement acceptance', () => {
  it('points at Stripe’s recipient notice and privacy policy', () => {
    expect(client).toBe(shared);
    expect(STRIPE_RECIPIENT_AGREEMENT.url).toBe('https://stripe.com/legal/connect-account/recipient');
    expect(STRIPE_RECIPIENT_AGREEMENT.privacyUrl).toBe('https://stripe.com/privacy');
    expect(STRIPE_RECIPIENT_DISCLOSURE).toContain('Stripe Recipient Agreement');
    expect(STRIPE_RECIPIENT_DISCLOSURE).not.toMatch(/Connected Account Agreement/);
  });

  it('starts unchecked and blocks continue until the supplier agrees', () => {
    expect(emptyPayoutWizardDraft().tos_accepted).toBe(false);
    expect(validatePayoutWizardIdentity(emptyPayoutWizardDraft())).toMatch(/Stripe Recipient Agreement/);
    expect(wizard).toContain('tos_accepted: false');
    expect(wizard).toContain('checked={draft.tos_accepted}');
    expect(wizard).not.toContain('checked={true}');
    const flow = readFileSync(
      resolve(root, 'src/components/supplier/SupplierOnboardingFlow.tsx'),
      'utf8'
    );
    expect(flow).toContain('STRIPE_RECIPIENT_DISCLOSURE');
    expect(flow).toContain('STRIPE_RECIPIENT_AGREEMENT.url');
  });

  it('records acceptance before any Stripe update and keeps Express on Stripe’s step', () => {
    const record = edge.slice(edge.indexOf('async function recordRecipientAgreement'), edge.indexOf("action === 'accept_tos'"));
    const accept = edge.slice(edge.indexOf("action === 'accept_tos'"), edge.indexOf("action === 'attach_bank_token'"));
    const versionAt = record.indexOf('agreement_version');
    const auditAt = record.indexOf('supplier_recipient_agreement_accepted');
    const stripeAt = record.indexOf('stripeV2');
    const failedAt = record.indexOf('supplier_recipient_agreement_stripe_failed');
    const recordedAt = record.indexOf('supplier_recipient_agreement_stripe_recorded');
    expect(versionAt).toBeGreaterThan(-1);
    expect(auditAt).toBeGreaterThan(versionAt);
    expect(stripeAt).toBeGreaterThan(auditAt);
    expect(failedAt).toBeGreaterThan(stripeAt);
    expect(recordedAt).toBeGreaterThan(failedAt);
    expect(record).toContain('user_agent');
    expect(record).toContain("acceptanceIp === '0.0.0.0'");
    expect(accept).toContain('account_type: \'express\'');
    expect(accept.indexOf("accountType === 'express'")).toBeLessThan(accept.indexOf('recordRecipientAgreement'));
    expect(record).not.toContain('verified: true');
    const flow = readFileSync(resolve(root, 'src/components/supplier/SupplierOnboardingFlow.tsx'), 'utf8');
    const agreementsAt = flow.indexOf('id="review-agreements"');
    const review = flow.slice(agreementsAt, agreementsAt + 3200);
    expect(review).toContain('STRIPE_RECIPIENT_DISCLOSURE');
    expect(review).toContain('required');
    expect(review).toContain('STRIPE_RECIPIENT_AGREEMENT.url');
    const submit = flow.slice(flow.indexOf('const completeSetup'), flow.indexOf('const onUpload'));
    expect(submit).toContain('Accept the recipient agreement to submit this application.');
    expect(submit).toContain('Your partner session ended. Sign in again, then choose Submit for verification.');
    expect(submit).toContain("agreement_version: STRIPE_RECIPIENT_AGREEMENT.version");
    expect(submit).toContain('supplier_terms_accepted: supplierTermsAccepted');
    expect(submit).toContain("invokeConnectSupplierOnboarding('queue_onboarding'");
    expect(submit).toContain('Your application could not be saved. Nothing was submitted.');
    expect(submit).toContain('Application submitted');
    expect(submit).toContain('Go to dashboard');
    expect(submit.indexOf('if (!review.ok)')).toBeLessThan(submit.indexOf('queue_onboarding'));
    expect(submit).not.toContain('submit_stored_application');
  });
});
