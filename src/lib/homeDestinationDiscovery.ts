import type { DestinationPlace } from './destination-discovery';

/**
 * Homepage discovery prefers city-level places.
 * Country and region routes stay available on destination pages and in search.
 */
export function homepageDestinationPlaces(
  places: DestinationPlace[],
  limit = 8
): DestinationPlace[] {
  const cities = places.filter((place) => place.kind === 'city');
  if (cities.length > 0) return cities.slice(0, limit);
  const regions = places.filter((place) => place.kind === 'region');
  if (regions.length > 0) return regions.slice(0, limit);
  return places.filter((place) => place.kind === 'country').slice(0, limit);
}

export function sharedListingCity(
  listings: Array<{ city?: string | null }>
): string | null {
  const cities = [
    ...new Set(
      listings
        .map((listing) => listing.city?.trim())
        .filter((city): city is string => Boolean(city))
    ),
  ];
  return cities.length === 1 ? cities[0] : null;
}
