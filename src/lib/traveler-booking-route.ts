/**
 * Traveler booking detail routes and My bookings list restore state.
 * Ownership is checked by the detail page after fetch, not by the URL.
 */

export const TRAVELER_BOOKING_UUID = /^[0-9a-f-]{36}$/i;

export const TRAVELER_BOOKINGS_LIST_STATE_KEY = 'tv-bookings-list-state';

export type TravelerBookingsListState = {
  tripView: 'upcoming' | 'past' | 'cancelled';
  search: string;
  sort: 'departure' | 'title';
  pageSize: number;
  scrollY: number;
};

export function isTravelerBookingUuid(value: string | null | undefined): boolean {
  return TRAVELER_BOOKING_UUID.test((value ?? '').trim());
}

export function travelerBookingDetailPath(bookingId: string, hash?: string | null): string {
  const id = bookingId.trim();
  const suffix = hash && hash.startsWith('#') ? hash : hash ? `#${hash}` : '';
  return `/bookings/${id}${suffix}`;
}

export function readTravelerBookingIdFromPath(pathname: string): string | null {
  const normalized = pathname.length > 1 && pathname.endsWith('/') ? pathname.slice(0, -1) : pathname;
  const match = /^\/(?:bookings|trips)\/([0-9a-f-]{36})$/i.exec(normalized);
  return match?.[1] ?? null;
}

export function readTravelerBookingIdFromSearch(search: string): string | null {
  const id = new URLSearchParams(search.startsWith('?') ? search.slice(1) : search).get('booking')?.trim() ?? '';
  return isTravelerBookingUuid(id) ? id : null;
}

export function saveTravelerBookingsListState(state: TravelerBookingsListState): void {
  if (typeof window === 'undefined') return;
  try {
    window.sessionStorage.setItem(TRAVELER_BOOKINGS_LIST_STATE_KEY, JSON.stringify(state));
  } catch {
    /* ignore quota */
  }
}

export function readTravelerBookingsListState(): TravelerBookingsListState | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.sessionStorage.getItem(TRAVELER_BOOKINGS_LIST_STATE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<TravelerBookingsListState>;
    const tripView =
      parsed.tripView === 'past' || parsed.tripView === 'cancelled' ? parsed.tripView : 'upcoming';
    const sort = parsed.sort === 'title' ? 'title' : 'departure';
    const pageSize = Number(parsed.pageSize);
    const scrollY = Number(parsed.scrollY);
    return {
      tripView,
      search: typeof parsed.search === 'string' ? parsed.search : '',
      sort,
      pageSize: Number.isFinite(pageSize) && pageSize > 0 ? pageSize : 8,
      scrollY: Number.isFinite(scrollY) && scrollY >= 0 ? scrollY : 0,
    };
  } catch {
    return null;
  }
}

export function travelerBookingMapsHref(input: {
  query?: string | null;
  lat?: number | null;
  lng?: number | null;
}): string | null {
  const lat = input.lat;
  const lng = input.lng;
  if (
    lat != null &&
    lng != null &&
    Number.isFinite(lat) &&
    Number.isFinite(lng) &&
    Math.abs(lat) <= 90 &&
    Math.abs(lng) <= 180
  ) {
    return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(`${lat},${lng}`)}`;
  }
  const query = (input.query ?? '').trim();
  if (query.length < 3) return null;
  return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(query)}`;
}
