import { describe, expect, it } from 'vitest';
import { humanizeConnectRequirements } from './connect-requirement-labels';
import {
  identityDocumentSlots,
  onboardingScreenForRequirement,
} from './identity-requirements';

const royalNordicDue = [
  'identity.business_details.documents.primary_verification',
  'person.documents.primary_verification',
  'person.documents.secondary_verification',
];

describe('identity requirements', () => {
  it('names the three Royal Nordic document requirements separately', () => {
    expect(humanizeConnectRequirements(royalNordicDue)).toEqual([
      'Company registration document',
      'Representative identity document, front',
      'Representative identity document, back',
    ]);
  });

  it('collects a Finnish company registration and both sides of the representative document before Stripe has an account', () => {
    expect(identityDocumentSlots({
      country: 'FI',
      businessType: 'company',
      due: [],
      hasAccount: false,
    })).toEqual(['business_registration', 'person_primary', 'person_secondary']);
  });

  it('asks only for the documents Stripe still lists', () => {
    expect(identityDocumentSlots({
      country: 'FI',
      businessType: 'company',
      due: ['person.documents.secondary_verification'],
      hasAccount: true,
    })).toEqual(['person_secondary']);
    expect(onboardingScreenForRequirement(royalNordicDue[0])).toBe('documents');
    expect(onboardingScreenForRequirement(royalNordicDue[1])).toBe('identity');
    expect(onboardingScreenForRequirement('directors.dob.day')).toBe('person');
  });

  it('does not ask again once Stripe has no open requirements', () => {
    expect(identityDocumentSlots({
      country: 'FI',
      businessType: 'company',
      due: [],
      hasAccount: true,
    })).toEqual([]);
  });
});
