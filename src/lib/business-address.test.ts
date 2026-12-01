import { describe, expect, it } from 'vitest';
import { addressFieldErrors, businessCountryCode, businessCountryName, businessCountryOptions, missingBusinessAddressField, structuredBusinessAddress, supplierOnboardingCountryOptions } from './business-address';

describe('structured business address', () => {
  it('keeps only the components the provider returned', () => {
    expect(
      structuredBusinessAddress({
        street: 'Siljotie 2',
        postal: '96100',
        city: 'Rovaniemi',
        country: 'Finland',
        countryCode: 'FI',
      })
    ).toEqual({
      street: 'Siljotie 2',
      postal: '96100',
      city: 'Rovaniemi',
      country: 'Finland',
    });
  });

  it('does not fill a missing postal code or country from other text', () => {
    expect(structuredBusinessAddress({ street: 'Siljotie 2', city: 'Rovaniemi' })).toEqual({
      street: 'Siljotie 2',
      postal: '',
      city: 'Rovaniemi',
      country: '',
    });
    expect(missingBusinessAddressField(structuredBusinessAddress({ street: 'Siljotie 2' }))).toBe('postal');
    expect(addressFieldErrors(structuredBusinessAddress({ street: 'Siljotie 2' }))['address-postal']).toMatch(/postal/i);
  });

  it('names a stored country code and keeps Finland selectable', () => {
    expect(businessCountryName('FI')).toBe('Finland');
    expect(businessCountryName('Finland')).toBe('Finland');
    expect(businessCountryCode('Finland')).toBe('FI');
    expect(businessCountryCode('Germany')).toBe('DE');
    expect(businessCountryOptions('FI').some((option) => option.value === 'Finland')).toBe(true);
    const onboarding = supplierOnboardingCountryOptions('United States');
    expect(onboarding.some((option) => option.value === 'Finland')).toBe(true);
    expect(onboarding.some((option) => option.value === 'Germany')).toBe(true);
    expect(onboarding.some((option) => option.value === 'United States')).toBe(true);
    expect(supplierOnboardingCountryOptions().some((option) => option.value === 'United States')).toBe(false);
    expect(onboarding.map((option) => option.label).slice(1)).toEqual(
      [...onboarding.map((option) => option.label).slice(1)].sort((a, b) => a.localeCompare(b))
    );
  });
});
