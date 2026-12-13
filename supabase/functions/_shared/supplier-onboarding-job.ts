/** Durable onboarding job transitions. Stripe errors stay internal. */

export type OnboardingJobStatus = 'queued' | 'running' | 'retry' | 'waiting' | 'action_required' | 'succeeded';

export function onboardingRetryDelayMs(attempts: number): number {
  const steps = [30_000, 120_000, 600_000, 1_800_000, 7_200_000];
  const index = Math.min(Math.max(attempts, 1), steps.length) - 1;
  return steps[index] ?? 7_200_000;
}

/**
 * A technical or gate failure stays internal and retries.
 * Supplier-due requirements stop the retry loop until the supplier updates the application.
 * Stripe review with nothing for the supplier to do waits and reconciles.
 * A finished Stripe review succeeds the job. Staff approval sends the confirmation email.
 */
export function onboardingJobOutcome(input: {
  ok: boolean;
  technical: boolean;
  supplierDue: string[];
  stripeComplete: boolean;
  traverionVerified: boolean;
}): { status: OnboardingJobStatus; retry: boolean; sendVerificationEmail: boolean } {
  const supplierDue = input.supplierDue.filter((item) => !/pending_verification/i.test(item));
  void input.traverionVerified;
  if (!input.ok || input.technical) {
    return { status: 'retry', retry: true, sendVerificationEmail: false };
  }
  if (supplierDue.length > 0) {
    return { status: 'action_required', retry: false, sendVerificationEmail: false };
  }
  if (!input.stripeComplete) {
    return { status: 'waiting', retry: true, sendVerificationEmail: false };
  }
  return { status: 'succeeded', retry: false, sendVerificationEmail: false };
}

/**
 * Verified is committed only after business approval and a fresh Stripe success.
 * The confirmation email follows that commit, and an earlier notice counts as already sent.
 */
export function verificationFinalizePlan(input: {
  technicalFailure: boolean;
  businessApproved: boolean;
  stripeComplete: boolean;
  alreadyVerified: boolean;
  confirmationAlreadySent: boolean;
}): { commitVerified: boolean; sendConfirmationEmail: boolean } {
  const ready = !input.technicalFailure && input.businessApproved && input.stripeComplete;
  return {
    commitVerified: ready && !input.alreadyVerified,
    sendConfirmationEmail: ready && !input.confirmationAlreadySent,
  };
}

export function verificationEmailIdempotencyKey(supplierId: string): string {
  return `supplier-verified:${supplierId}`;
}

export function verificationConfirmationEmail(businessName: string, portalUrl: string): {
  subject: string;
  text: string;
  html: string;
} {
  const name = businessName.trim() || 'your business';
  const portal = portalUrl.trim() || 'https://partner.traverion.com/partner';
  return {
    subject: 'Your Traverion business is verified',
    text: [
      `Good news — ${name} is verified on Traverion.`,
      '',
      'Your account is operational. You can publish eligible listings. Payouts remain controlled separately.',
      '',
      `Open your partner portal: ${portal}`,
    ].join('\n'),
    html: `<p>Good news — ${name} is verified on Traverion.</p><p>Your account is operational. You can publish eligible listings. Payouts remain controlled separately.</p><p><a href="${portal}">Open your partner portal</a></p>`,
  };
}

export function supplierSubmissionPersisted(input: { applicationSaved: boolean; jobSaved: boolean }): boolean {
  return input.applicationSaved && input.jobSaved;
}
