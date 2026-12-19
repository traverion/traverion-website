import { describe, expect, it } from 'vitest';
import type { TourPackage } from '../types/tour';
import {
  getListingLiveAttentionBlockers,
  getListingPublishBlockers,
  isListingDescriptionLengthPublishBlocker,
  partnerListingCardPresentation,
  partnerListingDraftPublishSubtitle,
  publishBlockerListingWizardStep,
} from './listingPublishGate';

const SHORT = 's'.repeat(100);
const FULL = 'd'.repeat(500);

describe('Information stage publish gates', () => {
  it('requires at least one spoken language for tour listings', () => {
    const tour = {
      id: 't1',
      title: 'Guaranteed Northern Lights Tour',
      subtitle: SHORT,
      description: FULL,
      city: 'Rovaniemi',
      country: 'Finland',
      image: 'https://cdn.example.com/hero.jpg',
      groupSize: '1-8 People',
      includes: ['Guide', 'Transfers'],
      excludes: [],
      meetingPoint: 'City center meeting point',
      experienceStartStyle: 'fixed_meeting_place',
      listingExtras: {
        galleryImageUrls: ['a', 'b', 'c'],
        bookingContactPhoneE164: '+358401234567',
        bookingOptions: [],
      },
    } as TourPackage;
    expect(getListingPublishBlockers(tour).some((b) => /spoken language/i.test(b))).toBe(true);
    expect(
      getListingPublishBlockers({
        ...tour,
        listingExtras: { ...tour.listingExtras, additionalLanguages: ['fi', 'se'] },
      }).some((b) => /spoken language/i.test(b))
    ).toBe(false);
  });

  it('requires a valid booking contact phone for tour listings', () => {
    const tour = {
      id: 't1',
      title: 'Guaranteed Northern Lights Tour',
      subtitle: SHORT,
      description: FULL,
      city: 'Rovaniemi',
      country: 'Finland',
      image: 'https://cdn.example.com/hero.jpg',
      groupSize: '1-8 People',
      includes: ['Guide', 'Transfers'],
      excludes: [],
      meetingPoint: 'City center meeting point',
      experienceStartStyle: 'fixed_meeting_place',
      listingExtras: {
        galleryImageUrls: ['a', 'b', 'c'],
        bookingOptions: [],
      },
    } as TourPackage;
    const blockers = getListingPublishBlockers(tour);
    expect(blockers.some((b) => /booking contact|phone/i.test(b))).toBe(true);
  });

  it('blocks contradictory accessibility claims', () => {
    const tour = {
      id: 't1',
      title: 'Guaranteed Northern Lights Tour',
      subtitle: SHORT,
      description: FULL,
      city: 'Rovaniemi',
      country: 'Finland',
      image: 'https://cdn.example.com/hero.jpg',
      groupSize: '1-8 People',
      includes: ['Guide', 'Transfers'],
      excludes: [],
      meetingPoint: 'City center meeting point',
      experienceStartStyle: 'fixed_meeting_place',
      listingExtras: {
        galleryImageUrls: ['a', 'b', 'c'],
        bookingContactPhoneE164: '+358401234567',
        notSuitableForIds: ['wheelchair_users'],
        accessibilityFeatureIds: ['wheelchair_accessible'],
        bookingOptions: [],
      },
    } as TourPackage;
    const blockers = getListingPublishBlockers(tour);
    expect(blockers.some((b) => /conflicts with/i.test(b))).toBe(true);
  });
});

