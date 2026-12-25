/**
 * Maps URL pathnames to the app's internal page id (used on load, popstate, etc.).
 */
import { reservedInventoryFamilyFromPath } from './inventory';

/** Old hardcoded SEA brochure URLs — keep reachable as the live catalog, not a second product. */
const LEGACY_BROCHURE_PATHS = new Set([
  '/14-vietnam-thailand',
  '/9-vietnam',
  '/12-vietnam',
  '/10-thailand',
  '/10-cambodia',
  '/14-indochina',
]);

const PATH_TO_PAGE: Record<string, string> = {
  '/packages': 'packages',
  '/tours': 'packages',
  '/stays': 'stays',
  '/cart': 'cart',
  '/auth': 'auth',
  '/sign-up': 'auth',
  '/log-in': 'auth',
  '/login': 'auth',
  '/set-password': 'reset-password',
  '/email-confirmed': 'home',
  '/email-verified': 'home',
  '/account': 'account',
  '/wishlist': 'wishlist',
  '/bookings': 'bookings',
  '/trips': 'bookings',
  '/booking-confirmed': 'booking-confirmed',
  '/booking-voucher': 'booking-voucher',
  '/blog': 'blog',
  '/contact': 'contact',
  '/privacy': 'privacy',
  '/terms': 'terms',
  '/cookies': 'cookies',
  '/about': 'about',
  '/sitemap': 'sitemap',
  '/legal-notice': 'legal-notice',
  '/affiliate': 'affiliate',
  '/content-creator': 'content-creator',
};

export interface ParsedRoute {
  page: string;
  destinationSlug: string | null;
}

export function normalizeLegacyBrochurePathname(pathname: string): string {
  const normalized =
    pathname.length > 1 && pathname.endsWith('/') ? pathname.slice(0, -1) : pathname;
  if (!LEGACY_BROCHURE_PATHS.has(normalized) || typeof window === 'undefined') return pathname;
  window.history.replaceState(window.history.state, '', '/packages');
  return '/packages';
}

/** `/tour/<uuid>` (canonical share URL) or `/tours/<uuid>` (plural catalog-style deep link). */
const TOUR_LISTING_DEEP_LINK = /^\/tours?\/([0-9a-f-]{36})$/i;

export function isTourListingDeepLinkPath(pathname: string): boolean {
  const normalized =
    pathname.length > 1 && pathname.endsWith('/') ? pathname.slice(0, -1) : pathname;
  return TOUR_LISTING_DEEP_LINK.test(normalized);
}

/**
 * Canonical public deep link for a Supabase listing is `/packages?tour=<uuid>`.
 * If the URL is `/tour/<uuid>` or `/tours/<uuid>`, rewrite in-place so TourDetails opens.
 */
export function normalizePublicTourDeepLinkPathname(pathname: string): string {
  const normalized =
    pathname.length > 1 && pathname.endsWith('/') ? pathname.slice(0, -1) : pathname;
  const m = TOUR_LISTING_DEEP_LINK.exec(normalized);
  if (!m || typeof window === 'undefined') return pathname;
  const qs = new URLSearchParams({ tour: m[1] }).toString();
  window.history.replaceState(window.history.state, '', `/packages?${qs}`);
  return '/packages';
}

/** `/stay/<uuid>` or `/stays/<uuid>` catalog-style deep link. */
const STAY_LISTING_DEEP_LINK = /^\/stays?\/([0-9a-f-]{36})$/i;

export function isStayListingDeepLinkPath(pathname: string): boolean {
  const normalized =
    pathname.length > 1 && pathname.endsWith('/') ? pathname.slice(0, -1) : pathname;
  return STAY_LISTING_DEEP_LINK.test(normalized);
}

/**
 * Canonical stay URL is `/stays?stay=<uuid>`.
 * `/stay/<uuid>` and `/stays/<uuid>` rewrite in-place so StayDetails opens.
 */
export function normalizePublicStayDeepLinkPathname(pathname: string): string {
  const normalized =
    pathname.length > 1 && pathname.endsWith('/') ? pathname.slice(0, -1) : pathname;
  const m = STAY_LISTING_DEEP_LINK.exec(normalized);
  if (!m || typeof window === 'undefined') return pathname;
  const qs = new URLSearchParams({ stay: m[1] }).toString();
  window.history.replaceState(window.history.state, '', `/stays?${qs}`);
  return '/stays';
}

export function normalizePublicListingDeepLinkPathname(pathname: string): string {
  return normalizePublicStayDeepLinkPathname(normalizePublicTourDeepLinkPathname(pathname));
}

