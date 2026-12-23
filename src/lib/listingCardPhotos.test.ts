import { describe, expect, it } from 'vitest';
import { listingCardPhotoUrls } from './listingCardPhotos';
import type { TourPackage } from '../types/tour';

function listing(partial: Partial<TourPackage>): TourPackage {
  return {
    id: 'card-photo-test',
    title: 'Test',
    destination: 'Rovaniemi',
    duration: '3 hours',
    style: 'Local',
    startLocation: 'Rovaniemi',
    endLocation: 'Rovaniemi',
    price: {
      startingFrom: 100,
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
    groupSize: 'Small group',
    bestTime: 'Year-round',
    rating: 0,
    reviews: 0,
    isPopular: false,
    ...partial,
  };
}

describe('listingCardPhotoUrls', () => {
  it('returns cover then gallery photos without placeholders or duplicates', () => {
    const urls = listingCardPhotoUrls(
      listing({
        image: '/vacation1.jpg',
        listingExtras: { galleryImageUrls: ['/vacation1.jpg', '/banner1.jpg', ''] },
      })
    );
    expect(urls).toEqual(['/vacation1.jpg', '/banner1.jpg']);
  });

  it('returns an empty list when the listing has no real photograph', () => {
    expect(listingCardPhotoUrls(listing({ image: '' }))).toEqual([]);
  });
});
