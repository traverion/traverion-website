/**
 * LIVE Accounts v2 creation gate.
 * `live_custom_onboarding_enabled` stays the global creation switch.
 * `supplier_onboarding_mode` chooses who may pass that switch:
 * Pilot keeps the allowlist and pilot approval. Public allows a submitted supplier through.
 * Traverion business approval happens after Stripe verification, so it is not a creation prerequisite.
 * Neither mode enables transfers or payout execution.
 */

export type SupplierOnboardingMode = 'pilot' | 'public';

export function supplierOnboardingModeFromConfig(
  value: number | null | undefined
): SupplierOnboardingMode {
  return Number(value) === 1 ? 'public' : 'pilot';
}

export function liveCustomCreateAllowed(input: {
  platformMode: string;
  flagValue: number | null | undefined;
  supplierApproved: boolean;
  onboardingMode?: SupplierOnboardingMode;
  businessVerified?: boolean;
  pilotApproved?: boolean;
  /** True only after this supplier submitted the application and the stored agreement is on record. */
  applicationSubmitted?: boolean;
}): { allowed: boolean; reason: string | null } {
  if (input.platformMode !== 'live') {
    return { allowed: true, reason: null };
  }
  if (Number(input.flagValue) !== 1) {
    return { allowed: false, reason: 'LIVE payout account creation is turned off.' };
  }
  // Submission creates the recipient. Staff approval is a later decision and does not gate creation.
  void input.businessVerified;
  if (input.applicationSubmitted === true && input.pilotApproved !== false) {
    return { allowed: true, reason: null };
  }
  const mode = input.onboardingMode ?? 'pilot';
  if (mode === 'public') {
    return { allowed: true, reason: null };
  }
  if (!input.supplierApproved) {
    return {
      allowed: false,
      reason: 'This supplier is not approved for LIVE payout account creation.',
    };
  }
  if (input.pilotApproved === false) {
    return {
      allowed: false,
      reason: 'LIVE pilot approval has not been recorded for this supplier. Ask Traverion to complete the pilot checklist first.',
    };
  }
  return { allowed: true, reason: null };
}
