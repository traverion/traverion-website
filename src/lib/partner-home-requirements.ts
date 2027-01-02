/**
 * Partner Home requirement cards.
 * Uses Stripe and Traverion records already on file. Never shows raw field names or requirement codes.
 */

import { humanizeConnectRequirements } from './connect-requirement-labels';
import { onboardingScreenForRequirement } from './identity-requirements';
import { PARTNER_APP_BASE } from './partnerPortalPaths';
import { supplierOnboardingScreen } from './supplier-onboarding-steps';

export type PartnerHomeRequirementKind = 'required' | 'optional' | 'in_progress' | 'blocking';

export type PartnerHomeRequirement = {
  id: string;
  kind: PartnerHomeRequirementKind;
  title: string;
  description: string;
  why: string;
  instructions: string;
  actionLabel: string | null;
  href: string | null;
};

export type PartnerHomeRequirementProfile = {
  verification_status?: string | null;
  contact_phone?: string | null;
  payout_iban?: string | null;
  payout_iban_last4?: string | null;
  payout_verification_status?: string | null;
  stripe_connected_account_id?: string | null;
  connect_onboarding_status?: string | null;
  connect_payouts_enabled?: boolean | null;
  connect_details_submitted?: boolean | null;
  connect_requirements_currently_due?: unknown;
  connect_requirements_past_due?: unknown;
  stripe_transfers_status?: string | null;
};

function dueKeys(value: unknown): string[] {
  return Array.isArray(value) ? value.map((item) => String(item).trim()).filter(Boolean) : [];
}

function last4OnFile(profile: PartnerHomeRequirementProfile): boolean {
  const last4 = (profile.payout_iban_last4 ?? '').replace(/\s+/g, '');
  const iban = (profile.payout_iban ?? '').replace(/\s+/g, '');
  return /^[0-9A-Za-z]{4}$/.test(last4) || iban.length >= 8;
}

function bankRequirementOpen(keys: readonly string[]): boolean {
  return keys.some((key) => /external_account|bank_account/i.test(key));
}

/** Stripe already has a usable bank account, so a missing Traverion last-four is not a supplier task. */
export function stripeBankAccountConfigured(profile: PartnerHomeRequirementProfile | null | undefined): boolean {
  const row = profile ?? {};
  const due = [...dueKeys(row.connect_requirements_currently_due), ...dueKeys(row.connect_requirements_past_due)];
  if (bankRequirementOpen(due)) return false;
  if (last4OnFile(row)) return true;
  if (row.connect_payouts_enabled === true) return true;
  if (
    Boolean(row.stripe_connected_account_id?.trim()) &&
    String(row.connect_onboarding_status ?? '').toLowerCase() === 'complete' &&
    row.connect_details_submitted === true
  ) {
    return true;
  }
  return ['verified', 'pending'].includes(String(row.payout_verification_status ?? '').toLowerCase());
}

function onboardingHref(requirement: string): string {
  const screen = onboardingScreenForRequirement(requirement);
  const phase = supplierOnboardingScreen(screen).phase;
  return `${PARTNER_APP_BASE}/onboarding?phase=${phase}&screen=${screen}`;
}

function pendingVerification(key: string): boolean {
  return /pending_verification/i.test(key);
}

function requirementCopy(label: string, key: string): Omit<PartnerHomeRequirement, 'id' | 'kind'> {
  const bank = /bank/i.test(label) || /external_account|bank_account/i.test(key);
  if (bank) {
    return {
      title: 'Complete your payout details',
      description:
        'We need additional bank account information before your payouts can be processed. Please review and complete your payout details.',
      why: 'Payouts cannot be sent until a bank account is on file.',
      instructions: 'Open payout settings and add or confirm the bank account for this business.',
      actionLabel: 'Review payout details',
      href: `${PARTNER_APP_BASE}/money?tab=settings`,
    };
  }
  if (/identity|document|registration/i.test(label)) {
    return {
      title: label,
      description: `Stripe still needs ${label.toLowerCase()} before verification can finish.`,
      why: 'This information is required to verify the business and the person who represents it.',
      instructions: 'Open verification and upload or confirm the requested document.',
      actionLabel: 'Continue verification',
      href: onboardingHref(key),
    };
  }
  if (/terms|agreement/i.test(label)) {
    return {
      title: 'Accept the payout terms',
      description: 'The payout agreement still needs to be accepted.',
      why: 'Stripe requires this agreement before the payout account can be used.',
      instructions: 'Open verification and accept the payout terms.',
      actionLabel: 'Review payout terms',
      href: onboardingHref(key),
    };
  }
  return {
    title: label === 'Additional verification' ? 'Additional information needed' : label,
    description:
      label === 'Additional verification'
        ? 'Verification needs another detail before this account can be fully confirmed.'
        : `${label} still needs attention.`,
    why: 'This information is needed to complete verification or keep payouts available.',
    instructions: 'Open verification and complete the remaining item.',
    actionLabel: 'Continue verification',
    href: onboardingHref(key) || `${PARTNER_APP_BASE}/verification`,
  };
}

export function partnerHomeRequirements(
  profile: PartnerHomeRequirementProfile | null | undefined
): PartnerHomeRequirement[] {
  const row = profile ?? {};
  if (String(row.verification_status ?? '').toLowerCase() !== 'verified') return [];

  const items: PartnerHomeRequirement[] = [];
  if (!(row.contact_phone ?? '').trim()) {
    items.push({
      id: 'contact_phone',
      kind: 'required',
      title: 'Add a contact phone number',
      description: 'Your business profile does not have a contact phone number.',
      why: 'Traverion and guests use this number to reach the business about bookings.',
      instructions: 'Open Settings and add the phone number for this business.',
      actionLabel: 'Update business details',
      href: `${PARTNER_APP_BASE}/settings`,
    });
  }

  const due = [
    ...dueKeys(row.connect_requirements_currently_due),
    ...dueKeys(row.connect_requirements_past_due),
  ];
  const pending = due.filter(pendingVerification);
  const actionable = due.filter((key) => !pendingVerification(key));

  if (!stripeBankAccountConfigured(row) && !bankRequirementOpen(actionable)) {
    items.push({
      id: 'bank_account',
      kind: 'blocking',
      ...requirementCopy('Bank account required', 'external_account'),
    });
  }

  const seen = new Set(items.map((item) => item.title));
  for (const key of actionable) {
    const label = humanizeConnectRequirements([key])[0] ?? 'Additional verification';
    const copy = requirementCopy(label, key);
    if (seen.has(copy.title)) continue;
    seen.add(copy.title);
    items.push({
      id: `stripe:${copy.title}`,
      kind: /bank|payout/i.test(copy.title) ? 'blocking' : 'required',
      ...copy,
    });
  }

  if (pending.length > 0 && actionable.length === 0) {
    items.push({
      id: 'verification_in_progress',
      kind: 'in_progress',
      title: 'Verification in progress',
      description: 'Stripe is still reviewing information that was already submitted.',
      why: 'No new details are needed while that review is underway.',
      instructions: 'You can check the current status on the verification page.',
      actionLabel: 'View verification',
      href: `${PARTNER_APP_BASE}/verification`,
    });
  }

  return items;
}
