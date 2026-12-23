import { listingIsFamily } from './inventory';
import type { TourPackage } from '../types/tour';

/** Canonical traveler PDP path for a published listing. */
export function travelerListingPath(
  listing: Pick<TourPackage, 'id' | 'listingExtras'>
): string {
  const id = encodeURIComponent(listing.id);
  if (listingIsFamily(listing, 'stay')) return `/stays?stay=${id}`;
  if (listingIsFamily(listing, 'rental')) return `/rentals/${id}`;
  return `/packages?tour=${id}`;
}
