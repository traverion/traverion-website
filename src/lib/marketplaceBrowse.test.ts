import { describe, expect, it } from 'vitest';
import {
  buildPriceChips,
  catalogHasParseableDurations,
  collectStayAmenities,
  collectStayPropertyTypes,
  listingLanguageCodes,
  matchesDestination,
  matchesDurationFilter,
  matchesPriceChip,
  matchesRatingFilter,
  nextRentalDatePatch,
  nextStayDatePatch,
  failCloseOrphanStayCheckout,
  toursBrowseFilteredEmptyBody,
  staysBrowseFilteredEmptyBody,
  marketplaceFamilySwitchPath,
  marketplaceBrowseTodayIso,
  marketplaceSearchMinSelectableIso,
  marketplaceWhereDisplay,
  listingBrowseAmountForFilters,
  parseCalendarDateParam,
  parseMarketplaceSort,
  parsePriceChipId,
  stayHasAmenity,
  stayMatchesCatalogFilters,
  stayNightlyAmount,
  tourMatchesCatalogFilters,
} from './marketplaceBrowse';
import type { TourPackage } from '../types/tour';
import { ymdInTimeZone } from './booking-lifecycle-calendar';

function baseTour(overrides: Partial<TourPackage> = {}): TourPackage {
  return {
    id: 'tour-1',
    title: 'Northern Lights Hunting',
    destination: 'Rovaniemi',
    duration: '6 hours',
    style: '',
    startLocation: '',
    endLocation: '',
    price: {
      startingFrom: 149,
      currency: 'EUR',
      perPerson: true,
      twinOccupancy: false,
      customQuote: false,
      singleSupplement: 0,
      validity: '',
    },
    category: '4*',
    tourType: 'adventure',
    validity: '',
    image: '',
    description: '',
    highlights: [],
    itinerary: [],
    includes: [],
    excludes: [],
    hotels: [],
    difficulty: 'Easy',
    groupSize: '8',
    bestTime: '',
    rating: 0,
    reviews: 0,
    isPopular: false,
    city: 'Rovaniemi',
    country: 'Finland',
    tags: ['free-cancellation'],
    ...overrides,
  };
}

function stay(overrides: Partial<TourPackage> = {}): TourPackage {
  return baseTour({
    id: 'stay-1',
    title: 'Arctic Glass Villa',
    listingExtras: {
      inventoryFamily: 'stay',
      stay: {
        propertyType: 'Cabin',
        maxGuests: 4,
        bedrooms: 1,
        nightlyPriceUsd: 189,
        amenities: ['wifi', 'kitchen'],
      },
    },
    ...overrides,
  });
}

