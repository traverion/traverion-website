/**
 * LIVE Accounts v2 creation gate.
 * `live_custom_onboarding_enabled` stays the global creation switch.
 * A submitted application opens the recipient when that switch is on, before staff approval.
 * Pilot allowlist and public mode still apply when nothing has been submitted.
 * Staff approval is not a creation prerequisite and does not enable transfers or payout execution.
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
  /** True only after Traverion staff has approved the business application. */
  businessApproved?: boolean;
  /** True after the supplier submits onboarding. Stripe then runs before staff approval. */
  applicationSubmitted?: boolean;
}): { allowed: boolean; reason: string | null } {
  if (input.platformMode !== 'live') {
    return { allowed: true, reason: null };
  }
  if (Number(input.flagValue) !== 1) {
    return { allowed: false, reason: 'LIVE payout account creation is turned off.' };
  }
  // Staff business approval authorizes one recipient. It is not Stripe verification and not a payout.
  void input.businessVerified;
  if (input.applicationSubmitted === true) {
    return { allowed: true, reason: null };
  }
  if (input.businessApproved === true && input.pilotApproved !== false) {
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
