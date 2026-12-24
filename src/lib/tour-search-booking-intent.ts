/**
 * Search → tour PDP booking intent. Read before the listing URL is scrubbed.
 * Checkout (`book=1`) is a separate restore path and is ignored here.
 */

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

export type TourSearchBookingIntent = {
  date: string | null;
  guests: number | null;
};

function paramsFromSearch(search: string | URLSearchParams): URLSearchParams {
  if (typeof search !== 'string') return search;
  return new URLSearchParams(search.startsWith('?') ? search.slice(1) : search);
}

export function readTourSearchBookingIntent(
  search: string | URLSearchParams
): TourSearchBookingIntent {
  const params = paramsFromSearch(search);
  const book = (params.get('book') ?? '').trim().toLowerCase();
  if (book === '1' || book === 'true') {
    return { date: null, guests: null };
  }
  const dateRaw = (params.get('date') ?? '').trim();
  const date = ISO_DATE.test(dateRaw) ? dateRaw : null;
  const guestsRaw = (params.get('guests') ?? '').trim();
  const guestsNum = Number.parseInt(guestsRaw, 10);
  const guests =
    Number.isFinite(guestsNum) && guestsNum >= 1 ? Math.min(99, guestsNum) : null;
  return { date, guests };
}

/** Keep search date/guests on a tour PDP href so a middle-click still inherits them. */
export function tourListingHrefWithSearchIntent(
  listingPath: string,
  search: string | URLSearchParams
): string {
  const intent = readTourSearchBookingIntent(search);
  if (!intent.date && intent.guests == null) return listingPath;
  const url = new URL(listingPath, 'https://traverion.local');
  if (intent.date) url.searchParams.set('date', intent.date);
  if (intent.guests != null) url.searchParams.set('guests', String(intent.guests));
  return `${url.pathname}${url.search}`;
}
