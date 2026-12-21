import { HERO_IMG } from './heroImages';

/**
 * Destination discovery imagery.
 * Curated entries must be geographically accurate /public assets only.
 * Admin-managed covers win when present. Listing photos are a fallback only.
 */
const DESTINATION_COVER_BY_SLUG: Record<string, string> = {
  thailand: HERO_IMG.thailand,
  laos: HERO_IMG.laos,
  vietnam: HERO_IMG.vietnam,
  'halong-bay': HERO_IMG.banner,
  'ha-long-bay': HERO_IMG.banner,
  cambodia: HERO_IMG.cambodia,
  myanmar: HERO_IMG.myanmar,
};

export type DestinationCoverProfile = {
  slug: string;
  coverImageUrl?: string | null;
};

export function slugifyPlace(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/\s+/g, '-')
    .replace(/[^a-z0-9-]/g, '');
}

export function isUsableDestinationImage(raw: string | null | undefined): raw is string {
  const url = typeof raw === 'string' ? raw.trim() : '';
  if (!url) return false;
  if (url.startsWith('data:')) return false;
  if (url.includes('example.com')) return false;
  return true;
}

function firstUsableImage(candidates: Array<string | null | undefined> | undefined): string | null {
  if (!candidates?.length) return null;
  for (const raw of candidates) {
    if (isUsableDestinationImage(raw)) return raw.trim();
  }
  return null;
}

export function curatedDestinationCover(slugOrLabel: string | null | undefined): string | null {
  const slug = slugifyPlace(slugOrLabel ?? '');
  return slug && DESTINATION_COVER_BY_SLUG[slug] ? DESTINATION_COVER_BY_SLUG[slug] : null;
}

/** Cover image for a destination slug or place label. Never invents product photos. */
export function destinationCoverSrc(
  slugOrLabel: string | null | undefined,
  options?: {
    candidates?: Array<string | null | undefined>;
    managedCover?: string | null;
  }
): string {
  if (isUsableDestinationImage(options?.managedCover)) return options.managedCover.trim();
  const curated = curatedDestinationCover(slugOrLabel);
  if (curated) return curated;
  const fromListings = firstUsableImage(options?.candidates);
  if (fromListings) return fromListings;
  return '';
}

/**
 * Assign unique covers across a destination set.
 * Prefers admin covers, then curated assets, then unused listing photos.
 */
export function assignUniqueDestinationCovers(
  places: Array<{
    id: string;
    candidates?: Array<string | null | undefined>;
    managedCover?: string | null;
  }>
): Map<string, string> {
  const used = new Set<string>();
  const assigned = new Map<string, string>();

  for (const place of places) {
    if (isUsableDestinationImage(place.managedCover)) {
      const src = place.managedCover.trim();
      assigned.set(place.id, src);
      used.add(src);
    }
  }

  for (const place of places) {
    if (assigned.has(place.id)) continue;
    const curated = curatedDestinationCover(place.id);
    if (curated) {
      assigned.set(place.id, curated);
      used.add(curated);
    }
  }

  for (const place of places) {
    if (assigned.has(place.id)) continue;
    const unused = (place.candidates ?? []).find(
      (candidate) => isUsableDestinationImage(candidate) && !used.has(candidate.trim())
    );
    if (unused) {
      const src = unused.trim();
      assigned.set(place.id, src);
      used.add(src);
      continue;
    }
    assigned.set(place.id, '');
  }

  return assigned;
}

/** Country slug for a city destination when the listing carries a country. */
export function destinationParentCountrySlug(
  citySlug: string,
  countryName: string | null | undefined
): string | null {
  const city = slugifyPlace(citySlug);
  const country = slugifyPlace(countryName ?? '');
  if (!city || !country || city === country) return null;
  return country;
}