describe('Phase 1240: legacy group size publish gate', () => {
  it('blocks no-option tours without a parseable min–max group size', () => {
    const tour = {
      id: 't1',
      title: 'Aurora hunt tour',
      subtitle: SHORT,
      description: FULL,
      city: 'Rovaniemi',
      country: 'Finland',
      image: 'https://example.com/hero.jpg',
      groupSize: 'Small group',
      includes: ['Guide', 'Transport'],
      excludes: ['Meals'],
      meetingPoint: 'City center meeting point',
      listingExtras: { galleryImageUrls: ['a', 'b', 'c'], bookingOptions: [] },
    } as TourPackage;
    const blockers = getListingPublishBlockers(tour);
    expect(blockers.some((b) => /min–max range/i.test(b))).toBe(true);
  });

  it('accepts a parseable group size when there are no booking options', () => {
    const tour = {
      id: 't1',
      title: 'Aurora hunt tour',
      subtitle: SHORT,
      description: FULL,
      city: 'Rovaniemi',
      country: 'Finland',
      image: 'https://example.com/hero.jpg',
      groupSize: '1-8 People',
      includes: ['Guide', 'Transport'],
      excludes: ['Meals'],
      meetingPoint: 'City center meeting point',
      listingExtras: { galleryImageUrls: ['a', 'b', 'c'], bookingOptions: [] },
    } as TourPackage;
    const blockers = getListingPublishBlockers(tour);
    expect(blockers.some((b) => /min–max range|group size/i.test(b))).toBe(false);
  });
});

describe('includes and excludes publish bounds', () => {
  const base = {
    id: 't1',
    title: 'Guaranteed Northern Lights Tour',
    subtitle: SHORT,
    description: FULL,
    city: 'Rovaniemi',
    country: 'Finland',
    image: 'https://cdn.example.com/hero.jpg',
    groupSize: '1-8 People',
    meetingPoint: 'City center meeting point',
    listingExtras: {
      galleryImageUrls: ['a', 'b', 'c'],
      experienceLanguage: 'en',
      experienceStartStyle: 'meeting_point',
      bookingOptions: [],
    },
  } as TourPackage;

  it('allows publishing with zero exclusions', () => {
    const blockers = getListingPublishBlockers({
      ...base,
      includes: ['Guide', 'Transfers'],
      excludes: [],
    } as TourPackage);
    expect(blockers.some((b) => /not included|exclusion/i.test(b))).toBe(false);
  });

  it('blocks fewer than two inclusions and more than ten of either list', () => {
    expect(
      getListingPublishBlockers({
        ...base,
        includes: ['Guide'],
        excludes: [],
      } as TourPackage).some((b) => /included/i.test(b))
    ).toBe(true);
    expect(
      getListingPublishBlockers({
        ...base,
        includes: Array.from({ length: 11 }, (_, i) => `Inc ${i + 1}`),
        excludes: [],
      } as TourPackage).some((b) => /at most 10/i.test(b))
    ).toBe(true);
    expect(
      getListingPublishBlockers({
        ...base,
        includes: ['Guide', 'Transfers'],
        excludes: Array.from({ length: 11 }, (_, i) => `Exc ${i + 1}`),
      } as TourPackage).some((b) => /at most 10/i.test(b))
    ).toBe(true);
  });

  it('blocks per-item lengths outside 3–60 without mutating saved strings', () => {
    const long = 'x'.repeat(61);
    const tour = {
      ...base,
      includes: ['Guide', long],
      excludes: ['ab'],
    } as TourPackage;
    const blockers = getListingPublishBlockers(tour);
    expect(blockers.some((b) => /inclusion.*3–60|inclusion.*3-60/i.test(b))).toBe(true);
    expect(blockers.some((b) => /exclusion.*3–60|exclusion.*3-60/i.test(b))).toBe(true);
    expect(tour.includes[1]).toBe(long);
    expect(tour.excludes[0]).toBe('ab');
  });
});

