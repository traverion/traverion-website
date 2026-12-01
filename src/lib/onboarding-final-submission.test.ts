import { describe, expect, it } from 'vitest';
import {
  onboardingReviewBlocker,
  onboardingReviewIssues,
  onboardingVatId,
  payoutAccountDeferredUntilReview,
} from './onboarding-final-submission';

const ready = {
  legalName: 'Nordic Oy',
  registrationNumber: '1234567-1',
  street: 'Siljotie 2',
  postal: '96100',
  city: 'Rovaniemi',
  country: 'Finland',
  phone: '+358401234567',
  displayName: '',
  directors: '',
  vatId: '',
  documentPath: 'supplier/company-registration.pdf',
  representativeName: 'Aino Aalto',
  consent: true,
  termsAccepted: true,
  ibanPresent: true,
  dateOfBirthPresent: true,
};

describe('final onboarding submission', () => {
  it('blocks submission until the draft is complete', () => {
    expect(onboardingReviewBlocker({ ...ready, documentPath: '' })).toMatch(/registration document/i);
    expect(onboardingReviewBlocker({ ...ready, ibanPresent: false })).toMatch(/IBAN/);
    expect(onboardingReviewBlocker({ ...ready, country: 'United States', ibanPresent: false })).toMatch(/not available/);
    expect(onboardingReviewBlocker({ ...ready, termsAccepted: false })).toMatch(/Supplier Terms/i);
    expect(onboardingReviewBlocker(ready)).toBeNull();
    expect(onboardingReviewBlocker({ ...ready, phone: '' })).toMatch(/contact phone/i);
    expect(onboardingReviewIssues({ ...ready, phone: '' })).toEqual([
      {
        message: 'A contact phone is required before setup can be submitted.',
        screen: 'contact',
      },
    ]);
    expect(onboardingReviewIssues(ready).map((issue) => issue.screen)).toEqual([]);
  });

  it('lets the business application continue when live payout creation is still closed', () => {
    expect(payoutAccountDeferredUntilReview('Finish business verification first. You can keep saving payout details meanwhile.')).toBe(true);
    expect(payoutAccountDeferredUntilReview('Payout connection is not open yet. Your details stay saved here.')).toBe(true);
    expect(payoutAccountDeferredUntilReview('Payout connection is being prepared for your account. Your details stay saved.')).toBe(true);
    expect(payoutAccountDeferredUntilReview('Enter a valid date of birth.')).toBe(false);
    expect(payoutAccountDeferredUntilReview(null)).toBe(false);
  });

  it('builds a Finnish VAT ID from the business ID and does not invent one for another country', () => {
    expect(onboardingVatId('FI', '1234567-1', '')).toBe('FI12345671');
    expect(onboardingVatId('SE', '556677-8899', '')).toBe('');
    expect(onboardingVatId('FI', '1234567-1', 'FI99999999')).toBe('FI99999999');
  });
});