/** `/cart` is the reservation cart. Keep the pathname. */
export function normalizeRetiredCartPathname(pathname: string): string {
  return pathname;
}

const TOUR_FLOW_PAGES = new Set(['tour-details', 'booking', 'tour-package', 'stay-details']);

export type ParsePathnameOptions = {
  /** When true, only /login and /admin are staff routes; everything else maps to staff login. */
  adminHost?: boolean;
};

export function parsePathname(pathname: string, options?: ParsePathnameOptions): ParsedRoute {
  const normalized =
    pathname.length > 1 && pathname.endsWith('/') ? pathname.slice(0, -1) : pathname;

  if (options?.adminHost) {
    if (normalized === '/login') return { page: 'admin-login', destinationSlug: null };
    if (normalized === '/admin') return { page: 'admin-app', destinationSlug: null };
    if (normalized === '/' || normalized === '') return { page: 'admin-login', destinationSlug: null };
    return { page: 'admin-login', destinationSlug: null };
  }

  /** Staff UI lives on admin.traverion.com; /admin on the public app is not a route (→ home + URL cleanup). */
  if (normalized === '/admin') {
    const h = typeof window !== 'undefined' ? window.location.hostname : '';
    if (h === 'localhost' || h === '127.0.0.1') {
      return { page: 'admin', destinationSlug: null };
    }
    return { page: 'home', destinationSlug: null };
  }

  if (LEGACY_BROCHURE_PATHS.has(normalized)) {
    return { page: 'packages', destinationSlug: null };
  }
  if (normalized === '/rentals') {
    return { page: 'rentals', destinationSlug: null };
  }
  const rentalDeepLink = /^\/rentals\/([0-9a-f-]{36})$/i.exec(normalized);
  if (rentalDeepLink) {
    return { page: 'rental-details', destinationSlug: rentalDeepLink[1] };
  }
  const travelerBookingDetail = /^\/(?:bookings|trips)\/([0-9a-f-]{36})$/i.exec(normalized);
  if (travelerBookingDetail) {
    return { page: 'booking-detail', destinationSlug: travelerBookingDetail[1] };
  }
  if (/^\/(?:bookings|trips)\/.+/i.test(normalized)) {
    return { page: 'not-found', destinationSlug: null };
  }
  const reservedFamily = reservedInventoryFamilyFromPath(normalized);
  if (reservedFamily) {
    return { page: 'inventory-reserved', destinationSlug: reservedFamily };
  }
  if (TOUR_LISTING_DEEP_LINK.test(normalized)) {
    return { page: 'packages', destinationSlug: null };
  }
  if (STAY_LISTING_DEEP_LINK.test(normalized)) {
    return { page: 'stays', destinationSlug: null };
  }
  if (
    import.meta.env.DEV &&
    (normalized === '/checkout-ui-preview' || normalized === '/dev/checkout-ui-preview')
  ) {
    return { page: 'checkout-ui-preview', destinationSlug: null };
  }
  const mapped = PATH_TO_PAGE[normalized];
  if (mapped) {
    return { page: mapped, destinationSlug: null };
  }
  if (normalized.startsWith('/destinations/')) {
    const slug = normalized.replace(/^\/destinations\/?/, '') || null;
    return { page: 'destination', destinationSlug: slug };
  }
  if (normalized === '/' || normalized === '') {
    return { page: 'home', destinationSlug: null };
  }
  return { page: 'not-found', destinationSlug: null };
}

export function shouldClearSelectedTour(page: string): boolean {
  return !TOUR_FLOW_PAGES.has(page);
}

/**
 * Stripe success_url historically landed on /bookings?session_id=… — normalize to the dedicated confirmation route.
 */
export function mapStripeReturnRoute(page: string, search: string): string {
  if (page !== 'bookings') return page;
  const sid = new URLSearchParams(search).get('session_id')?.trim() ?? '';
  if (!/^cs_(test|live)_/.test(sid)) return page;
  if (typeof window !== 'undefined') {
    window.history.replaceState(window.history.state, '', `/booking-confirmed?session_id=${encodeURIComponent(sid)}`);
  }
  return 'booking-confirmed';
}

/**
 * history.back() + sync via popstate; if the URL did not change (no history), run fallback.
 * Compares pathname+search so catalog↔PDP on the same path (`/packages?tour=`) is detected.
 */
export function navigateBackOrFallback(onFallback: () => void): void {
  const before = `${window.location.pathname}${window.location.search}`;
  window.history.back();
  window.setTimeout(() => {
    const after = `${window.location.pathname}${window.location.search}`;
    if (after === before) {
      onFallback();
    }
  }, 200);
}
