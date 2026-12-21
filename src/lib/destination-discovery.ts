import { listingIsFamily } from './inventory';
import { slugifyPlace } from './destinationCover';
import type { TourPackage } from '../types/tour';

export type DestinationKind = 'country' | 'region' | 'city';

export type DestinationPlace = {
  id: string;
  label: string;
  kind: DestinationKind;
  country: string | null;
  region: string | null;
  tours: number;
  stays: number;
  rentals: number;
  listingImages: string[];
};

function placeKey(kind: DestinationKind, label: string): string {
  return `${kind}:${slugifyPlace(label)}`;
}

function listingImages(listing: TourPackage): string[] {
  const extras = listing.listingExtras as { galleryImageUrls?: unknown } | undefined;
  const gallery = Array.isArray(extras?.galleryImageUrls)
    ? extras.galleryImageUrls.filter((url): url is string => typeof url === 'string')
    : [];
  return [listing.image, ...gallery].filter((url): url is string => typeof url === 'string' && url.trim().length > 0);
}

function addPlace(
  map: Map<string, DestinationPlace>,
  kind: DestinationKind,
  label: string,
  listing: TourPackage
) {
  const trimmed = label.trim();
  if (!trimmed) return;
  const id = slugifyPlace(trimmed);
  if (!id) return;
  const key = placeKey(kind, trimmed);
  const current = map.get(key) ?? {
    id,
    label: trimmed,
    kind,
    country: listing.country?.trim() || null,
    region: listing.region?.trim() || null,
    tours: 0,
    stays: 0,
    rentals: 0,
    listingImages: [],
  };
  if (listingIsFamily(listing, 'stay')) current.stays += 1;
  else if (listingIsFamily(listing, 'rental')) current.rentals += 1;
  else current.tours += 1;
  for (const image of listingImages(listing)) {
    if (!current.listingImages.includes(image)) current.listingImages.push(image);
  }
  map.set(key, current);
}

/** Automatic country → region → city discovery from published listings. */
export function getDestinationPlacesFromListings(listings: TourPackage[]): DestinationPlace[] {
  const map = new Map<string, DestinationPlace>();
  for (const listing of listings) {
    if (listing.country) addPlace(map, 'country', listing.country, listing);
    const region = listing.region?.trim() || '';
    if (
      region &&
      slugifyPlace(region) !== slugifyPlace(listing.country ?? '') &&
      slugifyPlace(region) !== slugifyPlace(listing.city ?? '')
    ) {
      addPlace(map, 'region', region, listing);
    }
    if (listing.city) addPlace(map, 'city', listing.city, listing);
  }
  const rank = { country: 0, region: 1, city: 2 };
  return [...map.values()].sort((a, b) => {
    if (rank[a.kind] !== rank[b.kind]) return rank[a.kind] - rank[b.kind];
    return a.label.localeCompare(b.label);
  });
}

export function destinationPlaceCountLabel(place: Pick<DestinationPlace, 'tours' | 'stays' | 'rentals'>): string | null {
  const parts = [
    place.tours > 0 ? `${place.tours} ${place.tours === 1 ? 'tour' : 'tours'}` : null,
    place.stays > 0 ? `${place.stays} ${place.stays === 1 ? 'stay' : 'stays'}` : null,
    place.rentals > 0 ? `${place.rentals} ${place.rentals === 1 ? 'rental' : 'rentals'}` : null,
  ].filter(Boolean);
  return parts.length ? parts.join(' · ') : null;
}

export function listingMatchesDestinationSlug(listing: TourPackage, slug: string): boolean {
  const needle = slugifyPlace(slug);
  if (!needle) return false;
  return [listing.country, listing.region, listing.city]
    .map((value) => slugifyPlace(value ?? ''))
    .includes(needle);
}

export function destinationKindForSlug(
  slug: string,
  listings: TourPackage[]
): DestinationKind | null {
  const needle = slugifyPlace(slug);
  if (!needle) return null;
  if (listings.some((listing) => slugifyPlace(listing.country ?? '') === needle)) return 'country';
  if (listings.some((listing) => slugifyPlace(listing.region ?? '') === needle)) return 'region';
  if (listings.some((listing) => slugifyPlace(listing.city ?? '') === needle)) return 'city';
  return null;
}

export function childDestinationPlaces(
  slug: string,
  listings: TourPackage[]
): DestinationPlace[] {
  const kind = destinationKindForSlug(slug, listings);
  const places = getDestinationPlacesFromListings(listings.filter((listing) => listingMatchesDestinationSlug(listing, slug)));
  if (kind === 'country') {
    const regions = places.filter((place) => place.kind === 'region');
    return regions.length > 0 ? regions : places.filter((place) => place.kind === 'city');
  }
  if (kind === 'region') return places.filter((place) => place.kind === 'city');
  return [];
}
