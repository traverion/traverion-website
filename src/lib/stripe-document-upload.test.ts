import { describe, expect, it } from 'vitest';
import {
  requiredIdentitySideSlots,
  stripeIdentityFileError,
  stripeRegistrationFileError,
} from './stripe-document-upload';

describe('stripe document uploads', () => {
  it('asks for the photo page of a passport until Stripe names both sides', () => {
    expect(
      requiredIdentitySideSlots({
        documentType: 'passport',
        due: [],
        stripeSlots: ['person_primary', 'person_secondary'],
      })
    ).toEqual(['person_primary']);
  });

  it('asks for both sides of an identity card', () => {
    expect(
      requiredIdentitySideSlots({
        documentType: 'identity_card',
        due: [],
        stripeSlots: ['person_primary'],
      })
    ).toEqual(['person_primary', 'person_secondary']);
  });

  it('keeps every side Stripe has already requested', () => {
    expect(
      requiredIdentitySideSlots({
        documentType: 'passport',
        due: ['person.documents.primary_verification', 'person.documents.secondary_verification'],
        stripeSlots: ['person_primary', 'person_secondary'],
      })
    ).toEqual(['person_primary', 'person_secondary']);
  });

  it('rejects identity files Stripe will not accept', () => {
    expect(stripeIdentityFileError({ name: 'scan.webp', size: 1000, type: 'image/webp' })).toMatch(/JPEG, PNG, or PDF/);
    expect(stripeIdentityFileError({ name: 'scan.pdf', size: 9 * 1024 * 1024, type: 'application/pdf' })).toMatch(/8 MB/);
    expect(stripeIdentityFileError({ name: 'scan.jpg', size: 2000, type: '' })).toBeNull();
  });

  it('rejects a registration file over the stored limit', () => {
    expect(stripeRegistrationFileError({ name: 'extract.pdf', size: 11 * 1024 * 1024, type: 'application/pdf' })).toMatch(/10 MB/);
    expect(stripeRegistrationFileError({ name: 'extract.png', size: 4000, type: 'image/png' })).toBeNull();
  });
});
