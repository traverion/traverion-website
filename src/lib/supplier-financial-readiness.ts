/** Distinguish Traverion approval from Stripe financial readiness. */

export type SupplierFinancialReadinessInput = {
  verification_status?: string | null;
  payout_verification_status?: string | null;
  payout_iban_last4?: string | null;
  connect_onboarding_status?: string | null;
  connect_payouts_enabled?: boolean | null;
  connect_details_submitted?: boolean | null;
  connect_disabled_reason?: string | null;
  connect_account_closed_at?: string | null;
  connect_requirements_currently_due?: unknown;
  connect_requirements_past_due?: unknown;
  connect_account_livemode?: boolean | null;
  stripe_transfers_status?: string | null;
  stripe_connected_account_id?: string | null;
  archived_at?: string | null;
  suspended_at?: string | null;
};

export type SupplierFinancialReadiness = {
  traverionApplicationApproved: boolean;
  identityVerificationComplete: boolean;
  stripeOnboardingComplete: boolean;
  bankDetailsSubmitted: boolean;
  transfersEnabled: boolean;
  payoutsEnabled: boolean;
  additionalInformationRequired: boolean;
  restricted: boolean;
  accountClosed: boolean;
  financiallyReady: boolean;
  reasons: string[];
  partnerHeadline: string;
  partnerAction: string | null;
};

function dueCount(value: unknown): number {
  return Array.isArray(value) ? value.length : 0;
}

export function classifySupplierFinancialReadiness(
  input: SupplierFinancialReadinessInput
): SupplierFinancialReadiness {
  const traverionApplicationApproved = String(input.verification_status ?? '').toLowerCase() === 'verified';
  const identityVerificationComplete = input.connect_details_submitted === true;
  const stripeOnboardingComplete = String(input.connect_onboarding_status ?? '').toLowerCase() === 'complete';
  const dueRequirements = [
    ...(Array.isArray(input.connect_requirements_currently_due) ? input.connect_requirements_currently_due : []),
    ...(Array.isArray(input.connect_requirements_past_due) ? input.connect_requirements_past_due : []),
  ].map((item) => String(item));
  const bankRequirementOpen = dueRequirements.some((item) => /external_account|bank_account/i.test(item));
  const bankDetailsSubmitted =
    !bankRequirementOpen &&
    (Boolean(input.payout_iban_last4) ||
      ['verified', 'pending'].includes(String(input.payout_verification_status ?? '').toLowerCase()) ||
      input.connect_payouts_enabled === true ||
      (Boolean(input.stripe_connected_account_id) &&
        String(input.connect_onboarding_status ?? '').toLowerCase() === 'complete' &&
        input.connect_details_submitted === true));
  const accountClosed =
    input.connect_disabled_reason === 'account_closed' || Boolean(input.connect_account_closed_at);
  const archived = Boolean(input.archived_at);
  const suspended = Boolean(input.suspended_at);
  const deauthorized = input.connect_disabled_reason === 'application_deauthorized';
  const restricted = ['restricted', 'rejected'].includes(
    String(input.connect_onboarding_status ?? '').toLowerCase()
  );
  const additionalInformationRequired =
    dueCount(input.connect_requirements_currently_due) + dueCount(input.connect_requirements_past_due) > 0;
  const transfersEnabled =
    Boolean(input.stripe_connected_account_id) &&
    stripeOnboardingComplete &&
    input.connect_payouts_enabled === true &&
    !accountClosed &&
    !restricted &&
    !archived &&
    !suspended &&
    !deauthorized &&
    !additionalInformationRequired &&
    input.stripe_transfers_status === 'active' &&
    input.connect_account_livemode !== false;
  const payoutsEnabled = input.connect_payouts_enabled === true && !accountClosed;
  const reasons: string[] = [];
  if (!traverionApplicationApproved) reasons.push('Traverion application is not approved.');
  if (!input.stripe_connected_account_id) reasons.push('Stripe payout account is not connected.');
  if (archived) reasons.push('This supplier profile is archived.');
  if (suspended) reasons.push('This supplier profile is suspended.');
  if (accountClosed) reasons.push('The connected payout account is closed.');
  if (deauthorized) reasons.push('The Stripe application was disconnected from this account.');
  if (restricted) reasons.push('Stripe has restricted this payout account.');
  if (!stripeOnboardingComplete) reasons.push('Stripe onboarding is not complete.');
  if (additionalInformationRequired) reasons.push('Stripe still needs additional information.');
  if (!payoutsEnabled) reasons.push('Stripe payouts are not enabled.');
  if (input.stripe_connected_account_id && input.stripe_transfers_status !== 'active') {
    reasons.push('Stripe transfers are not active.');
  }
  if (input.connect_account_livemode === false) reasons.push('A live payout account is required.');
  if (!bankDetailsSubmitted) reasons.push('Bank details have not been submitted.');

  const financiallyReady = traverionApplicationApproved && transfersEnabled && payoutsEnabled;
  let partnerHeadline = 'Payout account not ready';
  let partnerAction: string | null = 'Complete Stripe payout onboarding to receive earnings.';
  if (archived || suspended) {
    partnerHeadline = archived ? 'Supplier profile archived' : 'Supplier profile suspended';
    partnerAction = 'Contact Traverion support. This profile cannot receive payouts.';
  } else if (accountClosed) {
    partnerHeadline = 'Payout account closed';
    partnerAction = 'Contact Traverion support. A closed account cannot receive transfers.';
  } else if (deauthorized) {
    partnerHeadline = 'Stripe account disconnected';
    partnerAction = 'Reconnect Stripe payout onboarding before earnings can be transferred.';
  } else if (restricted || additionalInformationRequired) {
    partnerHeadline = 'Additional information required';
    partnerAction = 'Open payout settings and complete the remaining Stripe requirements.';
  } else if (!stripeOnboardingComplete) {
    partnerHeadline = 'Stripe onboarding incomplete';
    partnerAction = 'Finish identity, business, and bank verification in payout settings.';
  } else if (financiallyReady) {
    partnerHeadline = 'Ready to receive transfers';
    partnerAction = null;
  } else if (traverionApplicationApproved && !transfersEnabled) {
    partnerHeadline = 'Traverion approved — Stripe payouts not ready';
    partnerAction = 'Complete Stripe verification before earnings can be transferred.';
  }

  return {
    traverionApplicationApproved,
    identityVerificationComplete,
    stripeOnboardingComplete,
    bankDetailsSubmitted,
    transfersEnabled,
    payoutsEnabled,
    additionalInformationRequired,
    restricted,
    accountClosed,
    financiallyReady,
    reasons,
    partnerHeadline,
    partnerAction,
  };
}