describe('marketplace browse filters', () => {
  it('parses known chip ids and rejects unknown values', () => {
    expect(parsePriceChipId('under100')).toBe('under100');
    expect(parsePriceChipId('nope')).toBe('all');
    expect(parseMarketplaceSort('price-asc')).toBe('price-asc');
    expect(parseMarketplaceSort('popular')).toBe('recommended');
  });

  it('buckets headline amounts without inventing a currency', () => {
    expect(matchesPriceChip(99, 'under100')).toBe(true);
    expect(matchesPriceChip(100, 'under100')).toBe(false);
    expect(matchesPriceChip(500, '100-500')).toBe(false);
    expect(matchesPriceChip(500, '500-1000')).toBe(true);
    expect(matchesPriceChip(1001, '1000plus')).toBe(true);
    expect(buildPriceChips(null, () => '€0').map((c) => c.label)).toContain('Under 100');
    expect(buildPriceChips('EUR', (n, c) => `${c}${n}`)[1].label).toBe('Under EUR100');
  });

  it('does not let unreviewed listings pass a minimum-rating filter', () => {
    expect(matchesRatingFilter(null, 'all')).toBe(true);
    expect(matchesRatingFilter(null, '4')).toBe(false);
    expect(matchesRatingFilter(4.2, '4')).toBe(true);
    expect(matchesRatingFilter(4.2, '45')).toBe(false);
    expect(matchesRatingFilter(4.5, '45')).toBe(true);
  });

  it('filters duration only when the listing duration is parseable', () => {
    expect(matchesDurationFilter('6 hours', '6plus')).toBe(true);
    expect(matchesDurationFilter('2 hours', 'under3')).toBe(true);
    expect(matchesDurationFilter('4 hours', '3to6')).toBe(true);
    expect(matchesDurationFilter('Half day', 'under3')).toBe(false);
    expect(catalogHasParseableDurations([baseTour({ duration: 'Half day' })])).toBe(false);
    expect(catalogHasParseableDurations([baseTour()])).toBe(true);
  });

  it('matches destination by city or country, not by free-text coincidence', () => {
    const opts = [
      { id: 'all', label: 'All', type: 'world' as const },
      { id: 'finland', label: 'Finland', type: 'region' as const },
      { id: 'rovaniemi', label: 'Rovaniemi', type: 'city' as const },
    ];
    expect(matchesDestination(baseTour(), 'rovaniemi', opts)).toBe(true);
    expect(matchesDestination(baseTour({ city: 'Levi' }), 'rovaniemi', opts)).toBe(false);
    expect(matchesDestination(baseTour(), 'finland', opts)).toBe(true);
  });

  it('Phase 1363: unknown destination id does not match every tour', () => {
    const opts = [
      { id: 'all', label: 'All', type: 'world' as const },
      { id: 'finland', label: 'Finland', type: 'region' as const },
    ];
    expect(matchesDestination(baseTour(), 'rovaniemi', opts)).toBe(false);
  });

  it('reads stay nightly price and property facts from extras', () => {
    expect(stayNightlyAmount(stay())).toBe(189);
    expect(collectStayPropertyTypes([stay()])).toEqual(['Cabin']);
    expect(collectStayAmenities([stay()])).toEqual(['Kitchen', 'Wifi']);
    expect(stayHasAmenity(stay(), 'Wifi')).toBe(true);
    expect(stayHasAmenity(stay(), 'Parking')).toBe(false);
  });

  it('Phase 1366: unknown stay property type matches no listings (fail closed)', () => {
    expect(
      stayMatchesCatalogFilters(stay(), {
        q: '',
        destinationId: 'all',
        destinationOptions: [],
        guests: '',
        propertyType: 'Castle',
        price: 'all',
        amenities: [],
        rating: 'all',
        ratingScore: null,
      })
    ).toBe(false);
  });

  it('filters stays by guests, type, amenities, and nightly price', () => {
    const cabin = stay();
    expect(
      stayMatchesCatalogFilters(cabin, {
        q: 'arctic',
        destinationId: 'all',
        destinationOptions: [],
        guests: '4',
        propertyType: 'Cabin',
        price: '100-500',
        amenities: ['Wifi'],
        rating: 'all',
        ratingScore: null,
      })
    ).toBe(true);
    expect(
      stayMatchesCatalogFilters(cabin, {
        q: '',
        destinationId: 'all',
        destinationOptions: [],
        guests: '8',
        propertyType: 'all',
        price: 'all',
        amenities: [],
        rating: 'all',
        ratingScore: null,
      })
    ).toBe(false);
    expect(
      stayMatchesCatalogFilters(cabin, {
        q: '',
        destinationId: 'all',
        destinationOptions: [],
        guests: '',
        propertyType: 'Dome',
        price: 'all',
        amenities: [],
        rating: 'all',
        ratingScore: null,
      })
    ).toBe(false);
  });

  it('filters stays by destination chip id (Packages ↔ Stays parity)', () => {
    const cabin = stay();
    const opts = [
      { id: 'rovaniemi', label: 'Rovaniemi', type: 'city' as const },
      { id: 'finland', label: 'Finland', type: 'region' as const },
    ];
    expect(
      stayMatchesCatalogFilters(cabin, {
        q: '',
        destinationId: 'rovaniemi',
        destinationOptions: opts,
        guests: '',
        propertyType: 'all',
        price: 'all',
        amenities: [],
        rating: 'all',
        ratingScore: null,
      })
    ).toBe(true);
    expect(
      stayMatchesCatalogFilters(cabin, {
        q: '',
        destinationId: 'helsinki',
        destinationOptions: opts,
        guests: '',
        propertyType: 'all',
        price: 'all',
        amenities: [],
        rating: 'all',
        ratingScore: null,
      })
    ).toBe(false);
  });

  it('Phase 1223: tour guest filter excludes unknown partyMax', () => {
    expect(
      tourMatchesCatalogFilters(baseTour({ groupSize: undefined, listingExtras: { bookingOptions: [] } }), {
        q: '',
        destinationId: 'all',
        destinationOptions: [],
        tags: [],
        price: 'all',
        date: '',
        guests: '2',
        privateOnly: false,
        rating: 'all',
        duration: 'all',
        language: 'all',
        ratingScore: null,
        partyMax: null,
        runsOnDate: true,
      })
    ).toBe(false);
  });

  it('Phase 1220: guest filter excludes stays with unknown maxGuests', () => {
    const unknownCap = stay({
      listingExtras: {
        inventoryFamily: 'stay',
        stay: { propertyType: 'Cabin', nightlyPriceUsd: 189, amenities: ['wifi'] },
      },
    });
    expect(
      stayMatchesCatalogFilters(unknownCap, {
        q: '',
        destinationId: 'all',
        destinationOptions: [],
        guests: '2',
        propertyType: 'all',
        price: 'all',
        amenities: [],
        rating: 'all',
        ratingScore: null,
      })
    ).toBe(false);
    expect(
      stayMatchesCatalogFilters(unknownCap, {
        q: '',
        destinationId: 'all',
        destinationOptions: [],
        guests: '',
        propertyType: 'all',
        price: 'all',
        amenities: [],
        rating: 'all',
        ratingScore: null,
      })
    ).toBe(true);
  });

  it('filters tours by language codes actually stored on the listing', () => {
    const tour = baseTour({
      experienceLanguage: 'en',
      listingExtras: { additionalLanguages: ['fi'] },
    });
    expect(listingLanguageCodes(tour)).toEqual(['en', 'fi']);
    expect(
      tourMatchesCatalogFilters(tour, {
        q: '',
        destinationId: 'all',
        destinationOptions: [{ id: 'all', label: 'All', type: 'world' }],
        tags: [],
        price: 'all',
        date: '',
        guests: '',
        privateOnly: false,
        rating: 'all',
        duration: 'all',
        language: 'fi',
        ratingScore: null,
        partyMax: 8,
        runsOnDate: true,
      })
    ).toBe(true);
    expect(
      tourMatchesCatalogFilters(tour, {
        q: '',
        destinationId: 'all',
        destinationOptions: [{ id: 'all', label: 'All', type: 'world' }],
        tags: [],
        price: 'all',
        date: '',
        guests: '',
        privateOnly: false,
        rating: 'all',
        duration: 'all',
        language: 'de',
        ratingScore: null,
        partyMax: 8,
        runsOnDate: true,
      })
    ).toBe(false);
  });

  it('bumps stay check-out when check-in would invert the range', () => {
    expect(nextStayDatePatch({ date: '2026-09-20', checkout: '2026-09-21' }, '2026-09-22')).toEqual({
      date: '2026-09-22',
      checkout: '2026-09-23',
    });
    expect(nextStayDatePatch({ date: '2026-09-20', checkout: '2026-09-25' }, '2026-09-21')).toEqual({
      date: '2026-09-21',
    });
  });

  it('clears check-out when check-in is cleared (no orphan stay dates)', () => {
    expect(nextStayDatePatch({ date: '2026-09-20', checkout: '2026-09-25' }, '')).toEqual({
      date: '',
      checkout: '',
    });
  });

  it('tours browse empty body distinguishes text search from chip-only filters', () => {
    expect(toursBrowseFilteredEmptyBody(true)).toContain('this search');
    expect(toursBrowseFilteredEmptyBody(false)).toContain('these filters');
    expect(toursBrowseFilteredEmptyBody(false)).not.toContain('this search');
  });

  it('stays browse empty body distinguishes text search from chip-only filters', () => {
    expect(staysBrowseFilteredEmptyBody(true)).toContain('this search');
    expect(staysBrowseFilteredEmptyBody(false)).not.toContain('this search');
    expect(staysBrowseFilteredEmptyBody(false)).toContain('clear filters');
  });

  it('fail-closes orphan or inverted stay check-out (Home / PDP / login return parity)', () => {
    expect(failCloseOrphanStayCheckout('', '2026-09-25')).toEqual({ checkIn: '', checkOut: '' });
    expect(failCloseOrphanStayCheckout('2026-09-20', '')).toEqual({ checkIn: '2026-09-20', checkOut: '' });
    expect(failCloseOrphanStayCheckout('2026-09-20', '2026-09-20')).toEqual({
      checkIn: '2026-09-20',
      checkOut: '',
    });
    expect(failCloseOrphanStayCheckout('2026-09-22', '2026-09-25')).toEqual({
      checkIn: '2026-09-22',
      checkOut: '2026-09-25',
    });
  });

  it('carries where/when/who when switching browse families', () => {
    expect(
      marketplaceFamilySwitchPath('stays', { q: 'Rovaniemi', date: '2026-09-22', guests: '2' })
    ).toBe('/stays?q=Rovaniemi&date=2026-09-22&checkout=2026-09-23&guests=2');
    expect(
      marketplaceFamilySwitchPath('stays', { destination: 'rovaniemi', date: '2026-09-22', guests: '2' })
    ).toBe('/stays?destination=rovaniemi&date=2026-09-22&checkout=2026-09-23&guests=2');
    expect(
      marketplaceFamilySwitchPath('tours', { q: 'Rovaniemi', date: '2026-09-22', checkout: '2026-09-25', guests: '2' })
    ).toBe('/packages?q=Rovaniemi&date=2026-09-22&guests=2');
    expect(marketplaceFamilySwitchPath('tours', {})).toBe('/packages');
    expect(
      marketplaceFamilySwitchPath('rentals', {
        q: 'Rovaniemi',
        date: '2026-09-22',
        checkout: '2026-09-22',
        guests: '2',
      })
    ).toBe('/rentals?q=Rovaniemi&date=2026-09-22&checkout=2026-09-22');
  });

  it('keeps a same-day rental return when the pickup date moves earlier', () => {
    expect(nextRentalDatePatch({ date: '2026-09-22', checkout: '2026-09-22' }, '2026-09-20')).toEqual({
      date: '2026-09-20',
    });
    expect(nextRentalDatePatch({ date: '2026-09-22', checkout: '2026-09-22' }, '2026-09-24')).toEqual({
      date: '2026-09-24',
      checkout: '2026-09-24',
    });
  });

  it('marketplaceWhereDisplay prefers draft text, else destination chip label', () => {
    const opts = [
      { id: 'rovaniemi', label: 'Rovaniemi', type: 'city' as const },
      { id: 'finland', label: 'Finland', type: 'region' as const },
    ];
    expect(marketplaceWhereDisplay('', 'all', opts)).toBe('');
    expect(marketplaceWhereDisplay('', 'rovaniemi', opts)).toBe('Rovaniemi');
    expect(marketplaceWhereDisplay('  aurora ', 'rovaniemi', opts)).toBe('  aurora ');
    expect(marketplaceWhereDisplay('', 'unknown-slug', opts)).toBe('unknown-slug');
  });

  it('browse date floor is Europe/Helsinki civil today, not UTC (Finland morning)', () => {
    // 22 Oct 2026 01:52 EEST = 21 Oct 2026 22:52 UTC — Helsinki day must stay 22 Oct.
    const now = Date.UTC(2026, 9, 21, 22, 52, 0);
    expect(ymdInTimeZone(now, 'UTC')).toBe('2026-10-21');
    expect(ymdInTimeZone(now, 'Europe/Helsinki')).toBe('2026-10-22');
    expect(marketplaceSearchMinSelectableIso(now)).toBe('2026-10-22');
  });

  it('browse date floor stays Helsinki after EU DST ends (25 Oct 2026)', () => {
    // 26 Oct 2026 00:30 EET = 25 Oct 2026 22:30 UTC
    const now = Date.UTC(2026, 9, 25, 22, 30, 0);
    expect(ymdInTimeZone(now, 'Europe/Helsinki')).toBe('2026-10-26');
    expect(marketplaceSearchMinSelectableIso(now)).toBe('2026-10-26');
  });

  it('parseCalendarDateParam keeps only YYYY-MM-DD', () => {
    expect(parseCalendarDateParam('2026-10-30')).toBe('2026-10-30');
    expect(parseCalendarDateParam('2026-10-30T00:00:00.000Z')).toBe('');
    expect(parseCalendarDateParam('not-a-date')).toBe('');
    expect(parseCalendarDateParam(null)).toBe('');
  });

  it('marketplaceBrowseTodayIso matches Helsinki civil day at Finland 01:52', () => {
    const now = Date.UTC(2026, 9, 21, 22, 52, 0);
    expect(marketplaceBrowseTodayIso(now)).toBe('2026-10-22');
  });

  it('option-aware price does not mix cheap option with another option’s date', () => {
    // Fri 2026-10-30 — bus (Mon–Thu €79) vs private (daily €349).
    const tour = baseTour({
      price: {
        startingFrom: 79,
        currency: 'EUR',
        perPerson: true,
        twinOccupancy: false,
        customQuote: false,
        singleSupplement: 0,
        validity: '',
      },
      listingExtras: {
        departureTimezone: 'Europe/Helsinki',
        bookingCutoffHoursBeforeStart: 0,
        bookingOptions: [
          {
            id: 'bus',
            name: 'Bus tour',
            priceUsd: 79,
            startTime: '10:00',
            duration: '3 hours',
            pickupPlace: 'Station',
            minPersons: 1,
            maxPersons: 40,
            maxSpotsPerSlot: 40,
            optionInfo: 'Shared bus',
            weekdays: [true, true, true, true, false, false, false],
            availabilityDateFrom: '2020-01-01',
            availabilityDateTo: '',
          },
          {
            id: 'private',
            name: 'Private tour',
            priceUsd: 349,
            startTime: '10:00',
            duration: '3 hours',
            pickupPlace: 'Hotel',
            minPersons: 1,
            maxPersons: 6,
            maxSpotsPerSlot: 6,
            optionInfo: 'Private',
            isPrivate: true,
            weekdays: [true, true, true, true, true, true, true],
            availabilityDateFrom: '2020-01-01',
            availabilityDateTo: '',
          },
        ],
      },
    });

    const nowMs = Date.parse('2026-10-20T12:00:00.000Z');
    expect(listingBrowseAmountForFilters(tour, {})).toBe(79);
    expect(listingBrowseAmountForFilters(tour, { date: '2026-10-30', nowMs })).toBe(349);
    expect(
      tourMatchesCatalogFilters(tour, {
        q: '',
        destinationId: 'all',
        destinationOptions: [],
        tags: [],
        price: 'under100',
        date: '2026-10-30',
        guests: '',
        privateOnly: false,
        rating: 'all',
        duration: 'all',
        language: 'all',
        ratingScore: null,
        partyMax: 8,
        runsOnDate: true,
        nowMs,
      })
    ).toBe(false);
    expect(
      tourMatchesCatalogFilters(tour, {
        q: '',
        destinationId: 'all',
        destinationOptions: [],
        tags: [],
        price: 'under100',
        date: '',
        guests: '',
        privateOnly: false,
        rating: 'all',
        duration: 'all',
        language: 'all',
        ratingScore: null,
        partyMax: 8,
        runsOnDate: true,
      })
    ).toBe(true);
  });
});

