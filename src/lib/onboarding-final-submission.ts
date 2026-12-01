import { emptyBusinessOnboardingDraft, type BusinessOnboardingDraft } from './business-onboarding-wizard';
import { businessCountryCode } from './business-address';
import { isValidFinnishBusinessId, normalizeCountryCode, normalizeFinnishBusinessId } from './business-identity-validation';
import { countryAcceptsIbanPayout } from './payout-setup-wizard';

export type OnboardingReviewInput = {
  legalName: string;
  registrationNumber: string;
  street: string;
  postal: string;
  city: string;
  country: string;
  phone: string;
  displayName: string;
  directors: string;
  vatId: string;
  documentPath: string;
  representativeName: string;
  consent: boolean;
  termsAccepted: boolean;
  ibanPresent: boolean;
  dateOfBirthPresent: boolean;
};

export type OnboardingIssueScreen =
  | 'company'
  | 'address'
  | 'contact'
  | 'documents'
  | 'person'
  | 'director'
  | 'others'
  | 'bank'
  | 'terms';

export type OnboardingReviewIssue = {
  message: string;
  screen: OnboardingIssueScreen;
};

/**
 * Every field required before submission, in journey order.
 * Display name, VAT, and the directors line are derived at submit and are not collected separately.
 */
export function onboardingReviewIssues(input: OnboardingReviewInput): OnboardingReviewIssue[] {
  const issues: OnboardingReviewIssue[] = [];
  if (!input.legalName.trim()) {
    issues.push({ message: 'Enter the registered legal business name.', screen: 'company' });
  }
  const country = normalizeCountryCode(input.country);
  if (country === 'FI' && !isValidFinnishBusinessId(input.registrationNumber)) {
    issues.push({ message: 'Enter a valid Finnish business ID.', screen: 'company' });
  }
  if (country !== 'FI' && input.registrationNumber.trim().length < 3) {
    issues.push({ message: 'Enter the business registration number.', screen: 'company' });
  }
  if (!input.street.trim() || !input.postal.trim() || !input.city.trim() || !input.country.trim()) {
    issues.push({ message: 'Enter the full registered business address.', screen: 'address' });
  }
  if (!input.phone.trim()) {
    issues.push({ message: 'A contact phone is required before setup can be submitted.', screen: 'contact' });
  }
  if (!input.documentPath.trim()) {
    issues.push({ message: 'Add the registration document.', screen: 'documents' });
  }
  if (!input.representativeName.trim()) {
    issues.push({ message: 'Enter the representative’s name.', screen: 'person' });
  }
  if (!input.dateOfBirthPresent) {
    issues.push({ message: 'Enter the representative’s date of birth.', screen: 'person' });
  }
  if (!input.ibanPresent) {
    const payoutCountry = businessCountryCode(input.country);
    issues.push({
      message:
        payoutCountry && !countryAcceptsIbanPayout(payoutCountry)
          ? 'Payouts are not available for this country yet.'
          : 'Enter the IBAN.',
      screen: 'bank',
    });
  }
  if (!input.termsAccepted) issues.push({ message: 'Agree to the Traverion Supplier Terms.', screen: 'terms' });
  return issues;
}

/** Problems that must be fixed before any payout account is opened. */
export function onboardingReviewBlocker(input: OnboardingReviewInput): string | null {
  return onboardingReviewIssues(input)[0]?.message ?? null;
}

/**
 * A closed pilot gate must not discard a saved application.
 * Traverion approval is not required before the recipient account is created.
 */
export function payoutAccountDeferredUntilReview(message: string | null | undefined): boolean {
  const text = (message ?? '').trim();
  if (!text) return false;
  return /finish business verification first|payout connection is not open yet|being prepared for your account/i.test(text);
}

/** Finnish VAT is the business ID with an FI prefix. Other countries keep a saved VAT ID only. */
export function onboardingVatId(country: string, registrationNumber: string, savedVat: string): string {
  const existing = savedVat.trim();
  if (existing) return existing;
  if (normalizeCountryCode(country) !== 'FI') return '';
  const normalized = normalizeFinnishBusinessId(registrationNumber);
  const digits = normalized.replace(/\D/g, '');
  return digits.length === 8 ? `FI${digits}` : '';
}

export function onboardingBusinessReviewDraft(input: OnboardingReviewInput): BusinessOnboardingDraft {
  const legal = input.legalName.trim();
  const representative = input.representativeName.trim();
  const directors = input.directors.trim() || representative;
  return emptyBusinessOnboardingDraft({
    display_name: input.displayName.trim() || legal,
    company_legal_name: legal,
    business_type: 'company',
    company_registration_number: input.registrationNumber.trim(),
    vat_id: onboardingVatId(input.country, input.registrationNumber, input.vatId),
    directors: directors ? [directors] : [],
    contact_phone: input.phone.trim(),
    address_street: input.street.trim(),
    address_postal_code: input.postal.trim(),
    address_city: input.city.trim(),
    address_country: input.country.trim(),
    company_registration_document_path: input.documentPath.trim(),
    owner_authority_confirmed: input.termsAccepted,
  });
}
