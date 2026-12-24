import type { TourPackage } from '../types/tour';
import { listingIsFamily } from './inventory';
import { isListingVisibleToTravelers } from './product-workflows';
import { listingHasUpcomingBookableSeason } from './booking-quote';

function norm(value: string | undefined | null): string {
  return (value ?? '').trim().toLowerCase();
}

function destinationKeys(tour: TourPackage): string[] {
  return [tour.destination, tour.city, [tour.city, tour.country].filter(Boolean).join(', ')]
    .map(norm)
    .filter(Boolean);
}

function relatedScore(current: TourPackage, candidate: TourPackage): number {
  let score = 0;
  const currentDest = new Set(destinationKeys(current));
  const candidateDest = destinationKeys(candidate);
  if (candidateDest.some((key) => currentDest.has(key))) score += 8;
  if (norm(current.country) && norm(current.country) === norm(candidate.country)) score += 3;
  if (norm(current.region) && norm(current.region) === norm(candidate.region)) score += 2;
  if (current.tourType && current.tourType === candidate.tourType) score += 4;
  if (current.experienceKind && current.experienceKind === candidate.experienceKind) score += 1;
  return score;
}

/** Published tours related to the current listing. Never includes the current id. */
export function selectRelatedTourExperiences(
  current: TourPackage,
  catalog: TourPackage[],
  limit = 4
): TourPackage[] {
  const seen = new Set<string>([current.id]);
  const ranked = catalog
    .filter((item) => {
      if (!item?.id || seen.has(item.id)) return false;
      if (!listingIsFamily(item, 'tour')) return false;
      if (!isListingVisibleToTravelers(item.status)) return false;
      if (!listingHasUpcomingBookableSeason(item)) return false;
      return relatedScore(current, item) > 0;
    })
    .map((item) => {
      seen.add(item.id);
      return { item, score: relatedScore(current, item) };
    })
    .sort((a, b) => b.score - a.score || a.item.title.localeCompare(b.item.title));

  const unique: TourPackage[] = [];
  const titles = new Set<string>();
  for (const row of ranked) {
    const titleKey = norm(row.item.title);
    if (titleKey && titles.has(titleKey)) continue;
    if (titleKey) titles.add(titleKey);
    unique.push(row.item);
    if (unique.length >= limit) break;
  }
  return unique;
}
