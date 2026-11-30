/**
 * One Stripe recipient snapshot for admin approval and supplier status.
 * Traverion Verified still requires a separate staff approval. This helper
 * only answers whether Stripe has finished verifying the recipient.
 */

export type StripeRecipientProfile = {
  stripe_connected_account_id?: string | null;
  connect_details_submitted?: boolean | null;
  connect_payouts_enabled?: boolean | null;
  connect_onboarding_status?: string | null;
  connect_disabled_reason?: string | null;
  connect_requirements_currently_due?: unknown;
  connect_requirements_past_due?: unknown;
  connect_account_livemode?: boolean | null;
};

function requirementList(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value.map((item) => String(item).trim()).filter(Boolean);
}

export function stripeRecipientRequirements(profile: StripeRecipientProfile | null | undefined): string[] {
  const row = profile ?? {};
  return [
    ...requirementList(row.connect_requirements_currently_due),
    ...requirementList(row.connect_requirements_past_due),
  ];
}

/** Requirements Stripe is still deciding. They are not a second form for the supplier. */
export function stripeRecipientSupplierRequirements(profile: StripeRecipientProfile | null | undefined): string[] {
  return stripeRecipientRequirements(profile).filter((item) => !/pending_verification/i.test(item));
}

export function stripeRecipientVerificationBlockers(
  profile: StripeRecipientProfile | null | undefined,
  opts?: { requireLivemode?: boolean }
): string[] {
  const row = profile ?? {};
  const accountId = (row.stripe_connected_account_id ?? '').trim();
  const status = (row.connect_onboarding_status ?? '').trim().toLowerCase();
  const disabled = (row.connect_disabled_reason ?? '').trim();
  const due = stripeRecipientRequirements(row);
  const out: string[] = [];
  if (!accountId) out.push('Stripe has not received a recipient account yet.');
  if (disabled) out.push(`Stripe restriction: ${disabled}`);
  if (status === 'rejected') out.push('Stripe rejected the recipient account.');
  if (due.length > 0) out.push(`Stripe still requires: ${due.join(', ')}`);
  if (accountId && row.connect_details_submitted !== true) {
    out.push('Stripe has not accepted the submitted details.');
  }
  if (accountId && row.connect_payouts_enabled !== true) {
    out.push('Stripe payout capability is not active.');
  }
  if (accountId && status && status !== 'complete' && status !== 'rejected') {
    out.push(`Stripe verification status is ${status}.`);
  }
  if (opts?.requireLivemode && row.connect_account_livemode !== true) {
    out.push('The recipient account is not a live Stripe account.');
  }
  return out;
}

export function stripeRecipientVerificationComplete(
  profile: StripeRecipientProfile | null | undefined,
  opts?: { requireLivemode?: boolean }
): boolean {
  return stripeRecipientVerificationBlockers(profile, opts).length === 0;
}
