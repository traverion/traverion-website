import { describe, expect, it } from 'vitest';
import { getDestinationPlacesFromListings } from './destination-discovery';
import { homepageDestinationPlaces, sharedListingCity } from './homeDestinationDiscovery';
import type { TourPackage } from '../types/tour';

function listing(partial: Partial<TourPackage> & Pick<TourPackage, 'id' | 'title'>): TourPackage {
  return {
    destination: '',
    duration: '',
    price: { startingFrom: 10, currency: 'EUR' },
    description: '',
    image: '/vacation1.jpg',
    ...partial,
  } as TourPackage;
}

describe('homepage destination discovery', () => {
  it('shows the city instead of a country with the same inventory', () => {
    const places = getDestinationPlacesFromListings([
      listing({
        id: 't1',
        title: 'Aurora tour',
        country: 'Finland',
        city: 'Rovaniemi',
      }),
    ]);
    expect(homepageDestinationPlaces(places).map((place) => `${place.kind}:${place.id}`)).toEqual([
      'city:rovaniemi',
    ]);
  });

  it('keeps multiple cities and omits the parent country card', () => {
    const places = getDestinationPlacesFromListings([
      listing({ id: 't1', title: 'Aurora tour', country: 'Finland', city: 'Rovaniemi' }),
      listing({ id: 't2', title: 'Harbour walk', country: 'Finland', city: 'Helsinki' }),
    ]);
    expect(homepageDestinationPlaces(places).map((place) => place.id).sort()).toEqual([
      'helsinki',
      'rovaniemi',
    ]);
  });

  it('returns a shared city only when every listing uses it', () => {
    expect(sharedListingCity([{ city: 'Rovaniemi' }, { city: 'Rovaniemi' }])).toBe('Rovaniemi');
    expect(sharedListingCity([{ city: 'Rovaniemi' }, { city: 'Helsinki' }])).toBeNull();
  });
});