describe('partnerListingCardPresentation', () => {
  it('does not present Publish as available when the listing is incomplete', () => {
    const card = partnerListingCardPresentation({
      isLive: false,
      publishBlockers: ['Add at least four photos.'],
      accountEligible: true,
    });
    expect(card.statusLabel).toBe('Draft');
    expect(card.draftStateLabel).toBe('Incomplete');
    expect(card.primaryCta).toBe('continue');
    expect(card.primaryCtaLabel).toBe('Continue editing');
  });

  it('separates listing-ready from account verification', () => {
    const card = partnerListingCardPresentation({
      isLive: false,
      publishBlockers: [],
      accountEligible: false,
    });
    expect(card.draftStateLabel).toBeNull();
    expect(card.primaryCta).toBe('verify');
    expect(card.primaryCtaLabel).toBe('Verification required');
  });

  it('only offers Publish when listing and account both pass', () => {
    const card = partnerListingCardPresentation({
      isLive: false,
      publishBlockers: [],
      accountEligible: true,
    });
    expect(card.draftStateLabel).toBeNull();
    expect(card.primaryCta).toBe('publish');
    expect(card.publishDisabledReason).toBeNull();
  });

  it('Phase 1268: flags live listings that need season updates', () => {
    const card = partnerListingCardPresentation({
      isLive: true,
      publishBlockers: [],
      accountEligible: true,
      liveAttention: 'Every schedule season has ended. Extend dates or travelers cannot book.',
    });
    expect(card.statusLabel).toBe('Needs update');
    expect(card.primaryCta).toBe('continue');
    expect(card.primaryCtaLabel).toBe('Manage listing');
  });

  it('Phase 1272: live attention works for any publish-bar message', () => {
    const card = partnerListingCardPresentation({
      isLive: true,
      publishBlockers: [],
      accountEligible: true,
      liveAttention: 'Add at least two “what’s included” items so the offer is clear.',
    });
    expect(card.statusLabel).toBe('Needs update');
    expect(card.publishDisabledReason).toContain('included');
  });
});

describe('live attention ignores description-length-only gates', () => {
  it('recognizes short/full description length blockers', () => {
    expect(
      isListingDescriptionLengthPublishBlocker(
        'Full description must be at least 500 characters (220 now).'
      )
    ).toBe(true);
    expect(
      isListingDescriptionLengthPublishBlocker(
        'Short description must be at least 100 characters (40 now).'
      )
    ).toBe(true);
    expect(
      isListingDescriptionLengthPublishBlocker(
        'Every schedule season has ended. Extend dates or travelers cannot book.'
      )
    ).toBe(false);
  });

  it('keeps description length on publish bar but not on Live attention', () => {
    const tour = {
      id: 't1',
      title: 'Guaranteed Northern Lights Tour',
      subtitle: SHORT,
      description: 'd'.repeat(220),
      city: 'Rovaniemi',
      country: 'Finland',
      image: 'https://cdn.example.com/hero.jpg',
      groupSize: '1-8 People',
      includes: ['Guide', 'Transfers'],
      excludes: [],
      meetingPoint: 'City center meeting point',
      experienceStartStyle: 'fixed_meeting_place',
      listingExtras: {
        galleryImageUrls: ['a', 'b', 'c'],
        bookingContactPhoneE164: '+358401234567',
        bookingOptions: [],
      },
    } as TourPackage;
    const publish = getListingPublishBlockers(tour);
    expect(publish.some((b) => /Full description must be/i.test(b))).toBe(true);
    const live = getListingLiveAttentionBlockers(tour);
    expect(live.some((b) => isListingDescriptionLengthPublishBlocker(b))).toBe(false);
  });
});

/** Layer B: stay wizard has Space + Price steps before Photos — blocker jumps must not use tour indices. */
describe('publishBlockerListingWizardStep', () => {
  it('maps stay photo and pricing blockers to Photos (5) and Pricing (4)', () => {
    expect(
      publishBlockerListingWizardStep('Replace the placeholder hero image with a real photo of the property.', true)
    ).toBe(5);
    expect(publishBlockerListingWizardStep('Set a nightly price greater than zero.', true)).toBe(4);
    expect(publishBlockerListingWizardStep('Set how many guests the property can host.', true)).toBe(4);
    expect(
      publishBlockerListingWizardStep(
        'Several room types can be saved as a draft. Booking more than one accommodation is not available yet, so this property cannot be published.',
        true
      )
    ).toBe(4);
    expect(
      publishBlockerListingWizardStep(
        'Publishing several room types requires each listed room to have a price, guest capacity, and at least one bookable unit.',
        true
      )
    ).toBe(4);
    expect(
      publishBlockerListingWizardStep(
        'Add the check-in address guests need after they book (street / building / entry).',
        true
      )
    ).toBe(7);
  });

  it('keeps tour blocker jumps on tour step indices', () => {
    expect(
      publishBlockerListingWizardStep('Replace the placeholder hero image with a real photo of your tour.', false)
    ).toBe(4);
    expect(publishBlockerListingWizardStep('Add where guests meet or are picked up for this option.', false)).toBe(3);
  });
});

