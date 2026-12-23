export type BrowseFamily = 'tours' | 'stays' | 'rentals';

const FAMILY_COPY: Record<
  BrowseFamily,
  { explore: string; singular: string; plural: string; inPlace: string }
> = {
  tours: { explore: 'Explore tours', singular: 'tour', plural: 'tours', inPlace: 'Tours' },
  stays: { explore: 'Explore stays', singular: 'stay', plural: 'stays', inPlace: 'Stays' },
  rentals: { explore: 'Explore rentals', singular: 'rental', plural: 'rentals', inPlace: 'Rentals' },
};

export function browseResultsHeading(family: BrowseFamily, destinationLabel?: string | null): string {
  const place = destinationLabel?.trim();
  if (place) return `${FAMILY_COPY[family].inPlace} in ${place}`;
  return FAMILY_COPY[family].explore;
}

export function browseResultsCountLabel(family: BrowseFamily, count: number): string {
  const safe = Number.isFinite(count) ? Math.max(0, Math.floor(count)) : 0;
  const noun = safe === 1 ? FAMILY_COPY[family].singular : FAMILY_COPY[family].plural;
  return `${safe} ${noun}`;
}

export function browseFilteredEmptyTitle(family: BrowseFamily): string {
  if (family === 'stays') return 'No stays found';
  if (family === 'rentals') return 'No rentals found';
  return 'No experiences found';
}

export function browseFilteredEmptyBody(): string {
  return 'Try changing your dates or adjusting your filters.';
}

export function browseEmptyDestinationBody(place: string): string {
  const label = place.trim() || 'this destination';
  return `Nothing is listed in ${label} right now. Try another destination.`;
}
