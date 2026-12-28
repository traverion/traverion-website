/** Remember a My bookings destination across traveler login. */

const BOOKING_ID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const TRAVELER_RETURN_BOOKING_KEY = 'traverion_return_booking';
export const TRAVELER_RETURN_BOOKING_TAB_KEY = 'traverion_return_booking_tab';

export type TravelerBookingReturn = {
  bookingId: string;
  tab: 'messages' | null;
};

export function isTravelerBookingId(value: string | null | undefined): boolean {
  return Boolean(value && BOOKING_ID_RE.test(value.trim()));
}

export function readTravelerBookingReturnFromSearch(
  search: string = typeof window !== 'undefined' ? window.location.search : ''
): TravelerBookingReturn | null {
  const params = new URLSearchParams(search.startsWith('?') ? search.slice(1) : search);
  const bookingId = params.get('booking')?.trim() ?? '';
  if (!isTravelerBookingId(bookingId)) return null;
  return {
    bookingId,
    tab: params.get('tab') === 'messages' ? 'messages' : null,
  };
}

export function travelerBookingReturnHref(state: TravelerBookingReturn): string {
  const params = new URLSearchParams();
  params.set('booking', state.bookingId);
  if (state.tab === 'messages') params.set('tab', 'messages');
  return `/bookings?${params.toString()}`;
}

export function travelerLoginHrefForBookingReturn(state: TravelerBookingReturn | null): string {
  const params = new URLSearchParams();
  params.set('next', 'bookings');
  if (state) {
    params.set('booking', state.bookingId);
    if (state.tab === 'messages') params.set('tab', 'messages');
  }
  return `/log-in?${params.toString()}`;
}

export function rememberTravelerBookingReturn(state: TravelerBookingReturn): void {
  if (typeof sessionStorage === 'undefined' || !isTravelerBookingId(state.bookingId)) return;
  sessionStorage.setItem(TRAVELER_RETURN_BOOKING_KEY, state.bookingId);
  if (state.tab === 'messages') sessionStorage.setItem(TRAVELER_RETURN_BOOKING_TAB_KEY, 'messages');
  else sessionStorage.removeItem(TRAVELER_RETURN_BOOKING_TAB_KEY);
}

export function peekTravelerBookingReturn(): TravelerBookingReturn | null {
  if (typeof sessionStorage === 'undefined') return null;
  const bookingId = sessionStorage.getItem(TRAVELER_RETURN_BOOKING_KEY)?.trim() ?? '';
  if (!isTravelerBookingId(bookingId)) return null;
  return {
    bookingId,
    tab: sessionStorage.getItem(TRAVELER_RETURN_BOOKING_TAB_KEY) === 'messages' ? 'messages' : null,
  };
}

export function takeTravelerBookingReturn(): TravelerBookingReturn | null {
  const state = peekTravelerBookingReturn();
  if (typeof sessionStorage !== 'undefined') {
    sessionStorage.removeItem(TRAVELER_RETURN_BOOKING_KEY);
    sessionStorage.removeItem(TRAVELER_RETURN_BOOKING_TAB_KEY);
  }
  return state;
}