describe('stay exterior camera publish gate', () => {
  const baseStay = {
    id: 's1',
    title: 'Quiet riverside cabin stay',
    subtitle: SHORT,
    description: FULL,
    city: 'Rovaniemi',
    country: 'Finland',
    image: 'https://cdn.example.com/hero.jpg',
    price: { startingFrom: 88, currency: 'EUR' },
    listingExtras: {
      inventoryFamily: 'stay' as const,
      galleryImageUrls: ['a', 'b', 'c'],
      stay: {
        propertyType: 'Cabin',
        nightlyPriceUsd: 88,
        maxGuests: 4,
        beds: 2,
        bedMix: { queen: 1 },
        checkInTime: '16:00',
        checkOutTime: '11:00',
        checkInAddress: 'Koskikatu 12, 96200 Rovaniemi',
        arrivalMethod: 'lockbox' as const,
        restrictions: { pets: 'not_allowed' as const, smoking: 'not_allowed' as const, parties: 'not_allowed' as const },
        exteriorCamera: true,
        cameraLocation: 'Gate',
      },
    },
  } as TourPackage;

  it('requires a complete room type before a multi-room stay can be published', () => {
    const incomplete = {
      ...baseStay,
      listingExtras: {
        ...baseStay.listingExtras,
        stay: {
          ...baseStay.listingExtras!.stay!,
          accommodationMode: 'multi' as const,
          options: [],
        },
      },
    } as TourPackage;
    expect(getListingPublishBlockers(incomplete).some((b) => /each listed room/i.test(b))).toBe(true);

    const ready = {
      ...baseStay,
      listingExtras: {
        ...baseStay.listingExtras,
        stay: {
          ...baseStay.listingExtras!.stay!,
          cameraLocation: 'Outside the main entrance',
          accommodationMode: 'multi' as const,
          options: [
            {
              id: 'double',
              name: 'Double',
              description: '',
              propertyType: 'Room',
              maxGuests: 2,
              bedrooms: 1,
              bathrooms: 1,
              bedMix: {},
              sleepingAreas: [],
              cutoffMinutes: null,
              beds: 1,
              quantity: 2,
              nightlyPrice: 90,
              cleaningFee: null,
              minNights: 1,
              availabilityMode: 'open' as const,
              schedules: [],
              archived: false,
            },
          ],
        },
      },
    } as TourPackage;
    const blockers = getListingPublishBlockers(ready);
    expect(blockers.some((b) => /each listed room/i.test(b))).toBe(false);
    expect(blockers.some((b) => /not available yet/i.test(b))).toBe(false);
  });

  it('blocks publish when an exterior camera is on without a location', () => {
    const blockers = getListingPublishBlockers(baseStay);
    expect(blockers.some((b) => /exterior camera/i.test(b))).toBe(true);

    const ready = {
      ...baseStay,
      listingExtras: {
        ...baseStay.listingExtras,
        stay: {
          ...baseStay.listingExtras!.stay!,
          cameraLocation: 'Outside the main entrance',
        },
      },
    } as TourPackage;
    expect(getListingPublishBlockers(ready).some((b) => /exterior camera/i.test(b))).toBe(false);
  });

  it('blocks publish when house preferences or arrival method are missing', () => {
    const missingRules = {
      ...baseStay,
      listingExtras: {
        ...baseStay.listingExtras,
        stay: {
          ...baseStay.listingExtras!.stay!,
          cameraLocation: 'Outside the main entrance',
          restrictions: undefined,
          arrivalMethod: undefined,
        },
      },
    } as TourPackage;
    const blockers = getListingPublishBlockers(missingRules);
    expect(blockers.some((b) => /pets, smoking, and parties/i.test(b))).toBe(true);
    expect(blockers.some((b) => /how guests arrive/i.test(b))).toBe(true);
  });

  it('blocks door codes in the public arrival note', () => {
    const leak = {
      ...baseStay,
      listingExtras: {
        ...baseStay.listingExtras,
        stay: {
          ...baseStay.listingExtras!.stay!,
          cameraLocation: 'Outside the main entrance',
          arrivalNote: 'Door code 4821 is on the lockbox',
        },
      },
    } as TourPackage;
    expect(getListingPublishBlockers(leak).some((b) => /door codes/i.test(b))).toBe(true);
  });
});

