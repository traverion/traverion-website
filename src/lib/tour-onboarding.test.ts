import { describe, expect, it } from 'vitest';
import {
  TOUR_ONBOARDING_SCREENS,
  tourBasicsSceneIndexForScreen,
  tourInformationSceneIndexForScreen,
  tourOnboardingScreenStorageKey,
  tourScreenIndex,
  tourScreenIndexForFocusSection,
  tourScreenIndexFromStorage,
  tourScreenIndexForPublishLine,
  tourStageBlocker,
  tourStageForLegacyWizardStep,
  type TourOnboardingCheck,
} from './tour-onboarding';
import {
  MIN_LISTING_DESCRIPTION_LENGTH,
  MIN_SHORT_DESCRIPTION_LENGTH,
} from './listingQualityScore';

function pad(n: number): string {
  return 'a'.repeat(n);
}

function check(over: Partial<TourOnboardingCheck> = {}): TourOnboardingCheck {
  return {
    experienceKind: 'tour',
    experienceLanguage: 'en',
    city: 'Rovaniemi',
    country: 'Finland',
    title: 'Northern Lights evening tour',
    subtitle: pad(MIN_SHORT_DESCRIPTION_LENGTH),
    description: pad(MIN_LISTING_DESCRIPTION_LENGTH),
    includes: ['Guide', 'Hot drink'],
    excludes: [],
    bookingOptions: [],
    optionsContinueReady: true,
    photoCount: 4,
    photosPublishReady: true,
    isNewCreation: true,
    bookingContactPhoneE164: '+358401234567',
    additionalLanguages: ['fi'],
    ...over,
  };
}

