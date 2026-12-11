/**
 * Identity documents Stripe still needs, mapped to one onboarding step.
 * File bytes stay with Stripe. This module only names the slots.
 */

export type IdentityDocumentSlot = 'business_registration' | 'person_primary' | 'person_secondary';

const BUSINESS_DOCUMENT = /business_details\.documents|proof_of_registration|company_registration_verification|company_license/i;
const PERSON_SECONDARY = /person\.documents\.secondary|additional_document|secondary_verification/i;
const PERSON_PRIMARY = /person\.documents\.primary|individual\.verification\.document|primary_verification/i;
const PERSON_FIELDS = /director|dob|first_name|last_name|owner|representative|given_name|surname|date_of_birth/i;

export function identityDocumentSlots(input: {
  country: string;
  businessType: string;
  due: readonly string[];
  hasAccount: boolean;
}): IdentityDocumentSlot[] {
  const due = input.due.map((key) => key.trim()).filter(Boolean);
  if (due.length > 0) {
    const slots: IdentityDocumentSlot[] = [];
    if (due.some((key) => BUSINESS_DOCUMENT.test(key))) slots.push('business_registration');
    if (due.some((key) => PERSON_PRIMARY.test(key) && !BUSINESS_DOCUMENT.test(key))) slots.push('person_primary');
    if (due.some((key) => PERSON_SECONDARY.test(key))) slots.push('person_secondary');
    return slots;
  }
  if (input.hasAccount) return [];
  const company = input.businessType !== 'individual';
  const finland = input.country.trim().toUpperCase() === 'FI' || input.country.trim() === '';
  const slots: IdentityDocumentSlot[] = [];
  if (company) slots.push('business_registration');
  slots.push('person_primary');
  if (finland) slots.push('person_secondary');
  return slots;
}

export function onboardingScreenForRequirement(key: string): 'documents' | 'identity' | 'person' | 'bank' | 'status' {
  if (BUSINESS_DOCUMENT.test(key)) return 'documents';
  if (PERSON_PRIMARY.test(key) || PERSON_SECONDARY.test(key)) return 'identity';
  if (/external_account|bank_account/i.test(key)) return 'bank';
  if (/tos_acceptance|terms_of_service/i.test(key)) return 'status';
  if (PERSON_FIELDS.test(key)) return 'person';
  return 'identity';
}

export function requirementTargetsDocuments(key: string): boolean {
  return BUSINESS_DOCUMENT.test(key) || PERSON_PRIMARY.test(key) || PERSON_SECONDARY.test(key);
}
