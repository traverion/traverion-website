import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { applyPdpContentPreview, readPdpContentPreviewMode } from '../lib/pdpContentPreviewCatalog';
import { selectRelatedTourExperiences } from '../lib/tour-related-experiences';
import { tourPickupKindLabel, tourPickupMapModel } from '../lib/tour-pdp-pickup-map';
import { supplierTourFaqItems } from '../components/tour-detail/TourListingSections';
import type { TourPackage } from '../types/tour';

function tour(partial: Partial<TourPackage> = {}): TourPackage {
  return {
    id: 'tour-1',
    title: 'Aurora hunt',
    destination: 'Rovaniemi, Finland',
    duration: '5 hours',
    style: '',
    startLocation: 'Rovaniemi',
    endLocation: 'Rovaniemi',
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
    description: 'A northern lights hunt.',
    highlights: ['Hotel pickup'],
    itinerary: [],
    includes: ['Guide'],
    excludes: [],
    hotels: [],
    difficulty: 'Easy',
    groupSize: '1-16',
    bestTime: '',
    rating: 0,
    reviews: 0,
    isPopular: false,
    city: 'Rovaniemi',
    country: 'Finland',
    status: 'published',
    ...partial,
  };
}

describe('Phase 3C tour product information', () => {
  const details = readFileSync(resolve(__dirname, 'TourDetails.tsx'), 'utf8');
  const sections = readFileSync(resolve(__dirname, '../components/tour-detail/TourListingSections.tsx'), 'utf8');
  const facts = readFileSync(resolve(__dirname, '../components/tour-detail/TourQuickFacts.tsx'), 'utf8');
  const css = readFileSync(resolve(__dirname, '../index.css'), 'utf8');

  it('orders overview, highlights, essentials, and description before listing sections', () => {
    const main = details.slice(details.indexOf('tv-pdp-main'), details.indexOf('tv-pdp-aside'));
    expect(main.indexOf('Highlights')).toBeGreaterThan(-1);
    expect(main.indexOf('TourQuickFacts')).toBeGreaterThan(main.indexOf('Highlights'));
    expect(main.indexOf('About this experience')).toBeGreaterThan(main.indexOf('TourQuickFacts'));
    expect(main.indexOf('TourListingSections')).toBeGreaterThan(main.indexOf('About this experience'));
    expect(main.indexOf('tour-reviews')).toBeGreaterThan(main.indexOf('TourListingSections'));
    expect(main.indexOf('TourRelatedExperiences')).toBeGreaterThan(main.indexOf('TourOperatorBlock'));
  });

  it('hides empty inclusions, auto FAQs, and zero-review summaries', () => {
    expect(sections).not.toContain('This operator has not listed inclusions yet');
    expect(sections).toContain('supplierTourFaqItems');
    expect(sections).not.toContain('What is the cancellation policy?');
    expect(details).toContain('showPublicReviews');
    expect(details).toContain('hideWhenEmpty');
    expect(facts).toContain('Hotel pickup');
    expect(facts).not.toContain("label = 'Pickup'");
    expect(sections).toContain('accessibilityShownInEssentials');
  });

  it('keeps Phase 3B booking chrome and local content fixtures off production hosts', () => {
    expect(details).toContain('TourQuickDates');
    expect(details).toContain('TourBookingSheet');
    expect(details).toContain('tv-tour-pdp-title-book');
    expect(css).toContain('.tv-tour-booking-sheet-open');
    expect(readPdpContentPreviewMode()).toBeNull();
  });

  it('selects related published tours and never invents itinerary or map points', () => {
    const current = tour();
    const related = selectRelatedTourExperiences(current, [
      current,
      tour({ id: 'tour-2', title: 'Rovaniemi walk', city: 'Rovaniemi' }),
      tour({ id: 'tour-3', title: 'Oslo fjord', city: 'Oslo', destination: 'Oslo, Norway', country: 'Norway', tourType: 'city' }),
    ]);
    expect(related.map((item) => item.id)).toEqual(['tour-2']);
    expect(tourPickupMapModel(current)).toBeNull();
    expect(
      tourPickupMapModel(
        tour({
          listingExtras: {
            bookingOptions: [
              {
                id: 'o1',
                name: 'Pickup',
                priceUsd: 149,
                duration: '5 hours',
                pickupPlace: 'Rovaniemi',
                optionInfo: '',
                minPersons: 1,
                maxPersons: 16,
                maxSpotsPerSlot: 16,
                fulfillment: 'pickup',
                pickupCenterLat: 66.5,
                pickupCenterLng: 25.7,
                pickupRadiusKm: 19,
              },
            ],
          },
        })
      )?.kind
    ).toBe('coverage');
    expect(tourPickupKindLabel(tour({ experienceStartStyle: 'fixed_meeting_place' }))).toBe(
      'Fixed meeting point'
    );
    expect(supplierTourFaqItems(current)).toEqual([]);
    expect(applyPdpContentPreview(current, 'itinerary').itinerary).toHaveLength(3);
  });
});