describe('tour onboarding screens', () => {
  it('exposes a linear focused catalog covering basics through preview', () => {
    expect(TOUR_ONBOARDING_SCREENS.map((s) => s.id)).toEqual([
      'product-type',
      'location',
      'identity',
      'experience',
      'highlights',
      'included',
      'guest-prep',
      'suitability',
      'languages-contact',
      'booking-contact',
      'options',
      'photos',
      'preview',
    ]);
  });

  it('maps basics and information screens onto the existing scene indexes', () => {
    expect(tourBasicsSceneIndexForScreen('product-type')).toBe(0);
    expect(tourBasicsSceneIndexForScreen('identity')).toBe(2);
    expect(tourInformationSceneIndexForScreen('guest-prep')).toBe(0);
    expect(tourInformationSceneIndexForScreen('languages-contact')).toBe(2);
    expect(tourBasicsSceneIndexForScreen('experience')).toBeNull();
  });

  it('restores from new screen storage and legacy wizard/scene keys', () => {
    expect(tourScreenIndexFromStorage('options', null, null, null)).toBe(tourScreenIndex('options'));
    expect(tourScreenIndexFromStorage(null, '0', '2', null)).toBe(tourScreenIndex('identity'));
    expect(tourScreenIndexFromStorage(null, '2', null, '1')).toBe(tourScreenIndex('suitability'));
    expect(tourScreenIndexFromStorage(null, '4', null, null)).toBe(tourScreenIndex('photos'));
    expect(tourStageForLegacyWizardStep(3)).toBe(tourScreenIndex('options'));
  });

  it('blocks Continue with the shared description floors and option readiness', () => {
    expect(tourStageBlocker('product-type', check({ experienceKind: '' }))).toMatch(/product type/i);
    expect(tourStageBlocker('identity', check({ subtitle: pad(99) }))).toMatch(/at least 100/i);
    expect(tourStageBlocker('identity', check())).toBeNull();
    expect(tourStageBlocker('experience', check({ description: pad(499) }))).toMatch(/at least 500/i);
    expect(tourStageBlocker('experience', check({ includes: ['Guide'] }))).toBeNull();
    expect(tourStageBlocker('included', check({ includes: ['Guide'] }))).toMatch(/inclusion/i);
    expect(tourStageBlocker('included', check())).toBeNull();
    expect(tourStageBlocker('guest-prep', check())).toBeNull();
    expect(tourStageBlocker('options', check({ optionsContinueReady: false }))).toMatch(/option/i);
    expect(tourStageBlocker('photos', check({ photosPublishReady: false, photoCount: 1 }))).toMatch(
      /photo/i
    );
  });

  it('routes publish attention lines onto the matching focused screen', () => {
    expect(tourScreenIndexForPublishLine('Short description must be at least 100 characters.')).toBe(
      tourScreenIndex('identity')
    );
    expect(tourScreenIndexForPublishLine('Full description must be at least 500 characters.')).toBe(
      tourScreenIndex('experience')
    );
    expect(tourScreenIndexForPublishLine('Add at least 2 inclusions.')).toBe(tourScreenIndex('included'));
    expect(tourScreenIndexForPublishLine('Each inclusion must be 3–60 characters.')).toBe(
      tourScreenIndex('included')
    );
    expect(tourScreenIndexForPublishLine('Add at least one bookable option with meeting point')).toBe(
      tourScreenIndex('options')
    );
    expect(tourScreenIndexForPublishLine('Add a booking contact phone number')).toBe(
      tourScreenIndex('booking-contact')
    );
    expect(tourScreenIndexForPublishLine('Accessibility conflicts with not suitable')).toBe(
      tourScreenIndex('suitability')
    );
    expect(tourScreenIndexForPublishLine('Add know before you go notes')).toBe(
      tourScreenIndex('guest-prep')
    );
  });

  it('maps focus sections and storage keys for draft restore', () => {
    expect(tourScreenIndexForFocusSection('subtitle')).toBe(tourScreenIndex('identity'));
    expect(tourScreenIndexForFocusSection('description')).toBe(tourScreenIndex('experience'));
    expect(tourScreenIndexForFocusSection('highlights')).toBe(tourScreenIndex('highlights'));
    expect(tourScreenIndexForPublishLine('Add a highlight')).toBe(tourScreenIndex('highlights'));
    expect(tourScreenIndexForFocusSection('includes')).toBe(tourScreenIndex('included'));
    expect(tourScreenIndexFromStorage('experience', null, null, null)).toBe(tourScreenIndex('experience'));
    expect(tourScreenIndexFromStorage('highlights', null, null, null)).toBe(tourScreenIndex('highlights'));
    expect(tourScreenIndexFromStorage('included', null, null, null)).toBe(tourScreenIndex('included'));
    expect(tourScreenIndexForFocusSection('price')).toBe(tourScreenIndex('options'));
    expect(tourScreenIndexForFocusSection('booking_contact')).toBe(
      tourScreenIndex('booking-contact')
    );
    expect(tourScreenIndexForFocusSection('additional_languages')).toBe(
      tourScreenIndex('languages-contact')
    );
    expect(tourStageBlocker('booking-contact', check({ bookingContactPhoneE164: '' }))).toMatch(
      /contact number/i
    );
    expect(tourStageBlocker('booking-contact', check())).toBeNull();
    expect(tourStageBlocker('languages-contact', check({ bookingContactPhoneE164: '' }))).toBeNull();
    expect(tourStageBlocker('languages-contact', check({ additionalLanguages: [] }))).toMatch(
      /spoken language/i
    );
    expect(tourStageBlocker('languages-contact', check({ additionalLanguages: ['fi', 'en'] }))).toBeNull();
    expect(tourOnboardingScreenStorageKey(null)).toBe('traverion-tour-onboarding-screen-v1-create');
    expect(tourOnboardingScreenStorageKey('abc')).toBe('traverion-tour-onboarding-screen-v1-abc');
  });

  it('surfaces title guidance separately from short description on identity', () => {
    expect(tourStageBlocker('identity', check({ title: 'Short', subtitle: pad(100) }))).toMatch(
      /at least 10/
    );
    expect(
      tourStageBlocker('identity', check({ title: 'Northern Lights evening tour', subtitle: pad(50) }))
    ).toMatch(/at least 100/);
  });
});
