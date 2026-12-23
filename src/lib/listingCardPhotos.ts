import type { TourPackage } from '../types/tour';
import {
  listingHeroImageSrc,
  orderedPhotoUrls,
  photoSlotsFromTourPackage,
} from './listingPhotoGrid';

/** Unique traveler-facing photos for a browse card, cover first. */
export function listingCardPhotoUrls(tour: Pick<TourPackage, 'image' | 'listingExtras'>): string[] {
  const seen = new Set<string>();
  const urls: string[] = [];
  for (const raw of orderedPhotoUrls(photoSlotsFromTourPackage(tour as TourPackage))) {
    const src = listingHeroImageSrc(raw);
    if (!src || seen.has(src)) continue;
    seen.add(src);
    urls.push(src);
  }
  return urls;
}