describe('rental publish gate', () => {
  const rentalBase = {
    title: 'Premium Thermal Overall Rental',
    subtitle: SHORT,
    description: FULL,
    city: 'Rovaniemi',
    country: 'Finland',
    image: 'https://example.com/rental.jpg',
    listingExtras: {
      inventoryFamily: 'rental' as const,
      galleryImageUrls: [
        'https://example.com/1.jpg',
        'https://example.com/2.jpg',
        'https://example.com/3.jpg',
        'https://example.com/4.jpg',
      ],
      experienceLanguage: 'en',
      rental: {
        category: 'winter_clothing',
        itemType: 'thermal_overall',
        shortIntro: SHORT,
        durationMode: 'daily',
        minDurationDays: 1,
        maxDurationDays: 14,
        pickupAddress: 'Rovaniemi depot',
        staffAssisted: true,
        returnStaffAssisted: true,
        cancellationPreset: 'flexible_24h',
        sharedPricing: { pricePerDayMinor: 2000 },
        creatorComplete: true,
        variants: [
          {
            id: 's',
            name: 'S',
            quantity: 8,
            durationMode: 'daily',
            minDurationDays: 1,
            maxDurationDays: 14,
            pricingOverride: { pricePerDayMinor: 2000 },
          },
          {
            id: 'm',
            name: 'M',
            quantity: 12,
            durationMode: 'daily',
            minDurationDays: 1,
            maxDurationDays: 14,
            pricingOverride: { pricePerDayMinor: 2000 },
          },
        ],
      },
    },
  } as TourPackage;

  it('allows complete rentals to become ready for travelers', () => {
    const blockers = getListingPublishBlockers(rentalBase);
    expect(blockers.some((b) => /public rental bookings are not available/i.test(b))).toBe(false);
    expect(blockers).toEqual([]);
    const draft = partnerListingDraftPublishSubtitle(rentalBase);
    expect(draft.readyToPublish).toBe(true);
    expect(draft.subtitle).toMatch(/Ready for travelers/i);
  });

  it('counts cover plus gallery toward the 3-photo rental bar', () => {
    const threePersisted = {
      ...rentalBase,
      image: 'https://example.com/cover.jpg',
      listingExtras: {
        ...rentalBase.listingExtras,
        galleryImageUrls: ['https://example.com/1.jpg', 'https://example.com/2.jpg'],
      },
    } as TourPackage;
    const blockers = getListingPublishBlockers(threePersisted);
    expect(blockers.some((b) => /at least 3 photos/i.test(b))).toBe(false);
    expect(blockers).toEqual([]);
  });

  it('still blocks when cover plus gallery is under three', () => {
    const twoPersisted = {
      ...rentalBase,
      image: 'https://example.com/cover.jpg',
      listingExtras: {
        ...rentalBase.listingExtras,
        galleryImageUrls: ['https://example.com/1.jpg'],
      },
    } as TourPackage;
    expect(getListingPublishBlockers(twoPersisted).some((b) => /at least 3 photos/i.test(b))).toBe(
      true
    );
  });
});
