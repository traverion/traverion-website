import { describe, expect, it } from 'vitest';
import {
  childDestinationPlaces,
  destinationPlaceCountLabel,
  getDestinationPlacesFromListings,
  listingMatchesDestinationSlug,
} from './destination-discovery';
import type { TourPackage } from '../types/tour';

function listing(partial: Partial<TourPackage> & Pick<TourPackage, 'id' | 'title'>): TourPackage {
  return {
    destination: '',
    duration: '',
    price: { startingFrom: 10, currency: 'EUR' },
    description: '',
    image: 'https://cdn.example-listings.test/photo.jpg',
    ...partial,
  } as TourPackage;
}

describe('destination discovery', () => {
  const catalog = [
    listing({
      id: 't1',
      title: 'Aurora tour',
      country: 'Finland',
      region: 'Lapland',
      city: 'Rovaniemi',
      image: 'https://cdn.example-listings.test/tour.jpg',
    }),
    listing({
      id: 's1',
      title: 'City stay',
      country: 'Finland',
      city: 'Helsinki',
      listingExtras: { inventoryFamily: 'stay' },
      image: 'https://cdn.example-listings.test/stay.jpg',
    }),
    listing({
      id: 'r1',
      title: 'Fatbike hire',
      country: 'Finland',
      region: 'Lapland',
      city: 'Rovaniemi',
      listingExtras: { inventoryFamily: 'rental' },
      image: 'https://cdn.example-listings.test/rental.jpg',
    }),
  ];

  it('builds a country, region, and city hierarchy with family counts', () => {
    const places = getDestinationPlacesFromListings(catalog);
    expect(places.map((place) => `${place.kind}:${place.id}`)).toEqual([
      'country:finland',
      'region:lapland',
      'city:helsinki',
      'city:rovaniemi',
    ]);
    const finland = places.find((place) => place.id === 'finland');
    expect(finland).toMatchObject({ tours: 1, stays: 1, rentals: 1 });
    expect(destinationPlaceCountLabel(finland!)).toBe('1 tour · 1 stay · 1 rental');
  });

  it('matches listings by country, region, or city slug', () => {
    expect(listingMatchesDestinationSlug(catalog[0], 'lapland')).toBe(true);
    expect(listingMatchesDestinationSlug(catalog[1], 'rovaniemi')).toBe(false);
  });

  it('returns child destinations for country and region pages', () => {
    expect(childDestinationPlaces('finland', catalog).map((place) => place.id)).toEqual(['lapland']);
    expect(childDestinationPlaces('lapland', catalog).map((place) => place.id)).toEqual(['rovaniemi']);
  });
});
